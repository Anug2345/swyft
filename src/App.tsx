import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  archiveTransferRecord,
  auth,
  deleteTransferRecord,
  ensureUserAccount,
  markDeviceHeartbeat,
  saveTransferRecord,
  signInWithGoogle,
  signOutAccount,
  subscribeDevices,
  subscribeTransfers,
  testConnection,
  upsertDeviceNode,
} from './lib/firebase';
import {
  detectDefaultDeviceRole,
  detectPlatformLabel,
  getDefaultDeviceName,
  getOrCreateDeviceId,
  getPreferredDesktopId,
  saveDeviceName,
  savePreferredDesktopId,
} from './lib/deviceIdentity';
import { SwyftSocketClient } from './lib/swyftSocket';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { MobileScannerView } from './components/MobileScannerView';
import { DesktopReceiverView } from './components/DesktopReceiverView';
import type { DeviceNode, DeviceRole, TransferPayload } from './types/swyft';

function playSoftArrivalTone() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, now); // C5
    osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.14); // G5
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);
  } catch {
    // Audio playback may be blocked prior to user interaction; safely ignore
  }
}

function SwyftAppInner() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [accountReadyUid, setAccountReadyUid] = useState<string | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [asyncError, setAsyncError] = useState<Error | null>(null);

  const [deviceId] = useState<string>(() => getOrCreateDeviceId());
  const [deviceRole, setDeviceRole] = useState<DeviceRole>(() => detectDefaultDeviceRole());
  const [deviceName, setDeviceName] = useState<string>(() => getDefaultDeviceName(detectDefaultDeviceRole()));
  const [platformLabel] = useState<string>(() => detectPlatformLabel());

  const [wsConnected, setWsConnected] = useState(false);
  const [wsOnlineDevices, setWsOnlineDevices] = useState<DeviceNode[]>([]);
  const [firestoreDevices, setFirestoreDevices] = useState<DeviceNode[]>([]);
  const [selectedDesktopId, setSelectedDesktopId] = useState<string>(() => getPreferredDesktopId());

  const [transfers, setTransfers] = useState<TransferPayload[]>([]);
  const [spotlightTransfer, setSpotlightTransfer] = useState<TransferPayload | null>(null);
  const [arrivalSequenceKey, setArrivalSequenceKey] = useState(0);

  const userRef = useRef<User | null>(null);
  useEffect(() => {
    userRef.current = user;
  }, [user]);

  const socketClientRef = useRef<SwyftSocketClient | null>(null);

  if (asyncError) {
    throw asyncError;
  }

  // Startup Firestore connectivity verification
  useEffect(() => {
    void testConnection();
  }, []);

  // Auth listener & user account initialization
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        try {
          await ensureUserAccount(nextUser);
          setAccountReadyUid(nextUser.uid);
        } catch (err) {
          setAsyncError(err instanceof Error ? err : new Error(String(err)));
        }
      } else {
        setAccountReadyUid(null);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  // Initialize WebSocket real-time hub once
  if (!socketClientRef.current) {
    socketClientRef.current = new SwyftSocketClient({
      onConnectionChange: setWsConnected,
      onOnlineDevicesChange: setWsOnlineDevices,
      onTransferArrived: (incoming) => {
        setSpotlightTransfer(incoming);
        setArrivalSequenceKey((k) => k + 1);
        setTransfers((prev) => {
          if (prev.some((t) => t.transferId === incoming.transferId)) return prev;
          return [incoming, ...prev];
        });
        playSoftArrivalTone();

        // Acknowledge to sending phone & persist to Firestore
        socketClientRef.current?.sendAck(incoming.transferId, incoming.sourceDeviceId);
        const currentUser = userRef.current;
        if (currentUser) {
          void saveTransferRecord(currentUser.uid, incoming).catch((err) => {
            console.error('Failed to persist received transfer:', err);
          });
        }
      },
      onTransferConfirmed: () => {
        // Mobile component tracks send status directly
      },
      onTransferError: (msg) => {
        console.warn('Transfer notice:', msg);
      },
    });
  }

  // Register device in Firestore + connect WebSocket when signed in and user doc is ready
  useEffect(() => {
    const client = socketClientRef.current;
    if (!authReady || !user || accountReadyUid !== user.uid || !client) {
      client?.disconnect();
      return;
    }

    client.connect({
      user,
      deviceId,
      deviceName,
      role: deviceRole,
      platform: platformLabel,
    });

    const syncDevicePresence = () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      void upsertDeviceNode(user.uid, {
        deviceId,
        name: deviceName,
        role: deviceRole,
        platform: platformLabel,
        online: true,
      }).catch((err) => {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('offline') || msg.includes('unavailable')) return;
        console.warn('Device presence sync warning:', err);
      });
    };

    syncDevicePresence();

    const heartbeat = window.setInterval(() => {
      void markDeviceHeartbeat(user.uid, deviceId, true).catch(() => undefined);
    }, 60_000);

    const handleOnline = () => {
      syncDevicePresence();
    };
    const handleBeforeUnload = () => {
      void markDeviceHeartbeat(user.uid, deviceId, false).catch(() => undefined);
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      window.clearInterval(heartbeat);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      client.disconnect();
    };
  }, [authReady, user, accountReadyUid, deviceId, deviceName, deviceRole, platformLabel]);

  // Firestore real-time listeners (Devices + Transfers)
  useEffect(() => {
    if (!authReady || !user || accountReadyUid !== user.uid) {
      setFirestoreDevices([]);
      setTransfers([]);
      setSpotlightTransfer(null);
      return;
    }

    const unsubDevices = subscribeDevices(
      user.uid,
      (list) => setFirestoreDevices(list),
      (err) => setAsyncError(err),
    );

    const unsubTransfers = subscribeTransfers(
      user.uid,
      (items) => {
        setTransfers(items);
        setSpotlightTransfer((prev) => prev || items[0] || null);
      },
      (err) => setAsyncError(err),
    );

    return () => {
      unsubDevices();
      unsubTransfers();
    };
  }, [authReady, user, accountReadyUid]);

  // Merge real-time WebSocket presence with persisted Firestore device directory
  const mergedDevices = useMemo<DeviceNode[]>(() => {
    const byId = new Map<string, DeviceNode>();
    for (const d of firestoreDevices) {
      byId.set(d.deviceId, { ...d, online: false });
    }
    for (const d of wsOnlineDevices) {
      byId.set(d.deviceId, { ...d, online: true });
    }
    return Array.from(byId.values()).sort((a, b) => Number(b.online) - Number(a.online));
  }, [firestoreDevices, wsOnlineDevices]);

  // Auto-select first online desktop if preferred desktop isn't set yet
  useEffect(() => {
    const onlineDesktops = mergedDevices.filter((d) => d.role === 'desktop' && d.online);
    if (onlineDesktops.length === 0) return;
    if (!selectedDesktopId || !onlineDesktops.some((d) => d.deviceId === selectedDesktopId)) {
      const firstId = onlineDesktops[0].deviceId;
      setSelectedDesktopId(firstId);
      savePreferredDesktopId(firstId);
    }
  }, [mergedDevices, selectedDesktopId]);

  const handleSelectDesktop = useCallback((desktopId: string) => {
    setSelectedDesktopId(desktopId);
    savePreferredDesktopId(desktopId);
  }, []);

  const handleRenameDevice = useCallback(
    async (newName: string) => {
      const clean = saveDeviceName(newName);
      setDeviceName(clean);
      socketClientRef.current?.updateIdentity(clean, deviceRole);
      if (user) {
        await upsertDeviceNode(user.uid, {
          deviceId,
          name: clean,
          role: deviceRole,
          platform: platformLabel,
          online: true,
        });
      }
    },
    [deviceId, deviceRole, platformLabel, user],
  );

  const handleSwitchRole = useCallback(
    (nextRole: DeviceRole) => {
      setDeviceRole(nextRole);
      socketClientRef.current?.updateIdentity(deviceName, nextRole);
      if (user) {
        void upsertDeviceNode(user.uid, {
          deviceId,
          name: deviceName,
          role: nextRole,
          platform: platformLabel,
          online: true,
        });
      }
    },
    [deviceId, deviceName, platformLabel, user],
  );

  const handleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in was cancelled or failed.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    if (user) {
      await markDeviceHeartbeat(user.uid, deviceId, false).catch(() => undefined);
    }
    socketClientRef.current?.disconnect();
    await signOutAccount();
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F6F6F4] flex items-center justify-center">
        <div className="text-center space-y-2">
          <p className="font-display text-xl font-bold tracking-tight text-slate-950">SWYFT</p>
          <p className="text-xs text-slate-500">Preparing workspace...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <AuthGate onSignIn={() => void handleSignIn()} loading={authLoading} errorMessage={authError} />;
  }

  if (deviceRole === 'mobile') {
    return (
      <MobileScannerView
        user={user}
        deviceId={deviceId}
        deviceName={deviceName}
        socketClient={socketClientRef.current}
        wsConnected={wsConnected}
        availableDesktops={mergedDevices}
        selectedDesktopId={selectedDesktopId}
        onSelectDesktop={handleSelectDesktop}
        onSwitchToDesktopMode={() => handleSwitchRole('desktop')}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  return (
    <DesktopReceiverView
      user={user}
      deviceId={deviceId}
      deviceName={deviceName}
      onRenameDevice={handleRenameDevice}
      wsConnected={wsConnected}
      devices={mergedDevices}
      transfers={transfers}
      spotlightTransfer={spotlightTransfer}
      arrivalSequenceKey={arrivalSequenceKey}
      onSelectSpotlight={(t) => {
        setSpotlightTransfer(t);
        setArrivalSequenceKey(0);
      }}
      onArchiveTransfer={async (id) => {
        await archiveTransferRecord(user.uid, id);
      }}
      onDeleteTransfer={async (id) => {
        await deleteTransferRecord(user.uid, id);
        setSpotlightTransfer((prev) => (prev?.transferId === id ? null : prev));
      }}
      onSwitchToMobileMode={() => handleSwitchRole('mobile')}
      onSignOut={() => void handleSignOut()}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <SwyftAppInner />
    </ErrorBoundary>
  );
}
