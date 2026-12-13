import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  Film,
  Gauge,
  HelpCircle,
  Home,
  Lightbulb,
  LogOut,
  MessageSquarePlus,
  Play,
  QrCode,
  Radio,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsUp,
  User,
  UserCheck,
  WifiOff,
} from 'lucide-react';
import type {
  AnonymousDoubtRecord,
  ClassAttendanceRecord,
  ClassMaterialRecord,
  ClassRecordingRecord,
  ClassroomClass,
  ClassTopic,
  LearningProgressRecord,
  PortalMode,
  QuizEligibilitySource,
  QuizRecord,
  StudentFeedbackRecord,
  StudentProfile,
  StudentQuizAssignmentView,
  TeacherProfile,
  UnderstandingLevel,
  UserProfile,
} from '../../shared/types';
import { backendApi } from '../lib/apiClient';
import { ProtectedRecordingThumbnail } from './ProtectedRecordingThumbnail';
import { VideoMeetingStudio } from './VideoMeetingStudio';
import { StudentPostClassQuizModal } from './StudentPostClassQuizModal';
import { StudyMaterialsPanel } from './StudyMaterialsPanel';

export type StudentNavTab =
  | 'home'
  | 'ongoing'
  | 'recorded'
  | 'tutor'
  | 'progress'
  | 'profile';

interface StudentPortalProps {
  activeTab: StudentNavTab;
  onChangeTab: (tab: StudentNavTab) => void;
  userProfile: UserProfile;
  studentProfile: StudentProfile;
  teacherProfile: TeacherProfile | null;
  institutionInfo?: {
    id: string;
    name: string;
    type: string;
    userId?: string;
    assignedClasses: string[];
  };
  isOtpInstitutionUser?: boolean;
  isAdmin: boolean;
  canUseTeacherPortal: boolean;
  classes: ClassroomClass[];
  attendance: ClassAttendanceRecord | null;
  liveClass: ClassroomClass | null;
  liveTopics: ClassTopic[];
  liveMyFeedback: StudentFeedbackRecord[];
  liveDoubts: AnonymousDoubtRecord[];
  liveQuizzes: QuizRecord[];
  recordings: ClassRecordingRecord[];
  pendingRecordings?: ClassRecordingRecord[];
  materials?: ClassMaterialRecord[];
  workspaceError?: string | null;
  onRetryWorkspace?: () => void;
  onRefreshWorkspace?: () => Promise<void>;
  progressRecords: LearningProgressRecord[];
  pendingTeachers: TeacherProfile[];
  joinError: string | null;
  onClearJoinError: () => void;
  onJoinClass: (classId: string) => Promise<void>;
  onJoinByCode: (joinCode: string) => Promise<void>;
  onLeaveLiveClass: () => Promise<void>;
  onSubmitFeedback: (
    classId: string,
    topicId: string,
    kind: StudentFeedbackRecord['kind'],
  ) => Promise<void>;
  onSubmitDoubt: (classId: string, topicId: string, text: string) => Promise<void>;
  onToggleDoubtUpvote: (doubtId: string) => Promise<void>;
  onSubmitQuiz: (
    quiz: QuizRecord,
    understandingAfter: 'clear' | 'still_unsure',
    answers: number[],
  ) => Promise<void>;
  onWatchRecording: (rec: ClassRecordingRecord) => void;
  onUpdateStudentProfile: (input: {
    name: string;
    rollNumber: string;
    enrolledSubjects: string[];
  }) => Promise<void>;
  onRequestTeacherAccess: (input: {
    name: string;
    department: string;
    bio: string;
  }) => Promise<void>;
  onApproveTeacher: (uid: string, verified: boolean) => Promise<void>;
  onSwitchPortal: (portal: PortalMode) => Promise<void>;
  onSignOut: () => Promise<void>;
  postClassQuizzes?: StudentQuizAssignmentView[];
  onSubmitPostClassQuiz?: (quizId: string, answers: number[]) => Promise<void>;
  onToast: (msg: string) => void;
}

const PULSE_OPTIONS: Array<{
  kind: StudentFeedbackRecord['kind'];
  label: string;
  subtitle: string;
  Icon: typeof CheckCircle2;
  activeClass: string;
  iconClass: string;
}> = [
  {
    kind: 'understanding',
    label: 'Understanding',
    subtitle: 'Following along clearly',
    Icon: CheckCircle2,
    activeClass: 'border-emerald-600 bg-emerald-50 text-slate-900 ring-1 ring-emerald-600',
    iconClass: 'text-emerald-600',
  },
  {
    kind: 'need_example',
    label: 'Need Example',
    subtitle: 'Show a practical example',
    Icon: Lightbulb,
    activeClass: 'border-sky-600 bg-sky-50 text-slate-900 ring-1 ring-sky-600',
    iconClass: 'text-sky-600',
  },
  {
    kind: 'too_fast',
    label: 'Pace Too Fast',
    subtitle: 'Slow down slightly',
    Icon: Gauge,
    activeClass: 'border-amber-600 bg-amber-50 text-slate-900 ring-1 ring-amber-600',
    iconClass: 'text-amber-600',
  },
  {
    kind: 'confused',
    label: 'Feeling Confused',
    subtitle: 'Re-explain this step',
    Icon: HelpCircle,
    activeClass: 'border-red-600 bg-red-50 text-slate-900 ring-1 ring-red-600',
    iconClass: 'text-red-600',
  },
];

