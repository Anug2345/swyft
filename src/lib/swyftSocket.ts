import type { User } from 'firebase/auth';
import { authorizedPostJson } from './apiClient';
import type { DeviceNode, DeviceRole, TransferPayload } from '../types/swyft';

export interface SwyftSocketCallbacks {
  onConnectionChange: (connected: boolean) => void;
  onOnlineDevicesChange: (devices: DeviceNode[]) => void;
  onTransferArrived: (transfer: TransferPayload) => void;
  onTransferConfirmed: (info: { transferId: string; targetDeviceName: string }) => void;
  onTransferError: (message: string) => void;
}

export class SwyftSocketClient {
  private ws: WebSocket | null = null;
  private user: User | null = null;
  private deviceId = '';
  private deviceName = '';
  private role: DeviceRole = 'desktop';
  private platform = '';
  private callbacks: SwyftSocketCallbacks;
  private stopped = false;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private reconnectAttempt = 0;
  private lastPongAt = 0;
  private seenTransferIds = new Set<string>();
  private lifecycleBound = false;

  constructor(callbacks: SwyftSocketCallbacks) {
    this.callbacks = callbacks;
  }

  public connect(params: {
    user: User;
    deviceId: string;
    deviceName: string;
    role: DeviceRole;
    platform: string;
  }) {
    this.user = params.user;
    this.deviceId = params.deviceId;
    this.deviceName = params.deviceName;
    this.role = params.role;
    this.platform = params.platform;
    this.stopped = false;
    this.bindLifecycleListeners();
    void this.openSocket();
  }

  public updateIdentity(deviceName: string, role: DeviceRole) {
    this.deviceName = deviceName;
    this.role = role;
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.user) {
      void this.registerOverSocket();
    }
  }

  public disconnect() {
    this.stopped = true;
    this.unbindLifecycleListeners();
    if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) window.clearInterval(this.heartbeatTimer);
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.callbacks.onConnectionChange(false);
  }

  public sendAck(transferId: string, sourceDeviceId: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: 'transfer:ack', transferId, sourceDeviceId }));
      } catch {
        // ignore non-fatal ack drop
      }
    }
  }

  /**
   * Executes transfer via confirmed HTTP POST so the phone receives synchronous
   * server delivery confirmation even if its mobile WebSocket is waking from sleep.
   */
  public async dispatchTransfer(params: {
    transferToken: string;
    objectPayload: Record<string, unknown>;
  }): Promise<{ ok: boolean; error?: string }> {
    if (!this.user) {
      return { ok: false, error: 'Sign in required.' };
    }

    const res = await authorizedPostJson<{ ok?: boolean; message?: string }>({
      url: '/api/transfers/execute',
      user: this.user,
      timeoutMs: 10_000,
      retries: 1,
      body: {
        transferToken: params.transferToken,
        object: params.objectPayload,
      },
    });

    if (!res.ok) {
      return { ok: false, error: res.message || 'Transfer could not be delivered.' };
    }
    return { ok: true };
  }

  private handleVisibilityOrOnline = () => {
    if (this.stopped || !this.user) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const isOpen = this.ws && this.ws.readyState === WebSocket.OPEN;
    const isStale = this.lastPongAt > 0 && Date.now() - this.lastPongAt > 28_000;

    if (!isOpen || isStale) {
      this.reconnectAttempt = 0;
      void this.openSocket();
    } else {
      try {
        this.ws?.send(JSON.stringify({ type: 'device:heartbeat' }));
      } catch {
        void this.openSocket();
      }
    }
  };

  private bindLifecycleListeners() {
    if (this.lifecycleBound || typeof window === 'undefined') return;
    this.lifecycleBound = true;
    window.addEventListener('online', this.handleVisibilityOrOnline);
    document.addEventListener('visibilitychange', this.handleVisibilityOrOnline);
  }

  private unbindLifecycleListeners() {
    if (!this.lifecycleBound || typeof window === 'undefined') return;
    this.lifecycleBound = false;
    window.removeEventListener('online', this.handleVisibilityOrOnline);
    document.removeEventListener('visibilitychange', this.handleVisibilityOrOnline);
  }

  private scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    const delay = Math.min(8_000, 900 * Math.pow(1.5, this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      void this.openSocket();
    }, delay);
  }

  private async openSocket() {
    if (this.stopped || !this.user) return;
    if (this.reconnectTimer) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (this.ws) {
      try {
        this.ws.onclose = null;
        this.ws.onerror = null;
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      this.callbacks.onConnectionChange(false);
      this.scheduleReconnect();
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    const sock = new WebSocket(wsUrl);
    this.ws = sock;

    sock.onopen = async () => {
      if (this.stopped || this.ws !== sock) {
        try {
          sock.close();
        } catch {
          // ignore
        }
        return;
      }
      this.reconnectAttempt = 0;
      this.lastPongAt = Date.now();
      await this.registerOverSocket();
      this.callbacks.onConnectionChange(true);

      if (this.heartbeatTimer) window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = window.setInterval(() => {
        if (this.ws !== sock) return;
        if (sock.readyState !== WebSocket.OPEN) return;
        // Detect silently dead half-open mobile TCP sockets
        if (Date.now() - this.lastPongAt > 32_000) {
          void this.openSocket();
          return;
        }
        try {
          sock.send(JSON.stringify({ type: 'device:heartbeat' }));
        } catch {
          void this.openSocket();
        }
      }, 12_000);
    };

    sock.onmessage = (event) => {
      if (this.ws !== sock) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'device:pong' || msg.type === 'device:registered') {
        this.lastPongAt = Date.now();
        return;
      }

      if (msg.type === 'presence:devices' && Array.isArray(msg.devices)) {
        this.callbacks.onOnlineDevicesChange(msg.devices as DeviceNode[]);
        return;
      }

      if (msg.type === 'transfer:arrived' && msg.transfer && typeof msg.transfer === 'object') {
        const transfer = msg.transfer as TransferPayload;
        if (this.seenTransferIds.has(transfer.transferId)) return;
        this.seenTransferIds.add(transfer.transferId);
        if (this.seenTransferIds.size > 200) {
          const oldest = this.seenTransferIds.values().next().value;
          if (oldest) this.seenTransferIds.delete(oldest);
        }
        this.callbacks.onTransferArrived(transfer);
        return;
      }

      if (msg.type === 'transfer:confirmed') {
        this.callbacks.onTransferConfirmed({
          transferId: String(msg.transferId || ''),
          targetDeviceName: String(msg.targetDeviceName || 'Desktop'),
        });
        return;
      }

      if (msg.type === 'transfer:failed') {
        this.callbacks.onTransferError(String(msg.message || 'Transfer could not be delivered.'));
      }
    };

    sock.onclose = () => {
      if (this.ws !== sock) return;
      this.callbacks.onConnectionChange(false);
      if (this.heartbeatTimer) {
        window.clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      this.scheduleReconnect();
    };

    sock.onerror = () => {
      // onclose handles reconnect cleanly
    };
  }

  private async registerOverSocket() {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.user) return;
    try {
      const idToken = await this.user.getIdToken();
      this.ws.send(
        JSON.stringify({
          type: 'device:register',
          idToken,
          deviceId: this.deviceId,
          deviceName: this.deviceName,
          role: this.role,
          platform: this.platform,
        }),
      );
    } catch {
      // ignore; heartbeat/reconnect will retry
    }
  }
}
