import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AiSupportKit,
  AnonymousDoubtRecord,
  ClassAttendanceRecord,
  ClassMaterialRecord,
  ClassMode,
  ClassRecordingRecord,
  ClassroomClass,
  ClassStatus,
  ClassTopic,
  Institution,
  InstitutionMember,
  InstitutionReport,
  InstitutionType,
  LearningProgressRecord,
  MemberRole,
  MemberStatus,
  PostClassQuiz,
  PostClassQuizQuestion,
  PostClassQuizSubmission,
  PracticeQuestion,
  PulseKind,
  QuizEligibilitySource,
  QuizRecord,
  RecordingStatus,
  StudentFeedbackRecord,
  StudentQuizAssignmentView,
  TeacherClassAnalyticsSummary,
  TeacherPostClassQuizReport,
  TeacherStudentAnalyticsRow,
  TopicMasteryBreakdown,
  UnderstandingLevel,
} from '../shared/types';
import { normalizeClassRecordingStatus, normalizeRecordingStatus } from '../shared/types.ts';
import { maskMobile, normalizeMobile } from './otpAuth.ts';

interface StoredDoubt extends AnonymousDoubtRecord {
  upvoterIds: string[];
}

interface StoreData {
  institutions: Record<string, Institution>;
  members: Record<string, InstitutionMember>;
  classes: Record<string, ClassroomClass>;
  topics: Record<string, ClassTopic>;
  attendance: Record<string, ClassAttendanceRecord>;
  classAttendees: Record<string, string[]>;
  feedback: Record<string, StudentFeedbackRecord>;
  doubts: Record<string, StoredDoubt>;
  quizzes: Record<string, QuizRecord>;
  recordings: Record<string, ClassRecordingRecord>;
  materials: Record<string, ClassMaterialRecord>;
  progress: Record<string, LearningProgressRecord>;
  postClassQuizzes: Record<string, PostClassQuiz>;
  postClassQuizSubmissions: Record<string, PostClassQuizSubmission>;
}

const STORE_PATH = path.resolve(process.cwd(), 'data', 'institution_store.json');
const RECORDINGS_DIR = path.resolve(process.cwd(), 'data', 'recordings');
const MATERIALS_DIR = path.resolve(process.cwd(), 'data', 'materials');

function emptyStore(): StoreData {
  return {
    institutions: {},
    members: {},
    classes: {},
    topics: {},
    attendance: {},
    classAttendees: {},
    feedback: {},
    doubts: {},
    quizzes: {},
    recordings: {},
    materials: {},
    progress: {},
    postClassQuizzes: {},
    postClassQuizSubmissions: {},
  };
}

function loadStore(): StoreData {
  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    if (!fs.existsSync(STORE_PATH)) {
      return emptyStore();
    }
    const raw = fs.readFileSync(STORE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<StoreData>;
    const classes: Record<string, ClassroomClass> = {};
    for (const [id, cls] of Object.entries(parsed.classes ?? {})) {
      classes[id] = {
        ...cls,
        recordingStatus: normalizeRecordingStatus(cls.recordingStatus),
      };
    }
    const recordings: Record<string, ClassRecordingRecord> = {};
    for (const [id, rec] of Object.entries(parsed.recordings ?? {})) {
      recordings[id] = {
        ...rec,
        status: normalizeClassRecordingStatus(rec.status),
      };
    }
    const classAttendees: Record<string, string[]> = {};
    for (const [clsId, list] of Object.entries(parsed.classAttendees ?? {})) {
      if (Array.isArray(list)) {
        classAttendees[clsId] = Array.from(new Set(list.map((s) => String(s)).filter(Boolean)));
      }
    }
    for (const att of Object.values(parsed.attendance ?? {})) {
      if (att.classId && att.studentId) {
        const set = new Set(classAttendees[att.classId] ?? []);
        set.add(att.studentId);
        classAttendees[att.classId] = Array.from(set);
      }
    }
    return {
      institutions: parsed.institutions ?? {},
      members: parsed.members ?? {},
      classes,
      topics: parsed.topics ?? {},
      attendance: parsed.attendance ?? {},
      classAttendees,
      feedback: parsed.feedback ?? {},
      doubts: parsed.doubts ?? {},
      quizzes: parsed.quizzes ?? {},
      recordings,
      materials: parsed.materials ?? {},
      progress: parsed.progress ?? {},
      postClassQuizzes: parsed.postClassQuizzes ?? {},
      postClassQuizSubmissions: parsed.postClassQuizSubmissions ?? {},
    };
  } catch {
    return emptyStore();
  }
}

const store: StoreData = loadStore();

function saveStore(): void {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  const tmp = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf-8');
  fs.renameSync(tmp, STORE_PATH);
}

export function normalizeInstitutionId(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

export function normalizeMemberUserId(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

function generateJoinCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[crypto.randomInt(0, chars.length)];
  }
  return `${out.slice(0, 3)}-${out.slice(3)}`;
}

