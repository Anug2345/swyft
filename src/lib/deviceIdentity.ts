import type { DeviceRole } from '../types/swyft';

const DEVICE_ID_KEY = 'swyft_device_id_v1';
const DEVICE_NAME_KEY = 'swyft_device_name_v1';
const PREFERRED_TARGET_KEY = 'swyft_preferred_desktop_v1';

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing && /^[a-zA-Z0-9_\-]{6,64}$/.test(existing)) {
      return existing;
    }
    const generated = `dev_${crypto.randomUUID().replace(/-/g, '').slice(0, 18)}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `dev_${Math.random().toString(36).slice(2, 14)}`;
  }
}

export function detectDefaultDeviceRole(): DeviceRole {
  if (typeof window === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  const isMobileUa = /Android|webOS|iPhone|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
  const isSmallTouch = window.innerWidth <= 768 && ('ontouchstart' in window || navigator.maxTouchPoints > 0);
  return isMobileUa || isSmallTouch ? 'mobile' : 'desktop';
}

export function detectPlatformLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone · iOS';
  if (/iPad/i.test(ua)) return 'iPad · iPadOS';
  if (/Android/i.test(ua)) return 'Android';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'macOS';
  if (/Windows/i.test(ua)) return 'Windows';
  if (/Linux/i.test(ua)) return 'Linux';
  return 'Web Browser';
}

export function getDefaultDeviceName(role: DeviceRole): string {
  try {
    const saved = localStorage.getItem(DEVICE_NAME_KEY);
    if (saved && saved.trim().length > 0) {
      return saved.trim().slice(0, 80);
    }
  } catch {
    // ignore storage errors
  }

  const platform = detectPlatformLabel();
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  let browser = 'Browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';

  if (role === 'mobile') {
    return `${platform} (${browser})`.slice(0, 80);
  }
  return `${platform} Desktop (${browser})`.slice(0, 80);
}

export function saveDeviceName(name: string): string {
  const clean = name.trim().slice(0, 80) || 'SWYFT Device';
  try {
    localStorage.setItem(DEVICE_NAME_KEY, clean);
  } catch {
    // ignore
  }
  return clean;
}

export function getPreferredDesktopId(): string {
  try {
    return localStorage.getItem(PREFERRED_TARGET_KEY) || '';
  } catch {
    return '';
  }
}

export function savePreferredDesktopId(deviceId: string): void {
  try {
    if (deviceId) {
      localStorage.setItem(PREFERRED_TARGET_KEY, deviceId);
    } else {
      localStorage.removeItem(PREFERRED_TARGET_KEY);
    }
  } catch {
    // ignore
  }
}
