import crypto from 'node:crypto';

export interface OtpSessionPayload {
  sub: string;
  memberId: string;
  institutionId: string;
  userId: string;
  role: 'student' | 'teacher';
  name: string;
  iat: number;
  exp: number;
  jti: string;
}

interface OtpChallenge {
  key: string;
  institutionId: string;
  userId: string;
  role: 'student' | 'teacher';
  otpHash: string;
  salt: string;
  expiresAt: number;
  attempts: number;
  lockedUntil: number;
  lastSentAt: number;
  resendCountWindowStart: number;
  resendCount: number;
}

interface IpRateState {
  windowStart: number;
  count: number;
}

export interface AdminSandboxSmsEntry {
  id: string;
  institutionId: string;
  userId: string;
  role: 'student' | 'teacher';
  maskedMobile: string;
  otpCode: string;
  sentAt: number;
  expiresAt: number;
}

const EPHEMERAL_FALLBACK_SECRET = crypto.randomBytes(32);

function getSessionSecretKey(): Buffer {
  const configured = process.env.SESSION_SECRET;
  if (configured && configured.trim().length >= 16) {
    return crypto.createHash('sha256').update(configured.trim()).digest();
  }
  return EPHEMERAL_FALLBACK_SECRET;
}

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const RESEND_WINDOW_MS = 15 * 60 * 1000;
const MAX_RESENDS_PER_WINDOW = 3;
const MAX_VERIFY_ATTEMPTS = 5;
const LOCKOUT_MS = 10 * 60 * 1000;
const IP_WINDOW_MS = 10 * 60 * 1000;
const MAX_IP_REQUESTS_PER_WINDOW = 25;
const SESSION_TTL_SEC = 12 * 60 * 60;

const challenges = new Map<string, OtpChallenge>();
const ipRateLimits = new Map<string, IpRateState>();
const revokedTokens = new Map<string, number>();
const sandboxOutbox: AdminSandboxSmsEntry[] = [];

function toBase64Url(buf: Buffer | string): string {
  const raw = typeof buf === 'string' ? Buffer.from(buf, 'utf-8') : buf;
  return raw.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

export function normalizeMobile(raw: string): string {
  const trimmed = raw.trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return '';
  return hasPlus ? `+${digits}` : digits;
}

export function phonesMatch(registeredRaw: string, inputRaw: string): boolean {
  const regDigits = registeredRaw.replace(/\D/g, '');
  const inDigits = inputRaw.replace(/\D/g, '');
  if (regDigits.length < 7 || inDigits.length < 7) return false;
  if (regDigits === inDigits) return true;

  // Strip national trunk prefix '0' (e.g., 09980306347 vs 9980306347)
  const regNoZero = regDigits.replace(/^0+/, '');
  const inNoZero = inDigits.replace(/^0+/, '');
  if (regNoZero.length >= 7 && regNoZero === inNoZero) return true;

  // Allow matching 10-digit local format against E.164/country-prefixed number
  // Only allow 1-digit prefix (e.g., +1) when '+' was explicitly entered, preventing accidental 11-digit typos like 9+998...
  if (regNoZero.length !== inNoZero.length) {
    const shorter = regNoZero.length < inNoZero.length ? regNoZero : inNoZero;
    const longer = regNoZero.length < inNoZero.length ? inNoZero : regNoZero;
    const hasPlus = registeredRaw.trim().startsWith('+') || inputRaw.trim().startsWith('+');
    const minLongerLen = hasPlus ? 11 : 12;
    if (shorter.length === 10 && longer.length >= minLongerLen && longer.length <= 13 && longer.endsWith(shorter)) {
      return true;
    }
  }
  return false;
}

export function maskMobile(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 4) return '••••';
  return `••••••${digits.slice(-4)}`;
}

