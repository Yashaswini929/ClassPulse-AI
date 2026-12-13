import { auth } from './firebase';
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
  PortalSessionInfo,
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
} from '../../shared/types';

// Strictly held in JS memory only (never stored in localStorage or sessionStorage)
let memorySessionToken: string | null = null;
let memoryInstitutionId: string | null = null;

export function setMemorySessionToken(token: string | null): void {
  memorySessionToken = token;
}

export function getMemorySessionToken(): string | null {
  return memorySessionToken;
}

export function setActiveInstitutionHeader(instId: string | null): void {
  memoryInstitutionId = instId;
}

async function getAuthTokenOrThrow(): Promise<string> {
  if (memorySessionToken) {
    return memorySessionToken;
  }
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please sign in first.');
  }
  return user.getIdToken();
}

function buildHeaders(token: string, json = true): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    Authorization: `Bearer ${token}`,
  };
  if (json) {
    headers['Content-Type'] = 'application/json';
  }
  if (memoryInstitutionId) {
    headers['X-Institution-Id'] = memoryInstitutionId;
  }
  return headers;
}

async function parseJsonResponse<T>(res: Response, fallbackError: string): Promise<T & { error?: string }> {
  const rawText = await res.text();
  const trimmed = rawText.trim();
  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`${fallbackError} (HTTP ${res.status})`);
    }
    return {} as T & { error?: string };
  }
  if (trimmed.startsWith('<')) {
    if (res.status === 401 || res.status === 403) {
      throw new Error(
        `Preview session blocked this request (HTTP ${res.status}). Your embedded preview session may have expired or mobile third-party cookies are blocked — reload the page or open the app directly in a browser tab.`,
      );
    }
    throw new Error(
      `Received an unexpected HTML response (HTTP ${res.status}). Please reload the page and try again.`,
    );
  }
  let parsed: (T & { error?: string }) | null = null;
  try {
    parsed = JSON.parse(trimmed) as T & { error?: string };
  } catch {
    throw new Error(
      res.ok
        ? 'Received invalid JSON response from server.'
        : `${fallbackError} (HTTP ${res.status})`,
    );
  }
  if (!res.ok) {
    throw new Error(parsed?.error || `${fallbackError} (HTTP ${res.status})`);
  }
  return parsed;
}

async function authedRequest<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  url: string,
  body?: unknown,
): Promise<T> {
  const token = await getAuthTokenOrThrow();
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: buildHeaders(token, body !== undefined),
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  return parseJsonResponse<T>(res, 'Request failed');
}

async function publicPost<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  return parseJsonResponse<T>(res, 'Request failed');
}

export interface WorkspaceBootstrapPayload {
  institution: Institution | null;
  classes: ClassroomClass[];
  attendance: ClassAttendanceRecord | null;
  recordings: ClassRecordingRecord[];
  pendingRecordings?: ClassRecordingRecord[];
  materials?: ClassMaterialRecord[];
  studentProgress: LearningProgressRecord[];
  detailClassId: string | null;
  topics: ClassTopic[];
  feedback: StudentFeedbackRecord[];
  doubts: AnonymousDoubtRecord[];
  quizzes: QuizRecord[];
  classProgress: LearningProgressRecord[];
  registeredStudents: InstitutionMember[];
  studentPostClassQuizzes?: StudentQuizAssignmentView[];
  teacherPostClassQuizzes?: PostClassQuiz[];
  teacherQuizReports?: TeacherPostClassQuizReport[];
  teacherAnalytics?: TeacherClassAnalyticsSummary;
}

export interface SmsSandboxEntry {
  id: string;
  institutionId: string;
  userId: string;
  role: MemberRole;
  maskedMobile: string;
  otpCode: string;
  sentAt: number;
  expiresAt: number;
}

