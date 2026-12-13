export type UserRole = 'student' | 'teacher' | 'admin';
export type PortalMode = 'student' | 'teacher' | 'admin';
export type InstitutionType = 'School' | 'College';
export type MemberRole = 'student' | 'teacher';
export type MemberStatus = 'active' | 'deactivated';
export type ClassMode = 'physical' | 'online';
export type ClassStatus = 'upcoming' | 'live' | 'paused' | 'ended';
export type RecordingStatus = 'IDLE' | 'RECORDING' | 'PROCESSING' | 'AVAILABLE' | 'FAILED';

export function normalizeRecordingStatus(raw?: string): RecordingStatus {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'RECORDING') return 'RECORDING';
  if (upper === 'PROCESSING') return 'PROCESSING';
  if (upper === 'AVAILABLE' || upper === 'READY') return 'AVAILABLE';
  if (upper === 'FAILED') return 'FAILED';
  return 'IDLE';
}

export function normalizeClassRecordingStatus(
  raw?: string,
): 'RECORDING' | 'PROCESSING' | 'AVAILABLE' | 'FAILED' {
  const norm = normalizeRecordingStatus(raw);
  return norm === 'IDLE' ? 'FAILED' : norm;
}
export type PulseKind = 'understanding' | 'need_example' | 'too_fast' | 'confused';
export type TopicStatus = 'active' | 'needs_review' | 're_explained' | 'clear';