function sanitizeList(arr: unknown, maxItems = 20, maxLen = 100): string[] {
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    const clean = String(item ?? '').trim().slice(0, maxLen);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

export function sanitizeMemberForTeacher(m: InstitutionMember): Omit<InstitutionMember, 'mobileNumber'> & {
  mobileNumber: string;
  maskedMobile: string;
} {
  const masked = maskMobile(m.mobileNumber);
  return {
    ...m,
    mobileNumber: masked,
    maskedMobile: masked,
  };
}

// --- Institutions ---

export function listInstitutionsForAdmin(adminUid: string, isSuperAdmin: boolean): Institution[] {
  const all = Object.values(store.institutions);
  const filtered = isSuperAdmin ? all : all.filter((i) => i.adminUid === adminUid);
  return filtered.sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

export function getInstitutionById(instId: string): Institution | null {
  const norm = normalizeInstitutionId(instId);
  return store.institutions[norm] ?? null;
}

export function upsertInstitution(input: {
  id: string;
  name: string;
  type: InstitutionType;
  adminUid: string;
  adminEmail: string;
  adminName: string;
  isSuperAdmin: boolean;
}): Institution {
  const cleanId = normalizeInstitutionId(input.id);
  if (!/^[A-Z0-9_-]{2,64}$/.test(cleanId)) {
    throw new Error('Institution ID must be 2–64 uppercase letters, numbers, hyphens, or underscores.');
  }
  const cleanName = input.name.trim().slice(0, 140);
  if (cleanName.length < 2) {
    throw new Error('Institution name must be at least 2 characters.');
  }
  const type: InstitutionType = input.type === 'College' ? 'College' : 'School';

  const existing = store.institutions[cleanId];
  if (existing && !input.isSuperAdmin && existing.adminUid !== input.adminUid) {
    throw Object.assign(new Error('You are not authorized to modify this institution.'), { statusCode: 403 });
  }

  const nowIso = new Date().toISOString();
  const inst: Institution = {
    id: cleanId,
    name: cleanName,
    type,
    adminUid: existing?.adminUid ?? input.adminUid,
    adminEmail: existing?.adminEmail ?? input.adminEmail.trim().slice(0, 200),
    adminName: existing?.adminName ?? input.adminName.trim().slice(0, 120),
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };
  store.institutions[cleanId] = inst;
  saveStore();
  return inst;
}

// --- Institution Members ---

export function listMembersByInstitution(institutionId: string): InstitutionMember[] {
  const normInst = normalizeInstitutionId(institutionId);
  return Object.values(store.members)
    .filter((m) => m.institutionId === normInst)
    .map((m) => ({ ...m, maskedMobile: maskMobile(m.mobileNumber) }))
    .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
}

export function getMemberById(memberId: string): InstitutionMember | null {
  return store.members[memberId] ?? null;
}

export function findMemberByCredentials(
  institutionId: string,
  userId: string,
  role?: MemberRole,
): InstitutionMember | null {
  const normInst = normalizeInstitutionId(institutionId);
  const normUser = normalizeMemberUserId(userId);
  const expectedId = `${normInst}__${normUser}`;
  const direct = store.members[expectedId];
  if (direct) {
    if (role && direct.role !== role) return null;
    return direct;
  }
  return (
    Object.values(store.members).find(
      (m) =>
        m.institutionId === normInst &&
        m.userId === normUser &&
        (!role || m.role === role),
    ) ?? null
  );
}

export function findMembersByUserId(userId: string): InstitutionMember[] {
  const normUser = normalizeMemberUserId(userId);
  if (!normUser) return [];
  return Object.values(store.members).filter((m) => m.userId === normUser);
}

export function upsertInstitutionMember(
  institutionId: string,
  input: {
    userId: string;
    role: MemberRole;
    name: string;
    mobileNumber: string;
    rollOrDept?: string;
    assignedSubjects?: string[];
    assignedClasses?: string[];
    status?: MemberStatus;
  },
): { member: InstitutionMember; created: boolean } {
  const normInst = normalizeInstitutionId(institutionId);
  if (!store.institutions[normInst]) {
    throw new Error(`Institution "${normInst}" does not exist.`);
  }
  const cleanUserId = normalizeMemberUserId(input.userId);
  if (!/^[A-Z0-9_-]{2,64}$/.test(cleanUserId)) {
    throw new Error('User ID must be 2–64 alphanumeric characters, hyphens, or underscores.');
  }
  const cleanName = input.name.trim().slice(0, 120);
  if (!cleanName) {
    throw new Error('Member name is required.');
  }
  const cleanPhone = normalizeMobile(input.mobileNumber);
  if (cleanPhone.replace(/\D/g, '').length < 7 || cleanPhone.length > 24) {
    throw new Error('Mobile number must contain 7 to 24 characters.');
  }

  const memberId = `${normInst}__${cleanUserId}`;
  const existing = store.members[memberId];
  const nowIso = new Date().toISOString();

  const member: InstitutionMember = {
    id: memberId,
    institutionId: normInst,
    userId: cleanUserId,
    role: input.role === 'teacher' ? 'teacher' : 'student',
    name: cleanName,
    mobileNumber: cleanPhone,
    maskedMobile: maskMobile(cleanPhone),
    rollOrDept: (input.rollOrDept ?? '').trim().slice(0, 80),
    assignedSubjects: sanitizeList(input.assignedSubjects, 20, 100),
    assignedClasses: sanitizeList(input.assignedClasses, 20, 140),
    status: input.status === 'deactivated' ? 'deactivated' : 'active',
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  store.members[memberId] = member;
  saveStore();
  return { member, created: !existing };
}

export function updateMemberDetails(
  institutionId: string,
  memberId: string,
  updates: {
    name?: string;
    mobileNumber?: string;
    rollOrDept?: string;
    assignedSubjects?: string[];
    assignedClasses?: string[];
    status?: MemberStatus;
  },
): InstitutionMember {
  const normInst = normalizeInstitutionId(institutionId);
  const existing = store.members[memberId];
  if (!existing || existing.institutionId !== normInst) {
    throw Object.assign(new Error('Member not found in this institution.'), { statusCode: 404 });
  }

  const nextPhone =
    updates.mobileNumber !== undefined ? normalizeMobile(updates.mobileNumber) : existing.mobileNumber;
  if (nextPhone.replace(/\D/g, '').length < 7) {
    throw new Error('Valid mobile number is required.');
  }

  const updated: InstitutionMember = {
    ...existing,
    ...(updates.name !== undefined && updates.name.trim() ? { name: updates.name.trim().slice(0, 120) } : {}),
    mobileNumber: nextPhone,
    maskedMobile: maskMobile(nextPhone),
    ...(updates.rollOrDept !== undefined ? { rollOrDept: updates.rollOrDept.trim().slice(0, 80) } : {}),
    ...(updates.assignedSubjects !== undefined
      ? { assignedSubjects: sanitizeList(updates.assignedSubjects, 20, 100) }
      : {}),
    ...(updates.assignedClasses !== undefined
      ? { assignedClasses: sanitizeList(updates.assignedClasses, 20, 140) }
      : {}),
    ...(updates.status === 'active' || updates.status === 'deactivated'
      ? { status: updates.status }
      : {}),
    updatedAt: new Date().toISOString(),
  };

  store.members[memberId] = updated;
  saveStore();
  return updated;
}

export function removeMember(institutionId: string, memberId: string): void {
  const normInst = normalizeInstitutionId(institutionId);
  const existing = store.members[memberId];
  if (!existing || existing.institutionId !== normInst) {
    throw Object.assign(new Error('Member not found in this institution.'), { statusCode: 404 });
  }
  delete store.members[memberId];
  saveStore();
}

function parseCsvLine(line: string): string[] {
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

export function importMembersFromCsv(
  institutionId: string,
  csvText: string,
): {
  created: number;
  updated: number;
  members: InstitutionMember[];
  errors: Array<{ row: number; reason: string }>;
} {
  const normInst = normalizeInstitutionId(institutionId);
  if (!store.institutions[normInst]) {
    throw new Error(`Institution "${normInst}" does not exist.`);
  }

  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new Error('CSV file is empty.');
  }

  const firstRow = parseCsvLine(lines[0]).map((c) => c.toLowerCase().replace(/\s+/g, ''));
  const hasHeader =
    firstRow.includes('userid') ||
    firstRow.includes('role') ||
    firstRow.includes('mobilenumber') ||
    firstRow.includes('mobile') ||
    firstRow.includes('name');

  const startIdx = hasHeader ? 1 : 0;
  const colIndex = (candidates: string[], fallbackIdx: number) => {
    if (!hasHeader) return fallbackIdx;
    for (const c of candidates) {
      const idx = firstRow.indexOf(c);
      if (idx !== -1) return idx;
    }
    return fallbackIdx;
  };

  const iUserId = colIndex(['userid', 'id', 'studentid', 'teacherid'], 0);
  const iName = colIndex(['name', 'fullname'], 1);
  const iRole = colIndex(['role', 'type'], 2);
  const iMobile = colIndex(['mobilenumber', 'mobile', 'phone', 'phonenumber'], 3);
  const iRollOrDept = colIndex(['rollordept', 'rollnumber', 'department', 'dept'], 4);
  const iSubjects = colIndex(['subjects', 'assignedsubjects', 'enrolledsubjects'], 5);
  const iClasses = colIndex(['classes', 'assignedclasses'], 6);
  const iStatus = colIndex(['status'], 7);

  let created = 0;
  let updated = 0;
  const importedMembers: InstitutionMember[] = [];
  const errors: Array<{ row: number; reason: string }> = [];

  for (let idx = startIdx; idx < lines.length; idx++) {
    const cols = parseCsvLine(lines[idx]);
    const rowNum = idx + 1;
    try {
      const rawRole = (cols[iRole] || 'student').toLowerCase();
      if (rawRole !== 'student' && rawRole !== 'teacher') {
        throw new Error(`Invalid role "${cols[iRole]}". Expected "student" or "teacher".`);
      }
      const rawStatus = (cols[iStatus] || 'active').toLowerCase();
      const status: MemberStatus = rawStatus === 'deactivated' ? 'deactivated' : 'active';
      const splitList = (val?: string) =>
        (val || '')
          .split(/[;|]/)
          .map((s) => s.trim())
          .filter(Boolean);

      const res = upsertInstitutionMember(normInst, {
        userId: cols[iUserId] || '',
        name: cols[iName] || '',
        role: rawRole,
        mobileNumber: cols[iMobile] || '',
        rollOrDept: cols[iRollOrDept] || '',
        assignedSubjects: splitList(cols[iSubjects]),
        assignedClasses: splitList(cols[iClasses]),
        status,
      });
      if (res.created) created += 1;
      else updated += 1;
      importedMembers.push(res.member);
    } catch (err) {
      errors.push({
        row: rowNum,
        reason: err instanceof Error ? err.message : 'Invalid row.',
      });
    }
  }

  return { created, updated, members: importedMembers, errors };
}

export function getInstitutionReport(institutionId: string): InstitutionReport {
  const normInst = normalizeInstitutionId(institutionId);
  const inst = store.institutions[normInst];
  if (!inst) {
    throw Object.assign(new Error('Institution not found.'), { statusCode: 404 });
  }

  const members = Object.values(store.members).filter((m) => m.institutionId === normInst);
  const students = members.filter((m) => m.role === 'student');
  const teachers = members.filter((m) => m.role === 'teacher');
  const classes = Object.values(store.classes).filter((c) => c.institutionId === normInst);
  const recordings = Object.values(store.recordings).filter((r) => r.institutionId === normInst);
  const doubts = Object.values(store.doubts).filter((d) => d.institutionId === normInst);
  const quizzes = Object.values(store.quizzes).filter((q) => q.institutionId === normInst);
  const initialPulses = Object.values(store.feedback).filter(
    (f) => f.institutionId === normInst && f.phase === 'initial',
  );
  const understandingCount = initialPulses.filter((p) => p.kind === 'understanding').length;

  return {
    institution: inst,
    totalStudents: students.length,
    activeStudents: students.filter((s) => s.status === 'active').length,
    totalTeachers: teachers.length,
    activeTeachers: teachers.filter((t) => t.status === 'active').length,
    totalClasses: classes.length,
    liveClasses: classes.filter((c) => c.status === 'live').length,
    totalRecordings: recordings.filter((r) => normalizeClassRecordingStatus(r.status) === 'AVAILABLE').length,
    totalDoubts: doubts.length,
    totalQuizzes: quizzes.length,
    avgUnderstandingPct:
      initialPulses.length > 0 ? Math.round((understandingCount / initialPulses.length) * 100) : null,
  };
}

// --- Institution-Scoped Classroom Workspace ---

function isRecordingExpired(rec: ClassRecordingRecord): boolean {
  if (!rec.expiresAt) return false;
  const expMs = typeof rec.expiresAt === 'string' ? Date.parse(rec.expiresAt) : Number(rec.expiresAt);
  return Number.isFinite(expMs) && expMs < Date.now();
}

const RECORDING_EXTENSIONS = ['webm', 'mp4', 'mov', 'm4v', 'ogg'] as const;

const EXT_TO_MIME: Record<string, string> = {
  webm: 'video/webm',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  ogg: 'video/ogg',
};

export function resolveRecordingMediaInfo(recordingId: string): {
  filePath: string;
  size: number;
  ext: string;
  mimeType: string;
} | null {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(recordingId)) return null;
  const rec = store.recordings[recordingId];
  const candidates = rec?.mediaExt
    ? [rec.mediaExt.replace(/[^a-z0-9]/gi, '').toLowerCase(), ...RECORDING_EXTENSIONS]
    : [...RECORDING_EXTENSIONS];

  const seen = new Set<string>();
  for (const ext of candidates) {
    if (!ext || seen.has(ext)) continue;
    seen.add(ext);
    const filePath = path.resolve(RECORDINGS_DIR, `${recordingId}.${ext}`);
    if (!filePath.startsWith(RECORDINGS_DIR + path.sep) || !fs.existsSync(filePath)) {
      continue;
    }
    const stat = fs.statSync(filePath);
    if (stat.isFile() && stat.size >= 128) {
      return {
        filePath,
        size: stat.size,
        ext,
        mimeType: rec?.mimeType || EXT_TO_MIME[ext] || 'video/webm',
      };
    }
  }
  return null;
}

export function getSavedRecordingMediaSize(recordingId: string): number {
  const info = resolveRecordingMediaInfo(recordingId);
  return info ? info.size : 0;
}

function normalizeMatchLabel(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function didStudentParticipateInClass(uid: string, classId: string): boolean {
  if ((store.classAttendees[classId] ?? []).includes(uid)) return true;
  const att = store.attendance[uid];
  if (att && att.classId === classId) return true;
  if (Object.values(store.feedback).some((f) => f.studentId === uid && f.classId === classId)) {
    return true;
  }
  if (Object.values(store.progress).some((p) => p.studentId === uid && p.classId === classId)) {
    return true;
  }
  if (Object.values(store.doubts).some((d) => d.studentId === uid && d.classId === classId)) {
    return true;
  }
  return false;
}

function isStudentAuthorizedForRecording(
  rec: ClassRecordingRecord,
  params: {
    uid: string;
    memberUserId?: string;
    enrolledSubjects: string[];
    assignedClasses?: string[];
  },
): { allowed: boolean; reason?: string } {
  if (rec.accessScope === 'restricted_list') {
    const uidLower = params.uid.trim().toLowerCase();
    const memberLower = (params.memberUserId || '').trim().toLowerCase();
    const matched = rec.allowedStudentIds.some((id) => {
      const clean = id.trim().toLowerCase();
      return clean === uidLower || (memberLower !== '' && clean === memberLower);
    });
    return matched
      ? { allowed: true }
      : { allowed: false, reason: 'Restricted recording access.' };
  }

  const normRecSubj = normalizeMatchLabel(rec.subject);
  const hasSubject = params.enrolledSubjects.some(
    (s) => normalizeMatchLabel(s) === normRecSubj && normRecSubj !== '',
  );
  if (hasSubject) return { allowed: true };

  const normRecClass = normalizeMatchLabel(rec.className);
  const hasAssignedClass = (params.assignedClasses ?? []).some(
    (c) => normalizeMatchLabel(c) === normRecClass && normRecClass !== '',
  );
  if (hasAssignedClass) return { allowed: true };

  if (didStudentParticipateInClass(params.uid, rec.classId)) {
    return { allowed: true };
  }

  // If administrator did not restrict student by subject/class lists ("All institution sections"),
  // allow enrolled institution students to access subject-scoped recordings from their institution.
  if (params.enrolledSubjects.length === 0 && (params.assignedClasses ?? []).length === 0) {
    return { allowed: true };
  }

  return { allowed: false, reason: 'You are not enrolled in this subject.' };
}

export function canAccessRecording(params: {
  recordingId: string;
  institutionId?: string;
  uid: string;
  memberUserId?: string;
  role: 'student' | 'teacher' | 'admin';
  enrolledSubjects: string[];
  assignedClasses?: string[];
}): { allowed: boolean; recording: ClassRecordingRecord | null; reason?: string } {
  const rec = store.recordings[params.recordingId] ?? null;
  if (!rec) return { allowed: false, recording: null, reason: 'Recording record not found.' };

  if (params.role === 'admin') {
    if (params.institutionId && rec.institutionId && rec.institutionId !== params.institutionId) {
      return { allowed: false, recording: rec, reason: 'Cross-institution recording access denied.' };
    }
    return { allowed: true, recording: rec };
  }

  if (!params.institutionId || rec.institutionId !== params.institutionId) {
    return { allowed: false, recording: rec, reason: 'You cannot access recordings from another institution.' };
  }

  if (params.role === 'teacher') {
    if (rec.teacherId === params.uid) return { allowed: true, recording: rec };
    return { allowed: false, recording: rec, reason: 'Only the class teacher can manage this recording.' };
  }

  // Student checks
  if (normalizeClassRecordingStatus(rec.status) !== 'AVAILABLE') {
    return { allowed: false, recording: rec, reason: 'Recording is not published yet.' };
  }
  if (isRecordingExpired(rec)) {
    return { allowed: false, recording: rec, reason: 'Recording retention window has expired.' };
  }

  const authCheck = isStudentAuthorizedForRecording(rec, params);
  return authCheck.allowed
    ? { allowed: true, recording: rec }
    : { allowed: false, recording: rec, reason: authCheck.reason };
}

export function getWorkspaceBootstrap(params: {
  institutionId: string;
  uid: string;
  memberUserId?: string;
  role: 'student' | 'teacher' | 'admin';
  enrolledSubjects: string[];
  assignedClasses?: string[];
  selectedClassId?: string;
}) {
  const normInst = normalizeInstitutionId(params.institutionId);
  const instClasses = Object.values(store.classes)
    .filter((c) => c.institutionId === normInst)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  const visibleClasses =
    params.role === 'teacher'
      ? instClasses.filter((c) => c.teacherId === params.uid)
      : instClasses;

  const attendance =
    params.role === 'student' ? store.attendance[params.uid] ?? null : null;
  const scopedAttendance =
    attendance && attendance.institutionId === normInst ? attendance : null;

  const studentProgress =
    params.role === 'student'
      ? Object.values(store.progress).filter(
          (p) => p.institutionId === normInst && p.studentId === params.uid,
        )
      : [];

  const sortRecsDesc = (a: ClassRecordingRecord, b: ClassRecordingRecord) =>
    String(b.createdAt ?? b.recordedDate).localeCompare(String(a.createdAt ?? a.recordedDate));

  const enrichRecording = (rec: ClassRecordingRecord): ClassRecordingRecord => {
    const mediaInfo = resolveRecordingMediaInfo(rec.id);
    const viewerCount = Array.isArray(rec.viewerIds)
      ? rec.viewerIds.length
      : rec.viewCount ?? 0;
    const { viewerIds: _strippedViewerIds, ...rest } = rec;
    return {
      ...rest,
      mediaAvailable: Boolean(mediaInfo),
      viewCount: viewerCount,
      ...(params.role !== 'student' && rec.viewerIds ? { viewerIds: rec.viewerIds } : {}),
    };
  };

  const recordings = Object.values(store.recordings)
    .filter((rec) => {
      if (rec.institutionId !== normInst) return false;
      if (params.role === 'admin') return true;
      if (params.role === 'teacher') return rec.teacherId === params.uid;
      if (normalizeClassRecordingStatus(rec.status) !== 'AVAILABLE' || isRecordingExpired(rec)) {
        return false;
      }
      return isStudentAuthorizedForRecording(rec, params).allowed;
    })
    .sort(sortRecsDesc)
    .map(enrichRecording);

  const pendingRecordings =
    params.role === 'student'
      ? Object.values(store.recordings)
          .filter((rec) => {
            if (rec.institutionId !== normInst || isRecordingExpired(rec)) return false;
            const st = normalizeClassRecordingStatus(rec.status);
            if (st === 'AVAILABLE') return false;
            return isStudentAuthorizedForRecording(rec, params).allowed;
          })
          .sort(sortRecsDesc)
          .map(enrichRecording)
      : [];

  // Resolve class detail (for teacher selected class or student active attended live class)
  let detailClassId = '';
  if (params.role === 'student') {
    if (scopedAttendance && scopedAttendance.status === 'active') {
      const cls = store.classes[scopedAttendance.classId];
      if (cls && cls.institutionId === normInst && cls.status === 'live') {
        detailClassId = cls.id;
      }
    }
  } else {
    const candidate =
      (params.selectedClassId && visibleClasses.find((c) => c.id === params.selectedClassId)) ??
      visibleClasses.find((c) => c.status === 'live') ??
      visibleClasses.find((c) => c.status === 'upcoming') ??
      visibleClasses[0];
    if (candidate) detailClassId = candidate.id;
  }

  const topics = detailClassId
    ? Object.values(store.topics)
        .filter((t) => t.classId === detailClassId)
        .sort((a, b) => a.order - b.order)
    : [];

  const doubts = detailClassId
    ? Object.values(store.doubts)
        .filter((d) => d.classId === detailClassId)
        .map(({ upvoterIds: _upvoterIds, ...pub }) => pub)
        .sort((a, b) => b.upvoteCount - a.upvoteCount)
    : [];

  const quizzes = detailClassId
    ? Object.values(store.quizzes).filter((q) => q.classId === detailClassId)
    : [];

  const feedback = detailClassId
    ? Object.values(store.feedback).filter((f) => {
        if (f.classId !== detailClassId) return false;
        if (params.role === 'student') return f.studentId === params.uid;
        return true;
      })
    : [];

  const classProgress =
    detailClassId && params.role !== 'student'
      ? Object.values(store.progress).filter(
          (p) => p.institutionId === normInst && p.classId === detailClassId,
        )
      : [];

  const registeredStudents =
    params.role !== 'student'
      ? Object.values(store.members)
          .filter((m) => m.institutionId === normInst && m.role === 'student')
          .map(sanitizeMemberForTeacher)
          .sort((a, b) => a.name.localeCompare(b.name))
      : [];

  const materials = Object.values(store.materials)
    .filter((mat) => {
      if (mat.institutionId !== normInst) return false;
      if (params.role === 'admin') return true;
      if (params.role === 'teacher') return mat.teacherId === params.uid;
      return isStudentAuthorizedForMaterial(mat, params);
    })
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  const instPostClassQuizzes = Object.values(store.postClassQuizzes)
    .filter((q) => q.institutionId === normInst)
    .sort((a, b) => String(b.updatedAt || b.createdAt).localeCompare(String(a.updatedAt || a.createdAt)));

  const studentPostClassQuizzes: StudentQuizAssignmentView[] =
    params.role === 'student'
      ? instPostClassQuizzes
          .filter((q) => q.status === 'published')
          .map((q): StudentQuizAssignmentView | null => {
            const elig = getStudentClassEligibility(params.uid, q.classId);
            if (!elig) return null;
            const subId = `${q.id}__${params.uid}`;
            const sub = store.postClassQuizSubmissions[subId] ?? null;
            const completed = Boolean(sub);
            return {
              quiz: completed
                ? q
                : {
                    ...q,
                    questions: q.questions.map(({ id, topicTitle, question, options }) => ({
                      id,
                      topicTitle,
                      question,
                      options,
                    })),
                  },
              eligibilitySource: elig,
              completed,
              submission: sub,
            };
          })
          .filter((item): item is StudentQuizAssignmentView => item !== null)
      : [];

  const teacherPostClassQuizzes: PostClassQuiz[] =
    params.role === 'teacher'
      ? instPostClassQuizzes.filter((q) => q.teacherId === params.uid)
      : params.role === 'admin'
        ? instPostClassQuizzes
        : [];

  const teacherQuizReports: TeacherPostClassQuizReport[] =
    params.role !== 'student'
      ? teacherPostClassQuizzes.map((q) => buildPostClassQuizReport(q))
      : [];

  const teacherAnalytics: TeacherClassAnalyticsSummary | undefined =
    params.role !== 'student'
      ? computeTeacherAnalyticsSummary(normInst, params.uid, params.role === 'admin')
      : undefined;

  return {
    institution: store.institutions[normInst] ?? null,
    classes: visibleClasses,
    attendance: scopedAttendance,
    recordings,
    pendingRecordings,
    materials,
    studentProgress,
    detailClassId: detailClassId || null,
    topics,
    feedback,
    doubts,
    quizzes,
    classProgress,
    registeredStudents,
    studentPostClassQuizzes,
    teacherPostClassQuizzes,
    teacherQuizReports,
    teacherAnalytics,
  };
}

function assertClassInInstitution(institutionId: string, classId: string): ClassroomClass {
  const normInst = normalizeInstitutionId(institutionId);
  const cls = store.classes[classId];
  if (!cls || cls.institutionId !== normInst) {
    throw Object.assign(new Error('Classroom session not found in your institution.'), {
      statusCode: 403,
    });
  }
  return cls;
}

export function createInstitutionClass(params: {
  institutionId: string;
  teacherId: string;
  teacherName: string;
  subject: string;
  className: string;
  topic: string;
  mode: ClassMode;
  scheduledDate: string;
  scheduledTime: string;
  lessonNotes?: string;
}): ClassroomClass {
  const normInst = normalizeInstitutionId(params.institutionId);
  if (!store.institutions[normInst]) {
    throw new Error('Institution not found.');
  }

  const classId = makeId('cls');
  const topicId = makeId('top');
  const nowIso = new Date().toISOString();

  const cls: ClassroomClass = {
    id: classId,
    institutionId: normInst,
    teacherId: params.teacherId,
    teacherName: params.teacherName.trim().slice(0, 120),
    subject: params.subject.trim().slice(0, 100),
    className: params.className.trim().slice(0, 140),
    topic: params.topic.trim().slice(0, 200),
    activeTopicId: topicId,
    mode: params.mode === 'physical' ? 'physical' : 'online',
    status: 'upcoming',
    scheduledDate: params.scheduledDate.trim().slice(0, 20),
    scheduledTime: params.scheduledTime.trim().slice(0, 20),
    joinCode: generateJoinCode(),
    connectedCount: 0,
    recordingStatus: 'IDLE',
    lessonNotes: (params.lessonNotes ?? '').trim().slice(0, 4000),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const topic: ClassTopic = {
    id: topicId,
    classId,
    teacherId: params.teacherId,
    title: cls.topic,
    order: 1,
    status: 'active',
    createdAt: nowIso,
  };

  store.classes[classId] = cls;
  store.topics[topicId] = topic;
  saveStore();
  return cls;
}

export function updateInstitutionClassStatus(params: {
  institutionId: string;
  classId: string;
  callerUid: string;
  isAdmin: boolean;
  status: ClassStatus;
}): ClassroomClass {
  const cls = assertClassInInstitution(params.institutionId, params.classId);
  if (!params.isAdmin && cls.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can control this class.'), {
      statusCode: 403,
    });
  }
  cls.status = params.status;
  if (params.status === 'ended') {
    cls.connectedCount = 0;
  }
  cls.updatedAt = new Date().toISOString();
  saveStore();
  return cls;
}

export function updateInstitutionClassNotes(params: {
  institutionId: string;
  classId: string;
  callerUid: string;
  isAdmin: boolean;
  lessonNotes: string;
}): ClassroomClass {
  const cls = assertClassInInstitution(params.institutionId, params.classId);
  if (!params.isAdmin && cls.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can update lesson notes.'), {
      statusCode: 403,
    });
  }
  cls.lessonNotes = params.lessonNotes.trim().slice(0, 4000);
  cls.updatedAt = new Date().toISOString();
  saveStore();
  return cls;
}

