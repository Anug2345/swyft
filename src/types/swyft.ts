export type DeviceRole = 'desktop' | 'mobile';

export interface ActiveObject {
  revisionId: string;
  name: string;
  category: string;
  brand: string;
  confidence: number;
  summary: string;
  dominantColor: string;
  attributes: string[];
  snapshotDataUrl: string;
  identifiedAt: number;
}

export interface DeviceNode {
  deviceId: string;
  ownerId: string;
  name: string;
  role: DeviceRole;
  platform: string;
  online: boolean;
  lastSeenAtMs: number;
}

export interface TransferPayload {
  transferId: string;
  ownerId: string;
  objectName: string;
  category: string;
  brand: string;
  summary: string;
  dominantColor: string;
  attributes: string[];
  sourceDeviceId: string;
  sourceDeviceName: string;
  targetDeviceId: string;
  targetDeviceName: string;
  thumbnailDataUrl: string;
  status: 'arrived' | 'archived';
  createdAtMs: number;
}

export interface MotionTelemetry {
  supported: boolean;
  permissionState: 'unknown' | 'prompt_required' | 'granted' | 'denied' | 'unsupported';
  currentMagnitude: number;
  peakMagnitude: number;
  oscillationCount: number;
  cooldownRemainingMs: number;
  isActiveMonitoring: boolean;
}

export type ShakeSensitivity = 'sensitive' | 'standard' | 'firm';
