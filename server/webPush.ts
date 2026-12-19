import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUSH_STORE_PATH = path.resolve(__dirname, '..', 'uploads', 'push-store.json');

export interface StoredPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
  updatedAt: number;
}

export interface WebPushPayload {
  kind: 'message' | 'call';
  title: string;
  body: string;
  icon?: string;
  tag?: string;
  renotify?: boolean;
  requireInteraction?: boolean;
  url?: string;
  callId?: string;
  calleeUid?: string;
  callerUid?: string;
  mode?: 'video' | 'audio';
  conversationId?: string;
  toUid?: string;
  deliveryToken?: string;
  actions?: Array<{ action: string; title: string }>;
}

interface PushStoreData {
  vapidPublicKey: string;
  vapidPrivatePem: string;
  subscriptions: Record<string, StoredPushSubscription[]>;
}

function generateVapidKeys(): { vapidPublicKey: string; vapidPrivatePem: string } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const pubJwk = publicKey.export({ format: 'jwk' }) as { x?: string; y?: string };
  const x = Buffer.from(pubJwk.x || '', 'base64url');
  const y = Buffer.from(pubJwk.y || '', 'base64url');
  const uncompressed = Buffer.concat([Buffer.from([0x04]), x, y]);
  const vapidPublicKey = uncompressed.toString('base64url');
  const vapidPrivatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return { vapidPublicKey, vapidPrivatePem };
}

function loadStore(): PushStoreData {
  try {
    fs.mkdirSync(path.dirname(PUSH_STORE_PATH), { recursive: true });
    if (fs.existsSync(PUSH_STORE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(PUSH_STORE_PATH, 'utf8')) as Partial<PushStoreData>;
      if (parsed.vapidPublicKey && parsed.vapidPrivatePem) {
        return {
          vapidPublicKey: parsed.vapidPublicKey,
          vapidPrivatePem: parsed.vapidPrivatePem,
          subscriptions:
            parsed.subscriptions && typeof parsed.subscriptions === 'object'
              ? parsed.subscriptions
              : {},
        };
      }
    }
  } catch {
    // Regenerate on corrupt store
  }
  const keys = generateVapidKeys();
  const initial: PushStoreData = {
    vapidPublicKey: keys.vapidPublicKey,
    vapidPrivatePem: keys.vapidPrivatePem,
    subscriptions: {},
  };
  try {
    fs.mkdirSync(path.dirname(PUSH_STORE_PATH), { recursive: true });
    fs.writeFileSync(PUSH_STORE_PATH, JSON.stringify(initial), 'utf8');
  } catch {
    // ignore disk errors
  }
  return initial;
}

const store: PushStoreData = loadStore();
const vapidPrivateKeyObj = crypto.createPrivateKey(store.vapidPrivatePem);
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    fs.promises
      .writeFile(PUSH_STORE_PATH, JSON.stringify(store), 'utf8')
      .catch(() => {});
  }, 500);
}

export function getVapidPublicKey(): string {
  return store.vapidPublicKey;
}

export function signDeliveryToken(
  senderUid: string,
  toUid: string,
  conversationId: string
): string {
  const issuedAt = Date.now();
  const payload = Buffer.from(
    JSON.stringify({ s: senderUid, r: toUid, c: conversationId, t: issuedAt })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', store.vapidPrivatePem)
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyDeliveryToken(
  token: string
): { senderUid: string; toUid: string; conversationId: string; issuedAt: number } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;
  const expected = crypto
    .createHmac('sha256', store.vapidPrivatePem)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      s?: string;
      r?: string;
      c?: string;
      t?: number;
    };
    if (!decoded.s || !decoded.r || !decoded.c || typeof decoded.t !== 'number') return null;
    if (Date.now() - decoded.t > 24 * 60 * 60 * 1000) return null;
    return {
      senderUid: decoded.s,
      toUid: decoded.r,
      conversationId: decoded.c,
      issuedAt: decoded.t,
    };
  } catch {
    return null;
  }
}