export function addInstitutionClassTopic(params: {
  institutionId: string;
  classId: string;
  callerUid: string;
  isAdmin: boolean;
  title: string;
}): ClassTopic {
  const cls = assertClassInInstitution(params.institutionId, params.classId);
  if (!params.isAdmin && cls.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can add topics.'), { statusCode: 403 });
  }
  const existingTopics = Object.values(store.topics).filter((t) => t.classId === cls.id);
  const topicId = makeId('top');
  const cleanTitle = params.title.trim().slice(0, 200);
  const topic: ClassTopic = {
    id: topicId,
    classId: cls.id,
    teacherId: cls.teacherId,
    title: cleanTitle,
    order: existingTopics.length + 1,
    status: 'active',
    createdAt: new Date().toISOString(),
  };
  store.topics[topicId] = topic;
  cls.activeTopicId = topicId;
  cls.topic = cleanTitle;
  cls.updatedAt = new Date().toISOString();
  saveStore();
  return topic;
}

export function setInstitutionActiveTopic(params: {
  institutionId: string;
  classId: string;
  callerUid: string;
  isAdmin: boolean;
  topicId: string;
}): ClassroomClass {
  const cls = assertClassInInstitution(params.institutionId, params.classId);
  if (!params.isAdmin && cls.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can switch topics.'), { statusCode: 403 });
  }
  const topic = store.topics[params.topicId];
  if (!topic || topic.classId !== cls.id) {
    throw new Error('Topic not found in this class.');
  }
  cls.activeTopicId = topic.id;
  cls.topic = topic.title;
  cls.updatedAt = new Date().toISOString();
  saveStore();
  return cls;
}

