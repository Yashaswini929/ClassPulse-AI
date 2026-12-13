import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User as FirebaseUser } from 'firebase/auth';
import {
  Building2,
  CheckCircle2,
  LogOut,
  QrCode,
  X,
} from 'lucide-react';
import type {
  AnonymousDoubtRecord,
  ClassAttendanceRecord,
  ClassMaterialRecord,
  ClassMode,
  ClassRecordingRecord,
  ClassroomClass,
  ClassTopic,
  Institution,
  InstitutionMember,
  LearningProgressRecord,
  PortalMode,
  PortalSessionInfo,
  PostClassQuiz,
  PostClassQuizQuestion,
  PracticeQuestion,
  QuizRecord,
  RecordingStatus,
  StudentFeedbackRecord,
  StudentProfile,
  StudentQuizAssignmentView,
  TeacherClassAnalyticsSummary,
  TeacherPostClassQuizReport,
  TeacherProfile,
  UserProfile,
} from '../shared/types';
import { auth, googleProvider, testConnection } from './lib/firebase';
import {
  ensureUserAndRoleProfiles,
  isAdminEmail,
  TAB_SESSION_ID,
} from './lib/firestoreService';
import {
  backendApi,
  setActiveInstitutionHeader,
  setMemorySessionToken,
} from './lib/apiClient';
import { computeTopicStats } from './lib/analytics';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { InstitutionAdminPortal } from './components/InstitutionAdminPortal';
import { TeacherDashboard, type TeacherTab } from './components/TeacherDashboard';
import { StudentPortal, type StudentNavTab } from './components/StudentPortal';
import { QrCodeModal } from './components/QrCodeModal';
import { CreateClassModal } from './components/CreateClassModal';
import { RecordingPlayerModal } from './components/RecordingPlayerModal';

function readInitialJoinCode(): string | null {
  const params = new URLSearchParams(window.location.search);
  const join = params.get('join');
  return join && join.trim() ? join.trim().toUpperCase() : null;
}

