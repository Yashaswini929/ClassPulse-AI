import { useEffect, useRef, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Maximize2,
  Pause,
  Play,
  Plus,
  Radio,
  Save,
  ShieldCheck,
  Sparkles,
  Square,
  UserCheck,
  Users,
  Video,
} from 'lucide-react';
import type {
  AnonymousDoubtRecord,
  ClassMaterialRecord,
  ClassRecordingRecord,
  ClassroomClass,
  ClassTopic,
  InstitutionMember,
  LearningProgressRecord,
  PostClassQuiz,
  PostClassQuizQuestion,
  PracticeQuestion,
  QuizRecord,
  RecordingStatus,
  StudentFeedbackRecord,
  TeacherClassAnalyticsSummary,
  TeacherPostClassQuizReport,
  TeacherProfile,
} from '../../shared/types';
import { computeTopicStats, exportClassReportCsv } from '../lib/analytics';
import { UnderstandingOverviewCard } from './UnderstandingOverviewCard';
import { TopicConfusionChart } from './TopicConfusionChart';
import { DoubtsAndAiPanel } from './DoubtsAndAiPanel';
import { BeforeAfterTracker, summarizeQuiz } from './BeforeAfterTracker';
import { VideoMeetingStudio, type VideoMeetingStudioHandle } from './VideoMeetingStudio';
import { RecordingsManager } from './RecordingsManager';
import { PostClassQuizManager } from './PostClassQuizManager';
import { StudyMaterialsPanel } from './StudyMaterialsPanel';

export type TeacherTab =
  | 'overview'
  | 'classes'
  | 'students'
  | 'doubts_ai'
  | 'recordings'
  | 'post_class_quiz'
  | 'before_after';

interface TeacherDashboardProps {
  currentUid: string;
  displayName: string;
  institutionName?: string;
  registeredStudents?: InstitutionMember[];
  isAdmin: boolean;
  activeTab: TeacherTab;
  onChangeTab: (tab: TeacherTab) => void;
  classes: ClassroomClass[];
  selectedClass: ClassroomClass | null;
  onSelectClass: (classId: string) => void;
  onOpenCreateClass: () => void;
  onUpdateClassStatus: (classId: string, status: ClassroomClass['status']) => Promise<void>;
  onUpdateClassNotes: (classId: string, notes: string) => Promise<void>;
  topics: ClassTopic[];
  feedback: StudentFeedbackRecord[];
  doubts: AnonymousDoubtRecord[];
  quizzes: QuizRecord[];
  classProgress: LearningProgressRecord[];
  recordings: ClassRecordingRecord[];
  teachersList: TeacherProfile[];
  onApproveTeacher: (uid: string, verified: boolean) => Promise<void>;
  onAddTopic: (title: string) => Promise<void>;
  onSelectActiveTopic: (topicId: string) => Promise<void>;
  onGenerateTopicAi: (topicId: string) => Promise<void>;
  onGenerateDoubtAi: (doubtId: string) => Promise<void>;
  onMarkDoubtAddressed: (doubtId: string, addressed: boolean) => Promise<void>;
  onLaunchFollowUp: (topicId: string, questions?: PracticeQuestion[]) => Promise<void>;
  onCloseFollowUp: (quizId: string) => Promise<void>;
  cachedQuestionsByTopic: Record<string, PracticeQuestion[]>;
  onOpenQrModal: () => void;
  onWatchRecording: (rec: ClassRecordingRecord) => void;
  onInitRecording?: (input: {
    recordingId: string;
    classDoc: ClassroomClass;
    accessScope: 'enrolled_subject' | 'restricted_list';
    retentionDays: number;
  }) => Promise<void>;
  onUpdateRecording?: (
    recordingId: string,
    classId: string,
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
  ) => Promise<void>;
  onDeleteRecording?: (recordingId: string) => Promise<void>;
  generatingTopicId: string | null;
  aiError: string | null;
  materials?: ClassMaterialRecord[];
  teacherAnalytics?: TeacherClassAnalyticsSummary | null;
  onRefreshWorkspace?: () => Promise<void>;
  teacherPostClassQuizzes?: PostClassQuiz[];
  teacherQuizReports?: TeacherPostClassQuizReport[];
  onSavePostClassQuiz?: (input: {
    quizId?: string;
    classId: string;
    title: string;
    sourceMode: 'manual' | 'uploaded' | 'ai_assisted' | 'mixed';
    allowRetakes?: boolean;
    publish: boolean;
    questions: PostClassQuizQuestion[];
  }) => Promise<PostClassQuiz>;
  onToggleAllowRetakes?: (quizId: string, allowRetakes: boolean) => Promise<void>;
  onDeletePostClassQuiz?: (quizId: string) => Promise<void>;
  onGeneratePostClassQuiz?: (input: {
    subject: string;
    className: string;
    topics: string[];
    lessonNotes?: string;
    doubts?: string[];
  }) => Promise<PostClassQuizQuestion[]>;
  onToast: (msg: string) => void;
}

