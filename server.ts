import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { createServer as createViteServer } from 'vite';

const PORT = 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Load Firebase projectId for ID token verification (requires no IAM)
const firebaseConfigPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
let firebaseProjectId = '';
if (fs.existsSync(firebaseConfigPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8'));
    if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
      firebaseProjectId = parsed.projectId;
    }
  } catch (err) {
    console.error('Failed to read firebase-applet-config.json:', err);
  }
}

const adminApp = firebaseProjectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: firebaseProjectId })
  : null;
const adminAuth = adminApp ? getAuth(adminApp) : null;

// Ephemeral HMAC key for short-lived single-use transfer authorization tokens
const TOKEN_SECRET = process.env.SWYFT_TOKEN_SECRET || crypto.randomBytes(32).toString('hex');

// Gemini SDK client (server-side only)
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Track active WebSocket connections per user & device
interface ConnectedClient {
  ws: WebSocket;
  uid: string;
  deviceId: string;
  deviceName: string;
  role: 'desktop' | 'mobile';
  platform: string;
  connectedAt: number;
  lastHeartbeatAt: number;
}

const clientsBySocket = new Map<WebSocket, ConnectedClient>();
const userSockets = new Map<string, Set<WebSocket>>();

// Replay & deduplication guards for short-lived transfer tokens
const consumedNonces = new Map<string, number>(); // nonce -> expiresAt
const recentIdempotencyKeys = new Map<string, number>(); // uid:key -> expiresAt

setInterval(() => {
  const now = Date.now();
  for (const [nonce, exp] of consumedNonces.entries()) {
    if (exp < now) consumedNonces.delete(nonce);
  }
  for (const [key, exp] of recentIdempotencyKeys.entries()) {
    if (exp < now) recentIdempotencyKeys.delete(key);
  }
}, 15_000);

function getOnlineDevicesForUser(uid: string) {
  const sockets = userSockets.get(uid);
  if (!sockets) return [];
  const byDeviceId = new Map<
    string,
    {
      deviceId: string;
      ownerId: string;
      name: string;
      role: 'desktop' | 'mobile';
      platform: string;
      online: boolean;
      lastSeenAtMs: number;
    }
  >();

  for (const sock of sockets) {
    if (sock.readyState !== WebSocket.OPEN) continue;
    const info = clientsBySocket.get(sock);
    if (!info) continue;
    const existing = byDeviceId.get(info.deviceId);
    if (!existing || info.lastHeartbeatAt > existing.lastSeenAtMs) {
      byDeviceId.set(info.deviceId, {
        deviceId: info.deviceId,
        ownerId: info.uid,
        name: info.deviceName,
        role: info.role,
        platform: info.platform,
        online: true,
        lastSeenAtMs: info.lastHeartbeatAt,
      });
    }
  }
  return Array.from(byDeviceId.values());
}

function broadcastPresence(uid: string) {
  const sockets = userSockets.get(uid);
  if (!sockets) return;
  const devices = getOnlineDevicesForUser(uid);
  const msg = JSON.stringify({ type: 'presence:devices', devices });
  for (const sock of sockets) {
    if (sock.readyState === WebSocket.OPEN) {
      sock.send(msg);
    }
  }
}

function findDesktopSockets(uid: string, targetDeviceId: string): WebSocket[] {
  const sockets = userSockets.get(uid);
  if (!sockets) return [];
  const matches: ConnectedClient[] = [];
  for (const sock of sockets) {
    if (sock.readyState !== WebSocket.OPEN) continue;
    const info = clientsBySocket.get(sock);
    if (info && info.deviceId === targetDeviceId && info.role === 'desktop') {
      matches.push(info);
    }
  }
  // Use the most recent open socket for that deviceId to prevent duplicate rendering
  matches.sort((a, b) => b.connectedAt - a.connectedAt);
  return matches.length > 0 ? [matches[0].ws] : [];
}

interface TransferTokenClaims {
  transferId: string;
  uid: string;
  sourceDeviceId: string;
  targetDeviceId: string;
  idempotencyKey: string;
  nonce: string;
  exp: number;
}

function signTransferToken(claims: TransferTokenClaims): string {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyTransferToken(token: string): TransferTokenClaims | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as TransferTokenClaims;
    if (!claims.exp || Date.now() > claims.exp) return null;
    if (consumedNonces.has(claims.nonce)) return null;
    return claims;
  } catch {
    return null;
  }
}

