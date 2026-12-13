// Mirrors constraints from firebase-blueprint.json for strict validation synchronicity

export const BLUEPRINT_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  JOIN_CODE_PATTERN: /^[A-Z0-9-]+$/,
  MAX_ID_LEN: 128,
  MAX_NAME_LEN: 120,
  MAX_SUBJECT_LEN: 100,
  MAX_CLASS_NAME_LEN: 140,
  MAX_TOPIC_LEN: 200,
  MAX_DOUBT_LEN: 500,
  MAX_NOTES_LEN: 4000,
  MAX_ENROLLED_SUBJECTS: 20,
  MAX_ALLOWED_STUDENTS: 100,
} as const;

export function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, BLUEPRINT_LIMITS.MAX_ID_LEN);
}

export function clampStr(raw: string, maxLen: number): string {
  return raw.trim().slice(0, maxLen);
}

export function makeSafeId(prefix: string): string {
  const safePrefix = sanitizeId(prefix);
  return `${safePrefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function generateJoinCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${out.slice(0, 3)}-${out.slice(3)}`;
}

export function validateClassDraft(input: {
  subject: string;
  className: string;
  topic: string;
  scheduledDate: string;
  scheduledTime: string;
}): string | null {
  if (!input.subject.trim()) return 'Please enter a subject (e.g., Mathematics).';
  if (input.subject.trim().length > BLUEPRINT_LIMITS.MAX_SUBJECT_LEN) {
    return `Subject must be under ${BLUEPRINT_LIMITS.MAX_SUBJECT_LEN} characters.`;
  }
  if (!input.className.trim()) return 'Please enter a class name (e.g., Grade 11 · Section A).';
  if (input.className.trim().length > BLUEPRINT_LIMITS.MAX_CLASS_NAME_LEN) {
    return `Class name must be under ${BLUEPRINT_LIMITS.MAX_CLASS_NAME_LEN} characters.`;
  }
  if (!input.topic.trim()) return 'Please enter the starting lesson topic.';
  if (input.topic.trim().length > BLUEPRINT_LIMITS.MAX_TOPIC_LEN) {
    return `Topic must be under ${BLUEPRINT_LIMITS.MAX_TOPIC_LEN} characters.`;
  }
  if (!input.scheduledDate.trim() || !input.scheduledTime.trim()) {
    return 'Please choose both date and time.';
  }
  return null;
}