export function checkIpRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
  const key = ip || 'unknown';
  const now = Date.now();
  const current = ipRateLimits.get(key);
  if (!current || now - current.windowStart > IP_WINDOW_MS) {
    ipRateLimits.set(key, { windowStart: now, count: 1 });
    return { allowed: true, retryAfterSec: 0 };
  }
  if (current.count >= MAX_IP_REQUESTS_PER_WINDOW) {
    const retryAfterSec = Math.max(1, Math.ceil((current.windowStart + IP_WINDOW_MS - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  current.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function hashOtp(otpCode: string, salt: string): string {
  return crypto.scryptSync(otpCode, salt, 32).toString('hex');
}

function verifyOtpHash(otpCode: string, salt: string, expectedHex: string): boolean {
  const actual = crypto.scryptSync(otpCode, salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function isTwilioConfigured(): boolean {
  return Boolean(
    process.env.TWILIO_ACCOUNT_SID?.trim() &&
      process.env.TWILIO_AUTH_TOKEN?.trim() &&
      process.env.TWILIO_FROM_NUMBER?.trim(),
  );
}

async function deliverSmsViaTwilio(toNumber: string, otpCode: string): Promise<void> {
  const sid = process.env.TWILIO_ACCOUNT_SID!.trim();
  const token = process.env.TWILIO_AUTH_TOKEN!.trim();
  const from = process.env.TWILIO_FROM_NUMBER!.trim();
  const formattedTo = toNumber.startsWith('+') ? toNumber : `+${toNumber}`;
  const authHeader = Buffer.from(`${sid}:${token}`).toString('base64');

  const body = new URLSearchParams({
    To: formattedTo,
    From: from,
    Body: `Your ClassPulse AI verification code is ${otpCode}. It expires in 5 minutes.`,
  });

  const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authHeader}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`SMS delivery failed (${resp.status})${errText ? `: ${errText.slice(0, 120)}` : ''}`);
  }
}

function pruneExpiredSandboxEntries(): void {
  const now = Date.now();
  while (sandboxOutbox.length > 0 && sandboxOutbox[0].expiresAt <= now) {
    sandboxOutbox.shift();
  }
  while (sandboxOutbox.length > 50) {
    sandboxOutbox.shift();
  }
}

export function getAdminSmsSandboxOutbox(institutionIds?: string[]): AdminSandboxSmsEntry[] {
  pruneExpiredSandboxEntries();
  if (!institutionIds || institutionIds.length === 0) {
    return [...sandboxOutbox].reverse();
  }
  const allowed = new Set(institutionIds);
  return sandboxOutbox.filter((item) => allowed.has(item.institutionId)).reverse();
}

export async function issueOtpChallenge(params: {
  institutionId: string;
  userId: string;
  role: 'student' | 'teacher';
  registeredMobile: string;
}): Promise<{
  maskedMobile: string;
  expiresInSec: number;
  resendCooldownSec: number;
  deliveryMode: 'twilio_sms' | 'admin_sandbox';
}> {
  const key = `${params.institutionId}:${params.role}:${params.userId}`;
  const now = Date.now();
  const existing = challenges.get(key);

  if (existing && existing.lockedUntil > now) {
    const mins = Math.ceil((existing.lockedUntil - now) / 60_000);
    throw Object.assign(
      new Error(`Too many verification attempts. Try again in ${mins} minute(s).`),
      { statusCode: 429 },
    );
  }

  if (existing && now - existing.lastSentAt < RESEND_COOLDOWN_MS) {
    const waitSec = Math.max(1, Math.ceil((RESEND_COOLDOWN_MS - (now - existing.lastSentAt)) / 1000));
    throw Object.assign(
      new Error(`Please wait ${waitSec}s before requesting another OTP.`),
      { statusCode: 429 },
    );
  }

  let resendCount = 0;
  let resendWindowStart = now;
  if (existing && now - existing.resendCountWindowStart < RESEND_WINDOW_MS) {
    if (existing.resendCount >= MAX_RESENDS_PER_WINDOW) {
      throw Object.assign(
        new Error('Maximum OTP resend limit reached. Please wait 15 minutes before trying again.'),
        { statusCode: 429 },
      );
    }
    resendCount = existing.resendCount + 1;
    resendWindowStart = existing.resendCountWindowStart;
  }

  const otpCode = String(crypto.randomInt(100000, 1000000));
  const salt = crypto.randomBytes(16).toString('hex');
  const otpHash = hashOtp(otpCode, salt);
  const expiresAt = now + OTP_TTL_MS;

  const challenge: OtpChallenge = {
    key,
    institutionId: params.institutionId,
    userId: params.userId,
    role: params.role,
    otpHash,
    salt,
    expiresAt,
    attempts: 0,
    lockedUntil: 0,
    lastSentAt: now,
    resendCountWindowStart: resendWindowStart,
    resendCount,
  };
  challenges.set(key, challenge);

  const masked = maskMobile(params.registeredMobile);

  if (isTwilioConfigured()) {
    await deliverSmsViaTwilio(params.registeredMobile, otpCode);
    return {
      maskedMobile: masked,
      expiresInSec: Math.round(OTP_TTL_MS / 1000),
      resendCooldownSec: Math.round(RESEND_COOLDOWN_MS / 1000),
      deliveryMode: 'twilio_sms',
    };
  }

  pruneExpiredSandboxEntries();
  sandboxOutbox.push({
    id: `sms_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
    institutionId: params.institutionId,
    userId: params.userId,
    role: params.role,
    maskedMobile: masked,
    otpCode,
    sentAt: now,
    expiresAt,
  });

  return {
    maskedMobile: masked,
    expiresInSec: Math.round(OTP_TTL_MS / 1000),
    resendCooldownSec: Math.round(RESEND_COOLDOWN_MS / 1000),
    deliveryMode: 'admin_sandbox',
  };
}

export function verifyOtpChallenge(params: {
  institutionId: string;
  userId: string;
  role: 'student' | 'teacher';
  otpCode: string;
}): void {
  const cleanCode = params.otpCode.trim();
  if (!/^\d{6}$/.test(cleanCode)) {
    throw Object.assign(new Error('Please enter a valid 6-digit OTP code.'), { statusCode: 400 });
  }

  const key = `${params.institutionId}:${params.role}:${params.userId}`;
  const challenge = challenges.get(key);
  const now = Date.now();

  if (!challenge) {
    throw Object.assign(new Error('No active OTP request found. Please request a new OTP.'), {
      statusCode: 401,
    });
  }

  if (challenge.lockedUntil > now) {
    const mins = Math.ceil((challenge.lockedUntil - now) / 60_000);
    throw Object.assign(
      new Error(`Too many incorrect OTP attempts. Account verification locked for ${mins} minute(s).`),
      { statusCode: 429 },
    );
  }

  if (!challenge.otpHash || challenge.expiresAt <= now) {
    throw Object.assign(new Error('OTP has expired. Please request a new code.'), {
      statusCode: 401,
    });
  }

  const valid = verifyOtpHash(cleanCode, challenge.salt, challenge.otpHash);
  if (!valid) {
    challenge.attempts += 1;
    if (challenge.attempts >= MAX_VERIFY_ATTEMPTS) {
      challenge.lockedUntil = now + LOCKOUT_MS;
      challenge.otpHash = '';
      throw Object.assign(
        new Error('Incorrect OTP entered 5 times. Verification locked for 10 minutes.'),
        { statusCode: 429 },
      );
    }
    const remaining = MAX_VERIFY_ATTEMPTS - challenge.attempts;
    throw Object.assign(
      new Error(`Incorrect OTP code. ${remaining} attempt(s) remaining.`),
      { statusCode: 401 },
    );
  }

  challenges.delete(key);
}

export function signSessionToken(input: {
  memberId: string;
  institutionId: string;
  userId: string;
  role: 'student' | 'teacher';
  name: string;
}): { token: string; expiresAt: number } {
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + SESSION_TTL_SEC;
  const payload: OtpSessionPayload = {
    sub: input.memberId,
    memberId: input.memberId,
    institutionId: input.institutionId,
    userId: input.userId,
    role: input.role,
    name: input.name,
    iat: nowSec,
    exp,
    jti: crypto.randomBytes(12).toString('hex'),
  };

  const headerB64 = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'CPSESS' }));
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const sig = crypto
    .createHmac('sha256', getSessionSecretKey())
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  const sigB64 = toBase64Url(sig);

  return {
    token: `${headerB64}.${payloadB64}.${sigB64}`,
    expiresAt: exp * 1000,
  };
}

export function verifySessionToken(token: string): OtpSessionPayload {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed session token.');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(fromBase64Url(headerB64).toString('utf-8')) as {
    alg?: string;
    typ?: string;
  };
  if (header.alg !== 'HS256' || header.typ !== 'CPSESS') {
    throw new Error('Unsupported session token format.');
  }

  const expectedSig = crypto
    .createHmac('sha256', getSessionSecretKey())
    .update(`${headerB64}.${payloadB64}`)
    .digest();
  const actualSig = fromBase64Url(sigB64);
  if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
    throw new Error('Invalid session token signature.');
  }

  const payload = JSON.parse(fromBase64Url(payloadB64).toString('utf-8')) as OtpSessionPayload;
  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Session expired. Please sign in again.');
  }

  // Prune old revocations & check active revocation
  for (const [jti, exp] of revokedTokens.entries()) {
    if (exp <= nowSec) revokedTokens.delete(jti);
  }
  if (revokedTokens.has(payload.jti)) {
    throw new Error('Session has been signed out.');
  }

  if (!payload.institutionId || !payload.memberId || (payload.role !== 'student' && payload.role !== 'teacher')) {
    throw new Error('Invalid session claims.');
  }

  return payload;
}

export function revokeSessionToken(token: string): void {
  try {
    const payload = verifySessionToken(token);
    revokedTokens.set(payload.jti, payload.exp);
  } catch {
    // Already expired or invalid
  }
}