export function saveInstitutionTopicAi(params: {
  institutionId: string;
  classId: string;
  topicId: string;
  callerUid: string;
  isAdmin: boolean;
  kit: AiSupportKit;
}): ClassTopic {
  const cls = assertClassInInstitution(params.institutionId, params.classId);
  if (!params.isAdmin && cls.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can generate AI topic support.'), {
      statusCode: 403,
    });
  }
  const topic = store.topics[params.topicId];
  if (!topic || topic.classId !== cls.id) {
    throw new Error('Topic not found.');
  }
  topic.aiSummary = params.kit.summary.slice(0, 1000);
  topic.aiExplanation = params.kit.intuitiveExplanation.slice(0, 2500);
  topic.aiExample = params.kit.practicalExample.slice(0, 2500);
  topic.aiTeachingTip = params.kit.teachingTip.slice(0, 600);
  saveStore();
  return topic;
}

// --- One-Student One-Live-Class Attendance Lock ---

export function joinInstitutionLiveClass(params: {
  institutionId: string;
  studentId: string;
  classId?: string;
  joinCode?: string;
  tabSessionId: string;
}): ClassAttendanceRecord {
  const normInst = normalizeInstitutionId(params.institutionId);
  let targetClass: ClassroomClass | undefined;

  if (params.classId) {
    const cls = store.classes[params.classId];
    if (!cls || cls.institutionId !== normInst) {
      throw Object.assign(
        new Error('Access denied: this class belongs to another institution or does not exist.'),
        { statusCode: 403 },
      );
    }
    targetClass = cls;
  } else if (params.joinCode) {
    const code = params.joinCode.trim().toUpperCase();
    targetClass = Object.values(store.classes).find(
      (c) => c.institutionId === normInst && c.joinCode === code,
    );
    if (!targetClass) {
      const existsElsewhere = Object.values(store.classes).some((c) => c.joinCode === code);
      throw Object.assign(
        new Error(
          existsElsewhere
            ? 'Access denied: that join code belongs to another school or college.'
            : `No classroom found with join code "${code}" in your institution.`,
        ),
        { statusCode: existsElsewhere ? 403 : 404 },
      );
    }
  } else {
    throw new Error('classId or joinCode is required.');
  }

  if (targetClass.status !== 'live') {
    throw new Error(
      targetClass.status === 'upcoming'
        ? `${targetClass.subject} has not started yet. Wait for your teacher to start the class.`
        : `${targetClass.subject} is currently ${targetClass.status}.`,
    );
  }

  const existingAtt = store.attendance[params.studentId];
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (existingAtt && existingAtt.status === 'active' && existingAtt.classId !== targetClass.id) {
    const prevClass = store.classes[existingAtt.classId];
    const lastHbMs =
      typeof existingAtt.lastHeartbeatAt === 'string'
        ? Date.parse(existingAtt.lastHeartbeatAt)
        : 0;
    const lockFresh = nowMs - lastHbMs < 5 * 60 * 1000;
    if (prevClass && prevClass.status === 'live' && lockFresh) {
      throw Object.assign(
        new Error(
          `You are already attending ${existingAtt.subject}. Please finish or leave your current class before joining another class.`,
        ),
        { statusCode: 409 },
      );
    }
  }

  if (existingAtt && existingAtt.status === 'active' && existingAtt.classId === targetClass.id) {
    existingAtt.tabSessionId = params.tabSessionId.slice(0, 128);
    existingAtt.lastHeartbeatAt = nowIso;
    existingAtt.updatedAt = nowIso;
    saveStore();
    return existingAtt;
  }

  const record: ClassAttendanceRecord = {
    studentId: params.studentId,
    institutionId: normInst,
    classId: targetClass.id,
    subject: targetClass.subject,
    className: targetClass.className,
    status: 'active',
    tabSessionId: params.tabSessionId.slice(0, 128),
    joinedAt: nowIso,
    lastHeartbeatAt: nowIso,
    updatedAt: nowIso,
  };
  store.attendance[params.studentId] = record;
  const attendeeSet = new Set(store.classAttendees[targetClass.id] ?? []);
  attendeeSet.add(params.studentId);
  store.classAttendees[targetClass.id] = Array.from(attendeeSet);
  targetClass.connectedCount = Math.max(0, targetClass.connectedCount) + 1;
  targetClass.updatedAt = nowIso;
  saveStore();
  return record;
}

export function leaveInstitutionLiveClass(studentId: string): void {
  const att = store.attendance[studentId];
  if (!att || att.status !== 'active') return;
  const nowIso = new Date().toISOString();
  att.status = 'left';
  att.lastHeartbeatAt = nowIso;
  att.updatedAt = nowIso;
  const cls = store.classes[att.classId];
  if (cls && cls.connectedCount > 0) {
    cls.connectedCount -= 1;
    cls.updatedAt = nowIso;
  }
  saveStore();
}

export function heartbeatInstitutionAttendance(studentId: string): void {
  const att = store.attendance[studentId];
  if (!att || att.status !== 'active') return;
  const nowIso = new Date().toISOString();
  att.lastHeartbeatAt = nowIso;
  att.updatedAt = nowIso;
  saveStore();
}

// --- Feedback, Doubts, Quizzes, Recordings & Progress ---

export function submitInstitutionFeedback(params: {
  institutionId: string;
  classId: string;
  topicId: string;
  studentId: string;
  kind: PulseKind;
  phase?: 'initial' | 'after';
}): StudentFeedbackRecord {
  assertClassInInstitution(params.institutionId, params.classId);
  const phase = params.phase ?? 'initial';
  const id = `${params.classId}_${params.topicId}_${params.studentId}_${phase}`.slice(0, 150);
  const rec: StudentFeedbackRecord = {
    id,
    institutionId: normalizeInstitutionId(params.institutionId),
    classId: params.classId,
    topicId: params.topicId,
    studentId: params.studentId,
    kind: params.kind,
    phase,
    updatedAt: new Date().toISOString(),
  };
  store.feedback[id] = rec;
  recordLiveAttendanceParticipant(params.classId, params.studentId);
  saveStore();
  return rec;
}

export function submitInstitutionDoubt(params: {
  institutionId: string;
  classId: string;
  topicId: string;
  studentId: string;
  text: string;
}): AnonymousDoubtRecord {
  assertClassInInstitution(params.institutionId, params.classId);
  const clean = params.text.trim().slice(0, 500);
  if (clean.length < 2) throw new Error('Doubt text must be at least 2 characters.');
  const id = makeId('dbt');
  const nowIso = new Date().toISOString();
  const doubt: StoredDoubt = {
    id,
    institutionId: normalizeInstitutionId(params.institutionId),
    classId: params.classId,
    topicId: params.topicId,
    studentId: params.studentId,
    text: clean,
    upvoteCount: 1,
    addressed: false,
    upvoterIds: [params.studentId],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  store.doubts[id] = doubt;
  recordLiveAttendanceParticipant(params.classId, params.studentId);
  saveStore();
  const { upvoterIds: _u, ...pub } = doubt;
  return pub;
}

export function toggleInstitutionDoubtUpvote(params: {
  institutionId: string;
  doubtId: string;
  studentId: string;
}): AnonymousDoubtRecord {
  const doubt = store.doubts[params.doubtId];
  if (!doubt || doubt.institutionId !== normalizeInstitutionId(params.institutionId)) {
    throw Object.assign(new Error('Doubt not found in your institution.'), { statusCode: 403 });
  }
  const idx = doubt.upvoterIds.indexOf(params.studentId);
  if (idx >= 0) {
    doubt.upvoterIds.splice(idx, 1);
    doubt.upvoteCount = Math.max(1, doubt.upvoteCount - 1);
  } else {
    doubt.upvoterIds.push(params.studentId);
    doubt.upvoteCount += 1;
  }
  doubt.updatedAt = new Date().toISOString();
  saveStore();
  const { upvoterIds: _u, ...pub } = doubt;
  return pub;
}

export function updateInstitutionDoubtTeacherAction(params: {
  institutionId: string;
  doubtId: string;
  callerUid: string;
  isAdmin: boolean;
  addressed?: boolean;
  aiQuickAnswer?: string;
}): AnonymousDoubtRecord {
  const doubt = store.doubts[params.doubtId];
  if (!doubt || doubt.institutionId !== normalizeInstitutionId(params.institutionId)) {
    throw Object.assign(new Error('Doubt not found in your institution.'), { statusCode: 403 });
  }
  const cls = store.classes[doubt.classId];
  if (!params.isAdmin && (!cls || cls.teacherId !== params.callerUid)) {
    throw Object.assign(new Error('Only the class teacher can update doubts.'), { statusCode: 403 });
  }
  if (typeof params.addressed === 'boolean') doubt.addressed = params.addressed;
  if (params.aiQuickAnswer !== undefined) doubt.aiQuickAnswer = params.aiQuickAnswer.slice(0, 1500);
  doubt.updatedAt = new Date().toISOString();
  saveStore();
  const { upvoterIds: _u, ...pub } = doubt;
  return pub;
}

export function launchInstitutionFollowUpQuiz(params: {
  institutionId: string;
  classId: string;
  topicId: string;
  topicTitle: string;
  callerUid: string;
  isAdmin: boolean;
  beforeUnderstandingPct: number;
  beforeTotalVotes: number;
  questions: PracticeQuestion[];
}): QuizRecord {
  const cls = assertClassInInstitution(params.institutionId, params.classId);
  if (!params.isAdmin && cls.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can launch follow-up quizzes.'), {
      statusCode: 403,
    });
  }
  const quizId = makeId('quiz');
  const nowIso = new Date().toISOString();
  const quiz: QuizRecord = {
    id: quizId,
    institutionId: cls.institutionId,
    classId: cls.id,
    topicId: params.topicId,
    topicTitle: params.topicTitle.trim().slice(0, 200),
    teacherId: cls.teacherId,
    status: 'live',
    beforeUnderstandingPct: Math.max(0, Math.min(100, Math.round(params.beforeUnderstandingPct))),
    beforeTotalVotes: Math.max(0, params.beforeTotalVotes),
    questions: params.questions.slice(0, 5),
    createdAt: nowIso,
  };
  store.quizzes[quizId] = quiz;
  cls.activeQuizId = quizId;
  cls.updatedAt = nowIso;
  const topic = store.topics[params.topicId];
  if (topic) topic.status = 're_explained';
  saveStore();
  return quiz;
}