export const backendApi = {
  // --- Direct Institution Member Login & OTP Auth ---
  directLogin(input: {
    institutionId?: string;
    userId: string;
    role: MemberRole;
    mobileNumber: string;
  }) {
    return publicPost<{
      ok: true;
      token: string;
      expiresAt: number;
      session: PortalSessionInfo;
    }>('/api/auth/login', input);
  },

  requestOtp(input: {
    institutionId: string;
    userId: string;
    role: MemberRole;
    mobileNumber: string;
  }) {
    return publicPost<{
      ok: true;
      institutionName: string;
      institutionType: InstitutionType;
      maskedMobile: string;
      expiresInSec: number;
      resendCooldownSec: number;
      deliveryMode: 'twilio_sms' | 'admin_sandbox';
    }>('/api/auth/otp/request', input);
  },

  verifyOtp(input: {
    institutionId: string;
    userId: string;
    role: MemberRole;
    mobileNumber: string;
    otpCode: string;
  }) {
    return publicPost<{
      ok: true;
      token: string;
      expiresAt: number;
      session: PortalSessionInfo;
    }>('/api/auth/otp/verify', input);
  },

  getSession() {
    return authedRequest<{ session: PortalSessionInfo }>('GET', '/api/auth/session');
  },

  async logoutSession(): Promise<void> {
    if (!memorySessionToken && !auth.currentUser) return;
    try {
      await authedRequest<{ ok: true }>('POST', '/api/auth/logout', {});
    } catch {
      // Ignore logout transport failure
    } finally {
      memorySessionToken = null;
      memoryInstitutionId = null;
    }
  },

  // --- Institution Admin Management ---
  listInstitutions() {
    return authedRequest<{ institutions: Institution[]; twilioConfigured: boolean }>(
      'GET',
      '/api/admin/institutions',
    );
  },

  saveInstitution(input: { id: string; name: string; type: InstitutionType }) {
    return authedRequest<{ institution: Institution }>('POST', '/api/admin/institutions', input);
  },

  listMembers(instId: string) {
    return authedRequest<{ members: InstitutionMember[] }>(
      'GET',
      `/api/admin/institutions/${encodeURIComponent(instId)}/members`,
    );
  },

  saveMember(
    instId: string,
    input: {
      userId: string;
      role: MemberRole;
      name: string;
      mobileNumber: string;
      rollOrDept?: string;
      assignedSubjects: string[];
      assignedClasses: string[];
      status?: MemberStatus;
    },
  ) {
    return authedRequest<{ member: InstitutionMember; created: boolean }>(
      'POST',
      `/api/admin/institutions/${encodeURIComponent(instId)}/members`,
      input,
    );
  },

  importMembersCsv(instId: string, csvText: string) {
    return authedRequest<{
      created: number;
      updated: number;
      members: InstitutionMember[];
      errors: Array<{ row: number; reason: string }>;
    }>('POST', `/api/admin/institutions/${encodeURIComponent(instId)}/members/csv`, { csvText });
  },

  updateMember(
    instId: string,
    memberId: string,
    updates: {
      name?: string;
      mobileNumber?: string;
      rollOrDept?: string;
      assignedSubjects?: string[];
      assignedClasses?: string[];
      status?: MemberStatus;
    },
  ) {
    return authedRequest<{ member: InstitutionMember }>(
      'PATCH',
      `/api/admin/institutions/${encodeURIComponent(instId)}/members/${encodeURIComponent(memberId)}`,
      updates,
    );
  },

  deleteMember(instId: string, memberId: string) {
    return authedRequest<{ ok: true }>(
      'DELETE',
      `/api/admin/institutions/${encodeURIComponent(instId)}/members/${encodeURIComponent(memberId)}`,
    );
  },

  getInstitutionReport(instId: string) {
    return authedRequest<{ report: InstitutionReport }>(
      'GET',
      `/api/admin/institutions/${encodeURIComponent(instId)}/report`,
    );
  },

  getSmsOutbox() {
    return authedRequest<{ twilioConfigured: boolean; messages: SmsSandboxEntry[] }>(
      'GET',
      '/api/admin/sms-outbox',
    );
  },

  // --- Institution-Scoped Classroom Workspace ---
  getWorkspaceBootstrap(selectedClassId?: string | null) {
    const qs = selectedClassId
      ? `?selectedClassId=${encodeURIComponent(selectedClassId)}`
      : '';
    return authedRequest<WorkspaceBootstrapPayload>('GET', `/api/workspace/bootstrap${qs}`);
  },

  createClass(input: {
    subject: string;
    className: string;
    topic: string;
    mode: ClassMode;
    scheduledDate: string;
    scheduledTime: string;
    lessonNotes: string;
  }) {
    return authedRequest<{ cls: ClassroomClass }>('POST', '/api/workspace/classes', input);
  },

  updateClassStatus(classId: string, status: ClassStatus) {
    return authedRequest<{ cls: ClassroomClass }>(
      'PATCH',
      `/api/workspace/classes/${encodeURIComponent(classId)}/status`,
      { status },
    );
  },

  updateClassNotes(classId: string, lessonNotes: string) {
    return authedRequest<{ cls: ClassroomClass }>(
      'PATCH',
      `/api/workspace/classes/${encodeURIComponent(classId)}/notes`,
      { lessonNotes },
    );
  },

  addClassTopic(classId: string, title: string) {
    return authedRequest<{ topic: ClassTopic }>(
      'POST',
      `/api/workspace/classes/${encodeURIComponent(classId)}/topics`,
      { title },
    );
  },

  setActiveTopic(classId: string, topicId: string) {
    return authedRequest<{ cls: ClassroomClass }>(
      'PATCH',
      `/api/workspace/classes/${encodeURIComponent(classId)}/active-topic`,
      { topicId },
    );
  },

  saveTopicAi(classId: string, topicId: string, kit: AiSupportKit) {
    return authedRequest<{ topic: ClassTopic }>(
      'POST',
      `/api/workspace/classes/${encodeURIComponent(classId)}/topics/${encodeURIComponent(topicId)}/ai`,
      { kit },
    );
  },

  joinLiveClass(input: { classId?: string; joinCode?: string; tabSessionId: string }) {
    return authedRequest<{ attendance: ClassAttendanceRecord }>(
      'POST',
      '/api/workspace/attendance/join',
      input,
    );
  },

  leaveLiveClass() {
    return authedRequest<{ ok: true }>('POST', '/api/workspace/attendance/leave', {});
  },

  heartbeatAttendance() {
    return authedRequest<{ ok: true }>('POST', '/api/workspace/attendance/heartbeat', {});
  },

  submitFeedback(input: {
    classId: string;
    topicId: string;
    kind: PulseKind;
    phase?: 'initial' | 'after';
  }) {
    return authedRequest<{ record: StudentFeedbackRecord }>(
      'POST',
      '/api/workspace/feedback',
      input,
    );
  },

  submitDoubt(input: { classId: string; topicId: string; text: string }) {
    return authedRequest<{ doubt: AnonymousDoubtRecord }>('POST', '/api/workspace/doubts', input);
  },

  toggleDoubtUpvote(doubtId: string) {
    return authedRequest<{ doubt: AnonymousDoubtRecord }>(
      'POST',
      `/api/workspace/doubts/${encodeURIComponent(doubtId)}/upvote`,
      {},
    );
  },

  updateDoubt(doubtId: string, updates: { addressed?: boolean; aiQuickAnswer?: string }) {
    return authedRequest<{ doubt: AnonymousDoubtRecord }>(
      'PATCH',
      `/api/workspace/doubts/${encodeURIComponent(doubtId)}`,
      updates,
    );
  },

  launchQuiz(input: {
    classId: string;
    topicId: string;
    topicTitle: string;
    beforeUnderstandingPct: number;
    beforeTotalVotes: number;
    questions: PracticeQuestion[];
  }) {
    return authedRequest<{ quiz: QuizRecord }>('POST', '/api/workspace/quizzes', input);
  },

  closeQuiz(quizId: string, classId: string) {
    return authedRequest<{ ok: true }>(
      'POST',
      `/api/workspace/quizzes/${encodeURIComponent(quizId)}/close`,
      { classId },
    );
  },

  submitQuiz(
    quizId: string,
    input: { classId: string; understandingAfter: 'clear' | 'still_unsure'; answers: number[] },
  ) {
    return authedRequest<{ progress: LearningProgressRecord }>(
      'POST',
      `/api/workspace/quizzes/${encodeURIComponent(quizId)}/submit`,
      input,
    );
  },

  initRecording(input: {
    recordingId: string;
    classId: string;
    accessScope: 'enrolled_subject' | 'restricted_list';
    allowedStudentIds?: string[];
    retentionDays?: number;
    topic?: string;
    recordedDate?: string;
  }) {
    return authedRequest<{ recording: ClassRecordingRecord }>(
      'POST',
      '/api/workspace/recordings/init',
      input,
    );
  },

  updateRecording(
    recordingId: string,
    updates: {
      status?: RecordingStatus;
      durationSec?: number;
      fileSizeBytes?: number;
      thumbnailPath?: string;
      failureReason?: string;
      accessScope?: 'enrolled_subject' | 'restricted_list';
      allowedStudentIds?: string[];
      retentionDays?: number;
    },
  ) {
    return authedRequest<{ recording: ClassRecordingRecord }>(
      'PATCH',
      `/api/workspace/recordings/${encodeURIComponent(recordingId)}`,
      updates,
    );
  },

  saveVideoProgress(
    recordingId: string,
    input: { lastPositionSec: number; durationSec: number; completed: boolean },
  ) {
    return authedRequest<{ progress: LearningProgressRecord }>(
      'POST',
      `/api/workspace/recordings/${encodeURIComponent(recordingId)}/progress`,
      input,
    );
  },

  // --- Class Study Materials & Notes ---
  createClassMaterial(
    classId: string,
    input: {
      title: string;
      description?: string;
      kind: 'file' | 'link';
      externalUrl?: string;
      fileName?: string;
      mimeType?: string;
    },
  ) {
    return authedRequest<{ material: ClassMaterialRecord }>(
      'POST',
      `/api/workspace/classes/${encodeURIComponent(classId)}/materials`,
      input,
    );
  },

  async uploadMaterialBlob(
    materialId: string,
    file: File,
  ): Promise<{ ok: true; fileSizeBytes: number; material: ClassMaterialRecord }> {
    const token = await getAuthTokenOrThrow();
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': file.type || 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name),
      Authorization: `Bearer ${token}`,
    };
    if (memoryInstitutionId) {
      headers['X-Institution-Id'] = memoryInstitutionId;
    }
    const res = await fetch(`/api/materials/${encodeURIComponent(materialId)}/upload`, {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: file,
    });
    const data = await parseJsonResponse<{
      ok?: boolean;
      fileSizeBytes?: number;
      material?: ClassMaterialRecord;
    }>(res, 'Study material upload failed');
    if (!data.ok || !data.material) {
      throw new Error('Study material upload was not confirmed by storage.');
    }
    return {
      ok: true,
      fileSizeBytes: data.fileSizeBytes ?? file.size,
      material: data.material,
    };
  },

  deleteClassMaterial(materialId: string) {
    return authedRequest<{ ok: true }>(
      'DELETE',
      `/api/workspace/materials/${encodeURIComponent(materialId)}`,
    );
  },

  async getProtectedMaterialDownloadUrl(materialId: string): Promise<string> {
    const token = await getAuthTokenOrThrow();
    return `/api/materials/${encodeURIComponent(materialId)}/download?token=${encodeURIComponent(token)}`;
  },

  // --- Post-Class 20-Question Quizzes & Automated Understanding Reports ---
  getEligibleStudentsForClass(classId: string) {
    return authedRequest<{
      eligibleStudents: Array<{
        studentId: string;
        userId: string;
        name: string;
        rollOrDept: string;
        eligibilitySource: QuizEligibilitySource;
      }>;
    }>('GET', `/api/workspace/classes/${encodeURIComponent(classId)}/eligible-students`);
  },

  savePostClassQuiz(input: {
    quizId?: string;
    classId: string;
    title?: string;
    sourceMode?: 'manual' | 'uploaded' | 'ai_assisted' | 'mixed';
    allowRetakes?: boolean;
    publish: boolean;
    questions: PostClassQuizQuestion[];
  }) {
    return authedRequest<{ quiz: PostClassQuiz }>(
      'POST',
      '/api/workspace/post-class-quizzes',
      input,
    );
  },

  updatePostClassQuizSettings(quizId: string, allowRetakes: boolean) {
    return authedRequest<{ quiz: PostClassQuiz }>(
      'PATCH',
      `/api/workspace/post-class-quizzes/${encodeURIComponent(quizId)}/settings`,
      { allowRetakes },
    );
  },

  deletePostClassQuiz(quizId: string) {
    return authedRequest<{ ok: true }>(
      'DELETE',
      `/api/workspace/post-class-quizzes/${encodeURIComponent(quizId)}`,
    );
  },

  getPostClassQuizReport(quizId: string) {
    return authedRequest<{ report: TeacherPostClassQuizReport }>(
      'GET',
      `/api/workspace/post-class-quizzes/${encodeURIComponent(quizId)}/report`,
    );
  },

  submitPostClassQuiz(quizId: string, answers: number[]) {
    return authedRequest<{ submission: PostClassQuizSubmission }>(
      'POST',
      `/api/workspace/post-class-quizzes/${encodeURIComponent(quizId)}/submit`,
      { answers },
    );
  },

  // --- AI Routes ---
  generateTopicSupport(input: {
    subject: string;
    className: string;
    topicTitle: string;
    confusedPct: number;
    needExamplePct: number;
    tooFastPct: number;
    doubts: string[];
  }) {
    return authedRequest<{ kit: AiSupportKit }>('POST', '/api/ai/topic-support', input);
  },

  generateDoubtAnswer(input: {
    subject: string;
    topicTitle: string;
    doubtText: string;
  }) {
    return authedRequest<{ answer: string }>('POST', '/api/ai/doubt-answer', input);
  },

  askAiTutor(input: { subject: string; topic: string; question: string }) {
    return authedRequest<{
      explanation: string;
      example: string;
      quickCheckQuestion: string;
    }>('POST', '/api/ai/tutor', input);
  },

  generatePostClassQuiz(input: {
    subject: string;
    className: string;
    topics: string[];
    lessonNotes?: string;
    doubts?: string[];
  }) {
    return authedRequest<{ questions: PostClassQuizQuestion[] }>(
      'POST',
      '/api/ai/post-class-quiz',
      input,
    );
  },

  // --- Binary Recording Media ---
  async uploadRecordingBlob(
    recordingId: string,
    blob: Blob,
  ): Promise<{ ok: true; fileSizeBytes: number; storagePath: string }> {
    const token = await getAuthTokenOrThrow();
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': blob.type || 'video/webm',
      Authorization: `Bearer ${token}`,
    };
    if (memoryInstitutionId) {
      headers['X-Institution-Id'] = memoryInstitutionId;
    }
    const res = await fetch(`/api/recordings/${encodeURIComponent(recordingId)}/upload`, {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: blob,
    });
    const data = await parseJsonResponse<{
      ok?: boolean;
      fileSizeBytes?: number;
      storagePath?: string;
    }>(res, 'Video upload was not confirmed by storage');
    if (!data.ok) {
      throw new Error('Video upload was not confirmed by storage.');
    }
    return {
      ok: true,
      fileSizeBytes: data.fileSizeBytes ?? blob.size,
      storagePath: data.storagePath ?? `/api/recordings/${recordingId}/stream`,
    };
  },

  async uploadRecordingThumbnail(
    recordingId: string,
    blob: Blob,
  ): Promise<{ ok: true; thumbnailPath: string }> {
    const token = await getAuthTokenOrThrow();
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Content-Type': blob.type || 'image/jpeg',
      Authorization: `Bearer ${token}`,
    };
    if (memoryInstitutionId) {
      headers['X-Institution-Id'] = memoryInstitutionId;
    }
    const res = await fetch(`/api/recordings/${encodeURIComponent(recordingId)}/thumbnail`, {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: blob,
    });
    const data = await parseJsonResponse<{
      ok?: boolean;
      thumbnailPath?: string;
    }>(res, 'Thumbnail upload failed');
    if (!data.ok) {
      throw new Error('Thumbnail upload failed.');
    }
    return {
      ok: true,
      thumbnailPath: data.thumbnailPath ?? `/api/recordings/${recordingId}/thumbnail`,
    };
  },

  async deleteRecordingMedia(recordingId: string): Promise<void> {
    await authedRequest<{ ok: true }>('DELETE', `/api/recordings/${encodeURIComponent(recordingId)}`);
  },

  async getProtectedStreamUrl(recordingId: string): Promise<string> {
    const token = await getAuthTokenOrThrow();
    return `/api/recordings/${encodeURIComponent(recordingId)}/stream?token=${encodeURIComponent(token)}`;
  },

  async getProtectedThumbnailUrl(recordingId: string): Promise<string> {
    const token = await getAuthTokenOrThrow();
    return `/api/recordings/${encodeURIComponent(recordingId)}/thumbnail?token=${encodeURIComponent(token)}`;
  },
};
