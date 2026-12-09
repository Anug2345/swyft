import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  AlertCircle,
  Camera,
  Check,
  ChevronDown,
  Monitor,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { authorizedPostJson } from '../lib/apiClient';
import { MotionDetectionEngine } from '../lib/motionEngine';
import type { SwyftSocketClient } from '../lib/swyftSocket';
import type {
  ActiveObject,
  DeviceNode,
  MotionTelemetry,
  ShakeSensitivity,
} from '../types/swyft';

interface MobileScannerViewProps {
  user: User;
  deviceId: string;
  deviceName: string;
  socketClient: SwyftSocketClient;
  wsConnected: boolean;
  availableDesktops: DeviceNode[];
  selectedDesktopId: string;
  onSelectDesktop: (desktopId: string) => void;
  onSwitchToDesktopMode: () => void;
  onSignOut: () => void;
}

interface SourceCropRect {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

function computeReticleSourceCrop(
  video: HTMLVideoElement,
  reticle: HTMLElement | null,
): SourceCropRect {
  const vw = video.videoWidth || 640;
  const vh = video.videoHeight || 480;

  if (!reticle) {
    const side = Math.round(Math.min(vw, vh) * 0.72);
    return {
      sx: Math.round((vw - side) / 2),
      sy: Math.round((vh - side) / 2),
      sw: side,
      sh: side,
    };
  }

  const videoRect = video.getBoundingClientRect();
  const retRect = reticle.getBoundingClientRect();

  if (videoRect.width <= 0 || videoRect.height <= 0 || retRect.width <= 0 || retRect.height <= 0) {
    const side = Math.round(Math.min(vw, vh) * 0.72);
    return {
      sx: Math.round((vw - side) / 2),
      sy: Math.round((vh - side) / 2),
      sw: side,
      sh: side,
    };
  }

  // Exact mapping for `object-cover` video scaling -> intrinsic video coordinates
  const scale = Math.max(videoRect.width / vw, videoRect.height / vh);
  const renderedW = vw * scale;
  const renderedH = vh * scale;
  const offsetX = (videoRect.width - renderedW) / 2;
  const offsetY = (videoRect.height - renderedH) / 2;

  // Include a subtle 1.24x margin around the reticle brackets so full items fit cleanly
  const expand = 1.24;
  const retCenterX = retRect.left - videoRect.left + retRect.width / 2;
  const retCenterY = retRect.top - videoRect.top + retRect.height / 2;
  const boxW = retRect.width * expand;
  const boxH = retRect.height * expand;

  const rawSx = (retCenterX - boxW / 2 - offsetX) / scale;
  const rawSy = (retCenterY - boxH / 2 - offsetY) / scale;
  const rawSw = boxW / scale;
  const rawSh = boxH / scale;

  const sx = Math.max(0, Math.min(vw - 32, Math.round(rawSx)));
  const sy = Math.max(0, Math.min(vh - 32, Math.round(rawSy)));
  const sw = Math.max(32, Math.min(vw - sx, Math.round(rawSw)));
  const sh = Math.max(32, Math.min(vh - sy, Math.round(rawSh)));

  return { sx, sy, sw, sh };
}

export const MobileScannerView: React.FC<MobileScannerViewProps> = ({
  user,
  deviceId,
  deviceName,
  socketClient,
  wsConnected,
  availableDesktops,
  selectedDesktopId,
  onSelectDesktop,
  onSwitchToDesktopMode,
  onSignOut,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const reticleRef = useRef<HTMLButtonElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const thumbCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lumaCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const prevLumaRef = useRef<Uint8Array | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const identifyAbortRef = useRef<AbortController | null>(null);
  const scanGenerationRef = useRef(0);
  const settleTimerRef = useRef<number | null>(null);

  const [cameraState, setCameraState] = useState<'initializing' | 'active' | 'denied' | 'unavailable'>('initializing');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [uploadedPreviewUrl, setUploadedPreviewUrl] = useState<string | null>(null);

  const [activeObject, setActiveObject] = useState<ActiveObject | null>(null);
  const activeObjectRef = useRef<ActiveObject | null>(null);
  const [scanningStatus, setScanningStatus] = useState<'idle' | 'identifying' | 'locked' | 'unclear' | 'error'>('idle');
  const [scanError, setScanError] = useState<string | null>(null);
  const isIdentifyingRef = useRef(false);

  const [sensitivity, setSensitivity] = useState<ShakeSensitivity>('standard');
  const [motionTelemetry, setMotionTelemetry] = useState<MotionTelemetry>({
    supported: false,
    permissionState: 'unknown',
    currentMagnitude: 0,
    peakMagnitude: 0,
    oscillationCount: 0,
    cooldownRemainingMs: 0,
    isActiveMonitoring: false,
  });

  const [transferPhase, setTransferPhase] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [transferFeedback, setTransferFeedback] = useState<string | null>(null);
  const [showFlash, setShowFlash] = useState(false);
  const [trailObject, setTrailObject] = useState<{ name: string; color: string } | null>(null);
  const [isOnlineNetwork, setIsOnlineNetwork] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  const [desktopSheetOpen, setDesktopSheetOpen] = useState(false);
  const [settingsSheetOpen, setSettingsSheetOpen] = useState(false);

  const isTransferringRef = useRef(false);
  const motionEngineRef = useRef<MotionDetectionEngine | null>(null);

  useEffect(() => {
    activeObjectRef.current = activeObject;
  }, [activeObject]);

  useEffect(() => {
    const onOnline = () => {
      setIsOnlineNetwork(true);
      setScanError(null);
    };
    const onOffline = () => setIsOnlineNetwork(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const onlineDesktops = useMemo(
    () => availableDesktops.filter((d) => d.role === 'desktop' && d.online),
    [availableDesktops],
  );

  const targetDesktop = useMemo(() => {
    const preferredOnline = onlineDesktops.find((d) => d.deviceId === selectedDesktopId);
    if (preferredOnline) return preferredOnline;
    if (onlineDesktops.length > 0) return onlineDesktops[0];
    return availableDesktops.find((d) => d.deviceId === selectedDesktopId && d.role === 'desktop') || null;
  }, [availableDesktops, onlineDesktops, selectedDesktopId]);

  const targetDesktopRef = useRef<DeviceNode | null>(targetDesktop);
  useEffect(() => {
    targetDesktopRef.current = targetDesktop;
  }, [targetDesktop]);

  const startCamera = useCallback(async () => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraState('unavailable');
      setCameraError('Camera streaming is unavailable in this browser. Capture a photo instead.');
      return;
    }

    setCameraState('initializing');
    setCameraError(null);
    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      // Enable continuous macro/object autofocus where supported on mobile cameras
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack && typeof videoTrack.applyConstraints === 'function') {
        try {
          await videoTrack.applyConstraints({
            advanced: [{ focusMode: 'continuous' } as unknown as MediaTrackConstraintSet],
          });
        } catch {
          // Ignore browsers/devices without focusMode constraint
        }
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      setUploadedPreviewUrl(null);
      prevLumaRef.current = null;
      setCameraState('active');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (
        msg.toLowerCase().includes('denied') ||
        msg.toLowerCase().includes('permission') ||
        (err as DOMException)?.name === 'NotAllowedError'
      ) {
        setCameraState('denied');
        setCameraError('Camera access was denied. Grant permission or capture an object photo below.');
      } else {
        setCameraState('unavailable');
        setCameraError('No rear camera detected. Capture or upload an object photo to test.');
      }
    }
  }, []);

  useEffect(() => {
    void startCamera();
    return () => {
      if (settleTimerRef.current) window.clearTimeout(settleTimerRef.current);
      identifyAbortRef.current?.abort();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, [startCamera]);

  const identifyDataUrl = useCallback(
    async (fullDataUrl: string, thumbDataUrl: string, force = false) => {
      if (isTransferringRef.current) return;
      if (isIdentifyingRef.current) {
        if (!force) return;
        // Manual tap supersedes any slower in-flight auto-scan
        identifyAbortRef.current?.abort();
      }

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setScanningStatus('error');
        setScanError('Internet connection lost.');
        return;
      }

      const generation = ++scanGenerationRef.current;
      const controller = new AbortController();
      identifyAbortRef.current = controller;
      isIdentifyingRef.current = true;

      setScanningStatus('identifying');
      setScanError(null);

      try {
        const res = await authorizedPostJson<{
          ok: boolean;
          detected?: boolean;
          message?: string;
          object?: {
            name: string;
            category: string;
            brand: string;
            confidence: number;
            summary: string;
            dominantColor: string;
            attributes: string[];
          };
        }>({
          url: '/api/identify',
          user,
          timeoutMs: 15_000,
          retries: 1,
          signal: controller.signal,
          body: {
            imageBase64: fullDataUrl,
            mimeType: 'image/jpeg',
          },
        });

        if (res.aborted || generation !== scanGenerationRef.current) return;

        if (!res.ok || !res.data) {
          setScanningStatus('error');
          setScanError(res.message || 'Could not analyze camera view.');
          return;
        }

        if (!res.data.detected || !res.data.object) {
          setScanningStatus('unclear');
          setActiveObject(null);
          return;
        }

        const newObj: ActiveObject = {
          revisionId: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          name: res.data.object.name,
          category: res.data.object.category,
          brand: res.data.object.brand,
          confidence: res.data.object.confidence,
          summary: res.data.object.summary,
          dominantColor: res.data.object.dominantColor,
          attributes: res.data.object.attributes,
          snapshotDataUrl: thumbDataUrl,
          identifiedAt: Date.now(),
        };

        setActiveObject(newObj);
        setScanningStatus('locked');
        setScanError(null);
      } finally {
        if (generation === scanGenerationRef.current) {
          isIdentifyingRef.current = false;
          if (identifyAbortRef.current === controller) {
            identifyAbortRef.current = null;
          }
        }
      }
    },
    [user],
  );

  const captureAndIdentifyFrame = useCallback(
    (force = false) => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || cameraState !== 'active') return;
      if (isTransferringRef.current) return;
      if (!force && isIdentifyingRef.current) return;

      const crop = computeReticleSourceCrop(video, reticleRef.current);

      if (!lumaCanvasRef.current) lumaCanvasRef.current = document.createElement('canvas');
      const lumaCanvas = lumaCanvasRef.current;
      lumaCanvas.width = 16;
      lumaCanvas.height = 16;
      const lumaCtx = lumaCanvas.getContext('2d');
      if (lumaCtx) {
        lumaCtx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, 16, 16);
        const pixels = lumaCtx.getImageData(0, 0, 16, 16).data;
        const currLuma = new Uint8Array(256);
        let diffSum = 0;
        for (let i = 0; i < 256; i++) {
          const r = pixels[i * 4];
          const g = pixels[i * 4 + 1];
          const b = pixels[i * 4 + 2];
          const y = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
          currLuma[i] = y;
          if (prevLumaRef.current) {
            diffSum += Math.abs(y - prevLumaRef.current[i]);
          }
        }
        const avgDelta = prevLumaRef.current ? diffSum / 256 : 999;
        prevLumaRef.current = currLuma;

        // If the user is rapidly panning, defer slightly until the camera settles to avoid blurry recognition
        if (!force && avgDelta > 26 && avgDelta < 900) {
          if (settleTimerRef.current) window.clearTimeout(settleTimerRef.current);
          settleTimerRef.current = window.setTimeout(() => {
            captureAndIdentifyFrame(false);
          }, 420);
          return;
        }

        const staleMs = activeObjectRef.current ? Date.now() - activeObjectRef.current.identifiedAt : 99999;
        if (!force && avgDelta < 6.5 && staleMs < 11_000) {
          return;
        }
      }

      if (!captureCanvasRef.current) captureCanvasRef.current = document.createElement('canvas');
      const capCanvas = captureCanvasRef.current;
      const maxEdge = 576;
      const capScale = Math.min(1, maxEdge / Math.max(crop.sw, crop.sh));
      const targetW = Math.max(128, Math.round(crop.sw * capScale));
      const targetH = Math.max(128, Math.round(crop.sh * capScale));
      capCanvas.width = targetW;
      capCanvas.height = targetH;
      const capCtx = capCanvas.getContext('2d');
      if (!capCtx) return;
      capCtx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, targetW, targetH);
      const fullDataUrl = capCanvas.toDataURL('image/jpeg', 0.82);

      if (!thumbCanvasRef.current) thumbCanvasRef.current = document.createElement('canvas');
      const thumbCanvas = thumbCanvasRef.current;
      const thumbEdge = 280;
      const thumbScale = Math.min(1, thumbEdge / Math.max(crop.sw, crop.sh));
      const thumbW = Math.max(80, Math.round(crop.sw * thumbScale));
      const thumbH = Math.max(80, Math.round(crop.sh * thumbScale));
      thumbCanvas.width = thumbW;
      thumbCanvas.height = thumbH;
      const thumbCtx = thumbCanvas.getContext('2d');
      let thumbDataUrl = '';
      if (thumbCtx) {
        thumbCtx.drawImage(video, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, thumbW, thumbH);
        thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.72);
      }