export function closeInstitutionFollowUpQuiz(params: {
  institutionId: string;
  classId: string;
  quizId: string;
  callerUid: string;
  isAdmin: boolean;
}): void {
  const cls = assertClassInInstitution(params.institutionId, params.classId);
  if (!params.isAdmin && cls.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can close quizzes.'), { statusCode: 403 });
  }
  const quiz = store.quizzes[params.quizId];
  if (!quiz || quiz.classId !== cls.id) throw new Error('Quiz not found.');
  const nowIso = new Date().toISOString();
  quiz.status = 'closed';
  quiz.closedAt = nowIso;
  cls.activeQuizId = '';
  cls.updatedAt = nowIso;
  saveStore();
}

export function submitInstitutionQuizResponse(params: {
  institutionId: string;
  studentId: string;
  classId: string;
  quizId: string;
  understandingAfter: 'clear' | 'still_unsure';
  answers: number[];
}): LearningProgressRecord {
  const cls = assertClassInInstitution(params.institutionId, params.classId);
  const quiz = store.quizzes[params.quizId];
  if (!quiz || quiz.classId !== cls.id) {
    throw new Error('Quiz not found.');
  }
  let score = 0;
  quiz.questions.forEach((q, idx) => {
    if (params.answers[idx] === q.correctIndex) score += 1;
  });
  const nowIso = new Date().toISOString();
  const progressId = `${params.studentId}_quiz_${quiz.id}`.slice(0, 150);
  const progress: LearningProgressRecord = {
    id: progressId,
    institutionId: cls.institutionId,
    studentId: params.studentId,
    classId: cls.id,
    subject: cls.subject,
    kind: 'quiz_submission',
    quizId: quiz.id,
    understandingAfter: params.understandingAfter === 'clear' ? 'clear' : 'still_unsure',
    score,
    totalQuestions: quiz.questions.length,
    answers: params.answers.slice(0, 10),
    updatedAt: nowIso,
  };
  store.progress[progressId] = progress;

  const afterFeedbackId = `${cls.id}_${quiz.topicId}_${params.studentId}_after`.slice(0, 150);
  store.feedback[afterFeedbackId] = {
    id: afterFeedbackId,
    institutionId: cls.institutionId,
    classId: cls.id,
    topicId: quiz.topicId,
    studentId: params.studentId,
    kind: params.understandingAfter === 'clear' ? 'understanding' : 'confused',
    phase: 'after',
    updatedAt: nowIso,
  };

  saveStore();
  return progress;
}

export function createInstitutionRecording(params: {
  institutionId: string;
  recordingId: string;
  classId: string;
  callerUid: string;
  isAdmin: boolean;
  accessScope: 'enrolled_subject' | 'restricted_list';
  allowedStudentIds?: string[];
  retentionDays?: number;
  topic?: string;
  recordedDate?: string;
}): ClassRecordingRecord {
  const cls = assertClassInInstitution(params.institutionId, params.classId);
  if (!params.isAdmin && cls.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can record this class.'), {
      statusCode: 403,
    });
  }
  const retentionDays = Math.min(365, Math.max(1, params.retentionDays ?? 90));
  const nowIso = new Date().toISOString();
  const expiresIso = new Date(Date.now() + retentionDays * 86_400_000).toISOString();

  const rec: ClassRecordingRecord = {
    id: params.recordingId,
    institutionId: cls.institutionId,
    classId: cls.id,
    teacherId: cls.teacherId,
    teacherName: cls.teacherName,
    subject: cls.subject,
    className: cls.className,
    topic: (params.topic || '').trim().slice(0, 200) || cls.topic,
    recordedDate: (params.recordedDate || '').trim().slice(0, 20) || cls.scheduledDate,
    status: 'RECORDING',
    accessScope: params.accessScope === 'restricted_list' ? 'restricted_list' : 'enrolled_subject',
    allowedStudentIds: sanitizeList(params.allowedStudentIds, 100, 128),
    storagePath: `/api/recordings/${params.recordingId}/stream`,
    viewCount: 0,
    viewerIds: [],
    durationSec: 0,
    fileSizeBytes: 0,
    consentConfirmed: true,
    retentionDays,
    expiresAt: expiresIso,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  store.recordings[params.recordingId] = rec;
  cls.recordingStatus = 'RECORDING';
  cls.updatedAt = nowIso;
  saveStore();
  return rec;
}

export function markRecordingMediaUploaded(
  recordingId: string,
  fileSizeBytes: number,
  meta?: { mimeType?: string; mediaExt?: string },
): ClassRecordingRecord | null {
  const rec = store.recordings[recordingId];
  if (!rec) return null;
  rec.fileSizeBytes = Math.max(0, Math.round(fileSizeBytes));
  rec.storagePath = `/api/recordings/${recordingId}/stream`;
  if (meta?.mimeType) rec.mimeType = meta.mimeType.slice(0, 100);
  if (meta?.mediaExt) rec.mediaExt = meta.mediaExt.slice(0, 16);
  rec.updatedAt = new Date().toISOString();
  saveStore();
  return rec;
}

export function markRecordingThumbnailSaved(recordingId: string, thumbnailPath: string): ClassRecordingRecord | null {
  const rec = store.recordings[recordingId];
  if (!rec) return null;
  rec.thumbnailPath = thumbnailPath.slice(0, 300);
  rec.updatedAt = new Date().toISOString();
  saveStore();
  return rec;
}

export function updateInstitutionRecording(params: {
  institutionId: string;
  recordingId: string;
  callerUid: string;
  isAdmin: boolean;
  status?: RecordingStatus;
  durationSec?: number;
  fileSizeBytes?: number;
  thumbnailPath?: string;
  failureReason?: string;
  accessScope?: 'enrolled_subject' | 'restricted_list';
  allowedStudentIds?: string[];
  retentionDays?: number;
}): ClassRecordingRecord {
  const rec = store.recordings[params.recordingId];
  if (!rec || rec.institutionId !== normalizeInstitutionId(params.institutionId)) {
    throw Object.assign(new Error('Recording not found in your institution.'), { statusCode: 403 });
  }
  if (!params.isAdmin && rec.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can update this recording.'), {
      statusCode: 403,
    });
  }

  let nextStatus: ClassRecordingRecord['status'] | undefined;
  if (params.status && normalizeRecordingStatus(params.status) !== 'IDLE') {
    nextStatus = normalizeClassRecordingStatus(params.status);
    if (nextStatus === 'AVAILABLE') {
      const savedBytes = getSavedRecordingMediaSize(rec.id);
      if (savedBytes < 128) {
        throw Object.assign(
          new Error('Recording video file has not been saved to storage yet.'),
          { statusCode: 400 },
        );
      }
      rec.fileSizeBytes = savedBytes;
      rec.storagePath = `/api/recordings/${rec.id}/stream`;
      delete rec.failureReason;
    } else if (nextStatus !== 'FAILED') {
      delete rec.failureReason;
    }
    rec.status = nextStatus;
  }

  if (typeof params.durationSec === 'number') rec.durationSec = Math.max(0, Math.round(params.durationSec));
  if (typeof params.fileSizeBytes === 'number') rec.fileSizeBytes = Math.max(0, Math.round(params.fileSizeBytes));
  if (params.thumbnailPath) rec.thumbnailPath = params.thumbnailPath.trim().slice(0, 300);
  if (params.failureReason !== undefined && (!nextStatus || nextStatus === 'FAILED')) {
    const cleanReason = params.failureReason.trim().slice(0, 400);
    if (cleanReason) rec.failureReason = cleanReason;
    else delete rec.failureReason;
  }
  if (params.accessScope) rec.accessScope = params.accessScope;
  if (params.allowedStudentIds) rec.allowedStudentIds = sanitizeList(params.allowedStudentIds, 100, 128);
  if (typeof params.retentionDays === 'number') {
    const days = Math.min(365, Math.max(1, params.retentionDays));
    rec.retentionDays = days;
    rec.expiresAt = new Date(Date.now() + days * 86_400_000).toISOString();
  }
  rec.updatedAt = new Date().toISOString();

  const cls = store.classes[rec.classId];
  if (cls && nextStatus) {
    cls.recordingStatus = nextStatus;
    cls.updatedAt = rec.updatedAt;
  }
  saveStore();
  return rec;
}

export function deleteInstitutionRecording(params: {
  institutionId: string;
  recordingId: string;
  callerUid: string;
  isAdmin: boolean;
}): void {
  const rec = store.recordings[params.recordingId];
  if (!rec || rec.institutionId !== normalizeInstitutionId(params.institutionId)) {
    throw Object.assign(new Error('Recording not found in your institution.'), { statusCode: 403 });
  }
  if (!params.isAdmin && rec.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can delete this recording.'), {
      statusCode: 403,
    });
  }
  delete store.recordings[params.recordingId];
  saveStore();
}

function trackRecordingViewer(rec: ClassRecordingRecord, studentId: string): boolean {
  if (!studentId) return false;
  const list = Array.isArray(rec.viewerIds) ? [...rec.viewerIds] : [];
  if (list.includes(studentId)) return false;
  list.push(studentId);
  rec.viewerIds = list;
  rec.viewCount = list.length;
  return true;
}

export function saveInstitutionVideoProgress(params: {
  institutionId: string;
  studentId: string;
  recordingId: string;
  lastPositionSec: number;
  durationSec: number;
  completed: boolean;
}): LearningProgressRecord {
  const rec = store.recordings[params.recordingId];
  if (!rec || rec.institutionId !== normalizeInstitutionId(params.institutionId)) {
    throw Object.assign(new Error('Recording not found in your institution.'), { statusCode: 403 });
  }
  const progressId = `${params.studentId}_rec_${rec.id}`.slice(0, 150);
  const prev = store.progress[progressId];
  const progress: LearningProgressRecord = {
    id: progressId,
    institutionId: rec.institutionId,
    studentId: params.studentId,
    classId: rec.classId,
    subject: rec.subject,
    kind: 'video_resume',
    recordingId: rec.id,
    lastPositionSec: Math.max(0, Number(params.lastPositionSec.toFixed(1))),
    durationSec: Math.max(0, Number(params.durationSec.toFixed(1))),
    completed: Boolean(params.completed || prev?.completed),
    updatedAt: new Date().toISOString(),
  };
  store.progress[progressId] = progress;
  trackRecordingViewer(rec, params.studentId);
  saveStore();
  return progress;
}