const DEFAULT_SUBJECT_CHOICES = [
  'Mathematics',
  'Physics',
  'Chemistry',
  'Computer Science',
  'Biology',
  'Economics',
];

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}m ${s.toString().padStart(2, '0')}s`;
}

function formatSourceLabel(source: QuizEligibilitySource): string {
  if (source === 'both') return 'Live Class & Recording';
  if (source === 'live_class') return 'Attended Live Class';
  return 'Watched Recording';
}

function understandingColorClass(level: UnderstandingLevel): string {
  switch (level) {
    case 'Strong Understanding':
      return 'text-emerald-700';
    case 'Good / Developing':
      return 'text-blue-700';
    case 'Needs Review':
      return 'text-amber-700';
    case 'Critical Gap':
      return 'text-red-700';
  }
}

export function StudentPortal({
  activeTab,
  onChangeTab,
  userProfile,
  studentProfile,
  teacherProfile,
  institutionInfo,
  isOtpInstitutionUser = false,
  isAdmin,
  canUseTeacherPortal,
  classes,
  attendance,
  liveClass,
  liveTopics,
  liveMyFeedback,
  liveDoubts,
  liveQuizzes,
  recordings,
  pendingRecordings = [],
  materials = [],
  workspaceError = null,
  onRetryWorkspace,
  onRefreshWorkspace,
  progressRecords,
  pendingTeachers,
  joinError,
  onClearJoinError,
  onJoinClass,
  onJoinByCode,
  onLeaveLiveClass,
  onSubmitFeedback,
  onSubmitDoubt,
  onToggleDoubtUpvote,
  onSubmitQuiz,
  onWatchRecording,
  onUpdateStudentProfile,
  onRequestTeacherAccess,
  onApproveTeacher,
  onSwitchPortal,
  onSignOut,
  postClassQuizzes = [],
  onSubmitPostClassQuiz,
  onToast,
}: StudentPortalProps) {
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joiningBusy, setJoiningBusy] = useState(false);
  const [showDirectoryWhileInClass, setShowDirectoryWhileInClass] = useState(false);
  const [activePostQuizId, setActivePostQuizId] = useState<string | null>(null);

  // Live Classroom local state
  const [selectedTopicId, setSelectedTopicId] = useState(liveClass?.activeTopicId ?? '');
  const [doubtText, setDoubtText] = useState('');
  const [submittingDoubt, setSubmittingDoubt] = useState(false);
  const [pulseNote, setPulseNote] = useState<string | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, number>>({});
  const [understandingAfter, setUnderstandingAfter] = useState<'clear' | 'still_unsure'>('clear');
  const [submittingQuiz, setSubmittingQuiz] = useState(false);

  const pendingPostQuizzes = postClassQuizzes.filter((a) => !a.completed);
  const completedPostQuizzes = postClassQuizzes.filter((a) => a.completed);
  const activePostQuiz =
    postClassQuizzes.find((a) => a.quiz.id === activePostQuizId) ?? null;

  // Recorded classes filters & network status
  const [recSubjectFilter, setRecSubjectFilter] = useState('all');
  const [recSearch, setRecSearch] = useState('');
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );

  useEffect(() => {
    const onOff = () => setIsOffline(true);
    const onOn = () => setIsOffline(false);
    window.addEventListener('offline', onOff);
    window.addEventListener('online', onOn);
    return () => {
      window.removeEventListener('offline', onOff);
      window.removeEventListener('online', onOn);
    };
  }, []);

  // AI Tutor state
  const [tutorSubject, setTutorSubject] = useState(
    studentProfile.enrolledSubjects[0] ?? 'Mathematics',
  );
  const [tutorTopic, setTutorTopic] = useState('');
  const [tutorQuestion, setTutorQuestion] = useState('');
  const [tutorLoading, setTutorLoading] = useState(false);
  const [tutorError, setTutorError] = useState<string | null>(null);
  const [tutorReply, setTutorReply] = useState<{
    explanation: string;
    example: string;
    quickCheckQuestion: string;
  } | null>(null);

  // Profile edit state
  const [profileName, setProfileName] = useState(studentProfile.name);
  const [profileRoll, setProfileRoll] = useState(studentProfile.rollNumber ?? '');
  const [enrolledSubjects, setEnrolledSubjects] = useState<string[]>(
    studentProfile.enrolledSubjects,
  );
  const [customSubject, setCustomSubject] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [teacherDept, setTeacherDept] = useState('Computer Science');
  const [teacherBio, setTeacherBio] = useState('');
  const [requestingTeacher, setRequestingTeacher] = useState(false);

  useEffect(() => {
    if (liveClass?.activeTopicId) {
      setSelectedTopicId(liveClass.activeTopicId);
    }
  }, [liveClass?.activeTopicId]);

  useEffect(() => {
    setProfileName(studentProfile.name);
    setProfileRoll(studentProfile.rollNumber ?? '');
    setEnrolledSubjects(studentProfile.enrolledSubjects);
  }, [studentProfile.name, studentProfile.rollNumber, studentProfile.enrolledSubjects]);

  const ongoingClasses = classes.filter((c) => c.status === 'live');
  const upcomingClasses = classes.filter((c) => c.status === 'upcoming' || c.status === 'paused');

  // Check if student holds an active attendance lock on a LIVE class
  const attendedLiveClassDoc =
    attendance?.status === 'active'
      ? classes.find((c) => c.id === attendance.classId) ?? liveClass
      : null;
  const isActivelyAttendingLive = Boolean(
    attendance?.status === 'active' &&
      attendedLiveClassDoc &&
      attendedLiveClassDoc.status === 'live',
  );

  const activeTopic =
    liveTopics.find((t) => t.id === selectedTopicId) ??
    liveTopics.find((t) => t.id === liveClass?.activeTopicId) ??
    liveTopics[0] ??
    null;

  const myInitialPulse = activeTopic
    ? liveMyFeedback.find((f) => f.topicId === activeTopic.id && f.phase === 'initial')
    : undefined;

  const activeQuiz = liveClass?.activeQuizId
    ? liveQuizzes.find((q) => q.id === liveClass.activeQuizId && q.status === 'live') ?? null
    : liveQuizzes.find((q) => q.status === 'live') ?? null;

  const myQuizSubmission = activeQuiz
    ? progressRecords.find((p) => p.kind === 'quiz_submission' && p.quizId === activeQuiz.id)
    : undefined;

  async function handleJoinCodeSubmit(e: FormEvent) {
    e.preventDefault();
    if (!joinCodeInput.trim() || joiningBusy) return;
    setJoiningBusy(true);
    onClearJoinError();
    try {
      await onJoinByCode(joinCodeInput.trim());
      setJoinCodeInput('');
      setShowDirectoryWhileInClass(false);
    } finally {
      setJoiningBusy(false);
    }
  }

  async function handleJoinClassClick(classId: string) {
    if (joiningBusy) return;
    setJoiningBusy(true);
    onClearJoinError();
    try {
      await onJoinClass(classId);
      setShowDirectoryWhileInClass(false);
    } finally {
      setJoiningBusy(false);
    }
  }

  async function handlePulse(kind: StudentFeedbackRecord['kind']) {
    if (!liveClass || !activeTopic) return;
    await onSubmitFeedback(liveClass.id, activeTopic.id, kind);
    const label = PULSE_OPTIONS.find((o) => o.kind === kind)?.label ?? 'Feedback';
    setPulseNote(`Sent "${label}" anonymously`);
    window.setTimeout(() => setPulseNote(null), 2500);
  }

  async function handleDoubtSubmit(e: FormEvent) {
    e.preventDefault();
    if (!liveClass || !activeTopic || !doubtText.trim() || submittingDoubt) return;
    setSubmittingDoubt(true);
    try {
      await onSubmitDoubt(liveClass.id, activeTopic.id, doubtText.trim());
      setDoubtText('');
      onToast('Anonymous doubt submitted to your teacher.');
    } finally {
      setSubmittingDoubt(false);
    }
  }

  async function handleQuizSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeQuiz || submittingQuiz) return;
    setSubmittingQuiz(true);
    try {
      const answers = activeQuiz.questions.map((_, idx) => quizAnswers[idx] ?? 0);
      await onSubmitQuiz(activeQuiz, understandingAfter, answers);
      onToast('Follow-up response recorded in My Progress.');
    } finally {
      setSubmittingQuiz(false);
    }
  }

  async function handleAskTutor(e: FormEvent) {
    e.preventDefault();
    if (!tutorQuestion.trim() || tutorLoading) return;
    setTutorLoading(true);
    setTutorError(null);
    try {
      const res = await backendApi.askAiTutor({
        subject: tutorSubject,
        topic: tutorTopic.trim() || 'Core Concept',
        question: tutorQuestion.trim(),
      });
      setTutorReply(res);
    } catch (err) {
      setTutorError(err instanceof Error ? err.message : 'Unable to reach AI Tutor.');
    } finally {
      setTutorLoading(false);
    }
  }

  async function handleSaveProfile(e: FormEvent) {
    e.preventDefault();
    if (savingProfile) return;
    setSavingProfile(true);
    try {
      await onUpdateStudentProfile({
        name: profileName,
        rollNumber: profileRoll,
        enrolledSubjects,
      });
      onToast('Student profile & enrolled subjects saved.');
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleTeacherRequest(e: FormEvent) {
    e.preventDefault();
    if (requestingTeacher) return;
    setRequestingTeacher(true);
    try {
      await onRequestTeacherAccess({
        name: profileName,
        department: teacherDept,
        bio: teacherBio,
      });
      onToast('Teacher access request submitted for admin approval.');
    } finally {
      setRequestingTeacher(false);
    }
  }

  const navItems: Array<{ id: StudentNavTab; label: string; Icon: typeof Home }> = [
    { id: 'home', label: 'Home', Icon: Home },
    { id: 'ongoing', label: 'Ongoing', Icon: Radio },
    { id: 'recorded', label: 'Recorded', Icon: Film },
    { id: 'tutor', label: 'AI Tutor', Icon: Sparkles },
    { id: 'progress', label: 'Progress', Icon: Award },
    { id: 'profile', label: 'Profile', Icon: User },
  ];

  const quizHistory = progressRecords.filter((p) => p.kind === 'quiz_submission');
  const videoHistory = progressRecords.filter((p) => p.kind === 'video_resume');

  const recordingSubjects = Array.from(new Set(recordings.map((r) => r.subject)));
  const filteredRecordings = recordings.filter((r) => {
    const matchSubj = recSubjectFilter === 'all' || r.subject === recSubjectFilter;
    const q = recSearch.trim().toLowerCase();
    const matchQuery =
      !q ||
      r.topic.toLowerCase().includes(q) ||
      r.teacherName.toLowerCase().includes(q) ||
      r.subject.toLowerCase().includes(q) ||
      r.recordedDate.includes(q);
    return matchSubj && matchQuery;
  });

  const openDoubts = liveDoubts.filter((d) => !d.addressed);
  const liveMaterials = liveClass ? materials.filter((m) => m.classId === liveClass.id) : [];

  const tutorTopicSuggestions = Array.from(
    new Map(
      [
        ...postClassQuizzes.flatMap((q) =>
          (q.submission?.weakTopics ?? []).map((wt) => ({
            subject: q.quiz.subject,
            topic: wt,
            weak: true,
          })),
        ),
        ...classes.map((c) => ({
          subject: c.subject,
          topic: c.topic,
          weak: false,
        })),
      ]
        .filter((item) => item.subject && item.topic)
        .map((item) => [`${item.subject}::${item.topic}`, item]),
    ).values(),
  ).slice(0, 6);

  return (
    <div className="space-y-6 pb-24 md:pb-6">
      {/* Desktop Student Sub-Nav */}
      <nav
        aria-label="Student portal navigation"
        className="hidden md:flex items-center justify-between gap-4 rounded-xl bg-white border border-slate-200 px-5 py-2.5"
      >
        <div className="flex items-center gap-2 overflow-x-auto">
          {navItems.map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onChangeTab(id)}
                className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 text-blue-800'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {label}
              </button>
            );
          })}
        </div>

        {isActivelyAttendingLive && attendance && (
          <button
            type="button"
            onClick={() => {
              onChangeTab('ongoing');
              setShowDirectoryWhileInClass(false);
            }}
            className="text-xs font-semibold text-emerald-700 hover:underline whitespace-nowrap"
          >
            Attending: {attendance.subject}
          </button>
        )}
      </nav>

      {/* Global Lock / Join Error Alert */}
      {joinError && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs sm:text-sm text-red-800 flex items-start justify-between gap-3"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-red-700 mt-0.5 shrink-0" />
            <span>{joinError}</span>
          </div>
          <button
            type="button"
            onClick={onClearJoinError}
            className="text-xs font-semibold text-red-700 hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* VIEW: HOME */}
      {activeTab === 'home' && (
        <div className="space-y-6">
          <section className="rounded-2xl bg-white border border-slate-200 p-6 space-y-5">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <div className="text-xs font-medium text-blue-700">
                  {institutionInfo
                    ? `${institutionInfo.name} (${institutionInfo.type}) · ID ${institutionInfo.userId || institutionInfo.id}`
                    : 'Student Learning Portal'}
                </div>
                <h1 className="mt-1 text-2xl font-bold text-slate-900">
                  Welcome back, {studentProfile.name}
                </h1>
                <p className="mt-1 text-xs sm:text-sm text-slate-600">
                  Join your live classroom by code or QR, share anonymous understanding pulses, or revise from recorded lessons.
                </p>
                {institutionInfo && (
                  <div className="mt-2.5 flex flex-wrap gap-2 text-xs text-slate-600">
                    <span>
                      Subjects:{' '}
                      <strong className="text-slate-800">
                        {studentProfile.enrolledSubjects.length > 0
                          ? studentProfile.enrolledSubjects.join(', ')
                          : 'Assigned by administrator'}
                      </strong>
                    </span>
                    {institutionInfo.assignedClasses.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          Classes:{' '}
                          <strong className="text-slate-800">
                            {institutionInfo.assignedClasses.join(', ')}
                          </strong>
                        </span>
                      </>
                    )}
                  </div>
                )}
              </div>

              {isActivelyAttendingLive && attendance && (
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 space-y-2 shrink-0">
                  <div className="text-xs font-semibold text-emerald-800">
                    Currently Attending · {attendance.subject}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onChangeTab('ongoing');
                        setShowDirectoryWhileInClass(false);
                      }}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-700 text-white text-xs font-medium hover:bg-emerald-800"
                    >
                      Open Live Class
                    </button>
                    <button
                      type="button"
                      onClick={onLeaveLiveClass}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-emerald-300 bg-white text-xs font-medium text-emerald-900 hover:bg-emerald-100"
                    >
                      Leave Class
                    </button>
                  </div>
                </div>
              )}
            </div>

            <form
              onSubmit={handleJoinCodeSubmit}
              className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row gap-2.5"
            >
              <div className="relative flex-1">
                <QrCode className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value)}
                  placeholder="Enter classroom join code (e.g., MTH-4821)"
                  aria-label="Join classroom code"
                  className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 pl-10 pr-3.5 py-2 text-sm font-mono uppercase text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <button
                type="submit"
                disabled={!joinCodeInput.trim() || joiningBusy}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-50"
              >
                {joiningBusy ? 'Joining...' : 'Join Live Class'}
              </button>
            </form>
          </section>

          <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <button
              type="button"
              onClick={() => onChangeTab('ongoing')}
              className="text-left rounded-xl bg-white border border-slate-200 p-5 hover:border-blue-300 transition-colors"
            >
              <div className="text-xs font-medium text-slate-500">Live Classes Now</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {ongoingClasses.length}
              </div>
              <div className="mt-1 text-xs text-blue-700 font-medium">Browse ongoing</div>
            </button>

            <button
              type="button"
              onClick={() => onChangeTab('recorded')}
              className="text-left rounded-xl bg-white border border-slate-200 p-5 hover:border-blue-300 transition-colors"
            >
              <div className="text-xs font-medium text-slate-500">Recorded Replays</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {recordings.length}
              </div>
              <div className="mt-1 text-xs text-blue-700 font-medium">Open library</div>
            </button>

            <button
              type="button"
              onClick={() => onChangeTab('progress')}
              className="text-left rounded-xl bg-white border border-slate-200 p-5 hover:border-blue-300 transition-colors"
            >
              <div className="text-xs font-medium text-slate-500">Post-Class Quizzes</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {pendingPostQuizzes.length > 0
                  ? `${pendingPostQuizzes.length} Due`
                  : `${completedPostQuizzes.length + quizHistory.length}`}
              </div>
              <div className="mt-1 text-xs text-blue-700 font-medium">
                {pendingPostQuizzes.length > 0
                  ? 'Complete required 20Q quiz'
                  : 'View reports & checks'}
              </div>
            </button>

            <button
              type="button"
              onClick={() => onChangeTab('profile')}
              className="text-left rounded-xl bg-white border border-slate-200 p-5 hover:border-blue-300 transition-colors"
            >
              <div className="text-xs font-medium text-slate-500">Enrolled Subjects</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {studentProfile.enrolledSubjects.length}
              </div>
              <div className="mt-1 text-xs text-slate-500">Manage enrollment</div>
            </button>
          </section>

          {pendingPostQuizzes.length > 0 && (
            <section className="rounded-2xl bg-blue-50 border border-blue-200 p-5 sm:p-6 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-blue-800">
                    Required Post-Class Assessment ({pendingPostQuizzes.length} Pending)
                  </div>
                  <h2 className="text-base font-bold text-slate-900">
                    Complete your 20-question post-class quiz
                  </h2>
                  <p className="text-xs text-slate-600">
                    Assigned automatically because you attended the live class or watched the recorded session.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {pendingPostQuizzes.map((item) => (
                  <div
                    key={item.quiz.id}
                    className="rounded-xl bg-white border border-blue-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-blue-700">
                        {item.quiz.subject} · {formatSourceLabel(item.eligibilitySource)}
                      </div>
                      <div className="mt-0.5 text-sm font-semibold text-slate-900 truncate">
                        {item.quiz.title}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {item.quiz.questions.length} questions · Mandatory
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActivePostQuizId(item.quiz.id)}
                      className="min-h-[38px] px-4 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 shrink-0"
                    >
                      Start Quiz
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Study Materials, Class Notes & Handouts */}
          <StudyMaterialsPanel
            mode="student"
            classes={classes}
            materials={materials}
            onRefreshWorkspace={onRefreshWorkspace}
            onToast={onToast}
          />
        </div>
      )}

      {/* VIEW: ONGOING CLASSES (Live Classroom OR Schedule Directory) */}
      {activeTab === 'ongoing' && (
        <div className="space-y-6">
          {isActivelyAttendingLive && liveClass && !showDirectoryWhileInClass ? (
            <>
              {/* Active Live Classroom Header */}
              <section className="rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Anonymous Feedback Active
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-red-700">LIVE NOW</span>
                      <span aria-hidden="true">·</span>
                      <span>{liveClass.subject}</span>
                      <span aria-hidden="true">·</span>
                      <span>{liveClass.teacherName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">Code {liveClass.joinCode}</span>
                    </div>
                    <h1 className="mt-1 text-xl sm:text-2xl font-bold text-slate-900">
                      {liveClass.className}
                    </h1>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowDirectoryWhileInClass(true)}
                      className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Other Classes
                    </button>
                    <button
                      type="button"
                      onClick={onLeaveLiveClass}
                      className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 inline-flex items-center gap-1.5"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Leave Class
                    </button>
                  </div>
                </div>

                <div className="pt-3.5 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="text-xs text-slate-500">
                    Current Topic:{' '}
                    <span className="font-semibold text-slate-900">
                      {activeTopic?.title ?? liveClass.topic}
                    </span>
                  </div>
                  <select
                    value={activeTopic?.id ?? ''}
                    onChange={(e) => setSelectedTopicId(e.target.value)}
                    aria-label="Select live class topic"
                    className="min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1 text-xs font-medium text-slate-900 max-w-xs"
                  >
                    {liveTopics.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                </div>
              </section>

              {/* Online Video Stream (when mode === 'online') */}
              {liveClass.mode === 'online' && (
                <VideoMeetingStudio
                  cls={liveClass}
                  currentUid={userProfile.uid}
                  displayName={studentProfile.name}
                  role="student"
                  onStatusToast={onToast}
                />
              )}

              {/* Live Follow-Up Quiz Banner */}
              {activeQuiz && (
                <section className="rounded-2xl bg-blue-50 border border-blue-200 p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2 pb-3 border-b border-blue-200/80">
                    <div>
                      <div className="text-xs font-semibold text-blue-800">
                        Follow-Up Check Live Now
                      </div>
                      <h2 className="mt-0.5 text-base font-semibold text-slate-900">
                        {activeQuiz.topicTitle}
                      </h2>
                    </div>
                  </div>

                  {myQuizSubmission ? (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800">
                        <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                        Response submitted · Score: {myQuizSubmission.score ?? 0}/
                        {myQuizSubmission.totalQuestions ?? activeQuiz.questions.length}
                      </div>
                      {activeQuiz.questions.map((q, idx) => (
                        <div
                          key={q.id}
                          className="rounded-xl bg-white border border-blue-100 p-3.5 text-xs text-slate-700"
                        >
                          <div className="font-semibold text-slate-900">
                            Q{idx + 1}. {q.question}
                          </div>
                          <div className="mt-1 text-emerald-700 font-medium">
                            Correct answer: {q.options[q.correctIndex]}
                          </div>
                          {q.explanation && <p className="mt-1 text-slate-600">{q.explanation}</p>}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <form onSubmit={handleQuizSubmit} className="space-y-4">
                      {activeQuiz.questions.map((q, qIdx) => (
                        <fieldset key={q.id} className="rounded-xl bg-white border border-blue-100 p-4">
                          <legend className="text-sm font-semibold text-slate-900 px-1">
                            {qIdx + 1}. {q.question}
                          </legend>
                          <div className="mt-2.5 space-y-2">
                            {q.options.map((opt, optIdx) => {
                              const checked = (quizAnswers[qIdx] ?? 0) === optIdx;
                              return (
                                <label
                                  key={optIdx}
                                  className={`min-h-[42px] flex items-center gap-3 rounded-lg border px-3 py-2 text-xs sm:text-sm cursor-pointer ${
                                    checked
                                      ? 'border-blue-600 bg-blue-50/70 text-slate-900 font-medium'
                                      : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                                  }`}
                                >
                                  <input
                                    type="radio"
                                    name={`quiz_q_${qIdx}`}
                                    checked={checked}
                                    onChange={() =>
                                      setQuizAnswers((prev) => ({ ...prev, [qIdx]: optIdx }))
                                    }
                                    className="accent-blue-700"
                                  />
                                  <span>{opt}</span>
                                </label>
                              );
                            })}
                          </div>
                        </fieldset>
                      ))}

                      <div className="rounded-xl bg-white border border-blue-100 p-4">
                        <div className="text-xs sm:text-sm font-semibold text-slate-900">
                          After the follow-up explanation, how clear is this topic now?
                        </div>
                        <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <button
                            type="button"
                            onClick={() => setUnderstandingAfter('clear')}
                            className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-medium ${
                              understandingAfter === 'clear'
                                ? 'border-emerald-600 bg-emerald-50 text-emerald-900'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            Clear now — I understand
                          </button>
                          <button
                            type="button"
                            onClick={() => setUnderstandingAfter('still_unsure')}
                            className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs sm:text-sm font-medium ${
                              understandingAfter === 'still_unsure'
                                ? 'border-amber-600 bg-amber-50 text-amber-900'
                                : 'border-slate-200 bg-white text-slate-700'
                            }`}
                          >
                            Still unsure — need more help
                          </button>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={submittingQuiz}
                        className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-60"
                      >
                        {submittingQuiz ? 'Submitting...' : 'Submit Follow-Up Response'}
                      </button>
                    </form>
                  )}
                </section>
              )}

              {/* Live Feedback + Doubts + Study Notes */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                <div className="lg:col-span-6 space-y-6">
                  <section className="rounded-2xl bg-white border border-slate-200 p-5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-semibold text-slate-900">
                          How are you feeling about this topic?
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-500">
                          1-tap anonymous understanding pulse for your teacher.
                        </p>
                      </div>
                      {pulseNote && (
                        <span className="text-xs font-medium text-emerald-700 shrink-0">
                          {pulseNote}
                        </span>
                      )}
                    </div>

                    <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {PULSE_OPTIONS.map(
                        ({ kind, label, subtitle, Icon, activeClass, iconClass }) => {
                          const selected = myInitialPulse?.kind === kind;
                          return (
                            <button
                              key={kind}
                              type="button"
                              onClick={() => handlePulse(kind)}
                              className={`min-h-[68px] p-3.5 rounded-xl border text-left transition-all active:scale-[0.98] flex items-start gap-2.5 ${
                                selected
                                  ? activeClass
                                  : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-800'
                              }`}
                            >
                              <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconClass}`} />
                              <div>
                                <div className="text-xs sm:text-sm font-semibold text-slate-900">
                                  {label}
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-600">{subtitle}</div>
                              </div>
                            </button>
                          );
                        },
                      )}
                    </div>
                  </section>

                  {(activeTopic?.aiExplanation || liveClass.lessonNotes || liveMaterials.length > 0) && (
                    <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-3">
                      <div className="flex items-center gap-2 text-xs font-medium text-blue-700">
                        <BookOpen className="w-3.5 h-3.5" />
                        Lesson Notes, Materials &amp; AI Revision Guide
                      </div>
                      {activeTopic?.aiExplanation && (
                        <>
                          <p className="text-xs sm:text-sm text-slate-700 leading-relaxed">
                            {activeTopic.aiExplanation}
                          </p>
                          {activeTopic.aiExample && (
                            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs sm:text-sm text-slate-800 leading-relaxed">
                              <div className="text-[11px] font-semibold text-slate-600 mb-1">
                                Worked Example
                              </div>
                              {activeTopic.aiExample}
                            </div>
                          )}
                        </>
                      )}
                      {liveClass.lessonNotes && (
                        <div className="pt-2 border-t border-slate-100 text-xs sm:text-sm text-slate-700 whitespace-pre-wrap">
                          {liveClass.lessonNotes}
                        </div>
                      )}
                      {liveMaterials.length > 0 && (
                        <div className="pt-2 border-t border-slate-100 space-y-2">
                          <div className="text-[11px] font-semibold text-slate-600">
                            Attached Class Study Materials ({liveMaterials.length})
                          </div>
                          {liveMaterials.map((mat) => (
                            <div
                              key={mat.id}
                              className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="font-medium text-slate-800 truncate">{mat.title}</span>
                              {mat.kind === 'link' && mat.externalUrl ? (
                                <a
                                  href={mat.externalUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-blue-700 font-semibold hover:underline shrink-0"
                                >
                                  Open Link
                                </a>
                              ) : (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      const url = await backendApi.getProtectedMaterialDownloadUrl(mat.id);
                                      const a = document.createElement('a');
                                      a.href = url;
                                      a.download = mat.fileName || mat.title;
                                      document.body.appendChild(a);
                                      a.click();
                                      document.body.removeChild(a);
                                    } catch (err) {
                                      onToast(
                                        err instanceof Error ? err.message : 'Download failed.',
                                      );
                                    }
                                  }}
                                  className="text-blue-700 font-semibold hover:underline shrink-0"
                                >
                                  Download
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}
                </div>

                <div className="lg:col-span-6">
                  <section className="rounded-2xl bg-white border border-slate-200 p-5 space-y-4">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                        <MessageSquarePlus className="w-4 h-4 text-blue-700" />
                        Ask an Anonymous Doubt
                      </h2>
                      <p className="mt-0.5 text-xs text-slate-500">
                        Your name is never shown to classmates or teachers on the doubt queue.
                      </p>
                    </div>

                    <form onSubmit={handleDoubtSubmit} className="space-y-2.5">
                      <textarea
                        rows={3}
                        value={doubtText}
                        onChange={(e) => setDoubtText(e.target.value)}
                        placeholder="Type your question about this topic..."
                        aria-label="Anonymous classroom question"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                      <button
                        type="submit"
                        disabled={!doubtText.trim() || submittingDoubt}
                        className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs sm:text-sm font-medium hover:bg-slate-800 disabled:opacity-50 inline-flex items-center justify-center gap-2"
                      >
                        <Send className="w-4 h-4" />
                        {submittingDoubt ? 'Sending Anonymously...' : 'Send Doubt Anonymously'}
                      </button>
                    </form>

                    <div className="pt-4 border-t border-slate-200">
                      <div className="text-xs font-medium text-slate-500 mb-2">
                        Classmates&apos; Questions ({openDoubts.length})
                      </div>
                      {openDoubts.length === 0 ? (
                        <p className="text-xs text-slate-500 py-3 text-center">
                          No open doubts yet. Ask the first question above.
                        </p>
                      ) : (
                        <div className="divide-y divide-slate-200">
                          {openDoubts.map((doubt) => {
                            const topic = liveTopics.find((t) => t.id === doubt.topicId);
                            return (
                              <div key={doubt.id} className="py-3 flex items-start justify-between gap-3">
                                <div className="min-w-0 flex-1">
                                  <div className="text-[11px] text-slate-500 truncate">
                                    {topic?.title ?? 'General'}
                                  </div>
                                  <p className="mt-0.5 text-xs sm:text-sm text-slate-900 leading-relaxed">
                                    {doubt.text}
                                  </p>
                                  {doubt.aiQuickAnswer && (
                                    <div className="mt-2 rounded-lg bg-slate-50 border border-slate-200 p-2.5 text-xs text-slate-700">
                                      <span className="font-semibold text-slate-900">Quick Note: </span>
                                      {doubt.aiQuickAnswer}
                                    </div>
                                  )}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => onToggleDoubtUpvote(doubt.id)}
                                  className="min-h-[38px] min-w-[54px] px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 shrink-0 tabular-nums"
                                >
                                  <ThumbsUp className="w-3.5 h-3.5 text-blue-700" />
                                  {doubt.upvoteCount}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </section>
                </div>
              </div>
            </>
          ) : (
            /* Ongoing & Upcoming Classes Directory */
            <div className="space-y-6">
              {isActivelyAttendingLive && attendance && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs sm:text-sm text-amber-900">
                    You are already attending <strong>{attendance.subject}</strong>. Please finish or leave your current class before joining another class.
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowDirectoryWhileInClass(false)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium"
                    >
                      Return to {attendance.subject}
                    </button>
                    <button
                      type="button"
                      onClick={onLeaveLiveClass}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-xs font-medium text-amber-900"
                    >
                      Leave Class
                    </button>
                  </div>
                </div>
              )}

              {/* Quick Join by Code */}
              <section className="rounded-xl bg-white border border-slate-200 p-5">
                <form onSubmit={handleJoinCodeSubmit} className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="text"
                    value={joinCodeInput}
                    onChange={(e) => setJoinCodeInput(e.target.value)}
                    placeholder="Enter join code from teacher QR or screen..."
                    aria-label="Enter classroom join code"
                    className="flex-1 min-h-[42px] rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-sm font-mono uppercase text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                  <button
                    type="submit"
                    disabled={!joinCodeInput.trim() || joiningBusy}
                    className="min-h-[42px] px-5 py-2 rounded-lg bg-blue-700 text-white text-xs sm:text-sm font-semibold hover:bg-blue-800 disabled:opacity-50"
                  >
                    Join by Code
                  </button>
                </form>
              </section>

              {/* Section 1: Ongoing Live Classes */}
              <section className="rounded-xl bg-white border border-slate-200 p-6 space-y-4">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    Ongoing Classes ({ongoingClasses.length})
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Live sessions currently active across your teachers. You may attend one live class at a time.
                  </p>
                </div>

                {ongoingClasses.length === 0 ? (
                  <div className="py-10 text-center space-y-2">
                    <Radio className="w-8 h-8 text-slate-400 mx-auto" />
                    <p className="text-sm font-medium text-slate-800">
                      No ongoing classes are live right now
                    </p>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      Check Upcoming Classes below for today&apos;s schedule, or review past lessons in Recorded Classes.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {ongoingClasses.map((c) => {
                      const isCurrent = isActivelyAttendingLive && attendance?.classId === c.id;
                      const blockedByOther = isActivelyAttendingLive && attendance?.classId !== c.id;

                      return (
                        <article
                          key={c.id}
                          className="rounded-xl border border-slate-200 p-5 flex flex-col justify-between gap-4"
                        >
                          <div>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span className="font-semibold text-red-700">LIVE NOW</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-slate-800">{c.subject}</span>
                              <span aria-hidden="true">·</span>
                              <span>{c.mode === 'online' ? 'Online Video' : 'Physical Room'}</span>
                            </div>
                            <h3 className="mt-1.5 text-base font-semibold text-slate-900">
                              {c.className}
                            </h3>
                            <p className="mt-1 text-xs text-slate-600">Topic: {c.topic}</p>
                            <div className="mt-2 text-xs text-slate-500 flex flex-wrap items-center gap-2">
                              <span>{c.teacherName}</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {c.scheduledDate} {c.scheduledTime}
                              </span>
                            </div>
                          </div>

                          <div className="space-y-2">
                            <button
                              type="button"
                              disabled={joiningBusy || blockedByOther}
                              onClick={() => {
                                if (isCurrent) {
                                  setShowDirectoryWhileInClass(false);
                                } else {
                                  handleJoinClassClick(c.id);
                                }
                              }}
                              className={`w-full min-h-[42px] px-4 py-2 rounded-lg text-xs font-semibold transition-colors ${
                                isCurrent
                                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                  : blockedByOther
                                    ? 'bg-slate-100 text-slate-500 cursor-not-allowed'
                                    : 'bg-blue-700 text-white hover:bg-blue-800'
                              }`}
                            >
                              {isCurrent
                                ? 'Return to Live Class'
                                : blockedByOther
                                  ? `Locked (${attendance?.subject} active)`
                                  : 'Join Class'}
                            </button>
                            {blockedByOther && (
                              <p className="text-[11px] text-amber-800">
                                You are already attending {attendance?.subject}. Please finish or leave your current class before joining another class.
                              </p>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Section 2: Upcoming Classes */}
              <section className="rounded-xl bg-white border border-slate-200 p-6 space-y-4">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    Upcoming Classes ({upcomingClasses.length})
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Scheduled sessions that will open for joining as soon as your teacher starts them.
                  </p>
                </div>

                {upcomingClasses.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center">
                    No upcoming classes scheduled yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {upcomingClasses.map((c) => (
                      <div
                        key={c.id}
                        className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span className="font-medium text-blue-700">
                              {c.status === 'paused' ? 'Paused' : 'Scheduled'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-slate-800">{c.subject}</span>
                            <span aria-hidden="true">·</span>
                            <span>{c.teacherName}</span>
                          </div>
                          <div className="mt-1 text-sm font-semibold text-slate-900">
                            {c.className} — <span className="font-normal">{c.topic}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-3 text-xs text-slate-600 tabular-nums shrink-0">
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3.5 h-3.5" />
                            {c.scheduledDate}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {c.scheduledTime}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      )}

      {/* VIEW: RECORDED CLASSES */}
      {activeTab === 'recorded' && (
        <section className="rounded-xl bg-white border border-slate-200 p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <h1 className="text-xl font-bold text-slate-900">
                Recorded Classes ({recordings.length})
              </h1>
              <p className="mt-0.5 text-xs text-slate-500">
                Organized by subject, teacher, topic, and date. Watching recordings does not count as attending a live class.
              </p>
            </div>
          </div>

          {(isOffline || workspaceError) && (
            <div
              role="alert"
              className="rounded-xl bg-amber-50 border border-amber-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900"
            >
              <div className="flex items-start gap-2.5">
                <WifiOff className="w-4 h-4 text-amber-700 mt-0.5 shrink-0" />
                <div>
                  <div className="font-semibold">Internet connection problem</div>
                  <p className="mt-0.5 text-amber-800">
                    {isOffline
                      ? 'You appear to be offline. Reconnect to load newly published class recordings.'
                      : workspaceError}
                  </p>
                </div>
              </div>
              {onRetryWorkspace && (
                <button
                  type="button"
                  onClick={onRetryWorkspace}
                  className="min-h-[34px] px-3 py-1.5 rounded-lg bg-amber-900 text-white text-xs font-semibold hover:bg-amber-800 inline-flex items-center gap-1.5 shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Retry
                </button>
              )}
            </div>
          )}

          {pendingRecordings.length > 0 && (
            <div className="space-y-2">
              {pendingRecordings.map((pending) => {
                const isFailed = pending.status === 'FAILED';
                return (
                  <div
                    key={pending.id}
                    className={`rounded-xl border px-4 py-3 text-xs flex items-start gap-2.5 ${
                      isFailed
                        ? 'bg-red-50 border-red-200 text-red-900'
                        : 'bg-blue-50 border-blue-200 text-blue-900'
                    }`}
                  >
                    <Clock className="w-4 h-4 mt-0.5 shrink-0" />
                    <div>
                      <span className="font-semibold">
                        {isFailed
                          ? 'Recording failed'
                          : 'Recording is processing'}
                        :
                      </span>{' '}
                      {pending.subject} — {pending.topic} ({pending.recordedDate}).{' '}
                      {isFailed
                        ? pending.failureReason ||
                          'The teacher recording upload did not complete yet.'
                        : 'Your teacher is finalizing and saving this video; it will appear here once ready.'}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {pendingPostQuizzes.length > 0 && (
            <div className="rounded-xl bg-blue-50 border border-blue-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-blue-950">
                <span className="font-semibold">
                  Required Post-Class Quiz Pending ({pendingPostQuizzes.length}):
                </span>{' '}
                {pendingPostQuizzes[0].quiz.title} — 20 questions assigned after attending or watching the session.
              </div>
              <button
                type="button"
                onClick={() => setActivePostQuizId(pendingPostQuizzes[0].quiz.id)}
                className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 shrink-0"
              >
                Start 20Q Quiz
              </button>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={recSearch}
              onChange={(e) => setRecSearch(e.target.value)}
              placeholder="Search by topic, teacher, subject, or date..."
              aria-label="Search recorded classes"
              className="flex-1 min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs sm:text-sm text-slate-900"
            />
            <select
              value={recSubjectFilter}
              onChange={(e) => setRecSubjectFilter(e.target.value)}
              aria-label="Filter recorded classes by subject"
              className="min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="all">All Enrolled Subjects</option>
              {recordingSubjects.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>

          {filteredRecordings.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <Film className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-medium text-slate-800">
                {recordings.length === 0
                  ? 'No recordings available'
                  : 'No recordings match your current search'}
              </p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {recordings.length === 0
                  ? 'Recorded replays appear here automatically once your teacher finishes recording an online class for your enrolled subjects.'
                  : 'Try clearing the search box or choosing All Enrolled Subjects.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredRecordings.map((rec) => {
                const resume = videoHistory.find((v) => v.recordingId === rec.id);
                const mediaMissing = rec.mediaAvailable === false;
                return (
                  <article
                    key={rec.id}
                    className="rounded-xl border border-slate-200 overflow-hidden flex flex-col justify-between bg-white"
                  >
                    <div>
                      <ProtectedRecordingThumbnail
                        recording={rec}
                        className="w-full h-40 border-b border-slate-200"
                      />
                      <div className="p-5 pb-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span className="font-semibold text-blue-700">{rec.subject}</span>
                          <span aria-hidden="true">·</span>
                          <span>{rec.teacherName}</span>
                          <span aria-hidden="true">·</span>
                          <span>{rec.recordedDate}</span>
                        </div>
                        <h2 className="mt-1.5 text-base font-semibold text-slate-900">
                          {rec.topic}
                        </h2>
                        <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                          {rec.className} · {formatDuration(rec.durationSec)}
                          {typeof rec.viewCount === 'number' && rec.viewCount > 0
                            ? ` · ${rec.viewCount} view${rec.viewCount === 1 ? '' : 's'}`
                            : ''}
                        </div>
                        {mediaMissing && (
                          <div className="mt-2 text-xs text-red-700 font-medium">
                            Recording video file missing on server — contact your teacher.
                          </div>
                        )}
                        {!mediaMissing && resume && resume.lastPositionSec && resume.lastPositionSec > 1 && (
                          <div className="mt-2 text-xs text-emerald-700 font-medium">
                            {resume.completed
                              ? 'Completed watching'
                              : `Resume from ${formatDuration(resume.lastPositionSec)}`}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="px-5 pb-5 pt-2">
                      <button
                        type="button"
                        onClick={() => onWatchRecording(rec)}
                        className={`w-full min-h-[44px] px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                          mediaMissing
                            ? 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                            : 'bg-blue-700 text-white hover:bg-blue-800'
                        }`}
                      >
                        <Play className="w-3.5 h-3.5" />
                        {mediaMissing
                          ? 'Check Recording Status'
                          : resume?.lastPositionSec
                            ? 'Resume Recording'
                            : 'Play Recording'}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* VIEW: AI TUTOR */}
      {activeTab === 'tutor' && (
        <section className="max-w-3xl mx-auto rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5">
          <div>
            <div className="text-xs font-medium text-blue-700">24/7 Study Support</div>
            <h1 className="mt-1 text-xl font-bold text-slate-900">AI Tutor Assistant</h1>
            <p className="mt-0.5 text-xs sm:text-sm text-slate-600">
              Ask any concept question privately and get a clear explanation, worked example, and self-check prompt.
            </p>
          </div>

          {tutorTopicSuggestions.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-600">
                Quick-pick a recent lesson or focus topic:
              </div>
              <div className="flex flex-wrap gap-2">
                {tutorTopicSuggestions.map((item) => (
                  <button
                    key={`${item.subject}_${item.topic}`}
                    type="button"
                    onClick={() => {
                      setTutorSubject(item.subject);
                      setTutorTopic(item.topic);
                      setTutorQuestion(
                        `Can you explain "${item.topic}" in ${item.subject} in simple words with a worked step-by-step example?`,
                      );
                    }}
                    className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors text-left ${
                      item.weak
                        ? 'border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {item.subject}: {item.topic}
                    {item.weak ? ' (Needs Review)' : ''}
                  </button>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={handleAskTutor} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
                <input
                  type="text"
                  value={tutorSubject}
                  onChange={(e) => setTutorSubject(e.target.value)}
                  className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Topic</label>
                <input
                  type="text"
                  value={tutorTopic}
                  onChange={(e) => setTutorTopic(e.target.value)}
                  placeholder="e.g., Chain Rule or Newton's 2nd Law"
                  className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Your Question
              </label>
              <textarea
                rows={3}
                value={tutorQuestion}
                onChange={(e) => setTutorQuestion(e.target.value)}
                placeholder="Explain what feels confusing or ask for a step-by-step example..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            {tutorError && (
              <div className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                {tutorError}
              </div>
            )}

            <button
              type="submit"
              disabled={!tutorQuestion.trim() || tutorLoading}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-blue-700 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-50 inline-flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4" />
              {tutorLoading ? 'Thinking...' : 'Ask AI Tutor'}
            </button>
          </form>

          {tutorReply && (
            <div className="pt-5 border-t border-slate-200 space-y-4">
              <div>
                <div className="text-xs font-medium text-slate-500">Clear Explanation</div>
                <p className="mt-1 text-sm text-slate-800 leading-relaxed">
                  {tutorReply.explanation}
                </p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                <div className="text-xs font-semibold text-slate-700">Practical Example</div>
                <p className="mt-1 text-sm text-slate-800 leading-relaxed">{tutorReply.example}</p>
              </div>
              <div className="rounded-xl bg-blue-50 border border-blue-200 p-4">
                <div className="text-xs font-semibold text-blue-800">Quick Self-Check</div>
                <p className="mt-1 text-sm text-slate-900">{tutorReply.quickCheckQuestion}</p>
              </div>
            </div>
          )}
        </section>
      )}

      {/* VIEW: MY PROGRESS */}
      {activeTab === 'progress' && (
        <div className="space-y-6">
          {/* Required & Completed Post-Class 20-Question Quizzes */}
          <section className="rounded-xl bg-white border border-slate-200 p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h1 className="text-xl font-bold text-slate-900">
                  Post-Class 20-Question Quizzes &amp; Understanding Reports
                </h1>
                <p className="text-xs text-slate-500">
                  Every online class you attended live or watched as a recording unlocks a mandatory 20-question assessment.
                </p>
              </div>
              <div className="text-xs font-mono font-semibold text-slate-700 tabular-nums">
                {completedPostQuizzes.length}/{postClassQuizzes.length} Completed
              </div>
            </div>

            {postClassQuizzes.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                No post-class quizzes assigned yet. Quizzes appear here automatically once your teacher publishes one for a class you attended live or watched.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {postClassQuizzes.map((item) => {
                  const sub = item.submission;
                  return (
                    <div
                      key={item.quiz.id}
                      className={`rounded-xl border p-4 space-y-3 ${
                        item.completed
                          ? 'border-slate-200 bg-white'
                          : 'border-blue-200 bg-blue-50/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-blue-700">
                            {item.quiz.subject} · {formatSourceLabel(item.eligibilitySource)}
                          </div>
                          <div className="mt-0.5 text-sm font-semibold text-slate-900">
                            {item.quiz.title}
                          </div>
                        </div>
                        <span
                          className={`text-xs font-semibold shrink-0 ${
                            item.completed ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {item.completed ? 'Completed' : 'Required'}
                        </span>
                      </div>

                      {sub ? (
                        <div className="space-y-1.5 text-xs">
                          <div className="flex items-center justify-between font-mono font-semibold text-slate-900 tabular-nums">
                            <span>
                              Score: {sub.score}/{sub.totalQuestions} ({sub.percentage}%)
                            </span>
                            <span className={understandingColorClass(sub.understandingLevel)}>
                              {sub.understandingLevel}
                            </span>
                          </div>
                          <p className="text-slate-600 line-clamp-2 leading-relaxed">
                            {sub.analysisSummary}
                          </p>
                        </div>
                      ) : (
                        <p className="text-xs text-slate-600">
                          {item.quiz.questions.length} questions covering:{' '}
                          {item.quiz.topicsCovered.slice(0, 3).join(', ')}.
                        </p>
                      )}

                      <button
                        type="button"
                        onClick={() => setActivePostQuizId(item.quiz.id)}
                        className={`w-full min-h-[42px] px-4 py-1.5 rounded-lg text-xs font-semibold ${
                          item.completed
                            ? 'border border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
                            : 'bg-blue-700 text-white hover:bg-blue-800'
                        }`}
                      >
                        {item.completed
                          ? item.quiz.allowRetakes
                            ? 'Review Analysis or Retake Quiz'
                            : 'View Detailed Analysis & Answers'
                          : 'Start Required 20Q Quiz'}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="rounded-xl bg-white border border-slate-200 p-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900">Follow-Up Checks &amp; Replay Progress</h2>
            <p className="text-xs text-slate-500">
              In-class comprehension checks and recorded class replay positions saved to your student profile.
            </p>

            {quizHistory.length === 0 && videoHistory.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                Complete a live follow-up quiz or watch a recorded class to track your progress here.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {quizHistory.map((item) => (
                  <div key={item.id} className="rounded-xl border border-slate-200 p-4 space-y-1.5">
                    <div className="text-xs font-medium text-blue-700">
                      {item.subject} · Follow-Up Check
                    </div>
                    <div className="text-sm font-semibold text-slate-900">
                      Score: {item.score ?? 0}/{item.totalQuestions ?? 0}
                    </div>
                    <div className="text-xs text-slate-600">
                      Confidence:{' '}
                      <span
                        className={
                          item.understandingAfter === 'clear'
                            ? 'font-semibold text-emerald-700'
                            : 'font-semibold text-amber-700'
                        }
                      >
                        {item.understandingAfter === 'clear' ? 'Clear' : 'Still unsure'}
                      </span>
                    </div>
                  </div>
                ))}

                {videoHistory.map((item) => {
                  const pct =
                    item.durationSec && item.durationSec > 0
                      ? Math.min(100, Math.round(((item.lastPositionSec ?? 0) / item.durationSec) * 100))
                      : 0;
                  return (
                    <div key={item.id} className="rounded-xl border border-slate-200 p-4 space-y-2">
                      <div className="text-xs font-medium text-slate-600">
                        {item.subject} · Video Replay
                      </div>
                      <div className="text-sm font-semibold text-slate-900 tabular-nums">
                        {item.completed
                          ? 'Completed replay'
                          : `Paused at ${formatDuration(item.lastPositionSec ?? 0)} (${pct}%)`}
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div className="h-full bg-blue-700" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {/* VIEW: PROFILE */}
      {activeTab === 'profile' && (
        <div className="max-w-3xl mx-auto space-y-6">
          <section className="rounded-2xl bg-white border border-slate-200 p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <h1 className="text-xl font-bold text-slate-900">{userProfile.displayName}</h1>
                <p className="text-xs text-slate-500">
                  {userProfile.email} · UID: <span className="font-mono">{userProfile.uid}</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                {canUseTeacherPortal && (
                  <button
                    type="button"
                    onClick={() => onSwitchPortal('teacher')}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800"
                  >
                    Switch to Teacher Portal
                  </button>
                )}
                <button
                  type="button"
                  onClick={onSignOut}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Sign Out
                </button>
              </div>
            </div>

            {isOtpInstitutionUser ? (
              <div className="space-y-4 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                    <div className="text-slate-500">Institution</div>
                    <div className="mt-1 font-semibold text-slate-900">
                      {institutionInfo?.name} ({institutionInfo?.type})
                    </div>
                    <div className="mt-0.5 font-mono text-slate-600">
                      Institution ID: {institutionInfo?.id}
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                    <div className="text-slate-500">Student Credentials</div>
                    <div className="mt-1 font-semibold text-slate-900">
                      User ID: <span className="font-mono">{institutionInfo?.userId}</span>
                    </div>
                    <div className="mt-0.5 text-slate-600">
                      Roll / Batch: {studentProfile.rollNumber || 'Assigned by admin'}
                    </div>
                  </div>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2">
                  <div className="font-medium text-slate-700">
                    Administrator-Assigned Subjects &amp; Classes
                  </div>
                  <div className="text-slate-900">
                    Subjects:{' '}
                    {studentProfile.enrolledSubjects.length > 0
                      ? studentProfile.enrolledSubjects.join(', ')
                      : 'None assigned yet'}
                  </div>
                  <div className="text-slate-700">
                    Classes:{' '}
                    {institutionInfo && institutionInfo.assignedClasses.length > 0
                      ? institutionInfo.assignedClasses.join(', ')
                      : 'All institution sections'}
                  </div>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
                    <input
                      type="text"
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                      className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Roll / Student ID
                    </label>
                    <input
                      type="text"
                      value={profileRoll}
                      onChange={(e) => setProfileRoll(e.target.value)}
                      placeholder="e.g., STU-2026-04"
                      className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-900"
                    />
                  </div>
                </div>

                <div>
                  <div className="text-xs font-medium text-slate-700 mb-2">
                    Enrolled Subjects (controls access to subject recordings)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {Array.from(new Set([...DEFAULT_SUBJECT_CHOICES, ...enrolledSubjects])).map((subj) => {
                      const checked = enrolledSubjects.includes(subj);
                      return (
                        <label
                          key={subj}
                          className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer inline-flex items-center gap-2 ${
                            checked
                              ? 'border-blue-600 bg-blue-50 text-blue-800'
                              : 'border-slate-200 bg-white text-slate-600'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setEnrolledSubjects((prev) =>
                                prev.includes(subj)
                                  ? prev.filter((s) => s !== subj)
                                  : [...prev, subj],
                              )
                            }
                            className="accent-blue-700"
                          />
                          {subj}
                        </label>
                      );
                    })}
                  </div>

                  <div className="mt-3 flex gap-2">
                    <input
                      type="text"
                      value={customSubject}
                      onChange={(e) => setCustomSubject(e.target.value)}
                      placeholder="Add another subject name..."
                      className="flex-1 min-h-[38px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = customSubject.trim();
                        if (clean && !enrolledSubjects.includes(clean)) {
                          setEnrolledSubjects((prev) => [...prev, clean]);
                          setCustomSubject('');
                        }
                      }}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Add Subject
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingProfile}
                  className="min-h-[42px] px-5 py-2 rounded-lg bg-slate-900 text-white text-xs sm:text-sm font-semibold hover:bg-slate-800 disabled:opacity-50"
                >
                  {savingProfile ? 'Saving...' : 'Save Student Profile'}
                </button>
              </form>
            )}
          </section>

          {/* Teacher Role Request / Admin Approvals */}
          {!canUseTeacherPortal && !isOtpInstitutionUser && (
            <section className="rounded-2xl bg-white border border-slate-200 p-6 space-y-4">
              <h2 className="text-base font-semibold text-slate-900">Are you an instructor?</h2>
              {teacherProfile && !teacherProfile.verified ? (
                <p className="text-xs text-amber-800">
                  Your teacher access request for <strong>{teacherProfile.department}</strong> is pending admin approval.
                </p>
              ) : (
                <form onSubmit={handleTeacherRequest} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={teacherDept}
                      onChange={(e) => setTeacherDept(e.target.value)}
                      placeholder="Department (e.g., Mathematics)"
                      className="min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900"
                    />
                    <input
                      type="text"
                      value={teacherBio}
                      onChange={(e) => setTeacherBio(e.target.value)}
                      placeholder="Short teaching bio (optional)"
                      className="min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={requestingTeacher}
                    className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50"
                  >
                    {requestingTeacher ? 'Submitting...' : 'Request Teacher Verification'}
                  </button>
                </form>
              )}
            </section>
          )}

          {isAdmin && pendingTeachers.length > 0 && (
            <section className="rounded-2xl bg-blue-50 border border-blue-200 p-5 space-y-3">
              <div className="text-sm font-semibold text-slate-900">
                Pending Teacher Verification Requests ({pendingTeachers.length})
              </div>
              {pendingTeachers.map((t) => (
                <div key={t.uid} className="flex items-center justify-between gap-3 text-xs">
                  <span>
                    <strong>{t.name}</strong> · {t.department}
                  </span>
                  <button
                    type="button"
                    onClick={() => onApproveTeacher(t.uid, true)}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-blue-700 text-white font-medium inline-flex items-center gap-1"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Approve
                  </button>
                </div>
              ))}
            </section>
          )}
        </div>
      )}

      {/* Mobile Bottom Navigation Bar (Fixed <= 64px height) */}
      <nav
        aria-label="Mobile student navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 h-16 bg-white border-t border-slate-200 grid grid-cols-6 items-center px-1"
      >
        {navItems.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onChangeTab(id)}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-lg text-[10px] font-medium transition-colors ${
                active ? 'text-blue-700' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>

      {activePostQuiz && onSubmitPostClassQuiz && (
        <StudentPostClassQuizModal
          assignment={activePostQuiz}
          onSubmitAnswers={onSubmitPostClassQuiz}
          onClose={() => setActivePostQuizId(null)}
        />
      )}
    </div>
  );
}