function ClassPulseApp() {
  const initialJoinCode = useMemo(() => readInitialJoinCode(), []);
  const handledDeepLinkRef = useRef(false);

  // Unified Auth State (OTP Institution Session in memory OR Firebase Admin)
  const [authReady, setAuthReady] = useState(false);
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [otpSession, setOtpSession] = useState<PortalSessionInfo | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);

  // Admin Institution Selection
  const [selectedInstitution, setSelectedInstitution] = useState<Institution | null>(null);

  // Portal & Navigation State
  const [activePortal, setActivePortal] = useState<PortalMode>('student');
  const [teacherTab, setTeacherTab] = useState<TeacherTab>('overview');
  const [studentTab, setStudentTab] = useState<StudentNavTab>(
    initialJoinCode ? 'ongoing' : 'home',
  );

  // Institution-Scoped Live Workspace State
  const [workspaceInst, setWorkspaceInst] = useState<Institution | null>(null);
  const [classes, setClasses] = useState<ClassroomClass[]>([]);
  const [selectedClassId, setSelectedClassId] = useState<string | null>(null);
  const [attendance, setAttendance] = useState<ClassAttendanceRecord | null>(null);
  const [recordings, setRecordings] = useState<ClassRecordingRecord[]>([]);
  const [pendingRecordings, setPendingRecordings] = useState<ClassRecordingRecord[]>([]);
  const [materials, setMaterials] = useState<ClassMaterialRecord[]>([]);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [studentProgress, setStudentProgress] = useState<LearningProgressRecord[]>([]);
  const [registeredStudents, setRegisteredStudents] = useState<InstitutionMember[]>([]);

  const [classTopics, setClassTopics] = useState<ClassTopic[]>([]);
  const [classFeedback, setClassFeedback] = useState<StudentFeedbackRecord[]>([]);
  const [classDoubts, setClassDoubts] = useState<AnonymousDoubtRecord[]>([]);
  const [classQuizzes, setClassQuizzes] = useState<QuizRecord[]>([]);
  const [classProgress, setClassProgress] = useState<LearningProgressRecord[]>([]);
  const [studentPostClassQuizzes, setStudentPostClassQuizzes] = useState<StudentQuizAssignmentView[]>([]);
  const [teacherPostClassQuizzes, setTeacherPostClassQuizzes] = useState<PostClassQuiz[]>([]);
  const [teacherQuizReports, setTeacherQuizReports] = useState<TeacherPostClassQuizReport[]>([]);
  const [teacherAnalytics, setTeacherAnalytics] = useState<TeacherClassAnalyticsSummary | null>(null);
  const [cachedQuestionsByTopic, setCachedQuestionsByTopic] = useState<
    Record<string, PracticeQuestion[]>
  >({});

  // Modals & Notifications
  const [showCreateClassModal, setShowCreateClassModal] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [playingRecording, setPlayingRecording] = useState<ClassRecordingRecord | null>(null);
  const [generatingTopicId, setGeneratingTopicId] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const isFirebaseAdmin = Boolean(fbUser && !otpSession);
  const isSuperAdmin = isAdminEmail(fbUser?.email);
  const activeInstitutionId = otpSession?.institutionId ?? selectedInstitution?.id ?? null;

  function notify(msg: string) {
    setToast(msg);
  }

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 3600);
    return () => window.clearTimeout(id);
  }, [toast]);

  // 1. Firebase Auth Lifecycle (for Institution Administrators)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFbUser(user);
      if (!user) {
        setUserProfile(null);
        setAuthReady(true);
        return;
      }

      // If already signed into an OTP institution session, ignore background Firebase state
      if (otpSession) {
        setAuthReady(true);
        return;
      }

      try {
        await testConnection().catch(() => {});
        const profiles = await ensureUserAndRoleProfiles(user);
        setUserProfile(profiles.userProfile);
        setActivePortal('admin');
      } catch (err) {
        setAuthError(
          err instanceof Error ? err.message : 'Unable to initialize administrator profile.',
        );
      } finally {
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, [otpSession]);

  // Keep API client institution header aligned
  useEffect(() => {
    setActiveInstitutionHeader(activeInstitutionId);
  }, [activeInstitutionId]);

  // 2. Refresh Institution Workspace State (classes, topics, feedback, doubts, quizzes, recordings, students)
  const refreshWorkspace = useCallback(async () => {
    if (!activeInstitutionId) return;
    if (!otpSession && (!fbUser || activePortal === 'admin')) return;
    try {
      const data = await backendApi.getWorkspaceBootstrap(selectedClassId);
      setWorkspaceInst(data.institution);
      setClasses(data.classes);
      setAttendance(data.attendance);
      setRecordings(data.recordings);
      setPendingRecordings(data.pendingRecordings ?? []);
      setMaterials(data.materials ?? []);
      setWorkspaceError(null);
      setStudentProgress(data.studentProgress);
      setRegisteredStudents(data.registeredStudents);
      setClassTopics(data.topics);
      setClassFeedback(data.feedback);
      setClassDoubts(data.doubts);
      setClassQuizzes(data.quizzes);
      setClassProgress(data.classProgress);
      setStudentPostClassQuizzes(data.studentPostClassQuizzes ?? []);
      setTeacherPostClassQuizzes(data.teacherPostClassQuizzes ?? []);
      setTeacherQuizReports(data.teacherQuizReports ?? []);
      setTeacherAnalytics(data.teacherAnalytics ?? null);

      if (data.detailClassId && !selectedClassId) {
        setSelectedClassId(data.detailClassId);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (otpSession && (msg.includes('deactivated') || msg.includes('Session'))) {
        // Immediately revoke OTP session if admin deactivated this account mid-session
        setMemorySessionToken(null);
        setOtpSession(null);
        setAuthError(msg);
      } else {
        setWorkspaceError(
          !navigator.onLine
            ? 'Internet connection problem: unable to refresh classroom recordings.'
            : msg || 'Connection problem while syncing classroom updates.',
        );
      }
    }
  }, [activeInstitutionId, otpSession, fbUser, activePortal, selectedClassId]);

  useEffect(() => {
    if (!activeInstitutionId) return;
    if (!otpSession && (!fbUser || activePortal === 'admin')) return;
    refreshWorkspace();
    const id = window.setInterval(refreshWorkspace, 4000);

    const uid = otpSession?.uid ?? fbUser?.uid ?? '';
    const role = effectivePortalForWs(otpSession, activePortal);
    const name = otpSession?.name ?? userProfile?.displayName ?? 'Member';
    let ws: WebSocket | null = null;
    if (uid) {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws?institutionId=${encodeURIComponent(activeInstitutionId)}&uid=${encodeURIComponent(uid)}&role=${role}&name=${encodeURIComponent(name)}`;
      ws = new WebSocket(wsUrl);
      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data as string) as { type?: string };
          if (parsed.type === 'workspace:refresh') {
            refreshWorkspace();
          }
        } catch {
          // Ignore malformed ws event
        }
      };
    }

    return () => {
      window.clearInterval(id);
      ws?.close();
    };
  }, [
    activeInstitutionId,
    otpSession,
    fbUser,
    activePortal,
    userProfile?.displayName,
    refreshWorkspace,
  ]);

  // Auto-select default class for Teacher view
  useEffect(() => {
    if (classes.length === 0) {
      setSelectedClassId(null);
      return;
    }
    if (!selectedClassId || !classes.some((c) => c.id === selectedClassId)) {
      const preferred =
        classes.find((c) => c.status === 'live') ??
        classes.find((c) => c.status === 'upcoming') ??
        classes[0];
      setSelectedClassId(preferred.id);
    }
  }, [classes, selectedClassId]);

  // 60-second Attendance Heartbeat while student is actively attending a live class
  const studentLiveClass = useMemo(() => {
    if (!attendance || attendance.status !== 'active') return null;
    return classes.find((c) => c.id === attendance.classId) ?? null;
  }, [attendance, classes]);

  useEffect(() => {
    if (!attendance || attendance.status !== 'active') return;
    if (studentLiveClass && studentLiveClass.status !== 'live') return;
    const intervalId = window.setInterval(() => {
      backendApi.heartbeatAttendance().catch(() => {});
    }, 60_000);
    return () => window.clearInterval(intervalId);
  }, [attendance, studentLiveClass]);

  // Handle ?join=CODE deep link once authenticated into a student or admin-preview portal
  useEffect(() => {
    if (!authReady || !initialJoinCode || handledDeepLinkRef.current) return;
    if (!otpSession && !fbUser) return;
    if (otpSession?.role === 'teacher' || activePortal === 'admin') return;
    handledDeepLinkRef.current = true;
    handleJoinByCode(initialJoinCode);
    window.history.replaceState({}, '', window.location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, otpSession, fbUser, activePortal, initialJoinCode]);

  async function handleGoogleAdminSignIn() {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
      setOtpSession(null);
      setMemorySessionToken(null);
      setActivePortal('admin');
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Google Sign-In was cancelled or blocked.',
      );
    } finally {
      setAuthLoading(false);
    }
  }

  async function handleOtpVerified(token: string, session: PortalSessionInfo) {
    setMemorySessionToken(token);
    setActiveInstitutionHeader(session.institutionId ?? null);
    setOtpSession(session);
    setAuthError(null);
    setSelectedClassId(null);

    // Strictly enforce role-based portal routing
    if (session.role === 'teacher') {
      setActivePortal('teacher');
      setTeacherTab('overview');
    } else {
      setActivePortal('student');
      setStudentTab(initialJoinCode ? 'ongoing' : 'home');
    }
    notify(`Signed in to ${session.institutionName} as ${session.name}.`);
  }

  async function handleSignOut() {
    if (attendance?.status === 'active') {
      await backendApi.leaveLiveClass().catch(() => {});
    }
    await backendApi.logoutSession();
    setOtpSession(null);
    setMemorySessionToken(null);
    setActiveInstitutionHeader(null);
    setSelectedInstitution(null);
    setClasses([]);
    setAttendance(null);
    setRecordings([]);
    setPendingRecordings([]);
    setMaterials([]);
    setWorkspaceError(null);
    setRegisteredStudents([]);
    setStudentPostClassQuizzes([]);
    setTeacherPostClassQuizzes([]);
    setTeacherQuizReports([]);
    setTeacherAnalytics(null);
    setSelectedClassId(null);
    if (fbUser) {
      await signOut(auth).catch(() => {});
    }
  }

  // --- Workspace Handlers ---
  const currentUid = otpSession?.uid ?? fbUser?.uid ?? '';
  const currentDisplayName =
    otpSession?.name ?? userProfile?.displayName ?? fbUser?.email?.split('@')[0] ?? 'User';
  const selectedClass = classes.find((c) => c.id === selectedClassId) ?? null;

  async function handleCreateClass(input: {
    subject: string;
    className: string;
    topic: string;
    mode: ClassMode;
    scheduledDate: string;
    scheduledTime: string;
    lessonNotes: string;
  }) {
    const { cls } = await backendApi.createClass(input);
    setSelectedClassId(cls.id);
    setTeacherTab('classes');
    await refreshWorkspace();
    notify(`Created "${cls.subject}" (${cls.joinCode}). Click Start Class when ready.`);
  }

  async function handleUpdateClassStatus(classId: string, status: ClassroomClass['status']) {
    await backendApi.updateClassStatus(classId, status);
    await refreshWorkspace();
    notify(
      status === 'live'
        ? 'Class is now LIVE NOW for students.'
        : status === 'paused'
          ? 'Class paused.'
          : 'Class ended.',
    );
  }

  async function handleUpdateClassNotes(classId: string, notes: string) {
    await backendApi.updateClassNotes(classId, notes);
    await refreshWorkspace();
  }

  async function handleAddTopic(title: string) {
    if (!selectedClass) return;
    await backendApi.addClassTopic(selectedClass.id, title);
    await refreshWorkspace();
    notify(`Added topic "${title}" and set it live.`);
  }

  async function handleSelectActiveTopic(topicId: string) {
    if (!selectedClass) return;
    await backendApi.setActiveTopic(selectedClass.id, topicId);
    await refreshWorkspace();
  }

  async function handleGenerateTopicAi(topicId: string) {
    if (!selectedClass) return;
    const topic = classTopics.find((t) => t.id === topicId);
    if (!topic) return;

    setGeneratingTopicId(topicId);
    setAiError(null);
    try {
      const stats = computeTopicStats(topic, classFeedback, classDoubts, 'initial');
      const topicDoubts = classDoubts
        .filter((d) => d.topicId === topic.id && !d.addressed)
        .map((d) => d.text);

      const { kit } = await backendApi.generateTopicSupport({
        subject: selectedClass.subject,
        className: selectedClass.className,
        topicTitle: topic.title,
        confusedPct: stats.confusionPct,
        needExamplePct: stats.needExamplePct,
        tooFastPct: stats.tooFastPct,
        doubts: topicDoubts,
      });

      await backendApi.saveTopicAi(selectedClass.id, topic.id, kit);
      setCachedQuestionsByTopic((prev) => ({
        ...prev,
        [topic.id]: kit.practiceQuestions,
      }));
      await refreshWorkspace();
      notify('AI explanation, practical example, and practice questions are ready.');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate AI support.');
    } finally {
      setGeneratingTopicId(null);
    }
  }

  async function handleGenerateDoubtAi(doubtId: string) {
    if (!selectedClass) return;
    const doubt = classDoubts.find((d) => d.id === doubtId);
    if (!doubt) return;
    const topic = classTopics.find((t) => t.id === doubt.topicId);
    setAiError(null);
    try {
      const { answer } = await backendApi.generateDoubtAnswer({
        subject: selectedClass.subject,
        topicTitle: topic?.title ?? selectedClass.topic,
        doubtText: doubt.text,
      });
      await backendApi.updateDoubt(doubt.id, { aiQuickAnswer: answer });
      await refreshWorkspace();
      notify('AI suggested answer attached to doubt.');
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to draft AI answer.');
    }
  }

  async function handleMarkDoubtAddressed(doubtId: string, addressed: boolean) {
    await backendApi.updateDoubt(doubtId, { addressed });
    await refreshWorkspace();
  }

  async function handleLaunchFollowUp(topicId: string, questions?: PracticeQuestion[]) {
    if (!selectedClass) return;
    const topic = classTopics.find((t) => t.id === topicId) ?? classTopics[0];
    if (!topic) return;

    const stats = computeTopicStats(topic, classFeedback, classDoubts, 'initial');
    const resolvedQuestions: PracticeQuestion[] =
      questions && questions.length > 0
        ? questions
        : cachedQuestionsByTopic[topic.id]?.length
          ? cachedQuestionsByTopic[topic.id]
          : [
              {
                id: `q_chk_${Date.now().toString(36)}`,
                question: `After the re-explanation of "${topic.title}", which statement reflects your grasp?`,
                options: [
                  'I can explain and apply this concept independently',
                  'I follow the core idea with the worked example',
                  'I still need extra practice on this step',
                ],
                correctIndex: 0,
                explanation: 'Follow-up comprehension checkpoint.',
              },
            ];

    await backendApi.launchQuiz({
      classId: selectedClass.id,
      topicId: topic.id,
      topicTitle: topic.title,
      beforeUnderstandingPct: stats.understandingPct,
      beforeTotalVotes: stats.total,
      questions: resolvedQuestions,
    });
    await refreshWorkspace();
    notify('Follow-up assessment pushed to attending students.');
  }

  async function handleCloseFollowUp(quizId: string) {
    if (!selectedClass) return;
    await backendApi.closeQuiz(quizId, selectedClass.id);
    await refreshWorkspace();
    notify('Follow-up check closed and recorded in Before & After tracker.');
  }

  async function handleInitRecording(input: {
    recordingId: string;
    classDoc: ClassroomClass;
    accessScope: 'enrolled_subject' | 'restricted_list';
    retentionDays: number;
  }) {
    await backendApi.initRecording({
      recordingId: input.recordingId,
      classId: input.classDoc.id,
      accessScope: input.accessScope,
      retentionDays: input.retentionDays,
    });
    await refreshWorkspace();
  }

  async function handleUpdateRecording(
    recordingId: string,
    _classId: string,
    updates: {
      status: RecordingStatus;
      durationSec?: number;
      fileSizeBytes?: number;
      thumbnailPath?: string;
      failureReason?: string;
      accessScope?: 'enrolled_subject' | 'restricted_list';
      allowedStudentIds?: string[];
      retentionDays?: number;
    },
  ) {
    await backendApi.updateRecording(recordingId, updates);
    await refreshWorkspace();
  }

  async function handleDeleteRecording(recordingId: string) {
    await backendApi.deleteRecordingMedia(recordingId);
    await refreshWorkspace();
  }

  async function handleSavePostClassQuiz(input: {
    quizId?: string;
    classId: string;
    title: string;
    sourceMode: 'manual' | 'uploaded' | 'ai_assisted' | 'mixed';
    allowRetakes?: boolean;
    publish: boolean;
    questions: PostClassQuizQuestion[];
  }): Promise<PostClassQuiz> {
    const { quiz } = await backendApi.savePostClassQuiz(input);
    await refreshWorkspace();
    return quiz;
  }

  async function handleToggleAllowRetakes(quizId: string, allowRetakes: boolean): Promise<void> {
    await backendApi.updatePostClassQuizSettings(quizId, allowRetakes);
    await refreshWorkspace();
  }

  async function handleDeletePostClassQuiz(quizId: string): Promise<void> {
    await backendApi.deletePostClassQuiz(quizId);
    await refreshWorkspace();
  }

  async function handleGeneratePostClassQuiz(input: {
    subject: string;
    className: string;
    topics: string[];
    lessonNotes?: string;
    doubts?: string[];
  }): Promise<PostClassQuizQuestion[]> {
    const { questions } = await backendApi.generatePostClassQuiz(input);
    return questions;
  }

  async function handleSubmitPostClassQuiz(quizId: string, answers: number[]): Promise<void> {
    const { submission } = await backendApi.submitPostClassQuiz(quizId, answers);
    await refreshWorkspace();
    notify(
      `Quiz submitted! Score: ${submission.score}/${submission.totalQuestions} (${submission.percentage}% — ${submission.understandingLevel}).`,
    );
  }

  // --- Student Handlers ---
  async function handleJoinClass(classId: string) {
    setJoinError(null);
    try {
      const { attendance: att } = await backendApi.joinLiveClass({
        classId,
        tabSessionId: TAB_SESSION_ID,
      });
      setAttendance(att);
      setStudentTab('ongoing');
      await refreshWorkspace();
      notify(`Joined ${att.subject} live classroom.`);
    } catch (err) {
      setJoinError(
        err instanceof Error ? err.message : 'Unable to join this classroom right now.',
      );
    }
  }

  async function handleJoinByCode(rawCode: string) {
    setJoinError(null);
    try {
      const { attendance: att } = await backendApi.joinLiveClass({
        joinCode: rawCode.trim().toUpperCase(),
        tabSessionId: TAB_SESSION_ID,
      });
      setAttendance(att);
      setStudentTab('ongoing');
      await refreshWorkspace();
      notify(`Joined ${att.subject} live classroom.`);
    } catch (err) {
      setJoinError(
        err instanceof Error ? err.message : `Unable to join with code "${rawCode.toUpperCase()}".`,
      );
    }
  }

  async function handleLeaveLiveClass() {
    await backendApi.leaveLiveClass();
    setJoinError(null);
    await refreshWorkspace();
    notify('You have left the live classroom.');
  }

  // --- Render Auth Loading or Sign-In Gate ---
  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="font-display text-xl font-bold text-slate-900">ClassPulse AI</div>
          <p className="text-xs text-slate-500">Connecting classroom workspace...</p>
        </div>
      </div>
    );
  }

  const isAuthenticated = Boolean(otpSession || fbUser);
  if (!isAuthenticated) {
    return (
      <AuthGate
        authLoading={authLoading}
        authError={authError}
        onGoogleAdminSignIn={handleGoogleAdminSignIn}
        onOtpVerified={handleOtpVerified}
      />
    );
  }

  // Strictly block OTP Student from ever reaching Teacher or Admin views in state
  const effectivePortal: PortalMode = otpSession
    ? otpSession.role === 'teacher'
      ? 'teacher'
      : 'student'
    : activePortal;

  const teacherNavItems: Array<{ id: TeacherTab; label: string }> = [
    { id: 'overview', label: 'Overview' },
    { id: 'classes', label: 'Classes & Live' },
    { id: 'students', label: 'Registered Students' },
    { id: 'doubts_ai', label: 'Doubts & AI' },
    { id: 'recordings', label: 'Recordings' },
    { id: 'post_class_quiz', label: 'Post-Class Quizzes' },
    { id: 'before_after', label: 'Before & After' },
  ];

  const synthesizedUserProfile: UserProfile = userProfile ?? {
    uid: currentUid,
    displayName: currentDisplayName,
    email: otpSession?.userId ? `${otpSession.userId}@${otpSession.institutionId}` : fbUser?.email ?? '',
    role: otpSession?.role ?? 'admin',
    activePortal: effectivePortal === 'teacher' ? 'teacher' : 'student',
    institutionId: activeInstitutionId ?? undefined,
  };

  const synthesizedStudentProfile: StudentProfile = {
    uid: currentUid,
    name: currentDisplayName,
    rollNumber: otpSession?.rollOrDept ?? '',
    enrolledSubjects: otpSession?.assignedSubjects ?? [],
    institutionId: activeInstitutionId ?? undefined,
  };

  const instInfoForPortal =
    workspaceInst || selectedInstitution || otpSession?.institutionName
      ? {
          id: activeInstitutionId || '',
          name:
            otpSession?.institutionName ||
            workspaceInst?.name ||
            selectedInstitution?.name ||
            'Institution',
          type:
            otpSession?.institutionType ||
            workspaceInst?.type ||
            selectedInstitution?.type ||
            'School',
          userId: otpSession?.userId,
          assignedClasses: otpSession?.assignedClasses ?? [],
        }
      : undefined;

  const resumeProgressForModal = playingRecording
    ? studentProgress.find(
        (p) => p.kind === 'video_resume' && p.recordingId === playingRecording.id,
      )
    : undefined;

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] text-slate-900">
      {/* Top Bar: 3-zone contract */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          {/* Zone 1: Brand Wordmark + Institution Identity */}
          <div className="flex items-center gap-3 min-w-0">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                if (effectivePortal === 'admin') return;
                if (effectivePortal === 'teacher') setTeacherTab('overview');
                else setStudentTab('home');
              }}
              className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              ClassPulse AI
            </a>
            {instInfoForPortal && (
              <span className="hidden lg:inline-flex items-center gap-1.5 text-xs text-slate-500 truncate">
                <span aria-hidden="true">·</span>
                <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{instInfoForPortal.name}</span>
              </span>
            )}
          </div>

          {/* Zone 2: Single-line workspace links */}
          {effectivePortal === 'teacher' ? (
            <nav
              aria-label="Teacher workspace navigation"
              className="hidden md:flex items-center gap-5 text-sm font-medium overflow-x-auto"
            >
              {teacherNavItems.map((item) => {
                const isActive = teacherTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTeacherTab(item.id)}
                    className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'border-blue-700 text-slate-900'
                        : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          ) : effectivePortal === 'admin' ? (
            <div className="hidden md:flex items-center gap-2 text-xs text-slate-600">
              <span>{currentDisplayName}</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-blue-700">Institution Admin Console</span>
            </div>
          ) : (
            <div className="hidden md:flex items-center gap-2 text-xs text-slate-600">
              <span>{currentDisplayName}</span>
              {otpSession?.userId && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{otpSession.userId}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>Student Portal</span>
            </div>
          )}

          {/* Zone 3: Primary Action + Role-Scoped Controls + Sign Out */}
          <div className="flex items-center gap-2 shrink-0">
            {isFirebaseAdmin && effectivePortal !== 'admin' && (
              <button
                type="button"
                onClick={() => setActivePortal('admin')}
                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Admin Console
              </button>
            )}

            {effectivePortal === 'teacher' && (
              selectedClass ? (
                <button
                  type="button"
                  onClick={() => setShowQrModal(true)}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <QrCode className="w-4 h-4" />
                  Show Join QR
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowCreateClassModal(true)}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 whitespace-nowrap shrink-0"
                >
                  Create Class
                </button>
              )
            )}

            {effectivePortal === 'student' && (
              <button
                type="button"
                onClick={() => setStudentTab('ongoing')}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 whitespace-nowrap shrink-0"
              >
                {attendance?.status === 'active' ? 'Live Classroom' : 'Ongoing Classes'}
              </button>
            )}

            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sign out"
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>

        {/* Mobile Teacher Sub-Nav */}
        {effectivePortal === 'teacher' && (
          <nav
            aria-label="Mobile teacher navigation"
            className="md:hidden border-t border-slate-200 px-2 py-1.5 flex items-center gap-1 bg-white overflow-x-auto"
          >
            {teacherNavItems.map((item) => {
              const isActive = teacherTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTeacherTab(item.id)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-blue-50 text-blue-800'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        )}
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {effectivePortal === 'admin' && isFirebaseAdmin ? (
          <InstitutionAdminPortal
            adminName={currentDisplayName}
            adminEmail={fbUser?.email || ''}
            selectedInstitutionId={selectedInstitution?.id ?? null}
            onSelectInstitution={setSelectedInstitution}
            onEnterTeacherPortal={(instId) => {
              setActiveInstitutionHeader(instId);
              setSelectedClassId(null);
              setActivePortal('teacher');
              setTeacherTab('overview');
            }}
            onEnterStudentPortal={(instId) => {
              setActiveInstitutionHeader(instId);
              setSelectedClassId(null);
              setActivePortal('student');
              setStudentTab('home');
            }}
            onToast={notify}
          />
        ) : effectivePortal === 'teacher' ? (
          <TeacherDashboard
            currentUid={currentUid}
            displayName={currentDisplayName}
            institutionName={instInfoForPortal?.name}
            registeredStudents={registeredStudents}
            isAdmin={isFirebaseAdmin && isSuperAdmin}
            activeTab={teacherTab}
            onChangeTab={setTeacherTab}
            classes={classes}
            selectedClass={selectedClass}
            onSelectClass={setSelectedClassId}
            onOpenCreateClass={() => setShowCreateClassModal(true)}
            onUpdateClassStatus={handleUpdateClassStatus}
            onUpdateClassNotes={handleUpdateClassNotes}
            topics={classTopics}
            feedback={classFeedback}
            doubts={classDoubts}
            quizzes={classQuizzes}
            classProgress={classProgress}
            recordings={recordings}
            teachersList={[]}
            onApproveTeacher={async () => {}}
            onAddTopic={handleAddTopic}
            onSelectActiveTopic={handleSelectActiveTopic}
            onGenerateTopicAi={handleGenerateTopicAi}
            onGenerateDoubtAi={handleGenerateDoubtAi}
            onMarkDoubtAddressed={handleMarkDoubtAddressed}
            onLaunchFollowUp={handleLaunchFollowUp}
            onCloseFollowUp={handleCloseFollowUp}
            cachedQuestionsByTopic={cachedQuestionsByTopic}
            onOpenQrModal={() => setShowQrModal(true)}
            onWatchRecording={setPlayingRecording}
            onInitRecording={handleInitRecording}
            onUpdateRecording={handleUpdateRecording}
            onDeleteRecording={handleDeleteRecording}
            generatingTopicId={generatingTopicId}
            aiError={aiError}
            materials={materials}
            teacherAnalytics={teacherAnalytics}
            onRefreshWorkspace={refreshWorkspace}
            teacherPostClassQuizzes={teacherPostClassQuizzes}
            teacherQuizReports={teacherQuizReports}
            onSavePostClassQuiz={handleSavePostClassQuiz}
            onToggleAllowRetakes={handleToggleAllowRetakes}
            onDeletePostClassQuiz={handleDeletePostClassQuiz}
            onGeneratePostClassQuiz={handleGeneratePostClassQuiz}
            onToast={notify}
          />
        ) : (
          <StudentPortal
            activeTab={studentTab}
            onChangeTab={setStudentTab}
            userProfile={synthesizedUserProfile}
            studentProfile={synthesizedStudentProfile}
            teacherProfile={null}
            institutionInfo={instInfoForPortal}
            isOtpInstitutionUser={Boolean(otpSession)}
            isAdmin={false}
            canUseTeacherPortal={isFirebaseAdmin}
            classes={classes}
            attendance={attendance}
            liveClass={studentLiveClass}
            liveTopics={classTopics}
            liveMyFeedback={classFeedback}
            liveDoubts={classDoubts}
            liveQuizzes={classQuizzes}
            recordings={recordings}
            pendingRecordings={pendingRecordings}
            materials={materials}
            workspaceError={workspaceError}
            onRetryWorkspace={refreshWorkspace}
            onRefreshWorkspace={refreshWorkspace}
            progressRecords={studentProgress}
            pendingTeachers={[]}
            joinError={joinError}
            onClearJoinError={() => setJoinError(null)}
            onJoinClass={handleJoinClass}
            onJoinByCode={handleJoinByCode}
            onLeaveLiveClass={handleLeaveLiveClass}
            onSubmitFeedback={async (classId, topicId, kind) => {
              await backendApi.submitFeedback({
                classId,
                topicId,
                kind,
                phase: 'initial',
              });
              await refreshWorkspace();
            }}
            onSubmitDoubt={async (classId, topicId, text) => {
              await backendApi.submitDoubt({ classId, topicId, text });
              await refreshWorkspace();
            }}
            onToggleDoubtUpvote={async (doubtId) => {
              await backendApi.toggleDoubtUpvote(doubtId);
              await refreshWorkspace();
            }}
            onSubmitQuiz={async (quiz, understandingAfter, answers) => {
              if (!studentLiveClass) return;
              await backendApi.submitQuiz(quiz.id, {
                classId: studentLiveClass.id,
                understandingAfter,
                answers,
              });
              await refreshWorkspace();
            }}
            onWatchRecording={setPlayingRecording}
            onUpdateStudentProfile={async () => {}}
            onRequestTeacherAccess={async () => {}}
            onApproveTeacher={async () => {}}
            onSwitchPortal={async (portal) => {
              if (isFirebaseAdmin) {
                setActivePortal(portal);
              }
            }}
            onSignOut={handleSignOut}
            postClassQuizzes={studentPostClassQuizzes}
            onSubmitPostClassQuiz={handleSubmitPostClassQuiz}
            onToast={notify}
          />
        )}
      </main>

      {/* Non-intrusive confirmation toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 md:bottom-5 right-5 z-40 max-w-sm rounded-xl bg-slate-900 text-white px-4 py-3 shadow-lg flex items-center gap-2.5 text-xs font-medium"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="flex-1">{toast}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="text-slate-400 hover:text-white p-0.5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {showCreateClassModal && (
        <CreateClassModal
          onClose={() => setShowCreateClassModal(false)}
          onCreate={handleCreateClass}
        />
      )}

      {showQrModal && selectedClass && (
        <QrCodeModal cls={selectedClass} onClose={() => setShowQrModal(false)} />
      )}

      {playingRecording && (
        <RecordingPlayerModal
          recording={playingRecording}
          studentUid={currentUid}
          initialProgress={resumeProgressForModal}
          onSaveProgress={async ({ recording, lastPositionSec, durationSec, completed }) => {
            await backendApi.saveVideoProgress(recording.id, {
              lastPositionSec,
              durationSec,
              completed,
            });
            await refreshWorkspace();
          }}
          onClose={() => setPlayingRecording(null)}
        />
      )}
    </div>
  );
}

function effectivePortalForWs(
  otpSession: PortalSessionInfo | null,
  activePortal: PortalMode,
): 'teacher' | 'student' {
  if (otpSession) return otpSession.role === 'teacher' ? 'teacher' : 'student';
  return activePortal === 'teacher' ? 'teacher' : 'student';
}

export default function App() {
  return (
    <ErrorBoundary>
      <ClassPulseApp />
    </ErrorBoundary>
  );
}