export function ensureStudentRecordingWatchRecorded(params: {
  institutionId: string;
  studentId: string;
  recordingId: string;
}): boolean {
  const rec = store.recordings[params.recordingId];
  if (!rec || rec.institutionId !== normalizeInstitutionId(params.institutionId)) return false;
  const trackedNewViewer = trackRecordingViewer(rec, params.studentId);
  const progressId = `${params.studentId}_rec_${rec.id}`.slice(0, 150);
  if (store.progress[progressId]) {
    if (trackedNewViewer) saveStore();
    return trackedNewViewer;
  }
  store.progress[progressId] = {
    id: progressId,
    institutionId: rec.institutionId,
    studentId: params.studentId,
    classId: rec.classId,
    subject: rec.subject,
    kind: 'video_resume',
    recordingId: rec.id,
    lastPositionSec: 0,
    durationSec: rec.durationSec || 0,
    completed: false,
    updatedAt: new Date().toISOString(),
  };
  saveStore();
  return true;
}

// --- Study Materials & Lecture Notes Storage ---

function isStudentAuthorizedForMaterial(
  mat: ClassMaterialRecord,
  params: {
    uid: string;
    enrolledSubjects: string[];
    assignedClasses?: string[];
  },
): boolean {
  if (params.enrolledSubjects.length === 0 && (params.assignedClasses ?? []).length === 0) {
    return true;
  }
  const normSubj = normalizeMatchLabel(mat.subject);
  if (params.enrolledSubjects.some((s) => normalizeMatchLabel(s) === normSubj && normSubj !== '')) {
    return true;
  }
  const normCls = normalizeMatchLabel(mat.className);
  if ((params.assignedClasses ?? []).some((c) => normalizeMatchLabel(c) === normCls && normCls !== '')) {
    return true;
  }
  return didStudentParticipateInClass(params.uid, mat.classId);
}

export function createClassMaterial(params: {
  institutionId: string;
  classId: string;
  callerUid: string;
  isAdmin: boolean;
  title: string;
  description?: string;
  kind: 'file' | 'link';
  externalUrl?: string;
  fileName?: string;
  mimeType?: string;
}): ClassMaterialRecord {
  const cls = assertClassInInstitution(params.institutionId, params.classId);
  if (!params.isAdmin && cls.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can upload materials for this class.'), {
      statusCode: 403,
    });
  }
  const title = params.title.trim().slice(0, 160);
  if (!title) {
    throw Object.assign(new Error('Material title is required.'), { statusCode: 400 });
  }

  let safeUrl: string | undefined;
  if (params.kind === 'link') {
    const raw = (params.externalUrl || '').trim();
    if (!/^https?:\/\/\S+$/i.test(raw)) {
      throw Object.assign(new Error('Please enter a valid http:// or https:// resource link.'), {
        statusCode: 400,
      });
    }
    safeUrl = raw.slice(0, 1000);
  }

  const matId = makeId('mat');
  const nowIso = new Date().toISOString();
  const mat: ClassMaterialRecord = {
    id: matId,
    institutionId: cls.institutionId || normalizeInstitutionId(params.institutionId),
    classId: cls.id,
    subject: cls.subject,
    className: cls.className,
    teacherId: cls.teacherId,
    teacherName: cls.teacherName,
    title,
    description: params.description?.trim().slice(0, 500) || undefined,
    kind: params.kind,
    fileName: params.fileName?.trim().slice(0, 200),
    mimeType: params.mimeType?.trim().slice(0, 120),
    externalUrl: safeUrl,
    downloadPath: params.kind === 'file' ? `/api/materials/${matId}/download` : undefined,
    downloadCount: 0,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  store.materials[matId] = mat;
  saveStore();
  return mat;
}

export function markMaterialUploaded(
  materialId: string,
  meta: { fileSizeBytes: number; fileName: string; mimeType: string },
): ClassMaterialRecord | null {
  const mat = store.materials[materialId];
  if (!mat) return null;
  mat.fileSizeBytes = Math.max(0, Math.round(meta.fileSizeBytes));
  mat.fileName = meta.fileName.slice(0, 200);
  mat.mimeType = meta.mimeType.slice(0, 120);
  mat.downloadPath = `/api/materials/${materialId}/download`;
  mat.updatedAt = new Date().toISOString();
  saveStore();
  return mat;
}

export function canAccessMaterial(params: {
  materialId: string;
  institutionId?: string;
  uid: string;
  role: 'student' | 'teacher' | 'admin';
  enrolledSubjects: string[];
  assignedClasses?: string[];
}): { allowed: boolean; material: ClassMaterialRecord | null; reason?: string } {
  const mat = store.materials[params.materialId] ?? null;
  if (!mat) return { allowed: false, material: null, reason: 'Study material not found.' };
  if (params.role === 'admin') {
    if (params.institutionId && mat.institutionId !== params.institutionId) {
      return { allowed: false, material: mat, reason: 'Cross-institution access denied.' };
    }
    return { allowed: true, material: mat };
  }
  if (!params.institutionId || mat.institutionId !== params.institutionId) {
    return { allowed: false, material: mat, reason: 'Material belongs to another institution.' };
  }
  if (params.role === 'teacher') {
    if (mat.teacherId === params.uid) return { allowed: true, material: mat };
    return { allowed: false, material: mat, reason: 'Only the class teacher can manage this material.' };
  }
  const ok = isStudentAuthorizedForMaterial(mat, params);
  return ok
    ? { allowed: true, material: mat }
    : { allowed: false, material: mat, reason: 'You are not enrolled in this subject.' };
}

export function resolveMaterialFilePath(materialId: string): string | null {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(materialId)) return null;
  fs.mkdirSync(MATERIALS_DIR, { recursive: true });
  const files = fs.readdirSync(MATERIALS_DIR);
  const match = files.find((f) => f === materialId || f.startsWith(`${materialId}.`));
  if (!match || match.endsWith('.tmp')) return null;
  const resolved = path.resolve(MATERIALS_DIR, match);
  if (!resolved.startsWith(MATERIALS_DIR + path.sep) || !fs.existsSync(resolved)) {
    return null;
  }
  return resolved;
}

export function incrementMaterialDownload(materialId: string): void {
  const mat = store.materials[materialId];
  if (!mat) return;
  mat.downloadCount = (mat.downloadCount || 0) + 1;
  saveStore();
}

export function deleteClassMaterial(params: {
  institutionId: string;
  materialId: string;
  callerUid: string;
  isAdmin: boolean;
}): void {
  const normInst = normalizeInstitutionId(params.institutionId);
  const mat = store.materials[params.materialId];
  if (!mat || mat.institutionId !== normInst) {
    throw Object.assign(new Error('Material not found in your institution.'), { statusCode: 404 });
  }
  if (!params.isAdmin && mat.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can delete this study material.'), {
      statusCode: 403,
    });
  }
  const diskPath = resolveMaterialFilePath(mat.id);
  if (diskPath && fs.existsSync(diskPath)) {
    fs.unlinkSync(diskPath);
  }
  delete store.materials[params.materialId];
  saveStore();
}

// --- Post-Class 20-Question Quizzes, Assignment Eligibility & Understanding Reports ---

function recordLiveAttendanceParticipant(classId: string, studentId: string): void {
  if (!classId || !studentId) return;
  const set = new Set(store.classAttendees[classId] ?? []);
  if (!set.has(studentId)) {
    set.add(studentId);
    store.classAttendees[classId] = Array.from(set);
  }
}

export function getStudentClassEligibility(
  studentId: string,
  classId: string,
): QuizEligibilitySource | null {
  const attendedLive =
    (store.classAttendees[classId] ?? []).includes(studentId) ||
    store.attendance[studentId]?.classId === classId ||
    Object.values(store.feedback).some((f) => f.studentId === studentId && f.classId === classId) ||
    Object.values(store.doubts).some((d) => d.studentId === studentId && d.classId === classId) ||
    Object.values(store.progress).some(
      (p) => p.kind === 'quiz_submission' && p.studentId === studentId && p.classId === classId,
    );

  const watchedRecording = Object.values(store.progress).some(
    (p) => p.kind === 'video_resume' && p.studentId === studentId && p.classId === classId,
  );

  if (attendedLive && watchedRecording) return 'both';
  if (attendedLive) return 'live_class';
  if (watchedRecording) return 'recorded_session';
  return null;
}

export function getEligibleStudentsForClass(institutionId: string, classId: string) {
  const normInst = normalizeInstitutionId(institutionId);
  const candidateIds = new Set<string>();

  for (const sid of store.classAttendees[classId] ?? []) {
    candidateIds.add(sid);
  }
  for (const att of Object.values(store.attendance)) {
    if (att.institutionId === normInst && att.classId === classId) {
      candidateIds.add(att.studentId);
    }
  }
  for (const f of Object.values(store.feedback)) {
    if (f.institutionId === normInst && f.classId === classId) {
      candidateIds.add(f.studentId);
    }
  }
  for (const d of Object.values(store.doubts)) {
    if (d.institutionId === normInst && d.classId === classId) {
      candidateIds.add(d.studentId);
    }
  }
  for (const p of Object.values(store.progress)) {
    if (p.institutionId === normInst && p.classId === classId) {
      candidateIds.add(p.studentId);
    }
  }

  const out: Array<{
    studentId: string;
    userId: string;
    name: string;
    rollOrDept: string;
    eligibilitySource: QuizEligibilitySource;
  }> = [];

  for (const studentId of candidateIds) {
    const member = store.members[studentId];
    if (member && member.role !== 'student') continue;
    const elig = getStudentClassEligibility(studentId, classId);
    if (!elig) continue;
    out.push({
      studentId,
      userId: member?.userId || studentId,
      name: member?.name || 'Registered Student',
      rollOrDept: member?.rollOrDept || '',
      eligibilitySource: elig,
    });
  }

  return out.sort((a, b) => a.name.localeCompare(b.name));
}

function sanitizePostClassQuestions(
  rawQuestions: unknown,
  fallbackTopics: string[],
): PostClassQuizQuestion[] {
  if (!Array.isArray(rawQuestions)) {
    throw new Error('Quiz questions must be an array.');
  }
  if (rawQuestions.length > 20) {
    throw new Error('Post-class quiz accepts at most 20 questions.');
  }
  const defaultTopic = fallbackTopics[0] || 'Core Lesson Concept';
  return rawQuestions.map((item, idx) => {
    const q = (item ?? {}) as Partial<PostClassQuizQuestion>;
    const prompt = String(q.question || '').trim().slice(0, 600);
    if (!prompt) {
      throw new Error(`Question ${idx + 1} is missing its question text.`);
    }
    const opts = Array.isArray(q.options)
      ? q.options.map((o) => String(o || '').trim().slice(0, 300)).filter(Boolean).slice(0, 4)
      : [];
    if (opts.length < 2) {
      throw new Error(`Question ${idx + 1} must include at least 2 answer options.`);
    }
    const rawIdx = typeof q.correctIndex === 'number' ? Math.round(q.correctIndex) : 0;
    if (rawIdx < 0 || rawIdx >= opts.length) {
      throw new Error(`Question ${idx + 1} has an out-of-range correct answer option.`);
    }
    return {
      id: typeof q.id === 'string' && q.id.trim() ? q.id.trim().slice(0, 128) : `pcq_${idx + 1}_${crypto.randomBytes(2).toString('hex')}`,
      topicTitle: String(q.topicTitle || fallbackTopics[idx % Math.max(1, fallbackTopics.length)] || defaultTopic)
        .trim()
        .slice(0, 160),
      question: prompt,
      options: opts,
      correctIndex: rawIdx,
      explanation: String(q.explanation || '').trim().slice(0, 500),
    };
  });
}