function isValidHttpsEndpoint(endpoint: string): boolean {
  try {
    const parsed = new URL(endpoint);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function savePushSubscription(
  uid: string,
  sub: { endpoint?: unknown; expirationTime?: unknown; keys?: { p256dh?: unknown; auth?: unknown } }
): boolean {
  if (!uid || !sub || typeof sub.endpoint !== 'string') return false;
  const endpoint = sub.endpoint.trim();
  if (!isValidHttpsEndpoint(endpoint) || endpoint.length > 2048) return false;
  const p256dh = typeof sub.keys?.p256dh === 'string' ? sub.keys.p256dh.trim() : '';
  const auth = typeof sub.keys?.auth === 'string' ? sub.keys.auth.trim() : '';
  if (!p256dh || !auth) return false;

  try {
    const pubLen = Buffer.from(p256dh, 'base64url').length;
    const authLen = Buffer.from(auth, 'base64url').length;
    if (pubLen !== 65 || authLen !== 16) return false;
  } catch {
    return false;
  }

  // Ensure a browser endpoint isn't duplicated across multiple UIDs on the same device
  for (const [otherUid, list] of Object.entries(store.subscriptions)) {
    if (otherUid !== uid) {
      const filtered = list.filter((item) => item.endpoint !== endpoint);
      if (filtered.length !== list.length) {
        if (filtered.length === 0) {
          delete store.subscriptions[otherUid];
        } else {
          store.subscriptions[otherUid] = filtered;
        }
      }
    }
  }

  const current = (store.subscriptions[uid] || []).filter((item) => item.endpoint !== endpoint);
  current.push({
    endpoint,
    expirationTime: typeof sub.expirationTime === 'number' ? sub.expirationTime : null,
    keys: { p256dh, auth },
    updatedAt: Date.now(),
  });
  // Keep at most 8 most recent device subscriptions per account
  store.subscriptions[uid] = current.slice(-8);
  scheduleSave();
  return true;
}

export function removePushSubscription(uid: string, endpoint: string): void {
  if (!uid || !endpoint) return;
  const current = store.subscriptions[uid];
  if (!current) return;
  const next = current.filter((item) => item.endpoint !== endpoint);
  if (next.length === 0) {
    delete store.subscriptions[uid];
  } else {
    store.subscriptions[uid] = next;
  }
  scheduleSave();
}

function buildVapidAuthHeader(endpoint: string): string {
  const aud = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const headerB64 = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
  const payloadB64 = Buffer.from(
    JSON.stringify({
      aud,
      exp,
      sub: 'mailto:notifications@knect.app',
    })
  ).toString('base64url');
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = crypto.sign('sha256', Buffer.from(signingInput), {
    key: vapidPrivateKeyObj,
    dsaEncoding: 'ieee-p1363',
  });
  const jwt = `${signingInput}.${sig.toString('base64url')}`;
  return `vapid t=${jwt}, k=${store.vapidPublicKey}`;
}

function encryptWebPushPayload(
  payloadJson: string,
  sub: StoredPushSubscription
): Buffer {
  const uaPublic = Buffer.from(sub.keys.p256dh, 'base64url');
  const authSecret = Buffer.from(sub.keys.auth, 'base64url');

  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const sharedSecret = ecdh.computeSecret(uaPublic);

  const keyInfo = Buffer.concat([
    Buffer.from('WebPush: info\0', 'utf8'),
    uaPublic,
    asPublic,
  ]);
  const prkKey = Buffer.from(
    crypto.hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32)
  );

  const salt = crypto.randomBytes(16);
  const cek = Buffer.from(
    crypto.hkdfSync(
      'sha256',
      prkKey,
      salt,
      Buffer.from('Content-Encoding: aes128gcm\0', 'utf8'),
      16
    )
  );
  const nonce = Buffer.from(
    crypto.hkdfSync(
      'sha256',
      prkKey,
      salt,
      Buffer.from('Content-Encoding: nonce\0', 'utf8'),
      12
    )
  );

  const paddedPlaintext = Buffer.concat([
    Buffer.from(payloadJson, 'utf8'),
    Buffer.from([0x02]),
  ]);

  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(paddedPlaintext),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  const rsBuf = Buffer.alloc(4);
  rsBuf.writeUInt32BE(4096, 0);

  return Buffer.concat([
    salt,
    rsBuf,
    Buffer.from([asPublic.length]),
    asPublic,
    ciphertext,
    authTag,
  ]);
}

export async function sendWebPushToUser(
  uid: string,
  payload: WebPushPayload
): Promise<void> {
  const list = store.subscriptions[uid];
  if (!list || list.length === 0) return;

  // Keep payload compact (Web Push endpoints limit payloads to ~4KB)
  const safeIcon =
    payload.icon && (payload.icon.startsWith('https://') || payload.icon.startsWith('/')) && payload.icon.length < 400
      ? payload.icon
      : '/pwa-192x192.png';

  const compactPayload: WebPushPayload = {
    ...payload,
    title: payload.title.slice(0, 80),
    body: payload.body.slice(0, 180),
    icon: safeIcon,
  };
  const payloadJson = JSON.stringify(compactPayload);

  await Promise.all(
    list.map(async (sub) => {
      if (!isValidHttpsEndpoint(sub.endpoint)) {
        removePushSubscription(uid, sub.endpoint);
        return;
      }
      try {
        const body = encryptWebPushPayload(payloadJson, sub);
        const authHeader = buildVapidAuthHeader(sub.endpoint);
        const res = await fetch(sub.endpoint, {
          method: 'POST',
          headers: {
            Authorization: authHeader,
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            TTL: payload.kind === 'call' ? '45' : '86400',
            Urgency: 'high',
          },
          body: new Uint8Array(body),
        });
        if (res.status === 404 || res.status === 410) {
          removePushSubscription(uid, sub.endpoint);
        }
      } catch {
        // Ignore transient network errors when contacting push service
      }
    })
  );
}