export function TeacherDashboard({
  currentUid,
  displayName,
  institutionName,
  registeredStudents = [],
  isAdmin,
  activeTab,
  onChangeTab,
  classes,
  selectedClass,
  onSelectClass,
  onOpenCreateClass,
  onUpdateClassStatus,
  onUpdateClassNotes,
  topics,
  feedback,
  doubts,
  quizzes,
  classProgress,
  recordings,
  teachersList,
  onApproveTeacher,
  onAddTopic,
  onSelectActiveTopic,
  onGenerateTopicAi,
  onGenerateDoubtAi,
  onMarkDoubtAddressed,
  onLaunchFollowUp,
  onCloseFollowUp,
  cachedQuestionsByTopic,
  onOpenQrModal,
  onWatchRecording,
  onInitRecording,
  onUpdateRecording,
  onDeleteRecording,
  generatingTopicId,
  aiError,
  materials = [],
  teacherAnalytics = null,
  onRefreshWorkspace,
  teacherPostClassQuizzes = [],
  teacherQuizReports = [],
  onSavePostClassQuiz,
  onToggleAllowRetakes,
  onDeletePostClassQuiz,
  onGeneratePostClassQuiz,
  onToast,
}: TeacherDashboardProps) {
  const studioRef = useRef<VideoMeetingStudioHandle | null>(null);
  const [endingClassId, setEndingClassId] = useState<string | null>(null);
  const [newTopicTitle, setNewTopicTitle] = useState('');
  const [addingTopic, setAddingTopic] = useState(false);
  const [miniQrUrl, setMiniQrUrl] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);
  const [notesDraft, setNotesDraft] = useState(selectedClass?.lessonNotes ?? '');
  const [savingNotes, setSavingNotes] = useState(false);

  useEffect(() => {
    setNotesDraft(selectedClass?.lessonNotes ?? '');
  }, [selectedClass?.id, selectedClass?.lessonNotes]);

  const joinUrl = selectedClass
    ? `${window.location.origin}/?join=${encodeURIComponent(selectedClass.joinCode)}`
    : '';

  useEffect(() => {
    if (!joinUrl) {
      setMiniQrUrl('');
      return;
    }
    let active = true;
    QRCode.toDataURL(joinUrl, {
      width: 180,
      margin: 1,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setMiniQrUrl(url);
      })
      .catch(() => {
        if (active) setMiniQrUrl('');
      });
    return () => {
      active = false;
    };
  }, [joinUrl]);

  const myClasses = isAdmin
    ? classes
    : classes.filter((c) => c.teacherId === currentUid);
  const ongoingClasses = myClasses.filter((c) => c.status === 'live' || c.status === 'paused');
  const upcomingClasses = myClasses.filter((c) => c.status === 'upcoming');
  const endedClasses = myClasses.filter((c) => c.status === 'ended');

  const activeTopic =
    topics.find((t) => t.id === selectedClass?.activeTopicId) ?? topics[0] ?? null;
  const activeStats = activeTopic
    ? computeTopicStats(activeTopic, feedback, doubts, 'initial')
    : null;

  const openDoubtsCount = doubts.filter((d) => !d.addressed).length;
  const quizSubmissions = classProgress.filter((p) => p.kind === 'quiz_submission');
  const quizzesWithData = quizzes
    .map((q) => ({ q, summary: summarizeQuiz(q, quizSubmissions) }))
    .filter((item) => item.summary.deltaPts !== null);
  const avgNetGain =
    quizzesWithData.length > 0
      ? Math.round(
          quizzesWithData.reduce((acc, item) => acc + (item.summary.deltaPts ?? 0), 0) /
            quizzesWithData.length,
        )
      : null;

  const pendingTeachers = teachersList.filter((t) => !t.verified);

  async function handleAddTopicSubmit(e: FormEvent) {
    e.preventDefault();
    if (!newTopicTitle.trim() || addingTopic || !selectedClass) return;
    setAddingTopic(true);
    try {
      await onAddTopic(newTopicTitle.trim());
      setNewTopicTitle('');
    } finally {
      setAddingTopic(false);
    }
  }

  async function handleCopyLink() {
    if (!joinUrl) return;
    try {
      await navigator.clipboard.writeText(joinUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard blocked
    }
  }

  async function handleSaveNotes() {
    if (!selectedClass || savingNotes) return;
    setSavingNotes(true);
    try {
      await onUpdateClassNotes(selectedClass.id, notesDraft);
      onToast('Saved class lesson notes.');
    } finally {
      setSavingNotes(false);
    }
  }

  async function handleEndClassWithRecordingSync(classId: string) {
    if (endingClassId) return;
    setEndingClassId(classId);
    try {
      if (selectedClass?.id === classId && studioRef.current?.isRecording()) {
        onToast('Stopping active recording and saving video before ending class...');
        await studioRef.current.stopAndFinalizeIfRecording();
      }
      await onUpdateClassStatus(classId, 'ended');
    } finally {
      setEndingClassId(null);
    }
  }

  return (
    <div className="space-y-6">
      {/* Top Workspace Control Bar: Class Switcher + Create Class */}
      <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            {selectedClass ? (
              <>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span
                    className={`font-semibold ${
                      selectedClass.status === 'live'
                        ? 'text-emerald-700'
                        : selectedClass.status === 'paused'
                          ? 'text-amber-700'
                          : selectedClass.status === 'upcoming'
                            ? 'text-blue-700'
                            : 'text-slate-600'
                    }`}
                  >
                    {selectedClass.status === 'live'
                      ? 'LIVE NOW'
                      : selectedClass.status === 'paused'
                        ? 'PAUSED'
                        : selectedClass.status === 'upcoming'
                          ? 'UPCOMING'
                          : 'ENDED'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-slate-800">{selectedClass.subject}</span>
                  <span aria-hidden="true">·</span>
                  <span>{selectedClass.mode === 'online' ? 'Online Video' : 'Physical Room'}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-700">Code {selectedClass.joinCode}</span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    {selectedClass.connectedCount} live student
                    {selectedClass.connectedCount === 1 ? '' : 's'}
                  </span>
                </div>
                <h1 className="mt-1.5 text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance">
                  {selectedClass.className}
                </h1>
              </>
            ) : (
              <div>
                <h1 className="text-2xl font-bold text-slate-900">Teacher Classroom Console</h1>
                <p className="mt-1 text-sm text-slate-600">
                  Create your first upcoming or live class to launch QR feedback, AI clarification, and online recordings.
                </p>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={onOpenCreateClass}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                Create New Class
              </button>

              {myClasses.length > 0 && (
                <select
                  value={selectedClass?.id ?? ''}
                  onChange={(e) => onSelectClass(e.target.value)}
                  aria-label="Switch classroom"
                  className="min-h-[40px] max-w-xs rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-900"
                >
                  {myClasses.map((c) => (
                    <option key={c.id} value={c.id}>
                      [{c.status.toUpperCase()}] {c.subject} — {c.className}
                    </option>
                  ))}
                </select>
              )}

              {selectedClass && selectedClass.status === 'upcoming' && (
                <button
                  type="button"
                  onClick={() => onUpdateClassStatus(selectedClass.id, 'live')}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  Start Class
                </button>
              )}

              {selectedClass && selectedClass.status === 'live' && (
                <>
                  <button
                    type="button"
                    onClick={() => onUpdateClassStatus(selectedClass.id, 'paused')}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg border border-amber-300 bg-amber-50 text-xs font-semibold text-amber-900 hover:bg-amber-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    Pause Class
                  </button>
                  <button
                    type="button"
                    disabled={endingClassId === selectedClass.id}
                    onClick={() => handleEndClassWithRecordingSync(selectedClass.id)}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-60 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Square className="w-3.5 h-3.5" />
                    {endingClassId === selectedClass.id ? 'Saving Recording...' : 'End Class'}
                  </button>
                </>
              )}

              {selectedClass && selectedClass.status === 'paused' && (
                <>
                  <button
                    type="button"
                    onClick={() => onUpdateClassStatus(selectedClass.id, 'live')}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Resume Class
                  </button>
                  <button
                    type="button"
                    disabled={endingClassId === selectedClass.id}
                    onClick={() => handleEndClassWithRecordingSync(selectedClass.id)}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-60 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Square className="w-3.5 h-3.5" />
                    {endingClassId === selectedClass.id ? 'Saving Recording...' : 'End Class'}
                  </button>
                </>
              )}

              {selectedClass && (
                <button
                  type="button"
                  onClick={() => exportClassReportCsv(selectedClass, topics, feedback, doubts)}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  Export CSV
                </button>
              )}

              {selectedClass && selectedClass.mode === 'online' && onSavePostClassQuiz && (
                <button
                  type="button"
                  onClick={() => onChangeTab('post_class_quiz')}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg border border-blue-200 bg-blue-50 text-xs font-semibold text-blue-800 hover:bg-blue-100 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  Post-Class 20Q Quiz
                </button>
              )}
            </div>
          </div>

          {selectedClass && (
            <div className="flex items-center gap-4 rounded-xl bg-slate-50 border border-slate-200 p-3.5 shrink-0">
              {miniQrUrl ? (
                <img
                  src={miniQrUrl}
                  alt={`Class ${selectedClass.joinCode} QR code`}
                  className="w-20 h-20 rounded-lg bg-white p-1 border border-slate-200 shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-20 h-20 rounded-lg bg-white border border-slate-200 shrink-0" />
              )}

              <div className="min-w-0 space-y-1.5">
                <div className="text-[11px] font-medium text-slate-500">Student QR Join</div>
                <div className="font-mono text-base font-bold text-slate-900 tracking-wide">
                  {selectedClass.joinCode}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onOpenQrModal}
                    className="min-h-[32px] px-2.5 py-1 rounded-md bg-blue-700 text-white text-[11px] font-medium hover:bg-blue-800 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <Maximize2 className="w-3 h-3" />
                    Project
                  </button>
                  <button
                    type="button"
                    onClick={handleCopyLink}
                    className="min-h-[32px] px-2.5 py-1 rounded-md border border-slate-200 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    {copiedLink ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    {copiedLink ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Active Topic Selector + Add Topic */}
        {selectedClass && selectedClass.status !== 'ended' && (
          <div className="pt-4 border-t border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1 min-w-0">
              <label
                htmlFor="active-topic-select"
                className="text-xs font-medium text-slate-500 whitespace-nowrap shrink-0"
              >
                Currently Teaching:
              </label>
              <select
                id="active-topic-select"
                value={selectedClass.activeTopicId}
                onChange={(e) => onSelectActiveTopic(e.target.value)}
                className="min-h-[40px] flex-1 max-w-md rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-900"
              >
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </div>

            <form onSubmit={handleAddTopicSubmit} className="flex items-center gap-2">
              <input
                type="text"
                value={newTopicTitle}
                onChange={(e) => setNewTopicTitle(e.target.value)}
                placeholder="Add next lecture topic..."
                aria-label="New lecture topic title"
                className="min-h-[40px] w-full sm:w-64 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400"
              />
              <button
                type="submit"
                disabled={!newTopicTitle.trim() || addingTopic}
                className="min-h-[40px] px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Topic
              </button>
            </form>
          </div>
        )}
      </section>

      {/* Admin Verification Banner (for yashaswinihb8@gmail.com) */}
      {isAdmin && pendingTeachers.length > 0 && (
        <section className="rounded-xl bg-blue-50 border border-blue-200 p-5 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ShieldCheck className="w-4 h-4 text-blue-700" />
            Pending Teacher Verification Requests ({pendingTeachers.length})
          </div>
          <div className="divide-y divide-blue-200/70">
            {pendingTeachers.map((t) => (
              <div key={t.uid} className="py-2.5 flex items-center justify-between gap-4 text-xs">
                <div>
                  <span className="font-semibold text-slate-900">{t.name}</span> ·{' '}
                  <span className="text-slate-700">{t.department}</span>
                  {t.bio && <p className="text-slate-600 mt-0.5">{t.bio}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => onApproveTeacher(t.uid, true)}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-blue-700 text-white font-medium hover:bg-blue-800 inline-flex items-center gap-1.5 shrink-0"
                >
                  <UserCheck className="w-3.5 h-3.5" />
                  Approve Teacher
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Persistent Online Video Studio (preserved across tab switches & during end-class save) */}
      {selectedClass &&
        selectedClass.mode === 'online' &&
        (selectedClass.status !== 'ended' || endingClassId === selectedClass.id) && (
          <div
            className={
              activeTab === 'classes' ||
              (activeTab === 'overview' && selectedClass.status === 'live')
                ? 'block'
                : 'hidden'
            }
          >
            <VideoMeetingStudio
              ref={studioRef}
              cls={selectedClass}
              currentUid={currentUid}
              displayName={displayName}
              role="teacher"
              onInitRecording={onInitRecording}
              onUpdateRecording={onUpdateRecording}
              onStatusToast={onToast}
            />
          </div>
        )}

      {/* TAB: CLASSES & LIVE STUDIO */}
      {activeTab === 'classes' && (
        <div className="space-y-6">

          {/* Upcoming & Ongoing Classes Schedule List */}
          <section className="rounded-xl bg-white border border-slate-200 p-6 space-y-5">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Ongoing &amp; Upcoming Classes ({ongoingClasses.length + upcomingClasses.length})
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Start classes to mark them LIVE NOW for students, or switch to any class to manage video, recordings, and feedback.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenCreateClass}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                New Class
              </button>
            </div>

            {myClasses.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                No classes created yet. Click &ldquo;Create New Class&rdquo; to schedule an online or physical session.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {[...ongoingClasses, ...upcomingClasses, ...endedClasses].map((c) => {
                  const isSelected = selectedClass?.id === c.id;
                  return (
                    <div
                      key={c.id}
                      className={`py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 ${
                        isSelected ? 'bg-blue-50/40 -mx-6 px-6' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                          <span
                            className={`font-semibold ${
                              c.status === 'live'
                                ? 'text-emerald-700'
                                : c.status === 'paused'
                                  ? 'text-amber-700'
                                  : c.status === 'upcoming'
                                    ? 'text-blue-700'
                                    : 'text-slate-500'
                            }`}
                          >
                            {c.status === 'live'
                              ? 'LIVE NOW'
                              : c.status.toUpperCase()}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-slate-700">{c.subject}</span>
                          <span aria-hidden="true">·</span>
                          <span>{c.mode === 'online' ? 'Online Video' : 'Physical Room'}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {c.scheduledDate} {c.scheduledTime}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">Code {c.joinCode}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{c.connectedCount} live</span>
                        </div>
                        <div className="mt-1 text-base font-semibold text-slate-900">
                          {c.className} — <span className="font-normal text-slate-700">{c.topic}</span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectClass(c.id);
                            if (c.status === 'live') onChangeTab('overview');
                          }}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {isSelected ? 'Selected' : 'Manage'}
                        </button>

                        {c.status === 'upcoming' && (
                          <button
                            type="button"
                            onClick={() => {
                              onSelectClass(c.id);
                              onUpdateClassStatus(c.id, 'live');
                            }}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 inline-flex items-center gap-1"
                          >
                            <Radio className="w-3.5 h-3.5" />
                            Start Class
                          </button>
                        )}

                        {c.status === 'live' && (
                          <button
                            type="button"
                            disabled={endingClassId === c.id}
                            onClick={() => handleEndClassWithRecordingSync(c.id)}
                            className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-60"
                          >
                            {endingClassId === c.id ? 'Saving Recording...' : 'End Class'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Lesson Notes Editor */}
          {selectedClass && (
            <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    Lesson Notes &amp; Revision Material
                  </h2>
                  <p className="text-xs text-slate-500">
                    Shared with students attending or revising {selectedClass.subject}. Editable before, during, and after class.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingNotes}
                  onClick={handleSaveNotes}
                  className="min-h-[40px] px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0"
                >
                  <Save className="w-3.5 h-3.5" />
                  {savingNotes ? 'Saving...' : 'Save Notes'}
                </button>
              </div>
              <textarea
                rows={4}
                value={notesDraft}
                onChange={(e) => setNotesDraft(e.target.value)}
                placeholder="Write formulas, step-by-step summaries, or reading instructions for your class..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </section>
          )}

          {/* Study Materials & Handouts Manager */}
          <StudyMaterialsPanel
            mode="teacher"
            classes={myClasses}
            selectedClassId={selectedClass?.id ?? null}
            materials={materials}
            onRefreshWorkspace={onRefreshWorkspace}
            onToast={onToast}
          />
        </div>
      )}

      {/* TAB: OVERVIEW (Preserved Analytics + Optional Live Online Video) */}
      {activeTab === 'overview' && selectedClass && (
        <div className="space-y-6">
          {selectedClass.mode === 'online' && selectedClass.status !== 'live' && (
            <section className="rounded-xl bg-slate-50 border border-slate-200 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 text-xs text-slate-700">
                <Video className="w-4 h-4 text-blue-700 shrink-0" />
                <span>
                  This is an online video class ({selectedClass.status}). Start the class to broadcast video and record.
                </span>
              </div>
              {selectedClass.status !== 'ended' && (
                <button
                  type="button"
                  onClick={() => onUpdateClassStatus(selectedClass.id, 'live')}
                  className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700 shrink-0"
                >
                  Go Live Now
                </button>
              )}
            </section>
          )}

          {/* 4-Column KPI Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl bg-white border border-slate-200 p-5">
              <div className="text-xs font-medium text-slate-500">Active Topic Clarity</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {activeStats && activeStats.total > 0 ? `${activeStats.understandingPct}%` : '—'}
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                {activeStats ? `${activeStats.total} student pulses` : 'No pulses yet'}
              </div>
            </div>

            <div className="rounded-xl bg-white border border-slate-200 p-5">
              <div className="text-xs font-medium text-slate-500">Needs Attention Now</div>
              <div
                className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
                  activeStats && activeStats.frictionPct >= 35 ? 'text-red-700' : 'text-slate-900'
                }`}
              >
                {activeStats && activeStats.total > 0 ? `${activeStats.frictionPct}%` : '—'}
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                {activeStats
                  ? `${activeStats.confused} confused · ${activeStats.needExample} example`
                  : 'Confused or pace requests'}
              </div>
            </div>

            <div className="rounded-xl bg-white border border-slate-200 p-5">
              <div className="text-xs font-medium text-slate-500">Open Anonymous Doubts</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {openDoubtsCount}
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                {doubts.length} total questions raised
              </div>
            </div>

            <div className="rounded-xl bg-white border border-slate-200 p-5">
              <div className="text-xs font-medium text-slate-500">Re-Explanation Gain</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
                {avgNetGain !== null ? `${avgNetGain >= 0 ? `+${avgNetGain}` : avgNetGain} pts` : 'Pending'}
              </div>
              <div className="mt-1 text-xs text-slate-500 tabular-nums">
                Across {quizzesWithData.length} follow-up check{quizzesWithData.length === 1 ? '' : 's'}
              </div>
            </div>
          </section>

          {/* Confusion Alert Banner */}
          {activeTopic && activeStats && activeStats.total >= 3 && activeStats.frictionPct >= 35 && (
            <section className="rounded-xl bg-amber-50 border border-amber-200 px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-700 mt-0.5 shrink-0" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    High confusion detected on &ldquo;{activeTopic.title}&rdquo;
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-700">
                    {activeStats.frictionPct}% of responding students signaled confusion, requested another example, or asked to slow down.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={generatingTopicId === activeTopic.id}
                  onClick={() => onGenerateTopicAi(activeTopic.id)}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-white border border-amber-300 text-xs font-medium text-slate-900 hover:bg-amber-100/60 disabled:opacity-60 inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-blue-700" />
                  {generatingTopicId === activeTopic.id
                    ? 'Generating AI Aid...'
                    : 'AI Explain & Example'}
                </button>
                {!selectedClass.activeQuizId && (
                  <button
                    type="button"
                    onClick={() => onLaunchFollowUp(activeTopic.id)}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Launch Follow-Up Check
                  </button>
                )}
              </div>
            </section>
          )}

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            <div className="xl:col-span-7 space-y-6">
              <UnderstandingOverviewCard
                stats={activeStats}
                connectedStudents={selectedClass.connectedCount}
              />
              <TopicConfusionChart
                cls={selectedClass}
                topics={topics}
                feedback={feedback}
                doubts={doubts}
                onSelectTopic={onSelectActiveTopic}
                onGenerateAiSupport={onGenerateTopicAi}
                onLaunchFollowUp={(topicId) => onLaunchFollowUp(topicId)}
                generatingTopicId={generatingTopicId}
              />
            </div>
            <div className="xl:col-span-5">
              <DoubtsAndAiPanel
                cls={selectedClass}
                topics={topics}
                doubts={doubts}
                focusTopicId={selectedClass.activeTopicId}
                cachedQuestionsByTopic={cachedQuestionsByTopic}
                onGenerateTopicAi={onGenerateTopicAi}
                onGenerateDoubtAi={onGenerateDoubtAi}
                onMarkDoubtAddressed={onMarkDoubtAddressed}
                onLaunchFollowUp={onLaunchFollowUp}
                generatingTopicId={generatingTopicId}
                aiError={aiError}
              />
            </div>
          </div>

          {/* Comprehensive Classroom Engagement, Recording Views & Individual Student Support Analytics */}
          {teacherAnalytics && (
            <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200">
                <div>
                  <h2 className="text-lg font-semibold text-slate-900">
                    Classroom Engagement, Recording &amp; Support Analytics
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Attendance, class participation, recording views, quiz scores, and students needing additional support.
                  </p>
                </div>
                <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums">
                  {teacherAnalytics.totalRegisteredStudents} registered student
                  {teacherAnalytics.totalRegisteredStudents === 1 ? '' : 's'}
                </span>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                  <div className="text-[11px] font-medium text-slate-500">Attendance</div>
                  <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
                    {teacherAnalytics.totalAttendanceRecords}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">Live joins</div>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                  <div className="text-[11px] font-medium text-slate-500">Participation</div>
                  <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
                    {teacherAnalytics.totalParticipationEvents}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">Pulses + doubts</div>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                  <div className="text-[11px] font-medium text-slate-500">Recording Views</div>
                  <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 tabular-nums">
                    {teacherAnalytics.totalRecordingViews}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                    Across {teacherAnalytics.recordingStats.length} recording
                    {teacherAnalytics.recordingStats.length === 1 ? '' : 's'}
                  </div>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                  <div className="text-[11px] font-medium text-slate-500">Avg 20Q Quiz</div>
                  <div className="mt-1.5 font-mono text-xl font-bold text-blue-700 tabular-nums">
                    {teacherAnalytics.avgQuizScorePct !== null
                      ? `${teacherAnalytics.avgQuizScorePct}%`
                      : '—'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">Post-class score</div>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                  <div className="text-[11px] font-medium text-slate-500">Overall Clarity</div>
                  <div className="mt-1.5 font-mono text-xl font-bold text-emerald-700 tabular-nums">
                    {teacherAnalytics.overallUnderstandingPct !== null
                      ? `${teacherAnalytics.overallUnderstandingPct}%`
                      : '—'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">Class understanding</div>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                  <div className="text-[11px] font-medium text-slate-500">Needs Support</div>
                  <div
                    className={`mt-1.5 font-mono text-xl font-bold tabular-nums ${
                      teacherAnalytics.studentsNeedingSupportCount > 0
                        ? 'text-red-700'
                        : 'text-emerald-700'
                    }`}
                  >
                    {teacherAnalytics.studentsNeedingSupportCount}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">Flagged students</div>
                </div>
              </div>

              {teacherAnalytics.studentRows.some((r) => r.needsSupport) && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
                    <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                    Students Identified for Additional Support
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                    {teacherAnalytics.studentRows
                      .filter((r) => r.needsSupport)
                      .map((row) => (
                        <div
                          key={row.studentId}
                          className="rounded-lg bg-white border border-amber-200 px-3.5 py-2.5 text-xs flex flex-col gap-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900">
                              {row.name}{' '}
                              <span className="font-mono text-[11px] text-slate-500">
                                ({row.userId})
                              </span>
                            </span>
                            {row.avgQuizPct !== null && (
                              <span className="font-mono font-semibold text-red-700 tabular-nums">
                                {row.avgQuizPct}% quiz
                              </span>
                            )}
                          </div>
                          <div className="text-amber-900">{row.supportReasons.join(' · ')}</div>
                        </div>
                      ))}
                  </div>
                </div>
              )}

              {teacherAnalytics.recordingStats.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-slate-700">
                    Recording Views Breakdown
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {teacherAnalytics.recordingStats.slice(0, 6).map((rs) => (
                      <div
                        key={rs.recordingId}
                        className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">{rs.topic}</div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {rs.subject} · {rs.recordedDate}
                            {!rs.mediaAvailable ? ' · Missing file' : ''}
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div className="font-semibold text-slate-900">{rs.viewCount} views</div>
                          <div className="text-[11px] text-slate-500">{rs.completedCount} done</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {teacherAnalytics.studentRows.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 font-medium">
                        <th className="py-2.5 pr-3">Student</th>
                        <th className="py-2.5 pr-3">Attendance</th>
                        <th className="py-2.5 pr-3">Participation</th>
                        <th className="py-2.5 pr-3">Recordings</th>
                        <th className="py-2.5 pr-3">20Q Quiz Score</th>
                        <th className="py-2.5">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {teacherAnalytics.studentRows.map((row) => (
                        <tr key={row.studentId}>
                          <td className="py-3 pr-3">
                            <div className="font-semibold text-slate-900">{row.name}</div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {row.userId}
                              {row.rollOrDept ? ` · ${row.rollOrDept}` : ''}
                            </div>
                          </td>
                          <td className="py-3 pr-3 whitespace-nowrap">
                            <span
                              className={`font-medium ${
                                row.classesAttended > 0 ? 'text-emerald-700' : 'text-slate-500'
                              }`}
                            >
                              {row.classesAttended > 0
                                ? `${row.classesAttended} class${row.classesAttended === 1 ? '' : 'es'}`
                                : 'Not Joined'}
                            </span>
                          </td>
                          <td className="py-3 pr-3 text-slate-700 whitespace-nowrap tabular-nums">
                            {row.pulsesSubmitted} pulse{row.pulsesSubmitted === 1 ? '' : 's'} ·{' '}
                            {row.doubtsRaised} doubt{row.doubtsRaised === 1 ? '' : 's'}
                          </td>
                          <td className="py-3 pr-3 text-slate-700 whitespace-nowrap tabular-nums">
                            {row.recordingsWatched} viewed · {row.recordingsCompleted} done
                          </td>
                          <td className="py-3 pr-3 font-mono font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                            {row.avgQuizPct !== null
                              ? `${row.avgQuizPct}% (${row.quizzesCompleted}/${row.quizzesTotalEligible})`
                              : row.quizzesTotalEligible > 0
                                ? `0/${row.quizzesTotalEligible} pending`
                                : '—'}
                          </td>
                          <td className="py-3 whitespace-nowrap">
                            <span
                              className={`font-semibold ${
                                row.needsSupport ? 'text-red-700' : 'text-emerald-700'
                              }`}
                            >
                              {row.needsSupport ? 'Needs Support' : 'On Track'}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* TAB: DOUBTS & AI */}
      {activeTab === 'doubts_ai' && selectedClass && (
        <DoubtsAndAiPanel
          cls={selectedClass}
          topics={topics}
          doubts={doubts}
          focusTopicId={selectedClass.activeTopicId}
          cachedQuestionsByTopic={cachedQuestionsByTopic}
          layout="columns"
          onSelectTopic={onSelectActiveTopic}
          onGenerateTopicAi={onGenerateTopicAi}
          onGenerateDoubtAi={onGenerateDoubtAi}
          onMarkDoubtAddressed={onMarkDoubtAddressed}
          onLaunchFollowUp={onLaunchFollowUp}
          generatingTopicId={generatingTopicId}
          aiError={aiError}
        />
      )}

      {/* TAB: REGISTERED STUDENTS */}
      {activeTab === 'students' && (
        <section className="rounded-xl bg-white border border-slate-200 p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-700" />
                Registered Students ({registeredStudents.length})
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                {institutionName
                  ? `Students enrolled in ${institutionName}. Mobile numbers are masked to protect student privacy.`
                  : 'Institution student directory.'}
              </p>
            </div>
          </div>

          {registeredStudents.length === 0 ? (
            <div className="py-10 text-center text-sm text-slate-500">
              No registered students found for this institution yet. Ask your Institution Administrator to add students individually or via CSV.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 font-medium">
                    <th className="py-2.5 pr-3">Student ID</th>
                    <th className="py-2.5 pr-3">Name</th>
                    <th className="py-2.5 pr-3">Roll / Batch</th>
                    <th className="py-2.5 pr-3">Assigned Subjects</th>
                    <th className="py-2.5 pr-3">Classes</th>
                    <th className="py-2.5 pr-3">Verified Mobile</th>
                    <th className="py-2.5">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {registeredStudents.map((stu) => (
                    <tr key={stu.id}>
                      <td className="py-3 pr-3 font-mono font-semibold text-slate-900 whitespace-nowrap">
                        {stu.userId}
                      </td>
                      <td className="py-3 pr-3 font-medium text-slate-900">{stu.name}</td>
                      <td className="py-3 pr-3 text-slate-600">{stu.rollOrDept || '—'}</td>
                      <td className="py-3 pr-3 text-slate-700">
                        {stu.assignedSubjects.length > 0 ? stu.assignedSubjects.join(', ') : '—'}
                      </td>
                      <td className="py-3 pr-3 text-slate-600">
                        {stu.assignedClasses.length > 0 ? stu.assignedClasses.join(', ') : '—'}
                      </td>
                      <td className="py-3 pr-3 font-mono text-slate-500 whitespace-nowrap">
                        {stu.maskedMobile || '••••••'}
                      </td>
                      <td className="py-3 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            stu.status === 'active' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {stu.status === 'active' ? 'Active' : 'Deactivated'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB: RECORDINGS */}
      {activeTab === 'recordings' && (
        <RecordingsManager
          recordings={recordings}
          classes={myClasses}
          onWatchRecording={onWatchRecording}
          onUpdateRecording={onUpdateRecording}
          onDeleteRecording={onDeleteRecording}
          onUploadedRecording={onRefreshWorkspace}
          onToast={onToast}
        />
      )}

      {/* TAB: POST-CLASS 20Q QUIZZES & REPORTS */}
      {activeTab === 'post_class_quiz' &&
        onSavePostClassQuiz &&
        onDeletePostClassQuiz &&
        onGeneratePostClassQuiz && (
          <PostClassQuizManager
            classes={myClasses}
            selectedClass={selectedClass}
            onSelectClass={onSelectClass}
            topics={topics}
            doubts={doubts}
            teacherQuizzes={teacherPostClassQuizzes}
            teacherReports={teacherQuizReports}
            onSaveQuiz={onSavePostClassQuiz}
            onToggleAllowRetakes={onToggleAllowRetakes}
            onDeleteQuiz={onDeletePostClassQuiz}
            onGenerateAiQuiz={onGeneratePostClassQuiz}
            onToast={onToast}
          />
        )}

      {/* TAB: BEFORE & AFTER */}
      {activeTab === 'before_after' && selectedClass && (
        <BeforeAfterTracker
          cls={selectedClass}
          topics={topics}
          feedback={feedback}
          doubts={doubts}
          quizzes={quizzes}
          quizSubmissions={quizSubmissions}
          cachedQuestionsByTopic={cachedQuestionsByTopic}
          onLaunchCheck={onLaunchFollowUp}
          onCloseCheck={onCloseFollowUp}
        />
      )}

      {/* Empty Fallback if no class selected on non-classes/recordings/students/post_class_quiz tabs */}
      {!selectedClass &&
        activeTab !== 'classes' &&
        activeTab !== 'recordings' &&
        activeTab !== 'post_class_quiz' &&
        activeTab !== 'students' && (
          <section className="rounded-xl bg-white border border-slate-200 p-10 text-center">
            <h2 className="text-lg font-semibold text-slate-900">No classroom selected yet</h2>
            <p className="mt-1 text-sm text-slate-600">
              Create a physical or online class to view live understanding analytics, anonymous doubts, and follow-up assessments.
            </p>
            <button
              type="button"
              onClick={onOpenCreateClass}
              className="mt-4 min-h-[42px] px-5 py-2 rounded-lg bg-blue-700 text-white text-sm font-medium hover:bg-blue-800"
            >
              Create New Class
            </button>
          </section>
        )}
    </div>
  );
}