export function saveOrPublishPostClassQuiz(params: {
  institutionId: string;
  quizId?: string;
  classId: string;
  callerUid: string;
  isAdmin: boolean;
  title?: string;
  sourceMode?: 'manual' | 'uploaded' | 'ai_assisted' | 'mixed';
  publish: boolean;
  allowRetakes?: boolean;
  questions: PostClassQuizQuestion[];
}): PostClassQuiz {
  const cls = assertClassInInstitution(params.institutionId, params.classId);
  if (!params.isAdmin && cls.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can manage quizzes for this class.'), {
      statusCode: 403,
    });
  }
  if (cls.mode !== 'online') {
    throw Object.assign(
      new Error('Post-class 20-question quizzes apply to online classes.'),
      { statusCode: 400 },
    );
  }
  if (params.publish && cls.status === 'upcoming') {
    throw Object.assign(
      new Error('Start and complete the online class before publishing its post-class quiz.'),
      { statusCode: 400 },
    );
  }

  const classTopicsList = Object.values(store.topics)
    .filter((t) => t.classId === cls.id)
    .sort((a, b) => a.order - b.order)
    .map((t) => t.title);
  const fallbackTopics = classTopicsList.length > 0 ? classTopicsList : [cls.topic || 'Core Concepts'];
  const cleanQuestions = sanitizePostClassQuestions(params.questions, fallbackTopics);

  if (params.publish && cleanQuestions.length !== 20) {
    throw Object.assign(
      new Error(
        `Exactly 20 quiz questions are required before publishing (currently ${cleanQuestions.length}/20).`,
      ),
      { statusCode: 400 },
    );
  }

  const existing =
    (params.quizId && store.postClassQuizzes[params.quizId]) ||
    Object.values(store.postClassQuizzes).find((q) => q.classId === cls.id && q.institutionId === cls.institutionId);

  if (existing && existing.status === 'published' && !params.publish) {
    throw new Error('Published quizzes cannot be reverted to draft.');
  }

  const quizId = existing?.id ?? makeId('pcquiz');
  const nowIso = new Date().toISOString();
  const topicsCovered = Array.from(
    new Set([...fallbackTopics, ...cleanQuestions.map((q) => q.topicTitle)]),
  ).slice(0, 30);

  const quiz: PostClassQuiz = {
    id: quizId,
    institutionId: cls.institutionId || normalizeInstitutionId(params.institutionId),
    classId: cls.id,
    subject: cls.subject,
    className: cls.className,
    teacherId: cls.teacherId,
    teacherName: cls.teacherName,
    title:
      (params.title || '').trim().slice(0, 200) ||
      `${cls.subject} — Post-Class Assessment (${cls.className})`,
    topicsCovered,
    sourceMode: params.sourceMode ?? existing?.sourceMode ?? 'manual',
    status: params.publish ? 'published' : existing?.status ?? 'draft',
    mandatory: true,
    allowRetakes:
      typeof params.allowRetakes === 'boolean'
        ? params.allowRetakes
        : Boolean(existing?.allowRetakes),
    questions: cleanQuestions,
    createdAt: existing?.createdAt ?? nowIso,
    ...(params.publish ? { publishedAt: existing?.publishedAt ?? nowIso } : {}),
    updatedAt: nowIso,
  };

  store.postClassQuizzes[quizId] = quiz;
  saveStore();
  return quiz;
}

export function updatePostClassQuizSettings(params: {
  institutionId: string;
  quizId: string;
  callerUid: string;
  isAdmin: boolean;
  allowRetakes: boolean;
}): PostClassQuiz {
  const normInst = normalizeInstitutionId(params.institutionId);
  const quiz = store.postClassQuizzes[params.quizId];
  if (!quiz || quiz.institutionId !== normInst) {
    throw Object.assign(new Error('Quiz not found in your institution.'), { statusCode: 404 });
  }
  if (!params.isAdmin && quiz.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can update quiz settings.'), {
      statusCode: 403,
    });
  }
  quiz.allowRetakes = Boolean(params.allowRetakes);
  quiz.updatedAt = new Date().toISOString();
  saveStore();
  return quiz;
}

export function deletePostClassQuiz(params: {
  institutionId: string;
  quizId: string;
  callerUid: string;
  isAdmin: boolean;
}): void {
  const normInst = normalizeInstitutionId(params.institutionId);
  const quiz = store.postClassQuizzes[params.quizId];
  if (!quiz || quiz.institutionId !== normInst) {
    throw Object.assign(new Error('Quiz not found in your institution.'), { statusCode: 404 });
  }
  if (!params.isAdmin && quiz.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can delete this quiz.'), { statusCode: 403 });
  }
  delete store.postClassQuizzes[params.quizId];
  for (const [subId, sub] of Object.entries(store.postClassQuizSubmissions)) {
    if (sub.quizId === params.quizId) {
      delete store.postClassQuizSubmissions[subId];
    }
  }
  saveStore();
}

function classifyUnderstandingLevel(pct: number): UnderstandingLevel {
  if (pct >= 80) return 'Strong Understanding';
  if (pct >= 60) return 'Good / Developing';
  if (pct >= 40) return 'Needs Review';
  return 'Critical Gap';
}

function buildAutomatedAnalysisSummary(params: {
  studentName: string;
  score: number;
  totalQuestions: number;
  percentage: number;
  level: UnderstandingLevel;
  strongTopics: string[];
  weakTopics: string[];
  eligibilitySource: QuizEligibilitySource;
}): string {
  const attendanceLabel =
    params.eligibilitySource === 'both'
      ? 'attended the live class and watched the recording'
      : params.eligibilitySource === 'live_class'
        ? 'attended the live online class'
        : 'watched the recorded session';

  const strongNote =
    params.strongTopics.length > 0
      ? `Demonstrated solid mastery in ${params.strongTopics.join(', ')}.`
      : '';
  const weakNote =
    params.weakTopics.length > 0
      ? `Targeted follow-up recommended on ${params.weakTopics.join(', ')}.`
      : 'No major topic gaps detected across the lesson concepts.';

  return `${params.studentName} ${attendanceLabel} and scored ${params.score}/${params.totalQuestions} (${params.percentage}% — ${params.level}). ${strongNote} ${weakNote}`.trim();
}

export function submitPostClassQuizAnswers(params: {
  institutionId: string;
  quizId: string;
  studentId: string;
  studentUserId?: string;
  studentName: string;
  answers: number[];
}): PostClassQuizSubmission {
  const normInst = normalizeInstitutionId(params.institutionId);
  const quiz = store.postClassQuizzes[params.quizId];
  if (!quiz || quiz.institutionId !== normInst) {
    throw Object.assign(new Error('Quiz not found in your institution.'), { statusCode: 404 });
  }
  if (quiz.status !== 'published') {
    throw Object.assign(new Error('This quiz has not been published yet.'), { statusCode: 400 });
  }

  const eligibility = getStudentClassEligibility(params.studentId, quiz.classId);
  if (!eligibility) {
    throw Object.assign(
      new Error(
        'Access denied: this post-class quiz is assigned only to students who attended the live class or watched the recorded session.',
      ),
      { statusCode: 403 },
    );
  }

  const subId = `${quiz.id}__${params.studentId}`;
  const previousSubmission = store.postClassQuizSubmissions[subId];
  if (previousSubmission && !quiz.allowRetakes) {
    throw Object.assign(
      new Error('You have already completed and submitted this quiz. Retakes are disabled by your teacher.'),
      { statusCode: 409 },
    );
  }

  if (!Array.isArray(params.answers) || params.answers.length !== quiz.questions.length) {
    throw Object.assign(
      new Error(`Please answer all ${quiz.questions.length} quiz questions before submitting.`),
      { statusCode: 400 },
    );
  }

  const cleanAnswers = params.answers.map((ans, idx) => {
    const q = quiz.questions[idx];
    const num = Number(ans);
    if (!Number.isInteger(num) || num < 0 || num >= q.options.length) {
      throw Object.assign(new Error(`Please select a valid answer for Question ${idx + 1}.`), {
        statusCode: 400,
      });
    }
    return num;
  });

  let score = 0;
  const topicTallies = new Map<string, { correct: number; total: number }>();

  quiz.questions.forEach((q, idx) => {
    const isCorrect = cleanAnswers[idx] === q.correctIndex;
    if (isCorrect) score += 1;
    const topicKey = q.topicTitle || 'Core Concept';
    const cur = topicTallies.get(topicKey) ?? { correct: 0, total: 0 };
    cur.total += 1;
    if (isCorrect) cur.correct += 1;
    topicTallies.set(topicKey, cur);
  });

  const totalQuestions = quiz.questions.length;
  const percentage = totalQuestions > 0 ? Math.round((score / totalQuestions) * 100) : 0;
  const understandingLevel = classifyUnderstandingLevel(percentage);

  const topicBreakdown: TopicMasteryBreakdown[] = Array.from(topicTallies.entries()).map(
    ([topicTitle, t]) => {
      const pct = Math.round((t.correct / Math.max(1, t.total)) * 100);
      return {
        topicTitle,
        correct: t.correct,
        total: t.total,
        pct,
        status: pct >= 75 ? 'mastered' : pct >= 50 ? 'developing' : 'needs_attention',
      };
    },
  );

  const strongTopics = topicBreakdown.filter((t) => t.pct >= 75).map((t) => t.topicTitle);
  const weakTopics = topicBreakdown.filter((t) => t.pct < 50).map((t) => t.topicTitle);
  const analysisSummary = buildAutomatedAnalysisSummary({
    studentName: params.studentName,
    score,
    totalQuestions,
    percentage,
    level: understandingLevel,
    strongTopics,
    weakTopics,
    eligibilitySource: eligibility,
  });

  const submission: PostClassQuizSubmission = {
    id: subId,
    institutionId: quiz.institutionId,
    quizId: quiz.id,
    classId: quiz.classId,
    studentId: params.studentId,
    studentUserId: params.studentUserId,
    studentName: params.studentName,
    eligibilitySource: eligibility,
    answers: cleanAnswers,
    score,
    totalQuestions,
    percentage,
    understandingLevel,
    topicBreakdown,
    strongTopics,
    weakTopics,
    analysisSummary,
    attemptCount: (previousSubmission?.attemptCount ?? 0) + 1,
    submittedAt: new Date().toISOString(),
  };

  store.postClassQuizSubmissions[subId] = submission;
  saveStore();
  return submission;
}

