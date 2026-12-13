import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Institution, InstitutionMember } from '../shared/types';
import { getInstitutionById, getMemberById } from './institutionStore.ts';
import { verifySessionToken, type OtpSessionPayload } from './otpAuth.ts';

interface FirebaseConfigJson {
  projectId: string;
  firestoreDatabaseId: string;
}

const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseConfigJson;

export const PROJECT_ID = firebaseConfig.projectId;
export const DATABASE_ID = firebaseConfig.firestoreDatabaseId;
export const SUPER_ADMIN_EMAIL = 'yashaswinihb8@gmail.com';

interface CachedCerts {
  certs: Record<string, string>;
  expiresAt: number;
}

let cachedCerts: CachedCerts | null = null;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (cachedCerts && Date.now() < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
  );
  if (!resp.ok) {
    throw new Error('Failed to fetch Firebase public signing certificates.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await resp.json()) as Record<string, string>;
  cachedCerts = {
    certs,
    expiresAt: Date.now() + maxAgeSec * 1000,
  };
  return certs;
}

function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  token: string;
}

export type PortalAuthContext =
  | {
      type: 'otp';
      token: string;
      session: OtpSessionPayload;
      member: InstitutionMember;
      institution: Institution;
    }
  | {
      type: 'firebase';
      token: string;
      user: VerifiedFirebaseUser;
      isSuperAdmin: boolean;
    };

export function isSuperAdminEmail(email?: string | null): boolean {
  return Boolean(email && email.toLowerCase() === SUPER_ADMIN_EMAIL);
}

export async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed authentication token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(decodeBase64Url(headerB64).toString('utf-8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(decodeBase64Url(payloadB64).toString('utf-8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token signature algorithm.');
  }

  const certs = await getGooglePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) {
    throw new Error('Signing certificate not found for token key.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  const isValidSig = verifier.verify(certPem, decodeBase64Url(sigB64));
  if (!isValidSig) {
    throw new Error('Invalid authentication token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Authentication token has expired.');
  }
  if (payload.aud !== PROJECT_ID) {
    throw new Error('Token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) {
    throw new Error('Token issuer mismatch.');
  }
  if (!payload.sub || !/^[a-zA-Z0-9_-]{1,128}$/.test(payload.sub)) {
    throw new Error('Invalid token subject.');
  }

  return {
    uid: payload.sub,
    email: payload.email || '',
    emailVerified: Boolean(payload.email_verified),
    name: payload.name,
    token,
  };
}

export async function verifyPortalAuth(token: string): Promise<PortalAuthContext> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw Object.assign(new Error('Malformed authentication token.'), { statusCode: 401 });
  }

  let header: { alg?: string; typ?: string };
  try {
    header = JSON.parse(decodeBase64Url(parts[0]).toString('utf-8')) as {
      alg?: string;
      typ?: string;
    };
  } catch {
    throw Object.assign(new Error('Malformed token header.'), { statusCode: 401 });
  }

  if (header.alg === 'HS256' && header.typ === 'CPSESS') {
    const session = verifySessionToken(token);
    const institution = getInstitutionById(session.institutionId);
    if (!institution) {
      throw Object.assign(new Error('Institution no longer exists.'), { statusCode: 403 });
    }
    const member = getMemberById(session.memberId);
    if (!member || member.institutionId !== institution.id) {
      throw Object.assign(new Error('Account is no longer registered with this institution.'), {
        statusCode: 403,
      });
    }
    if (member.status !== 'active') {
      throw Object.assign(
        new Error('Your account has been deactivated by your institution administrator.'),
        { statusCode: 403 },
      );
    }
    if (member.role !== session.role) {
      throw Object.assign(new Error('Account role mismatch. Please sign in again.'), {
        statusCode: 403,
      });
    }
    return { type: 'otp', token, session, member, institution };
  }

  const user = await verifyFirebaseIdToken(token);
  if (!user.emailVerified) {
    throw Object.assign(new Error('Verified email required.'), { statusCode: 403 });
  }
  return {
    type: 'firebase',
    token,
    user,
    isSuperAdmin: isSuperAdminEmail(user.email),
  };
}

export async function fetchFirestoreDocAsUser(
  docPath: string,
  idToken: string,
): Promise<Record<string, unknown> | null> {
  const safePath = docPath.replace(/^\/+/, '');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents/${safePath}`;
  const resp = await fetch(url, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (resp.status === 403 || resp.status === 401) {
    return null;
  }
  if (resp.status === 404) {
    return null;
  }
  if (!resp.ok) {
    throw new Error(`Firestore authorization check failed (${resp.status}).`);
  }
  return (await resp.json()) as Record<string, unknown>;
}