async function verifyBearerToken(authHeader?: string): Promise<{ uid: string; email?: string } | null> {
  if (!adminAuth || !authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    if (!decoded.email_verified) return null;
    return { uid: decoded.uid, email: decoded.email };
  } catch {
    return null;
  }
}

function sanitizeId(val: unknown, maxLen = 128): string {
  if (typeof val !== 'string') return '';
  const trimmed = val.trim();
  if (!trimmed || trimmed.length > maxLen) return '';
  if (!/^[a-zA-Z0-9_\-]+$/.test(trimmed)) return '';
  return trimmed;
}

function sanitizeText(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed || fallback;
}

function sanitizeHexColor(val: unknown): string {
  if (typeof val === 'string' && /^#[0-9A-Fa-f]{6}$/.test(val.trim())) {
    return val.trim();
  }
  return '#EA580C';
}

function executeTransferDelivery(
  uid: string,
  transferToken: string,
  rawObject: Record<string, unknown>,
): { ok: true; transferId: string; deliveredAt: number } | { ok: false; status: number; code: string; message: string } {
  const claims = verifyTransferToken(transferToken);
  if (!claims || claims.uid !== uid) {
    return {
      ok: false,
      status: 403,
      code: 'INVALID_TRANSFER_TOKEN',
      message: 'Transfer authorization expired or invalid. Shake again to retry.',
    };
  }

  const dedupeKey = `${uid}:${claims.idempotencyKey}`;
  if (recentIdempotencyKeys.has(dedupeKey)) {
    return {
      ok: false,
      status: 409,
      code: 'DUPLICATE_TRANSFER',
      message: 'This gesture was already processed.',
    };
  }

  const targetSockets = findDesktopSockets(uid, claims.targetDeviceId);
  if (targetSockets.length === 0) {
    return {
      ok: false,
      status: 409,
      code: 'TARGET_OFFLINE',
      message: 'Receiving desktop is no longer connected. Open SWYFT on your computer.',
    };
  }

  // Consume nonce & idempotency key immediately
  consumedNonces.set(claims.nonce, claims.exp);
  recentIdempotencyKeys.set(dedupeKey, Date.now() + 15_000);

  const rawAttrs = Array.isArray(rawObject.attributes) ? rawObject.attributes : [];
  const attributes = rawAttrs
    .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
    .slice(0, 6)
    .map((a) => a.trim().slice(0, 60));

  const thumbnailRaw = typeof rawObject.thumbnailDataUrl === 'string' ? rawObject.thumbnailDataUrl : '';
  const safeThumbnail =
    thumbnailRaw.startsWith('data:image/') && thumbnailRaw.length <= 80_000 ? thumbnailRaw : '';

  const deliveredAt = Date.now();
  const transferPayload = {
    transferId: claims.transferId,
    ownerId: uid,
    objectName: sanitizeText(rawObject.objectName, 120, 'Captured Object'),
    category: sanitizeText(rawObject.category, 60, 'Physical Item'),
    brand: sanitizeText(rawObject.brand, 80, ''),
    summary: sanitizeText(rawObject.summary, 320, 'Transferred via SWYFT shake gesture.'),
    dominantColor: sanitizeHexColor(rawObject.dominantColor),
    attributes,
    sourceDeviceId: claims.sourceDeviceId,
    sourceDeviceName: sanitizeText(rawObject.sourceDeviceName, 80, 'Smartphone'),
    targetDeviceId: claims.targetDeviceId,
    targetDeviceName: sanitizeText(rawObject.targetDeviceName, 80, 'Desktop'),
    thumbnailDataUrl: safeThumbnail,
    status: 'arrived' as const,
    createdAtMs: deliveredAt,
  };

  const eventMsg = JSON.stringify({
    type: 'transfer:arrived',
    transfer: transferPayload,
  });

  for (const sock of targetSockets) {
    sock.send(eventMsg);
  }

  return { ok: true, transferId: claims.transferId, deliveredAt };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'swyft' });
  });

  // Identify object in smartphone camera frame via Gemini Vision
  app.post('/api/identify', async (req, res) => {
    const authUser = await verifyBearerToken(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', message: 'Sign in required to identify objects.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        ok: false,
        code: 'GEMINI_KEY_MISSING',
        message: 'Gemini API key is not configured on the server.',
      });
      return;
    }

    const { imageBase64, mimeType } = req.body ?? {};
    if (typeof imageBase64 !== 'string' || imageBase64.length < 100 || imageBase64.length > 3_000_000) {
      res.status(400).json({ ok: false, code: 'INVALID_IMAGE', message: 'Valid camera frame required.' });
      return;
    }

    const allowedMime = mimeType === 'image/png' || mimeType === 'image/webp' ? mimeType : 'image/jpeg';
    const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: allowedMime,
                data: cleanBase64,
              },
            },
            {
              text:
                'Identify the single primary physical object in the center/foreground of this camera view. ' +
                'If the user is pointing at a clear, recognizable item (bottle, phone, mug, headphones, book, keyboard, fruit, shoe, watch, etc.), ' +
                'set detected=true and provide its specific name (include brand/model if clearly visible, e.g. "Coca-Cola Classic Bottle"), ' +
                'concise category, brand (or empty string), 1-sentence visual summary, dominant hex color (#RRGGBB), and 2-4 crisp visual traits. ' +
                'If the frame is blank, severely blurred, dark, or has no distinct focal object, set detected=false and confidence=0.',
            },
          ],
        },
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              detected: { type: Type.BOOLEAN },
              name: { type: Type.STRING },
              category: { type: Type.STRING },
              brand: { type: Type.STRING },
              confidence: { type: Type.NUMBER },
              summary: { type: Type.STRING },
              dominantColor: { type: Type.STRING },
              attributes: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['detected', 'name', 'category', 'brand', 'confidence', 'summary', 'dominantColor', 'attributes'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      const parsed = JSON.parse(rawText) as {
        detected: boolean;
        name: string;
        category: string;
        brand: string;
        confidence: number;
        summary: string;
        dominantColor: string;
        attributes: string[];
      };

      res.json({
        ok: true,
        detected: Boolean(parsed.detected) && (parsed.confidence ?? 0) >= 0.45,
        object: {
          name: sanitizeText(parsed.name, 120, 'Unrecognized Object'),
          category: sanitizeText(parsed.category, 60, 'Object'),
          brand: sanitizeText(parsed.brand, 80, ''),
          confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0)),
          summary: sanitizeText(parsed.summary, 320, 'Object detected in camera frame.'),
          dominantColor: sanitizeHexColor(parsed.dominantColor),
          attributes: Array.isArray(parsed.attributes)
            ? parsed.attributes.filter((x): x is string => typeof x === 'string').slice(0, 4).map((x) => x.slice(0, 60))
            : [],
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Object identification failed';
      const isQuota = msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429');
      res.status(isQuota ? 429 : 500).json({
        ok: false,
        code: isQuota ? 'QUOTA_EXCEEDED' : 'IDENTIFICATION_FAILED',
        message: isQuota
          ? 'Gemini API quota reached. Please check your API billing tier or retry shortly.'
          : 'Could not identify the object in view.',
      });
    }
  });

  // Mint short-lived single-use transfer authorization token
  app.post('/api/transfers/authorize', async (req, res) => {
    const authUser = await verifyBearerToken(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', message: 'Authentication required.' });
      return;
    }

    const sourceDeviceId = sanitizeId(req.body?.sourceDeviceId);
    const targetDeviceId = sanitizeId(req.body?.targetDeviceId);
    const idempotencyKey = sanitizeId(req.body?.idempotencyKey);

    if (!sourceDeviceId || !targetDeviceId || !idempotencyKey) {
      res.status(400).json({ ok: false, code: 'INVALID_REQUEST', message: 'Missing device or gesture identifier.' });
      return;
    }

    const dedupeKey = `${authUser.uid}:${idempotencyKey}`;
    if (recentIdempotencyKeys.has(dedupeKey)) {
      res.status(409).json({ ok: false, code: 'DUPLICATE_TRANSFER', message: 'Transfer already authorized.' });
      return;
    }

    const targetSockets = findDesktopSockets(authUser.uid, targetDeviceId);
    if (targetSockets.length === 0) {
      res.status(409).json({
        ok: false,
        code: 'TARGET_OFFLINE',
        message: 'Selected receiving desktop is not currently connected.',
      });
      return;
    }

    const transferId = `tr_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
    const nonce = crypto.randomBytes(16).toString('hex');
    const expiresAt = Date.now() + 30_000;

    const transferToken = signTransferToken({
      transferId,
      uid: authUser.uid,
      sourceDeviceId,
      targetDeviceId,
      idempotencyKey,
      nonce,
      exp: expiresAt,
    });

    res.json({
      ok: true,
      transferId,
      transferToken,
      expiresAt,
    });
  });

  // HTTP fallback dispatch for transfer execution (shares exact single-use token & WS fan-out)
  app.post('/api/transfers/execute', async (req, res) => {
    const authUser = await verifyBearerToken(req.headers.authorization);
    if (!authUser) {
      res.status(401).json({ ok: false, code: 'UNAUTHORIZED', message: 'Authentication required.' });
      return;
    }
    const { transferToken, object } = req.body ?? {};
    if (typeof transferToken !== 'string' || !object || typeof object !== 'object') {
      res.status(400).json({ ok: false, code: 'INVALID_REQUEST', message: 'Invalid transfer payload.' });
      return;
    }
    const result = executeTransferDelivery(authUser.uid, transferToken, object as Record<string, unknown>);
    if (!result.ok) {
      res.status(result.status).json(result);
      return;
    }
    res.json(result);
  });

  // Frontend Vite middleware (dev) or dist static serving (prod)
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = http.createServer(app);

  // Real-time WebSocket hub on /ws
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    ws.on('message', async (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'device:register') {
        const verified = await verifyBearerToken(
          typeof msg.idToken === 'string' ? `Bearer ${msg.idToken}` : undefined,
        );
        if (!verified) {
          ws.send(JSON.stringify({ type: 'error', code: 'UNAUTHORIZED', message: 'Invalid session token.' }));
          ws.close(4001, 'Unauthorized');
          return;
        }

        const deviceId = sanitizeId(msg.deviceId);
        const role = msg.role === 'mobile' ? 'mobile' : 'desktop';
        const deviceName = sanitizeText(msg.deviceName, 80, role === 'desktop' ? 'Desktop' : 'Smartphone');
        const platform = sanitizeText(msg.platform, 60, 'Browser');

        if (!deviceId) {
          ws.send(JSON.stringify({ type: 'error', code: 'INVALID_DEVICE', message: 'Invalid device ID.' }));
          return;
        }

        const client: ConnectedClient = {
          ws,
          uid: verified.uid,
          deviceId,
          deviceName,
          role,
          platform,
          connectedAt: Date.now(),
          lastHeartbeatAt: Date.now(),
        };
        clientsBySocket.set(ws, client);
        if (!userSockets.has(verified.uid)) {
          userSockets.set(verified.uid, new Set());
        }
        userSockets.get(verified.uid)!.add(ws);

        ws.send(JSON.stringify({ type: 'device:registered', deviceId, uid: verified.uid }));
        broadcastPresence(verified.uid);
        return;
      }

      const client = clientsBySocket.get(ws);
      if (!client) {
        ws.send(JSON.stringify({ type: 'error', code: 'NOT_REGISTERED', message: 'Register device first.' }));
        return;
      }

      if (msg.type === 'device:heartbeat') {
        client.lastHeartbeatAt = Date.now();
        return;
      }

      if (msg.type === 'transfer:execute') {
        const transferToken = typeof msg.transferToken === 'string' ? msg.transferToken : '';
        const obj = (msg.object && typeof msg.object === 'object' ? msg.object : {}) as Record<string, unknown>;
        const result = executeTransferDelivery(client.uid, transferToken, obj);
        if (!result.ok) {
          ws.send(
            JSON.stringify({
              type: 'transfer:failed',
              code: result.code,
              message: result.message,
            }),
          );
          return;
        }
        ws.send(
          JSON.stringify({
            type: 'transfer:sent',
            transferId: result.transferId,
            deliveredAt: result.deliveredAt,
          }),
        );
        return;
      }

      if (msg.type === 'transfer:ack') {
        const transferId = sanitizeId(msg.transferId);
        const sourceDeviceId = sanitizeId(msg.sourceDeviceId);
        if (!transferId || !sourceDeviceId) return;
        const sockets = userSockets.get(client.uid);
        if (!sockets) return;
        const ackMsg = JSON.stringify({
          type: 'transfer:confirmed',
          transferId,
          targetDeviceId: client.deviceId,
          targetDeviceName: client.deviceName,
        });
        for (const sock of sockets) {
          if (sock.readyState !== WebSocket.OPEN) continue;
          const info = clientsBySocket.get(sock);
          if (info && info.deviceId === sourceDeviceId) {
            sock.send(ackMsg);
          }
        }
      }
    });

    ws.on('close', () => {
      const info = clientsBySocket.get(ws);
      if (!info) return;
      clientsBySocket.delete(ws);
      const set = userSockets.get(info.uid);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          userSockets.delete(info.uid);
        }
      }
      broadcastPresence(info.uid);
    });
  });

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SWYFT server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SWYFT server:', err);
  process.exit(1);
});