      void identifyDataUrl(fullDataUrl, thumbDataUrl, force);
    },
    [cameraState, identifyDataUrl],
  );

  useEffect(() => {
    if (cameraState !== 'active') return;
    const initialTimer = window.setTimeout(() => {
      captureAndIdentifyFrame(true);
    }, 600);
    const interval = window.setInterval(() => {
      captureAndIdentifyFrame(false);
    }, 2400);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [cameraState, captureAndIdentifyFrame]);

  const handleFileCapture = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;

      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const maxEdge = 640;
          const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
          const targetW = Math.max(64, Math.round(img.width * scale));
          const targetH = Math.max(64, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) return;
          ctx.drawImage(img, 0, 0, targetW, targetH);
          const fullUrl = canvas.toDataURL('image/jpeg', 0.82);

          const tScale = Math.min(1, 280 / Math.max(img.width, img.height));
          const tW = Math.max(64, Math.round(img.width * tScale));
          const tH = Math.max(64, Math.round(img.height * tScale));
          const tCanvas = document.createElement('canvas');
          tCanvas.width = tW;
          tCanvas.height = tH;
          const tCtx = tCanvas.getContext('2d');
          let thumbUrl = '';
          if (tCtx) {
            tCtx.drawImage(img, 0, 0, tW, tH);
            thumbUrl = tCanvas.toDataURL('image/jpeg', 0.72);
          }

          setUploadedPreviewUrl(fullUrl);
          setSettingsSheetOpen(false);
          void identifyDataUrl(fullUrl, thumbUrl, true);
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        setScanningStatus('error');
        setScanError('Could not read selected photo. Please try JPEG or PNG.');
      };
      img.src = objectUrl;
    },
    [identifyDataUrl],
  );

  const executeShakeTransfer = useCallback(async () => {
    if (isTransferringRef.current) return;

    const currentObj = activeObjectRef.current;
    const desktop = targetDesktopRef.current;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setTransferPhase('error');
      setTransferFeedback('Offline — reconnect to the internet to transfer.');
      return;
    }

    if (!currentObj) {
      setTransferPhase('error');
      setTransferFeedback('No active object locked yet. Center an item in the reticle.');
      return;
    }

    if (!desktop || !desktop.online) {
      setTransferPhase('error');
      setTransferFeedback('Receiving desktop unavailable. Open SWYFT on your computer.');
      return;
    }

    isTransferringRef.current = true;
    setTransferPhase('sending');
    setTransferFeedback(`Sending ${currentObj.name} to ${desktop.name}...`);

    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([35, 25, 70]);
    }
    setShowFlash(true);
    setTrailObject({ name: currentObj.name, color: currentObj.dominantColor || '#EA580C' });
    window.setTimeout(() => setShowFlash(false), 450);

    try {
      const idempotencyKey = `shake_${deviceId}_${currentObj.revisionId}`;

      const authRes = await authorizedPostJson<{
        ok: boolean;
        transferId?: string;
        transferToken?: string;
        message?: string;
      }>({
        url: '/api/transfers/authorize',
        user,
        timeoutMs: 10_000,
        retries: 1,
        body: {
          sourceDeviceId: deviceId,
          targetDeviceId: desktop.deviceId,
          idempotencyKey,
        },
      });

      if (!authRes.ok || !authRes.data?.transferToken) {
        setTransferPhase('error');
        setTransferFeedback(authRes.message || 'Transfer authorization failed.');
        setTrailObject(null);
        return;
      }

      const dispatchRes = await socketClient.dispatchTransfer({
        transferToken: authRes.data.transferToken,
        objectPayload: {
          objectName: currentObj.name,
          category: currentObj.category,
          brand: currentObj.brand,
          summary: currentObj.summary,
          dominantColor: currentObj.dominantColor,
          attributes: currentObj.attributes,
          sourceDeviceName: deviceName,
          targetDeviceName: desktop.name,
          thumbnailDataUrl: currentObj.snapshotDataUrl,
        },
      });

      if (!dispatchRes.ok) {
        setTransferPhase('error');
        setTransferFeedback(dispatchRes.error || 'Could not deliver object to desktop.');
        setTrailObject(null);
        return;
      }

      setTransferPhase('sent');
      setTransferFeedback(`Transferred to ${desktop.name}`);
    } catch {
      setTransferPhase('error');
      setTransferFeedback('Transfer interrupted. Check your connection and shake again.');
      setTrailObject(null);
    } finally {
      window.setTimeout(() => {
        isTransferringRef.current = false;
        setTrailObject(null);
      }, 1100);
      window.setTimeout(() => {
        setTransferPhase((prev) => (prev === 'sent' || prev === 'error' ? 'idle' : prev));
      }, 4200);
    }
  }, [deviceId, deviceName, socketClient, user]);

  const executeShakeTransferRef = useRef(executeShakeTransfer);
  useEffect(() => {
    executeShakeTransferRef.current = executeShakeTransfer;
  }, [executeShakeTransfer]);

  useEffect(() => {
    const engine = new MotionDetectionEngine(
      {
        onShakeDetected: () => {
          void executeShakeTransferRef.current();
        },
        onTelemetry: (t) => {
          setMotionTelemetry(t);
        },
      },
      sensitivity,
    );
    motionEngineRef.current = engine;
    const perm = engine.evaluateSupport();
    if (perm === 'granted') {
      engine.start();
    } else {
      setMotionTelemetry(engine.getTelemetry());
    }

    return () => {
      engine.stop();
      motionEngineRef.current = null;
    };
  }, []);

  useEffect(() => {
    motionEngineRef.current?.setSensitivity(sensitivity);
  }, [sensitivity]);

  const handleRequestMotionPermission = async () => {
    const engine = motionEngineRef.current;
    if (!engine) return;
    const result = await engine.requestPermission();
    if (result === 'granted') {
      engine.start();
    }
  };

  const motionProgressPct = Math.min(100, Math.round((motionTelemetry.currentMagnitude / 18) * 100));
  const activeAccent = activeObject?.dominantColor || '#EA580C';

  return (
    <div className="relative h-[100dvh] w-full bg-[#090B10] text-white overflow-hidden select-none flex flex-col">
      {/* Ambient chromatic backdrop when camera isn't live yet */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="animate-ambient-a absolute -top-24 -left-24 w-80 h-80 rounded-full blur-3xl opacity-35 transition-colors duration-700"
          style={{ backgroundColor: activeAccent }}
        />
        <div className="animate-ambient-b absolute bottom-10 -right-24 w-96 h-96 rounded-full bg-indigo-600/25 blur-3xl" />
      </div>

      {/* Live Camera Feed or Fallback Preview */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        className={`absolute inset-0 w-full h-full object-cover ${
          cameraState === 'active' && !uploadedPreviewUrl ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />
      {uploadedPreviewUrl && (
        <img
          src={uploadedPreviewUrl}
          alt="Captured object"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
      )}

      {/* Measured contrast scrims */}
      <div className="pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b from-black/80 via-black/40 to-transparent" />
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-80 bg-gradient-to-t from-black/95 via-black/60 to-transparent" />

      {/* Optical chromatic flash on shake transfer */}
      {showFlash && (
        <div
          className="pointer-events-none absolute inset-0 z-40 animate-optical-flash"
          style={{
            background: `radial-gradient(circle at center, rgba(255,255,255,0.85), ${activeAccent}88)`,
          }}
        />
      )}

      {/* Compact Top Bar with safe-area padding */}
      <header className="relative z-20 flex items-center justify-between gap-2 sm:gap-4 px-3.5 sm:px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <span className="font-display text-lg font-bold tracking-tight bg-gradient-to-r from-white via-orange-200 to-amber-300 bg-clip-text text-transparent whitespace-nowrap shrink-0">
            SWYFT
          </span>
          <span
            className={`text-xs font-medium truncate ${
              wsConnected ? 'text-emerald-300' : 'text-amber-300'
            }`}
          >
            {wsConnected ? 'Synced' : 'Reconnecting'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {uploadedPreviewUrl && cameraState === 'active' && (
            <button
              type="button"
              onClick={() => {
                setUploadedPreviewUrl(null);
                captureAndIdentifyFrame(true);
              }}
              className="min-h-[44px] px-2.5 rounded-xl bg-black/50 backdrop-blur-md border border-white/15 text-xs font-medium text-white/90 hover:bg-black/70 transition-colors whitespace-nowrap cursor-pointer"
            >
              Live view
            </button>
          )}
          <button
            type="button"
            onClick={() => setSettingsSheetOpen(true)}
            aria-label="Motion settings and device mode"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-black/50 backdrop-blur-md border border-white/15 text-white/90 hover:bg-black/70 transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onSwitchToDesktopMode}
            className="min-h-[44px] px-2.5 sm:px-3 rounded-xl bg-black/50 backdrop-blur-md border border-white/15 text-xs font-medium text-white/90 hover:bg-black/70 transition-colors whitespace-nowrap cursor-pointer"
          >
            Desktop view
          </button>
        </div>
      </header>

      {/* Center Animated Reticle & Camera Fallback States */}
      <div className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-center px-4 sm:px-6 py-2">
        {cameraState === 'active' ? (
          <motion.button
            ref={reticleRef}
            type="button"
            animate={activeObject ? { scale: [1, 1.02, 1] } : { scale: 1 }}
            transition={{ duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
            onClick={() => {
              if (uploadedPreviewUrl) {
                setUploadedPreviewUrl(null);
              }
              captureAndIdentifyFrame(true);
            }}
            aria-label="Tap to capture and identify centered object"
            className="relative w-[min(60vw,32dvh,256px)] h-[min(60vw,32dvh,256px)] min-w-[152px] min-h-[152px] flex items-center justify-center focus-visible:outline-none group cursor-pointer overflow-hidden rounded-3xl"
          >
            {/* Dynamic corner viewfinders */}
            <span
              className="absolute top-0 left-0 w-8 h-8 border-t-2 border-l-2 rounded-tl-2xl transition-colors duration-300"
              style={{ borderColor: activeObject ? activeAccent : 'rgba(255,255,255,0.75)' }}
            />
            <span
              className="absolute top-0 right-0 w-8 h-8 border-t-2 border-r-2 rounded-tr-2xl transition-colors duration-300"
              style={{ borderColor: activeObject ? activeAccent : 'rgba(255,255,255,0.75)' }}
            />
            <span
              className="absolute bottom-0 left-0 w-8 h-8 border-b-2 border-l-2 rounded-bl-2xl transition-colors duration-300"
              style={{ borderColor: activeObject ? activeAccent : 'rgba(255,255,255,0.75)' }}
            />
            <span
              className="absolute bottom-0 right-0 w-8 h-8 border-b-2 border-r-2 rounded-br-2xl transition-colors duration-300"
              style={{ borderColor: activeObject ? activeAccent : 'rgba(255,255,255,0.75)' }}
            />

            {/* Animated optical sweep line while scanning */}
            {(!activeObject || scanningStatus === 'identifying') && (
              <div
                className="animate-scan-sweep pointer-events-none absolute inset-x-4 h-0.5 rounded-full"
                style={{
                  background: 'linear-gradient(90deg, transparent, #FB923C, #60A5FA, transparent)',
                }}
              />
            )}

            <div className="text-center px-3">
              {scanningStatus === 'identifying' && !activeObject && (
                <span className="text-xs font-medium text-white bg-black/60 backdrop-blur-md px-3.5 py-1.5 rounded-lg border border-white/15">
                  Identifying exact item...
                </span>
              )}
              {scanningStatus === 'unclear' && !activeObject && (
                <span className="text-xs text-white/90 bg-black/60 backdrop-blur-md px-3.5 py-1.5 rounded-lg border border-white/10">
                  Center item inside brackets
                </span>
              )}
            </div>
          </motion.button>
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            className="max-w-xs w-full bg-slate-950/80 backdrop-blur-xl border border-white/15 rounded-3xl p-5 text-center space-y-4 shadow-2xl"
          >
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#EA580C] to-indigo-600 mx-auto flex items-center justify-center text-white shadow-lg">
              <Camera className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <p className="font-display text-base font-semibold text-white">
                {cameraState === 'initializing' ? 'Starting camera...' : 'Camera unavailable'}
              </p>
              {cameraError && <p className="text-xs text-white/75 leading-relaxed">{cameraError}</p>}
            </div>

            {cameraState !== 'initializing' && (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] w-full rounded-xl bg-gradient-to-r from-[#EA580C] to-rose-600 text-white text-xs font-semibold flex items-center justify-center gap-2 shadow-lg cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  Capture or upload object
                </button>
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="min-h-[44px] w-full rounded-xl bg-white/10 text-white text-xs font-medium flex items-center justify-center gap-2 hover:bg-white/15 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Retry camera
                </button>
              </div>
            )}
          </motion.div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFileCapture}
          className="hidden"
        />

        {/* Motion trail flying card on shake */}
        <AnimatePresence>
          {trailObject && (
            <motion.div
              initial={{ opacity: 0.98, y: 40, scale: 1 }}
              animate={{ opacity: 0, y: -240, scale: 0.68 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
              className="pointer-events-none absolute z-30 px-5 py-3 rounded-2xl text-white font-display font-semibold text-sm shadow-2xl border border-white/25"
              style={{
                background: `linear-gradient(135deg, ${trailObject.color}, #EA580C)`,
              }}
            >
              {trailObject.name} →
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Bottom Ergonomic Thumb Zone with safe-area bottom inset */}
      <div className="relative z-20 px-3 sm:px-4 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-2 sm:space-y-2.5 max-w-lg w-full mx-auto">
        {(!isOnlineNetwork || scanError || transferPhase === 'error' || transferPhase === 'sent') && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className={`px-3.5 py-2.5 rounded-xl backdrop-blur-md border text-xs font-medium flex items-center justify-between gap-2.5 ${
              !isOnlineNetwork || transferPhase === 'error' || scanError
                ? 'bg-red-950/85 border-red-400/35 text-red-100'
                : 'bg-emerald-950/90 border-emerald-400/40 text-emerald-100'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {!isOnlineNetwork ? (
                <WifiOff className="w-4 h-4 shrink-0" />
              ) : transferPhase === 'sent' ? (
                <Check className="w-4 h-4 shrink-0 text-emerald-300" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span className="truncate">
                {!isOnlineNetwork
                  ? 'Offline — waiting for network connection'
                  : transferFeedback || scanError}
              </span>
            </div>
            {scanError && isOnlineNetwork && cameraState === 'active' && (
              <button
                type="button"
                onClick={() => captureAndIdentifyFrame(true)}
                className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 text-white text-[11px] font-semibold shrink-0 cursor-pointer"
              >
                Retry
              </button>
            )}
          </motion.div>
        )}

        {/* Active Object Card with dynamic object color accent */}
        <motion.div
          layout
          className="bg-slate-950/80 backdrop-blur-xl border rounded-2xl p-4 space-y-3 transition-colors duration-500"
          style={{
            borderColor: activeObject ? `${activeAccent}66` : 'rgba(255,255,255,0.16)',
          }}
        >
          {activeObject ? (
            <motion.div
              key={activeObject.revisionId}
              initial={{ opacity: 0.75, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="flex items-start justify-between gap-3"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 text-xs text-white/75">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: activeObject.dominantColor }}
                  />
                  <span className="font-medium">{activeObject.category}</span>
                  {activeObject.brand && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{activeObject.brand}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{scanningStatus === 'identifying' ? 'Refining' : 'Active'}</span>
                </div>
                <h2 className="font-display text-lg font-semibold text-white truncate">
                  {activeObject.name}
                </h2>
                <p className="text-xs text-white/75 line-clamp-2 leading-relaxed">
                  {activeObject.summary}
                </p>
              </div>
              <div className="flex flex-col items-end gap-1.5 shrink-0">
                {activeObject.snapshotDataUrl && (
                  <img
                    src={activeObject.snapshotDataUrl}
                    alt={activeObject.name}
                    referrerPolicy="no-referrer"
                    className="w-14 h-14 rounded-xl object-cover border-2 shrink-0"
                    style={{ borderColor: `${activeAccent}88` }}
                  />
                )}
                {cameraState === 'active' && (
                  <button
                    type="button"
                    onClick={() => captureAndIdentifyFrame(true)}
                    className="text-[11px] font-medium text-orange-300 hover:text-orange-200 cursor-pointer"
                  >
                    Re-scan
                  </button>
                )}
              </div>
            </motion.div>
          ) : (
            <div className="flex items-center justify-between gap-3 py-1">
              <div>
                <p className="font-display text-sm font-semibold text-white">
                  {scanningStatus === 'identifying'
                    ? 'Identifying object in reticle...'
                    : 'Point reticle at an object'}
                </p>
                <p className="text-xs text-white/65 mt-0.5">
                  Tap the center brackets to lock, then shake phone to send.
                </p>
              </div>
              {cameraState === 'active' && (
                <button
                  type="button"
                  onClick={() => captureAndIdentifyFrame(true)}
                  className="min-h-[44px] px-3.5 rounded-xl bg-gradient-to-r from-[#EA580C] to-rose-600 text-xs font-semibold text-white shrink-0 cursor-pointer"
                >
                  Scan
                </button>
              )}
            </div>
          )}

          {/* Receiving Desktop Selector */}
          <button
            type="button"
            onClick={() => setDesktopSheetOpen(true)}
            className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 transition-colors flex items-center justify-between gap-3 text-left cursor-pointer"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Monitor className="w-4 h-4 text-sky-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-medium text-white truncate">
                  {targetDesktop ? targetDesktop.name : 'No receiving computer connected'}
                </p>
                <p className="text-[11px] text-white/65">
                  {targetDesktop?.online
                    ? 'Connected · Ready to receive'
                    : 'Open SWYFT on your desktop with this account'}
                </p>
              </div>
            </div>
            <ChevronDown className="w-4 h-4 text-white/60 shrink-0" />
          </button>

          {/* Motion Sensor Readiness / Permission / Accessibility Fallback */}
          {motionTelemetry.permissionState === 'prompt_required' ? (
            <button
              type="button"
              onClick={() => void handleRequestMotionPermission()}
              className="w-full min-h-[48px] rounded-xl bg-gradient-to-r from-[#EA580C] via-rose-600 to-indigo-600 text-white text-sm font-semibold flex items-center justify-center gap-2 shadow-lg cursor-pointer"
            >
              <Activity className="w-4 h-4" />
              Enable Shake Sensor
            </button>
          ) : motionTelemetry.permissionState === 'denied' || motionTelemetry.permissionState === 'unsupported' ? (
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2 text-[11px] text-amber-200 min-w-0">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {motionTelemetry.permissionState === 'denied'
                    ? 'Motion sensor blocked in browser settings'
                    : 'Motion accelerometer unavailable on this device'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void executeShakeTransfer()}
                disabled={!activeObject || !targetDesktop?.online}
                className="min-h-[44px] px-3.5 rounded-xl bg-gradient-to-r from-[#EA580C] to-rose-600 text-white text-xs font-semibold shrink-0 disabled:opacity-40 cursor-pointer"
              >
                Fallback shake
              </button>
            </div>
          ) : (
            <div className="pt-1 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-white/80">
                <span>
                  {transferPhase === 'sending'
                    ? 'Transferring...'
                    : activeObject && targetDesktop?.online
                      ? `Shake phone to send to ${targetDesktop.name}`
                      : !targetDesktop?.online
                        ? 'Waiting for desktop connection'
                        : 'Aim at an item to arm shake'}
                </span>
                <span className="font-mono text-white/65">
                  {motionTelemetry.currentMagnitude.toFixed(1)} m/s²
                </span>
              </div>
              <div className="h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-400 via-amber-400 to-[#EA580C] transition-all duration-100 rounded-full"
                  style={{ width: `${Math.max(4, motionProgressPct)}%` }}
                />
              </div>
            </div>
          )}
        </motion.div>
      </div>

      {/* Desktop Device Selector Bottom Sheet */}
      <AnimatePresence>
        {desktopSheetOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end"
            onClick={() => setDesktopSheetOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 320, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg mx-auto max-h-[85dvh] overflow-y-auto bg-[#13161D] border-t border-white/15 rounded-t-3xl p-4 sm:p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-4"
            >
              <div className="w-10 h-1 bg-white/25 rounded-full mx-auto" />
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-base font-semibold text-white">Receiving Computers</h3>
                  <p className="text-xs text-white/60">Signed in as {user.email}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setDesktopSheetOpen(false)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-white/70 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-2 max-h-64 overflow-y-auto">
                {availableDesktops.filter((d) => d.role === 'desktop').length === 0 ? (
                  <div className="p-4 rounded-xl bg-white/5 border border-white/10 text-xs text-white/75 leading-relaxed">
                    No desktop computers found on this account yet. Open SWYFT on your computer and sign in with{' '}
                    <span className="text-white font-medium">{user.email}</span>.
                  </div>
                ) : (
                  availableDesktops
                    .filter((d) => d.role === 'desktop')
                    .map((d) => {
                      const isSelected = targetDesktop?.deviceId === d.deviceId;
                      return (
                        <button
                          key={d.deviceId}
                          type="button"
                          onClick={() => {
                            onSelectDesktop(d.deviceId);
                            setDesktopSheetOpen(false);
                          }}
                          className={`w-full min-h-[56px] px-4 py-3 rounded-xl border flex items-center justify-between gap-3 text-left cursor-pointer ${
                            isSelected
                              ? 'bg-[#EA580C]/20 border-[#EA580C]/70'
                              : 'bg-white/5 border-white/10 hover:bg-white/10'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-white truncate">{d.name}</p>
                            <p className="text-xs text-white/60">
                              {d.platform} · {d.online ? 'Connected' : 'Offline'}
                            </p>
                          </div>
                          {isSelected && <Check className="w-4 h-4 text-[#EA580C] shrink-0" />}
                        </button>
                      );
                    })
                )}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Motion Sensitivity & Session Sheet */}
      <AnimatePresence>
        {settingsSheetOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end"
            onClick={() => setSettingsSheetOpen(false)}
          >
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 320, damping: 32 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg mx-auto max-h-[85dvh] overflow-y-auto bg-[#13161D] border-t border-white/15 rounded-t-3xl p-4 sm:p-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-5"
            >
              <div className="w-10 h-1 bg-white/25 rounded-full mx-auto" />
              <div className="flex items-center justify-between">
                <h3 className="font-display text-base font-semibold text-white">Shake & Camera Settings</h3>
                <button
                  type="button"
                  onClick={() => setSettingsSheetOpen(false)}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-white/70 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-white/75">Shake threshold</p>
                <div className="grid grid-cols-3 gap-2 p-1 bg-white/5 rounded-xl">
                  {(['sensitive', 'standard', 'firm'] as ShakeSensitivity[]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setSensitivity(preset)}
                      className={`min-h-[40px] rounded-lg text-xs font-medium capitalize transition-colors cursor-pointer ${
                        sensitivity === preset
                          ? 'bg-gradient-to-r from-[#EA580C] to-rose-600 text-white'
                          : 'text-white/70 hover:text-white'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <p className="text-[11px] text-white/55">
                  Requires rapid back-and-forth wrist oscillations so normal camera movement never triggers a send.
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-xs font-medium text-white/75">High-resolution still capture</p>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] w-full rounded-xl bg-white/10 hover:bg-white/15 text-xs font-medium text-white flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Camera className="w-4 h-4 text-orange-300" />
                  Snap full-resolution photo or upload item
                </button>
              </div>

              <div className="pt-2 border-t border-white/10 flex items-center justify-between">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white truncate">{deviceName}</p>
                  <p className="text-[11px] text-white/55 truncate">{user.email}</p>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="min-h-[44px] px-4 rounded-xl bg-white/10 text-xs font-medium text-white hover:bg-white/15 cursor-pointer"
                >
                  Sign out
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
