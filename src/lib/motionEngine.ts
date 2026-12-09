import type { MotionTelemetry, ShakeSensitivity } from '../types/swyft';

interface SensitivityProfile {
  peakThreshold: number; // m/s^2 linear acceleration required per impulse
  minOscillations: number; // minimum direction reversals within window
  windowMs: number; // burst window for deliberate oscillations
  minCumulativeMagnitude: number; // guards against brief accidental taps
  cooldownMs: number; // minimum time between transfer triggers
  maxPanOrientationRate: number; // deg/s guard if gentle tilt without linear burst
}

const PROFILES: Record<ShakeSensitivity, SensitivityProfile> = {
  sensitive: {
    peakThreshold: 11.5,
    minOscillations: 3,
    windowMs: 750,
    minCumulativeMagnitude: 36,
    cooldownMs: 2200,
    maxPanOrientationRate: 45,
  },
  standard: {
    peakThreshold: 15.0,
    minOscillations: 3,
    windowMs: 650,
    minCumulativeMagnitude: 48,
    cooldownMs: 2200,
    maxPanOrientationRate: 55,
  },
  firm: {
    peakThreshold: 19.5,
    minOscillations: 4,
    windowMs: 600,
    minCumulativeMagnitude: 68,
    cooldownMs: 2500,
    maxPanOrientationRate: 70,
  },
};

export interface ShakeEventPayload {
  peakMagnitude: number;
  oscillationCount: number;
  timestamp: number;
}

export interface MotionEngineCallbacks {
  onShakeDetected: (event: ShakeEventPayload) => void;
  onTelemetry?: (telemetry: MotionTelemetry) => void;
}

export class MotionDetectionEngine {
  private callbacks: MotionEngineCallbacks;
  private profile: SensitivityProfile;
  private active = false;
  private permissionState: MotionTelemetry['permissionState'] = 'unknown';
  private supported = false;
  private hasReceivedSensorSample = false;

  // High-pass gravity isolation state (when linear `acceleration` is unavailable)
  private gravity = { x: 0, y: 0, z: 0 };
  private gravityInitialized = false;

  // Oscillation burst tracking
  private lastAxisSign = 0;
  private lastImpulseAt = 0;
  private impulses: Array<{ t: number; mag: number; sign: number }> = [];
  private lastTriggerAt = 0;
  private currentMagnitude = 0;
  private peakMagnitude = 0;
  private lastTelemetryEmit = 0;

  // Orientation context for distinguishing smooth camera pans from sharp shakes
  private lastOrientation = { beta: 0, gamma: 0, t: 0 };
  private orientationAngularVelocity = 0;
  private sensorProbeTimer: number | null = null;

  constructor(callbacks: MotionEngineCallbacks, sensitivity: ShakeSensitivity = 'standard') {
    this.callbacks = callbacks;
    this.profile = PROFILES[sensitivity];
    this.evaluateSupport();
  }

  public setSensitivity(sensitivity: ShakeSensitivity) {
    this.profile = PROFILES[sensitivity];
  }

