import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { BOOTSTRAP_ADMIN_EMAILS } from '../src/lib/adminConfig.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function readFirebaseConfig(): { projectId: string; databaseId: string } {
  try {
    const raw = fs.readFileSync(
      path.resolve(__dirname, '..', 'firebase-applet-config.json'),
      'utf8'
    );
    const parsed = JSON.parse(raw) as {
      projectId?: string;
      firestoreDatabaseId?: string;
    };
    const projectId =
      parsed.projectId && parsed.projectId !== 'remixed-project-id'
        ? parsed.projectId
        : '';
    const databaseId = parsed.firestoreDatabaseId || '(default)';
    return { projectId, databaseId };
  } catch {
    return { projectId: '', databaseId: '(default)' };
  }
}

const { projectId, databaseId } = readFirebaseConfig();

function getAdminAuth() {
  if (!projectId) {
    throw new Error('Firebase projectId is not configured');
  }
  const app = getApps().length ? getApp() : initializeApp({ projectId });
  return getAuth(app);
}

function getAllowedAdminEmails(): Set<string> {
  const extra = (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return new Set([...BOOTSTRAP_ADMIN_EMAILS, ...extra]);
}

export async function verifyFirebaseUserToken(
  token: string
): Promise<DecodedIdToken | null> {
  if (!token || token.length < 20) return null;
  try {
    const decoded = await getAdminAuth().verifyIdToken(token);
    return decoded;
  } catch {
    return null;
  }
}

export function isDecodedAdmin(decoded: DecodedIdToken | null): boolean {
  if (!decoded) return false;
  if (decoded.email_verified !== true || !decoded.email) return false;
  return getAllowedAdminEmails().has(decoded.email.toLowerCase());
}

async function hasFirestoreAdminGrant(uid: string, idToken: string): Promise<boolean> {
  if (!projectId || !uid || !idToken) return false;
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/${encodeURIComponent(databaseId)}/documents/admins/${encodeURIComponent(uid)}`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function isAuthorizedAdmin(
  decoded: DecodedIdToken | null,
  idToken: string
): Promise<boolean> {
  if (!decoded || decoded.email_verified !== true) return false;
  if (isDecodedAdmin(decoded)) return true;
  return hasFirestoreAdminGrant(decoded.uid, idToken);
}

export async function verifyAdminBearerHeader(
  authHeader: string | undefined
): Promise<{ ok: true; decoded: DecodedIdToken } | { ok: false; status: number; error: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Missing Authorization Bearer token' };
  }
  const token = authHeader.slice(7).trim();
  const decoded = await verifyFirebaseUserToken(token);
  if (!decoded) {
    return { ok: false, status: 401, error: 'Invalid or expired Firebase ID token' };
  }
  if (!(await isAuthorizedAdmin(decoded, token))) {
    return { ok: false, status: 403, error: 'Moderator privileges required' };
  }
  return { ok: true, decoded };
}