export interface Institution {
  id: string;
  name: string;
  type: InstitutionType;
  adminUid: string;
  adminEmail: string;
  adminName: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InstitutionMember {
  id: string;
  institutionId: string;
  userId: string;
  role: MemberRole;
  name: string;
  mobileNumber: string;
  maskedMobile?: string;
  rollOrDept: string;
  assignedSubjects: string[];
  assignedClasses: string[];
  status: MemberStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InstitutionReport {
  institution: Institution;
  totalStudents: number;
  activeStudents: number;
  totalTeachers: number;
  activeTeachers: number;
  totalClasses: number;
  liveClasses: number;
  totalRecordings: number;
  totalDoubts: number;
  totalQuizzes: number;
  avgUnderstandingPct: number | null;
}

export interface PortalSessionInfo {
  authMode: 'otp_institution' | 'firebase_admin';
  uid: string;
  role: UserRole;
  institutionId?: string;
  institutionName?: string;
  institutionType?: InstitutionType;
  userId?: string;
  name: string;
  email?: string;
  assignedSubjects: string[];
  assignedClasses: string[];
  rollOrDept?: string;
  status: MemberStatus;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  role: UserRole;
  activePortal: 'student' | 'teacher';
  institutionId?: string;
  photoUrl?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TeacherProfile {
  uid: string;
  name: string;
  department: string;
  bio?: string;
  verified: boolean;
  institutionId?: string;
  createdAt?: unknown;
}

export interface StudentProfile {
  uid: string;
  name: string;
  rollNumber?: string;
  enrolledSubjects: string[];
  institutionId?: string;
  createdAt?: unknown;
}

export interface ClassroomClass {
  id: string;
  institutionId?: string;
  teacherId: string;
  teacherName: string;
  subject: string;
  className: string;
  topic: string;
  activeTopicId: string;
  mode: ClassMode;
  status: ClassStatus;
  scheduledDate: string;
  scheduledTime: string;
  joinCode: string;
  connectedCount: number;
  recordingStatus: RecordingStatus;
  activeQuizId?: string;
  lessonNotes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ClassTopic {
  id: string;
  classId: string;
  teacherId: string;
  title: string;
  order: number;
  status: TopicStatus;
  aiSummary?: string;
  aiExplanation?: string;
  aiExample?: string;
  aiTeachingTip?: string;
  createdAt?: unknown;
}

export interface ClassAttendanceRecord {
  studentId: string;
  institutionId?: string;
  classId: string;
  subject: string;
  className: string;
  status: 'active' | 'left';
  tabSessionId: string;
  joinedAt?: unknown;
  lastHeartbeatAt?: unknown;
  updatedAt?: unknown;
}

export interface StudentFeedbackRecord {
  id: string;
  institutionId?: string;
  classId: string;
  topicId: string;
  studentId: string;
  kind: PulseKind;
  phase: 'initial' | 'after';
  updatedAt?: unknown;
}

export interface AnonymousDoubtRecord {
  id: string;
  institutionId?: string;
  classId: string;
  topicId: string;
  studentId: string;
  text: string;
  upvoteCount: number;
  addressed: boolean;
  aiQuickAnswer?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ClassRecordingRecord {
  id: string;
  institutionId?: string;
  classId: string;
  teacherId: string;
  teacherName: string;
  subject: string;
  className: string;
  topic: string;
  recordedDate: string;
  status: 'RECORDING' | 'PROCESSING' | 'AVAILABLE' | 'FAILED';
  accessScope: 'enrolled_subject' | 'restricted_list';
  allowedStudentIds: string[];
  storagePath: string;
  mimeType?: string;
  mediaExt?: string;
  mediaAvailable?: boolean;
  viewCount?: number;
  viewerIds?: string[];
  thumbnailPath?: string;
  durationSec: number;
  fileSizeBytes: number;
  consentConfirmed: boolean;
  retentionDays: number;
  failureReason?: string;
  expiresAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ClassMaterialRecord {
  id: string;
  institutionId: string;
  classId: string;
  subject: string;
  className: string;
  teacherId: string;
  teacherName: string;
  title: string;
  description?: string;
  kind: 'file' | 'link';
  fileName?: string;
  mimeType?: string;
  fileSizeBytes?: number;
  externalUrl?: string;
  downloadPath?: string;
  downloadCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PracticeQuestion {
  id: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface QuizRecord {
  id: string;
  institutionId?: string;
  classId: string;
  topicId: string;
  topicTitle: string;
  teacherId: string;
  status: 'live' | 'closed';
  beforeUnderstandingPct: number;
  beforeTotalVotes: number;
  questions: PracticeQuestion[];
  createdAt?: unknown;
  closedAt?: unknown;
}

export interface LearningProgressRecord {
  id: string;
  institutionId?: string;
  studentId: string;
  classId: string;
  subject: string;
  kind: 'quiz_submission' | 'video_resume';
  quizId?: string;
  recordingId?: string;
  understandingAfter?: 'clear' | 'still_unsure';
  score?: number;
  totalQuestions?: number;
  answers?: number[];
  lastPositionSec?: number;
  durationSec?: number;
  completed?: boolean;
  updatedAt?: unknown;
}

export interface AiSupportKit {
  summary: string;
  intuitiveExplanation: string;
  practicalExample: string;
  teachingTip: string;
  practiceQuestions: PracticeQuestion[];
}

export type UnderstandingLevel =
  | 'Strong Understanding'
  | 'Good / Developing'
  | 'Needs Review'
  | 'Critical Gap';

export type QuizEligibilitySource = 'live_class' | 'recorded_session' | 'both';

export interface PostClassQuizQuestion {
  id: string;
  topicTitle: string;
  question: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface SanitizedPostClassQuizQuestion {
  id: string;
  topicTitle: string;
  question: string;
  options: string[];
}

export interface PostClassQuiz {
  id: string;
  institutionId: string;
  classId: string;
  subject: string;
  className: string;
  teacherId: string;
  teacherName: string;
  title: string;
  topicsCovered: string[];
  sourceMode: 'manual' | 'uploaded' | 'ai_assisted' | 'mixed';
  status: 'draft' | 'published';
  mandatory: boolean;
  allowRetakes?: boolean;
  questions: PostClassQuizQuestion[];
  createdAt: string;
  publishedAt?: string;
  updatedAt: string;
}

export interface TopicMasteryBreakdown {
  topicTitle: string;
  correct: number;
  total: number;
  pct: number;
  status: 'mastered' | 'developing' | 'needs_attention';
}

export interface PostClassQuizSubmission {
  id: string;
  institutionId: string;
  quizId: string;
  classId: string;
  studentId: string;
  studentUserId?: string;
  studentName: string;
  eligibilitySource: QuizEligibilitySource;
  answers: number[];
  score: number;
  totalQuestions: number;
  percentage: number;
  understandingLevel: UnderstandingLevel;
  topicBreakdown: TopicMasteryBreakdown[];
  strongTopics: string[];
  weakTopics: string[];
  analysisSummary: string;
  attemptCount?: number;
  submittedAt: string;
}

export interface StudentQuizAssignmentView {
  quiz: Omit<PostClassQuiz, 'questions'> & {
    questions: Array<PostClassQuizQuestion | SanitizedPostClassQuizQuestion>;
  };
  eligibilitySource: QuizEligibilitySource;
  completed: boolean;
  submission: PostClassQuizSubmission | null;
}

export interface TeacherPostClassQuizStudentEntry {
  studentId: string;
  userId: string;
  name: string;
  rollOrDept: string;
  eligibilitySource: QuizEligibilitySource;
  completed: boolean;
  submission: PostClassQuizSubmission | null;
}

export interface TeacherPostClassQuizReport {
  quiz: PostClassQuiz;
  eligibleStudents: TeacherPostClassQuizStudentEntry[];
  eligibleCount: number;
  completedCount: number;
  pendingCount: number;
  completionRatePct: number;
  averageScore: number | null;
  averagePct: number | null;
  understandingDistribution: {
    strong: number;
    developing: number;
    needsReview: number;
    criticalGap: number;
  };
  topicAnalysis: Array<{
    topicTitle: string;
    questionCount: number;
    avgAccuracyPct: number | null;
    status: 'strong' | 'moderate' | 'weak';
  }>;
  questionAnalysis: Array<{
    questionId: string;
    index: number;
    topicTitle: string;
    question: string;
    correctIndex: number;
    accuracyPct: number | null;
    attemptCount: number;
  }>;
}

export interface TeacherStudentAnalyticsRow {
  studentId: string;
  userId: string;
  name: string;
  rollOrDept: string;
  classesAttended: number;
  pulsesSubmitted: number;
  doubtsRaised: number;
  recordingsWatched: number;
  recordingsCompleted: number;
  quizzesCompleted: number;
  quizzesTotalEligible: number;
  avgQuizPct: number | null;
  avgUnderstandingPct: number | null;
  needsSupport: boolean;
  supportReasons: string[];
}

export interface TeacherClassAnalyticsSummary {
  totalRegisteredStudents: number;
  totalAttendanceRecords: number;
  totalParticipationEvents: number;
  totalRecordingViews: number;
  avgQuizScorePct: number | null;
  overallUnderstandingPct: number | null;
  studentsNeedingSupportCount: number;
  studentRows: TeacherStudentAnalyticsRow[];
  recordingStats: Array<{
    recordingId: string;
    topic: string;
    subject: string;
    recordedDate: string;
    durationSec: number;
    viewCount: number;
    completedCount: number;
    mediaAvailable: boolean;
  }>;
}