  public evaluateSupport(): MotionTelemetry['permissionState'] {
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      this.supported = false;
      this.permissionState = 'unsupported';
      return this.permissionState;
    }
    this.supported = true;
    const DME = window.DeviceMotionEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    if (typeof DME.requestPermission === 'function') {
      if (this.permissionState === 'unknown') {
        this.permissionState = 'prompt_required';
      }
    } else {
      this.permissionState = 'granted';
    }
    return this.permissionState;
  }

  public async requestPermission(): Promise<MotionTelemetry['permissionState']> {
    if (!this.supported) {
      this.permissionState = 'unsupported';
      this.emitTelemetry(true);
      return this.permissionState;
    }

    const DME = window.DeviceMotionEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };
    const DOE = window.DeviceOrientationEvent as unknown as {
      requestPermission?: () => Promise<'granted' | 'denied'>;
    };

    try {
      if (typeof DME?.requestPermission === 'function') {
        const motionRes = await DME.requestPermission();
        if (motionRes !== 'granted') {
          this.permissionState = 'denied';
          this.emitTelemetry(true);
          return this.permissionState;
        }
      }
      if (typeof DOE?.requestPermission === 'function') {
        try {
          await DOE.requestPermission();
        } catch {
          // Orientation is optional context; motion is primary
        }
      }
      this.permissionState = 'granted';
      this.emitTelemetry(true);
      return this.permissionState;
    } catch {
      this.permissionState = 'denied';
      this.emitTelemetry(true);
      return this.permissionState;
    }
  }

  public start(): void {
    if (this.active) return;
    if (!this.supported || this.permissionState === 'denied' || this.permissionState === 'prompt_required') {
      this.emitTelemetry(true);
      return;
    }

    this.active = true;
    this.hasReceivedSensorSample = false;
    this.gravityInitialized = false;
    this.impulses = [];
    this.peakMagnitude = 0;

    window.addEventListener('devicemotion', this.handleDeviceMotion);
    window.addEventListener('deviceorientation', this.handleDeviceOrientation);

    // Detect browsers that expose DeviceMotionEvent API but emit no hardware events (e.g. desktops)
    if (this.sensorProbeTimer) window.clearTimeout(this.sensorProbeTimer);
    this.sensorProbeTimer = window.setTimeout(() => {
      if (this.active && !this.hasReceivedSensorSample) {
        this.supported = false;
        this.permissionState = 'unsupported';
        this.emitTelemetry(true);
      }
    }, 1800);

    this.emitTelemetry(true);
  }

  public stop(): void {
    if (!this.active) return;
    this.active = false;
    window.removeEventListener('devicemotion', this.handleDeviceMotion);
    window.removeEventListener('deviceorientation', this.handleDeviceOrientation);
    if (this.sensorProbeTimer) {
      window.clearTimeout(this.sensorProbeTimer);
      this.sensorProbeTimer = null;
    }
    this.emitTelemetry(true);
  }

  public getTelemetry(): MotionTelemetry {
    const cooldownRemainingMs = Math.max(0, this.profile.cooldownMs - (Date.now() - this.lastTriggerAt));
    return {
      supported: this.supported,
      permissionState: this.permissionState,
      currentMagnitude: this.currentMagnitude,
      peakMagnitude: this.peakMagnitude,
      oscillationCount: this.impulses.length,
      cooldownRemainingMs,
      isActiveMonitoring: this.active && this.supported && this.permissionState === 'granted',
    };
  }

  private handleDeviceOrientation = (event: DeviceOrientationEvent) => {
    const now = performance.now();
    const beta = event.beta ?? 0;
    const gamma = event.gamma ?? 0;
    if (this.lastOrientation.t > 0) {
      const dt = Math.max(0.01, (now - this.lastOrientation.t) / 1000);
      const dBeta = Math.abs(beta - this.lastOrientation.beta);
      const dGamma = Math.abs(gamma - this.lastOrientation.gamma);
      this.orientationAngularVelocity = (dBeta + dGamma) / dt;
    }
    this.lastOrientation = { beta, gamma, t: now };
  };

  private handleDeviceMotion = (event: DeviceMotionEvent) => {
    const now = Date.now();
    let lx = 0;
    let ly = 0;
    let lz = 0;

    const lin = event.acceleration;
    const inc = event.accelerationIncludingGravity;

    if (lin && lin.x !== null && lin.y !== null && lin.z !== null) {
      this.hasReceivedSensorSample = true;
      lx = lin.x;
      ly = lin.y;
      lz = lin.z;
    } else if (inc && inc.x !== null && inc.y !== null && inc.z !== null) {
      this.hasReceivedSensorSample = true;
      const alpha = 0.82;
      if (!this.gravityInitialized) {
        this.gravity = { x: inc.x, y: inc.y, z: inc.z };
        this.gravityInitialized = true;
      } else {
        this.gravity.x = alpha * this.gravity.x + (1 - alpha) * inc.x;
        this.gravity.y = alpha * this.gravity.y + (1 - alpha) * inc.y;
        this.gravity.z = alpha * this.gravity.z + (1 - alpha) * inc.z;
      }
      lx = inc.x - this.gravity.x;
      ly = inc.y - this.gravity.y;
      lz = inc.z - this.gravity.z;
    } else {
      return;
    }

    const magnitude = Math.sqrt(lx * lx + ly * ly + lz * lz);
    this.currentMagnitude = magnitude;
    if (magnitude > this.peakMagnitude) {
      this.peakMagnitude = magnitude;
    } else {
      this.peakMagnitude = Math.max(magnitude, this.peakMagnitude * 0.94);
    }

    // Prune stale impulses outside the burst window
    this.impulses = this.impulses.filter((item) => now - item.t <= this.profile.windowMs);

    // Determine dominant axis direction sign to verify back-and-forth oscillation
    const absX = Math.abs(lx);
    const absY = Math.abs(ly);
    const absZ = Math.abs(lz);
    const dominantVal = absX >= absY && absX >= absZ ? lx : absY >= absZ ? ly : lz;
    const sign = dominantVal >= 0 ? 1 : -1;

    const cooldownActive = now - this.lastTriggerAt < this.profile.cooldownMs;

    if (!cooldownActive && magnitude >= this.profile.peakThreshold) {
      const timeSinceLastImpulse = now - this.lastImpulseAt;
      const isDirectionReversal = this.lastAxisSign === 0 || sign !== this.lastAxisSign;

      // Require >= 55ms between discrete reversal peaks so sensor jitter doesn't double-count
      if (timeSinceLastImpulse >= 55 && (isDirectionReversal || timeSinceLastImpulse >= 140)) {
        this.impulses.push({ t: now, mag: magnitude, sign });
        this.lastAxisSign = sign;
        this.lastImpulseAt = now;

        const cumulativeMag = this.impulses.reduce((acc, item) => acc + item.mag, 0);
        const hasSharpMotion =
          this.impulses.length >= this.profile.minOscillations &&
          cumulativeMag >= this.profile.minCumulativeMagnitude &&
          (this.orientationAngularVelocity >= this.profile.maxPanOrientationRate ||
            magnitude >= this.profile.peakThreshold * 1.15);

        if (hasSharpMotion) {
          const maxPeak = Math.max(...this.impulses.map((i) => i.mag));
          const count = this.impulses.length;
          this.lastTriggerAt = now;
          this.impulses = [];
          this.lastAxisSign = 0;
          this.callbacks.onShakeDetected({
            peakMagnitude: maxPeak,
            oscillationCount: count,
            timestamp: now,
          });
        }
      }
    }

    this.emitTelemetry(false);
  };

  private emitTelemetry(force: boolean) {
    if (!this.callbacks.onTelemetry) return;
    const now = Date.now();
    if (!force && now - this.lastTelemetryEmit < 90) return;
    this.lastTelemetryEmit = now;
    this.callbacks.onTelemetry(this.getTelemetry());
  }
}