export function buildPostClassQuizReport(quiz: PostClassQuiz): TeacherPostClassQuizReport {
  const eligibleBase = getEligibleStudentsForClass(quiz.institutionId, quiz.classId);
  const submissionsForQuiz = Object.values(store.postClassQuizSubmissions).filter(
    (s) => s.quizId === quiz.id,
  );
  const subByStudent = new Map(submissionsForQuiz.map((s) => [s.studentId, s]));

  // Include any submitter even if roster metadata changed
  const eligibleMap = new Map(eligibleBase.map((e) => [e.studentId, e]));
  for (const sub of submissionsForQuiz) {
    if (!eligibleMap.has(sub.studentId)) {
      eligibleMap.set(sub.studentId, {
        studentId: sub.studentId,
        userId: sub.studentUserId || sub.studentId,
        name: sub.studentName,
        rollOrDept: '',
        eligibilitySource: sub.eligibilitySource,
      });
    }
  }

  const eligibleStudents = Array.from(eligibleMap.values())
    .map((stu) => {
      const sub = subByStudent.get(stu.studentId) ?? null;
      return {
        ...stu,
        completed: Boolean(sub),
        submission: sub,
      };
    })
    .sort((a, b) => Number(b.completed) - Number(a.completed) || a.name.localeCompare(b.name));

  const eligibleCount = eligibleStudents.length;
  const completedEntries = eligibleStudents.filter((e) => e.completed && e.submission);
  const completedCount = completedEntries.length;
  const pendingCount = Math.max(0, eligibleCount - completedCount);
  const completionRatePct =
    eligibleCount > 0 ? Math.round((completedCount / eligibleCount) * 100) : 0;

  const averageScore =
    completedCount > 0
      ? Number(
          (
            completedEntries.reduce((acc, e) => acc + (e.submission?.score ?? 0), 0) /
            completedCount
          ).toFixed(1),
        )
      : null;
  const averagePct =
    completedCount > 0
      ? Math.round(
          completedEntries.reduce((acc, e) => acc + (e.submission?.percentage ?? 0), 0) /
            completedCount,
        )
      : null;

  const understandingDistribution = {
    strong: completedEntries.filter((e) => e.submission?.understandingLevel === 'Strong Understanding').length,
    developing: completedEntries.filter((e) => e.submission?.understandingLevel === 'Good / Developing').length,
    needsReview: completedEntries.filter((e) => e.submission?.understandingLevel === 'Needs Review').length,
    criticalGap: completedEntries.filter((e) => e.submission?.understandingLevel === 'Critical Gap').length,
  };

  const topicQuestionMap = new Map<string, { qIndices: number[] }>();
  quiz.questions.forEach((q, idx) => {
    const key = q.topicTitle || 'Core Concept';
    const cur = topicQuestionMap.get(key) ?? { qIndices: [] };
    cur.qIndices.push(idx);
    topicQuestionMap.set(key, cur);
  });

  const topicAnalysis = Array.from(topicQuestionMap.entries()).map(([topicTitle, info]) => {
    if (completedCount === 0) {
      return {
        topicTitle,
        questionCount: info.qIndices.length,
        avgAccuracyPct: null,
        status: 'moderate' as const,
      };
    }
    let correctTotal = 0;
    let attemptTotal = 0;
    for (const entry of completedEntries) {
      const ans = entry.submission?.answers ?? [];
      for (const qi of info.qIndices) {
        attemptTotal += 1;
        if (ans[qi] === quiz.questions[qi]?.correctIndex) {
          correctTotal += 1;
        }
      }
    }
    const avgAccuracyPct = attemptTotal > 0 ? Math.round((correctTotal / attemptTotal) * 100) : 0;
    return {
      topicTitle,
      questionCount: info.qIndices.length,
      avgAccuracyPct,
      status:
        avgAccuracyPct >= 75
          ? ('strong' as const)
          : avgAccuracyPct >= 50
            ? ('moderate' as const)
            : ('weak' as const),
    };
  });

  const questionAnalysis = quiz.questions.map((q, index) => {
    let correct = 0;
    for (const entry of completedEntries) {
      if (entry.submission?.answers[index] === q.correctIndex) {
        correct += 1;
      }
    }
    const accuracyPct = completedCount > 0 ? Math.round((correct / completedCount) * 100) : null;
    return {
      questionId: q.id,
      index,
      topicTitle: q.topicTitle,
      question: q.question,
      correctIndex: q.correctIndex,
      accuracyPct,
      attemptCount: completedCount,
    };
  });

  return {
    quiz,
    eligibleStudents,
    eligibleCount,
    completedCount,
    pendingCount,
    completionRatePct,
    averageScore,
    averagePct,
    understandingDistribution,
    topicAnalysis,
    questionAnalysis,
  };
}

export function getPostClassQuizReportForTeacher(params: {
  institutionId: string;
  quizId: string;
  callerUid: string;
  isAdmin: boolean;
}): TeacherPostClassQuizReport {
  const normInst = normalizeInstitutionId(params.institutionId);
  const quiz = store.postClassQuizzes[params.quizId];
  if (!quiz || quiz.institutionId !== normInst) {
    throw Object.assign(new Error('Quiz not found in your institution.'), { statusCode: 404 });
  }
  if (!params.isAdmin && quiz.teacherId !== params.callerUid) {
    throw Object.assign(new Error('Only the owning teacher can view this quiz report.'), {
      statusCode: 403,
    });
  }
  return buildPostClassQuizReport(quiz);
}

export function recordFeedbackAttendee(classId: string, studentId: string): void {
  recordLiveAttendanceParticipant(classId, studentId);
}

export function computeTeacherAnalyticsSummary(
  institutionId: string,
  teacherId: string,
  isAdmin: boolean,
): TeacherClassAnalyticsSummary {
  const normInst = normalizeInstitutionId(institutionId);
  const teacherClasses = Object.values(store.classes).filter(
    (c) => c.institutionId === normInst && (isAdmin || c.teacherId === teacherId),
  );
  const classIds = new Set(teacherClasses.map((c) => c.id));

  const students = Object.values(store.members).filter(
    (m) => m.institutionId === normInst && m.role === 'student',
  );

  const recordings = Object.values(store.recordings).filter(
    (r) =>
      r.institutionId === normInst &&
      (isAdmin || r.teacherId === teacherId) &&
      normalizeClassRecordingStatus(r.status) === 'AVAILABLE',
  );
  const recordingIds = new Set(recordings.map((r) => r.id));

  const publishedQuizzes = Object.values(store.postClassQuizzes).filter(
    (q) =>
      q.institutionId === normInst &&
      q.status === 'published' &&
      (isAdmin || q.teacherId === teacherId),
  );

  const teacherPulses = Object.values(store.feedback).filter(
    (f) => f.institutionId === normInst && classIds.has(f.classId),
  );
  const teacherDoubts = Object.values(store.doubts).filter(
    (d) => d.institutionId === normInst && classIds.has(d.classId),
  );
  const teacherVideoProgress = Object.values(store.progress).filter(
    (p) =>
      p.institutionId === normInst &&
      p.kind === 'video_resume' &&
      (classIds.has(p.classId) || (p.recordingId && recordingIds.has(p.recordingId))),
  );

  let totalAttendanceRecords = 0;
  let totalParticipationEvents = 0;
  let totalRecordingViews = 0;
  const quizPctsAll: number[] = [];
  const understandingPctsAll: number[] = [];

  const studentRows: TeacherStudentAnalyticsRow[] = students
    .map((stu) => {
      let classesAttended = 0;
      for (const cid of classIds) {
        if ((store.classAttendees[cid] ?? []).includes(stu.id) || store.attendance[stu.id]?.classId === cid) {
          classesAttended += 1;
        }
      }
      totalAttendanceRecords += classesAttended;

      const stuPulses = teacherPulses.filter((p) => p.studentId === stu.id);
      const stuDoubts = teacherDoubts.filter((d) => d.studentId === stu.id);
      const pulsesSubmitted = stuPulses.length;
      const doubtsRaised = stuDoubts.length;
      totalParticipationEvents += pulsesSubmitted + doubtsRaised;

      const stuWatches = teacherVideoProgress.filter((v) => v.studentId === stu.id);
      const recordingsWatched = stuWatches.length;
      const recordingsCompleted = stuWatches.filter((v) => v.completed).length;

      const initialPulses = stuPulses.filter((p) => p.phase === 'initial');
      const clearInitial = initialPulses.filter((p) => p.kind === 'understanding').length;
      const avgUnderstandingPct =
        initialPulses.length > 0 ? Math.round((clearInitial / initialPulses.length) * 100) : null;
      if (avgUnderstandingPct !== null) {
        understandingPctsAll.push(avgUnderstandingPct);
      }

      let quizzesTotalEligible = 0;
      let quizzesCompleted = 0;
      const stuQuizScores: number[] = [];
      for (const quiz of publishedQuizzes) {
        const elig = getStudentClassEligibility(stu.id, quiz.classId);
        if (elig) {
          quizzesTotalEligible += 1;
        }
        const sub = store.postClassQuizSubmissions[`${quiz.id}__${stu.id}`];
        if (sub) {
          quizzesCompleted += 1;
          stuQuizScores.push(sub.percentage);
          quizPctsAll.push(sub.percentage);
        }
      }

      const avgQuizPct =
        stuQuizScores.length > 0
          ? Math.round(stuQuizScores.reduce((a, b) => a + b, 0) / stuQuizScores.length)
          : null;

      const supportReasons: string[] = [];
      if (avgQuizPct !== null && avgQuizPct < 60) {
        supportReasons.push(`Quiz avg ${avgQuizPct}% (<60%)`);
      }
      if (avgUnderstandingPct !== null && avgUnderstandingPct < 50) {
        supportReasons.push(`Low live clarity (${avgUnderstandingPct}%)`);
      }
      if (
        teacherClasses.some((c) => c.status === 'ended' || c.status === 'live') &&
        classesAttended === 0 &&
        recordingsWatched === 0
      ) {
        supportReasons.push('No live attendance or recording replay yet');
      }
      if (quizzesTotalEligible > quizzesCompleted && teacherClasses.some((c) => c.status === 'ended')) {
        supportReasons.push(`${quizzesTotalEligible - quizzesCompleted} pending quiz`);
      }

      return {
        studentId: stu.id,
        userId: stu.userId,
        name: stu.name,
        rollOrDept: stu.rollOrDept,
        classesAttended,
        pulsesSubmitted,
        doubtsRaised,
        recordingsWatched,
        recordingsCompleted,
        quizzesCompleted,
        quizzesTotalEligible,
        avgQuizPct,
        avgUnderstandingPct,
        needsSupport: supportReasons.length > 0,
        supportReasons,
      };
    })
    .sort((a, b) => Number(b.needsSupport) - Number(a.needsSupport) || a.name.localeCompare(b.name));

  const recordingStats = recordings.map((rec) => {
    const watches = teacherVideoProgress.filter((p) => p.recordingId === rec.id);
    const uniqueViewers = new Set([
      ...(rec.viewerIds ?? []),
      ...watches.map((w) => w.studentId),
    ]);
    const viewCount = Math.max(rec.viewCount ?? 0, uniqueViewers.size);
    totalRecordingViews += viewCount;
    return {
      recordingId: rec.id,
      topic: rec.topic,
      subject: rec.subject,
      recordedDate: rec.recordedDate,
      durationSec: rec.durationSec,
      viewCount,
      completedCount: watches.filter((w) => w.completed).length,
      mediaAvailable: Boolean(resolveRecordingMediaInfo(rec.id)),
    };
  });

  return {
    totalRegisteredStudents: students.length,
    totalAttendanceRecords,
    totalParticipationEvents,
    totalRecordingViews,
    avgQuizScorePct:
      quizPctsAll.length > 0
        ? Math.round(quizPctsAll.reduce((a, b) => a + b, 0) / quizPctsAll.length)
        : null,
    overallUnderstandingPct:
      understandingPctsAll.length > 0
        ? Math.round(understandingPctsAll.reduce((a, b) => a + b, 0) / understandingPctsAll.length)
        : null,
    studentsNeedingSupportCount: studentRows.filter((r) => r.needsSupport).length,
    studentRows,
    recordingStats,
  };
}
