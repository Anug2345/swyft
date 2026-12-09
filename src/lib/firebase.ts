import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { DeviceNode, TransferPayload } from '../types/swyft';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

export async function signInWithGoogle() {
  try {
    return await signInWithPopup(auth, googleProvider);
  } catch (error) {
    const code = (error as { code?: string })?.code || '';
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      throw new Error(
        `Domain "${host}" is not authorized for Firebase Google Sign-In. Please reload the AI Studio preview URL or add "${host}" under Firebase Console -> Authentication -> Settings -> Authorized domains.`,
      );
    }
    if (code === 'auth/popup-blocked') {
      throw new Error('Sign-in popup was blocked by your browser. Allow popups for this site and tap Sign in again.');
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Sign-in window was closed before completing. Tap Sign in with Google to try again.');
    }
    throw error;
  }
}

export async function signOutAccount() {
  return signOut(auth);
}

export async function ensureUserAccount(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    const displayName = (user.displayName || user.email?.split('@')[0] || 'SWYFT User').slice(0, 100);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (snap.data()?.displayName !== displayName) {
      await updateDoc(ref, {
        displayName,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function upsertDeviceNode(
  uid: string,
  device: Pick<DeviceNode, 'deviceId' | 'name' | 'role' | 'platform' | 'online'>,
): Promise<void> {
  const path = `users/${uid}/devices/${device.deviceId}`;
  const ref = doc(db, 'users', uid, 'devices', device.deviceId);
  const safeName = device.name.trim().slice(0, 80) || 'SWYFT Device';
  const safePlatform = device.platform.trim().slice(0, 60) || 'Browser';
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        deviceId: device.deviceId,
        ownerId: uid,
        name: safeName,
        role: device.role,
        platform: safePlatform,
        online: device.online,
        lastSeenAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: safeName,
        role: device.role,
        platform: safePlatform,
        online: device.online,
        lastSeenAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function markDeviceHeartbeat(uid: string, deviceId: string, online: boolean): Promise<void> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  const path = `users/${uid}/devices/${deviceId}`;
  const ref = doc(db, 'users', uid, 'devices', deviceId);
  try {
    await updateDoc(ref, {
      online,
      lastSeenAt: serverTimestamp(),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message.toLowerCase() : '';
    const code = (error as { code?: string })?.code || '';
    if (
      msg.includes('not_found') ||
      msg.includes('offline') ||
      msg.includes('unavailable') ||
      code === 'unavailable' ||
      code === 'not-found'
    ) {
      return;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export function subscribeDevices(
  uid: string,
  onDevices: (devices: DeviceNode[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/devices`;
  const q = query(collection(db, 'users', uid, 'devices'), where('ownerId', '==', uid), limit(30));

  return onSnapshot(
    q,
    (snapshot) => {
      const list: DeviceNode[] = snapshot.docs.map((d) => {
        const data = d.data();
        const ts = data.lastSeenAt as Timestamp | undefined;
        return {
          deviceId: String(data.deviceId || d.id),
          ownerId: String(data.ownerId || uid),
          name: String(data.name || 'Device'),
          role: data.role === 'mobile' ? 'mobile' : 'desktop',
          platform: String(data.platform || 'Browser'),
          online: Boolean(data.online),
          lastSeenAtMs: ts?.toMillis ? ts.toMillis() : Date.now(),
        };
      });
      onDevices(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}

export async function saveTransferRecord(uid: string, transfer: TransferPayload): Promise<void> {
  const path = `users/${uid}/transfers/${transfer.transferId}`;
  const ref = doc(db, 'users', uid, 'transfers', transfer.transferId);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) return;
    await setDoc(ref, {
      transferId: transfer.transferId,
      ownerId: uid,
      objectName: transfer.objectName.trim().slice(0, 120) || 'Captured Object',
      category: transfer.category.trim().slice(0, 60) || 'Physical Item',
      brand: transfer.brand.trim().slice(0, 80),
      summary: transfer.summary.trim().slice(0, 320) || 'Transferred via SWYFT.',
      dominantColor: /^#[0-9A-Fa-f]{6}$/.test(transfer.dominantColor) ? transfer.dominantColor : '#EA580C',
      attributes: transfer.attributes
        .map((a) => String(a).trim().slice(0, 60))
        .filter((a) => a.length > 0)
        .slice(0, 6),
      sourceDeviceId: transfer.sourceDeviceId,
      sourceDeviceName: transfer.sourceDeviceName.trim().slice(0, 80) || 'Smartphone',
      targetDeviceId: transfer.targetDeviceId,
      targetDeviceName: transfer.targetDeviceName.trim().slice(0, 80) || 'Desktop',
      thumbnailDataUrl: transfer.thumbnailDataUrl.slice(0, 80000),
      status: 'arrived',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function archiveTransferRecord(uid: string, transferId: string): Promise<void> {
  const path = `users/${uid}/transfers/${transferId}`;
  const ref = doc(db, 'users', uid, 'transfers', transferId);
  try {
    await updateDoc(ref, {
      status: 'archived',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTransferRecord(uid: string, transferId: string): Promise<void> {
  const path = `users/${uid}/transfers/${transferId}`;
  const ref = doc(db, 'users', uid, 'transfers', transferId);
  try {
    await deleteDoc(ref);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeTransfers(
  uid: string,
  onTransfers: (transfers: TransferPayload[]) => void,
  onError: (err: Error) => void,
): Unsubscribe {
  const path = `users/${uid}/transfers`;
  const q = query(
    collection(db, 'users', uid, 'transfers'),
    where('ownerId', '==', uid),
    limit(50),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: TransferPayload[] = snapshot.docs
        .map((d) => {
          const data = d.data();
          const ts = data.createdAt as Timestamp | undefined;
          return {
            transferId: String(data.transferId || d.id),
            ownerId: String(data.ownerId || uid),
            objectName: String(data.objectName || 'Object'),
            category: String(data.category || 'Physical Item'),
            brand: String(data.brand || ''),
            summary: String(data.summary || ''),
            dominantColor: String(data.dominantColor || '#EA580C'),
            attributes: Array.isArray(data.attributes) ? data.attributes.map(String) : [],
            sourceDeviceId: String(data.sourceDeviceId || ''),
            sourceDeviceName: String(data.sourceDeviceName || 'Smartphone'),
            targetDeviceId: String(data.targetDeviceId || ''),
            targetDeviceName: String(data.targetDeviceName || 'Desktop'),
            thumbnailDataUrl: String(data.thumbnailDataUrl || ''),
            status: (data.status === 'archived' ? 'archived' : 'arrived') as TransferPayload['status'],
            createdAtMs: ts?.toMillis ? ts.toMillis() : Date.now(),
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onTransfers(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    },
  );
}
