import type { User } from 'firebase/auth';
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
  private seenTransferIds = new Set<string>();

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
    this.openSocket();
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
    if (this.reconnectTimer) window.clearTimeout(this.reconnectTimer);
    if (this.heartbeatTimer) window.clearInterval(this.heartbeatTimer);
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.callbacks.onConnectionChange(false);
  }

  public sendAck(transferId: string, sourceDeviceId: string) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'transfer:ack', transferId, sourceDeviceId }));
    }
  }

  public async dispatchTransfer(params: {
    transferToken: string;
    objectPayload: Record<string, unknown>;
  }): Promise<{ ok: boolean; error?: string }> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(
        JSON.stringify({
          type: 'transfer:execute',
          transferToken: params.transferToken,
          object: params.objectPayload,
        }),
      );
      return { ok: true };
    }

    // Automatic HTTP fallback if WebSocket is momentarily reconnecting
    if (!this.user) {
      return { ok: false, error: 'Sign in required.' };
    }
    const idToken = await this.user.getIdToken();
    const res = await fetch('/api/transfers/execute', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({
        transferToken: params.transferToken,
        object: params.objectPayload,
      }),
    });
    const data = (await res.json()) as { ok?: boolean; message?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.message || 'Transfer failed.' };
    }
    return { ok: true };
  }

  private async openSocket() {
    if (this.stopped || !this.user) return;
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws`;
    const sock = new WebSocket(wsUrl);
    this.ws = sock;

    sock.onopen = async () => {
      if (this.stopped) {
        sock.close();
        return;
      }
      this.reconnectAttempt = 0;
      await this.registerOverSocket();
      this.callbacks.onConnectionChange(true);

      if (this.heartbeatTimer) window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = window.setInterval(() => {
        if (sock.readyState === WebSocket.OPEN) {
          sock.send(JSON.stringify({ type: 'device:heartbeat' }));
        }
      }, 12_000);
    };

    sock.onmessage = (event) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(event.data)) as Record<string, unknown>;
      } catch {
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
      this.callbacks.onConnectionChange(false);
      if (this.heartbeatTimer) {
        window.clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      if (!this.stopped) {
        const delay = Math.min(10_000, 1000 * Math.pow(1.6, this.reconnectAttempt));
        this.reconnectAttempt += 1;
        this.reconnectTimer = window.setTimeout(() => {
          void this.openSocket();
        }, delay);
      }
    };

    sock.onerror = () => {
      // onclose handles reconnect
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
      // ignore; reconnect will retry
    }
  }
}
