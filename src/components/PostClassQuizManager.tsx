import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Edit3,
  FileSpreadsheet,
  Plus,
  Send,
  Sparkles,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type {
  AnonymousDoubtRecord,
  ClassroomClass,
  ClassTopic,
  PostClassQuiz,
  PostClassQuizQuestion,
  QuizEligibilitySource,
  TeacherPostClassQuizReport,
  TeacherPostClassQuizStudentEntry,
  UnderstandingLevel,
} from '../../shared/types';
import {
  buildQuizCsvTemplate,
  exportPostClassQuizReportCsv,
  parsePostClassQuizUpload,
} from '../../shared/quizCsv';
import { backendApi } from '../lib/apiClient';

interface PostClassQuizManagerProps {
  classes: ClassroomClass[];
  selectedClass: ClassroomClass | null;
  onSelectClass: (classId: string) => void;
  topics: ClassTopic[];
  doubts: AnonymousDoubtRecord[];
  teacherQuizzes: PostClassQuiz[];
  teacherReports: TeacherPostClassQuizReport[];
  onSaveQuiz: (input: {
    quizId?: string;
    classId: string;
    title: string;
    sourceMode: 'manual' | 'uploaded' | 'ai_assisted' | 'mixed';
    allowRetakes?: boolean;
    publish: boolean;
    questions: PostClassQuizQuestion[];
  }) => Promise<PostClassQuiz>;
  onToggleAllowRetakes?: (quizId: string, allowRetakes: boolean) => Promise<void>;
  onDeleteQuiz: (quizId: string) => Promise<void>;
  onGenerateAiQuiz: (input: {
    subject: string;
    className: string;
    topics: string[];
    lessonNotes?: string;
    doubts?: string[];
  }) => Promise<PostClassQuizQuestion[]>;
  onToast: (msg: string) => void;
}

interface EligiblePreview {
  studentId: string;
  userId: string;
  name: string;
  rollOrDept: string;
  eligibilitySource: QuizEligibilitySource;
}

function formatEligibilityLabel(source: QuizEligibilitySource): string {
  if (source === 'both') return 'Live Class + Recording';
  if (source === 'live_class') return 'Attended Live Class';
  return 'Watched Recording';
}

function understandingTextColor(level: UnderstandingLevel): string {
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

export function PostClassQuizManager({
  classes,
  selectedClass,
  onSelectClass,
  topics,
  doubts,
  teacherQuizzes,
  teacherReports,
  onSaveQuiz,
  onToggleAllowRetakes,
  onDeleteQuiz,
  onGenerateAiQuiz,
  onToast,
}: PostClassQuizManagerProps) {
  const onlineClasses = useMemo(() => classes.filter((c) => c.mode === 'online'), [classes]);

  const activeOnlineClass = useMemo(() => {
    if (selectedClass && selectedClass.mode === 'online') return selectedClass;
    return onlineClasses[0] ?? null;
  }, [selectedClass, onlineClasses]);

  const existingQuiz = useMemo(() => {
    if (!activeOnlineClass) return null;
    return teacherQuizzes.find((q) => q.classId === activeOnlineClass.id) ?? null;
  }, [teacherQuizzes, activeOnlineClass]);

  const existingReport = useMemo(() => {
    if (!existingQuiz) return null;
    return teacherReports.find((r) => r.quiz.id === existingQuiz.id) ?? null;
  }, [teacherReports, existingQuiz]);

  const classTopicTitles = useMemo(() => {
    if (!activeOnlineClass) return ['Core Lesson Concept'];
    const titles = topics
      .filter((t) => t.classId === activeOnlineClass.id)
      .map((t) => t.title)
      .filter(Boolean);
    if (titles.length > 0) return titles;
    return activeOnlineClass.topic ? [activeOnlineClass.topic] : ['Core Lesson Concept'];
  }, [activeOnlineClass, topics]);

  // Editor state
  const [quizTitle, setQuizTitle] = useState('');
  const [questions, setQuestions] = useState<PostClassQuizQuestion[]>([]);
  const [sourceMode, setSourceMode] = useState<'manual' | 'uploaded' | 'ai_assisted' | 'mixed'>(
    'manual',
  );
  const [allowRetakes, setAllowRetakes] = useState(false);
  const [togglingRetakes, setTogglingRetakes] = useState(false);
  const [subView, setSubView] = useState<'report' | 'questions'>('report');
  const [eligibleList, setEligibleList] = useState<EligiblePreview[]>([]);
  const [showEligibleDrawer, setShowEligibleDrawer] = useState(false);

  // Question modal/inline editor
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [draftTopic, setDraftTopic] = useState('');
  const [draftPrompt, setDraftPrompt] = useState('');
  const [draftOpts, setDraftOpts] = useState<[string, string, string, string]>(['', '', '', '']);
  const [draftCorrect, setDraftCorrect] = useState<number>(0);
  const [draftExplanation, setDraftExplanation] = useState('');

  // Async & Filter UI State
  const [busyAction, setBusyAction] = useState<'save' | 'publish' | 'ai' | 'delete' | null>(null);
  const [importErrors, setImportErrors] = useState<Array<{ row: number; reason: string }>>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [studentFilter, setStudentFilter] = useState<'all' | 'completed' | 'pending' | 'needs_help'>(
    'all',
  );
  const [inspectedStudent, setInspectedStudent] = useState<TeacherPostClassQuizStudentEntry | null>(
    null,
  );
  const [freshReport, setFreshReport] = useState<TeacherPostClassQuizReport | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Sync draft state when class/quiz changes
  useEffect(() => {
    setFormError(null);
    setImportErrors([]);
    setConfirmDelete(false);
    setInspectedStudent(null);
    setEditingIndex(null);

    if (existingQuiz) {
      setQuizTitle(existingQuiz.title);
      setQuestions(existingQuiz.questions);
      setSourceMode(existingQuiz.sourceMode);
      setAllowRetakes(Boolean(existingQuiz.allowRetakes));
      setSubView(existingQuiz.status === 'published' ? 'report' : 'questions');
    } else if (activeOnlineClass) {
      setQuizTitle(`${activeOnlineClass.subject} — Post-Class Assessment (${activeOnlineClass.className})`);
      setQuestions([]);
      setSourceMode('manual');
      setAllowRetakes(false);
      setSubView('questions');
    }
  }, [activeOnlineClass?.id, existingQuiz?.id, existingQuiz?.updatedAt]);

  // Fetch eligible students preview & fresh report
  useEffect(() => {
    let active = true;
    if (!activeOnlineClass) {
      setEligibleList([]);
      setFreshReport(null);
      return;
    }

    backendApi
      .getEligibleStudentsForClass(activeOnlineClass.id)
      .then((res) => {
        if (active) setEligibleList(res.eligibleStudents);
      })
      .catch(() => {
        if (active) setEligibleList([]);
      });

    if (existingQuiz && existingQuiz.status === 'published') {
      backendApi
        .getPostClassQuizReport(existingQuiz.id)
        .then((res) => {
          if (active) setFreshReport(res.report);
        })
        .catch(() => {});
    } else {
      setFreshReport(null);
    }

    return () => {
      active = false;
    };
  }, [activeOnlineClass?.id, existingQuiz?.id, existingQuiz?.status, existingReport?.completedCount]);

  const activeReport = freshReport ?? existingReport;

  const filteredStudents = useMemo(() => {
    const list = activeReport?.eligibleStudents ?? [];
    if (studentFilter === 'completed') return list.filter((s) => s.completed);
    if (studentFilter === 'pending') return list.filter((s) => !s.completed);
    if (studentFilter === 'needs_help') {
      return list.filter((s) => s.submission && s.submission.percentage < 60);
    }
    return list;
  }, [activeReport, studentFilter]);

  function openNewQuestionEditor() {
    setEditingIndex(questions.length);
    setDraftTopic(classTopicTitles[questions.length % classTopicTitles.length] || 'Core Concept');
    setDraftPrompt('');
    setDraftOpts(['', '', '', '']);
    setDraftCorrect(0);
    setDraftExplanation('');
    setFormError(null);
  }

  function openEditQuestionEditor(idx: number) {
    const q = questions[idx];
    if (!q) return;
    setEditingIndex(idx);
    setDraftTopic(q.topicTitle || classTopicTitles[0]);
    setDraftPrompt(q.question);
    setDraftOpts([q.options[0] ?? '', q.options[1] ?? '', q.options[2] ?? '', q.options[3] ?? '']);
    setDraftCorrect(q.correctIndex);
    setDraftExplanation(q.explanation || '');
    setFormError(null);
  }

  function handleSaveQuestionItem(e: FormEvent) {
    e.preventDefault();
    const prompt = draftPrompt.trim();
    const cleanOpts = draftOpts.map((o) => o.trim()).filter(Boolean);
    if (!prompt) {
      setFormError('Please enter the question prompt.');
      return;
    }
    if (cleanOpts.length < 2) {
      setFormError('Please enter at least 2 answer choices (Options A and B).');
      return;
    }
    const safeCorrect = draftCorrect >= 0 && draftCorrect < cleanOpts.length ? draftCorrect : 0;

    const item: PostClassQuizQuestion = {
      id:
        editingIndex !== null && questions[editingIndex]
          ? questions[editingIndex].id
          : `pcq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      topicTitle: draftTopic.trim() || classTopicTitles[0],
      question: prompt,
      options: cleanOpts,
      correctIndex: safeCorrect,
      explanation: draftExplanation.trim(),
    };

    setQuestions((prev) => {
      const next = [...prev];
      if (editingIndex !== null && editingIndex < next.length) {
        next[editingIndex] = item;
      } else if (next.length < 20) {
        next.push(item);
      }
      return next;
    });
    if (sourceMode !== 'manual') setSourceMode('mixed');
    setEditingIndex(null);
    setFormError(null);
  }

  function handleDeleteQuestion(idx: number) {
    setQuestions((prev) => prev.filter((_, i) => i !== idx));
    if (editingIndex === idx) setEditingIndex(null);
  }

  async function handleFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFormError(null);

    try {
      const text = await file.text();
      const parsed = parsePostClassQuizUpload(text, classTopicTitles[0]);
      setImportErrors(parsed.errors);
      if (parsed.questions.length === 0) {
        setFormError('No valid questions could be parsed from the uploaded file.');
        return;
      }
      // Distribute across covered topics if uploaded CSV omitted topic column
      const normalized = parsed.questions.map((q, idx) => ({
        ...q,
        topicTitle: q.topicTitle || classTopicTitles[idx % classTopicTitles.length],
      }));
      setQuestions(normalized);
      setSourceMode('uploaded');
      setSubView('questions');
      onToast(`Loaded ${normalized.length} question(s) from ${file.name}.`);
    } catch {
      setFormError('Unable to read the uploaded file.');
    }
  }

  function handleDownloadTemplate() {
    const csv = buildQuizCsvTemplate(classTopicTitles);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ClassPulse-20-Question-Template.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleGenerateAi20() {
    if (!activeOnlineClass) return;
    setBusyAction('ai');
    setFormError(null);
    setImportErrors([]);
    try {
      const classDoubts = doubts
        .filter((d) => d.classId === activeOnlineClass.id)
        .map((d) => d.text)
        .slice(0, 10);

      const generated = await onGenerateAiQuiz({
        subject: activeOnlineClass.subject,
        className: activeOnlineClass.className,
        topics: classTopicTitles,
        lessonNotes: activeOnlineClass.lessonNotes || undefined,
        doubts: classDoubts,
      });

      setQuestions(generated.slice(0, 20));
      setSourceMode('ai_assisted');
      setSubView('questions');
      onToast(`Generated ${Math.min(20, generated.length)} topic-aligned quiz questions.`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to generate AI questions.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveOrPublish(publish: boolean) {
    if (!activeOnlineClass) return;
    setFormError(null);
    if (questions.length === 0) {
      setFormError('Add, upload, or generate questions before saving.');
      return;
    }
    if (publish && questions.length !== 20) {
      setFormError(
        `Exactly 20 questions are required before publishing (currently ${questions.length}/20).`,
      );
      return;
    }
    if (publish && activeOnlineClass.status === 'upcoming') {
      setFormError('Start or complete the online class before publishing its post-class quiz.');
      return;
    }

    setBusyAction(publish ? 'publish' : 'save');
    try {
      const saved = await onSaveQuiz({
        quizId: existingQuiz?.id,
        classId: activeOnlineClass.id,
        title:
          quizTitle.trim() ||
          `${activeOnlineClass.subject} — Post-Class Assessment (${activeOnlineClass.className})`,
        sourceMode,
        allowRetakes,
        publish,
        questions,
      });
      if (saved.status === 'published') {
        setSubView('report');
        onToast(
          `Published 20-question quiz & assigned to ${eligibleList.length} eligible student(s).`,
        );
      } else {
        onToast(`Saved draft (${saved.questions.length}/20 questions).`);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save post-class quiz.');
    } finally {
      setBusyAction(null);
    }
  }

  async function handleToggleRetakes() {
    const nextValue = !allowRetakes;
    if (!existingQuiz || existingQuiz.status !== 'published') {
      setAllowRetakes(nextValue);
      return;
    }
    setTogglingRetakes(true);
    try {
      if (onToggleAllowRetakes) {
        await onToggleAllowRetakes(existingQuiz.id, nextValue);
      } else {
        await backendApi.updatePostClassQuizSettings(existingQuiz.id, nextValue);
      }
      setAllowRetakes(nextValue);
      onToast(
        nextValue
          ? 'Student retakes enabled for this quiz.'
          : 'Quiz locked to single attempt per student.',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to update retake setting.');
    } finally {
      setTogglingRetakes(false);
    }
  }

  async function handleDeleteCurrentQuiz() {
    if (!existingQuiz) return;
    setBusyAction('delete');
    setFormError(null);
    try {
      await onDeleteQuiz(existingQuiz.id);
      setConfirmDelete(false);
      setQuestions([]);
      onToast('Post-class quiz deleted.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to delete quiz.');
    } finally {
      setBusyAction(null);
    }
  }

  if (onlineClasses.length === 0) {
    return (
      <section className="rounded-xl bg-white border border-slate-200 p-10 text-center space-y-2">
        <ClipboardCheck className="w-7 h-7 text-slate-400 mx-auto" />
        <h2 className="text-lg font-semibold text-slate-900">No online classes created yet</h2>
        <p className="text-sm text-slate-600 max-w-md mx-auto">
          Create an Online Class first. After the live session or recording, you can upload or generate 20 topic-based quiz questions and review student performance reports here.
        </p>
      </section>
    );
  }

  const isPublished = existingQuiz?.status === 'published';

  return (
    <div className="space-y-6">
      {/* Header & Online Class Selector */}
      <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-blue-700">
              Post-Class 20-Question Assessment &amp; Automated Analysis
            </div>
            <h2 className="mt-1 text-xl font-bold text-slate-900">
              Post-Class Quiz &amp; Student Understanding Report
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Create, upload, or AI-generate 20 questions per online class. Assigned automatically to students who attended live or watched the recorded session.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={activeOnlineClass?.id ?? ''}
              onChange={(e) => onSelectClass(e.target.value)}
              aria-label="Select online class"
              className="min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {onlineClasses.map((cls) => {
                const quiz = teacherQuizzes.find((q) => q.classId === cls.id);
                const tag =
                  quiz?.status === 'published'
                    ? 'Quiz Published (20Q)'
                    : quiz
                      ? `Draft (${quiz.questions.length}/20)`
                      : 'No Quiz Yet';
                return (
                  <option key={cls.id} value={cls.id}>
                    {cls.subject} — {cls.className} · {tag}
                  </option>
                );
              })}
            </select>

            <button
              type="button"
              onClick={() => setShowEligibleDrawer((v) => !v)}
              className="min-h-[40px] px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <Users className="w-4 h-4 text-blue-700" />
              Eligible Students ({activeReport ? activeReport.eligibleCount : eligibleList.length})
            </button>
          </div>
        </div>

        {/* Metadata strip */}
        {activeOnlineClass && (
          <div className="pt-3 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <div className="flex flex-wrap items-center gap-2">
              <span>
                Topics covered:{' '}
                <strong className="text-slate-900">{classTopicTitles.join(', ')}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Class state:{' '}
                <strong className="text-slate-900 capitalize">{activeOnlineClass.status}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Quiz status:{' '}
                <strong className={isPublished ? 'text-emerald-700' : 'text-amber-700'}>
                  {isPublished
                    ? 'Published & Assigned'
                    : existingQuiz
                      ? `Draft (${questions.length}/20)`
                      : `Building (${questions.length}/20)`}
                </strong>
              </span>
              <span>
                Retake policy:{' '}
                <strong className={allowRetakes ? 'text-blue-700' : 'text-slate-900'}>
                  {allowRetakes ? 'Retakes Allowed' : 'Single Attempt Only'}
                </strong>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={togglingRetakes}
                onClick={handleToggleRetakes}
                className={`min-h-[36px] px-3 py-1 rounded-lg border text-xs font-medium transition-colors ${
                  allowRetakes
                    ? 'border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                {togglingRetakes
                  ? 'Updating...'
                  : allowRetakes
                    ? 'Allowing Retakes (Click to Lock)'
                    : 'Allow Student Retakes'}
              </button>

              {isPublished && (
                <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setSubView('report')}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                      subView === 'report'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Performance Report
                  </button>
                  <button
                    type="button"
                    onClick={() => setSubView('questions')}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                      subView === 'questions'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Questions ({existingQuiz?.questions.length ?? 20})
                  </button>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Expandable Eligible Students Roster Preview */}
        {showEligibleDrawer && (
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="text-xs font-semibold text-slate-900">
                Automatically Eligible Students ({eligibleList.length})
              </div>
              <span className="text-[11px] text-slate-500">
                Includes live class attendees &amp; recording viewers
              </span>
            </div>
            {eligibleList.length === 0 ? (
              <p className="text-xs text-slate-600">
                No students have attended this live class or watched its recorded session yet. Once any student joins live or opens the recording, this quiz is automatically assigned to them.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {eligibleList.map((stu) => (
                  <div
                    key={stu.studentId}
                    className="rounded-lg bg-white border border-slate-200 px-3 py-2 text-xs flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{stu.name}</div>
                      <div className="font-mono text-[11px] text-slate-500">{stu.userId}</div>
                    </div>
                    <span className="text-[11px] font-medium text-blue-700 shrink-0">
                      {formatEligibilityLabel(stu.eligibilitySource)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {formError && (
        <div
          role="alert"
          className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs sm:text-sm text-red-800 flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 text-red-700 mt-0.5 shrink-0" />
          <span>{formError}</span>
        </div>
      )}

      {importErrors.length > 0 && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 text-xs text-amber-900 space-y-1">
          <div className="font-semibold">Import notices ({importErrors.length})</div>
          <ul className="list-disc pl-4 space-y-0.5">
            {importErrors.slice(0, 6).map((err, i) => (
              <li key={i}>
                Row {err.row}: {err.reason}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* VIEW A: PUBLISHED PERFORMANCE & UNDERSTANDING REPORT */}
      {isPublished && subView === 'report' && activeReport && (
        <div className="space-y-6">
          {/* KPI Summary Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-xl bg-white border border-slate-200 p-5">
              <div className="text-xs font-medium text-slate-500">Completion Rate</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {activeReport.completedCount}/{activeReport.eligibleCount}
              </div>
              <div className="mt-1 text-xs text-slate-600 tabular-nums">
                {activeReport.completionRatePct}% complete · {activeReport.pendingCount} pending
              </div>
            </div>

            <div className="rounded-xl bg-white border border-slate-200 p-5">
              <div className="text-xs font-medium text-slate-500">Class Average Score</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                {activeReport.averageScore !== null ? `${activeReport.averageScore}/20` : '—'}
              </div>
              <div className="mt-1 text-xs text-blue-700 font-medium tabular-nums">
                {activeReport.averagePct !== null
                  ? `${activeReport.averagePct}% average accuracy`
                  : 'Awaiting first submission'}
              </div>
            </div>

            <div className="rounded-xl bg-white border border-slate-200 p-5">
              <div className="text-xs font-medium text-slate-500">Strong Understanding</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
                {activeReport.understandingDistribution.strong}
              </div>
              <div className="mt-1 text-xs text-slate-600">Scored 80% or higher (16–20/20)</div>
            </div>

            <div className="rounded-xl bg-white border border-slate-200 p-5">
              <div className="text-xs font-medium text-slate-500">Needs Follow-Up</div>
              <div className="mt-2 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
                {activeReport.understandingDistribution.needsReview +
                  activeReport.understandingDistribution.criticalGap}
              </div>
              <div className="mt-1 text-xs text-slate-600">
                Scored below 60% (Needs Review / Gap)
              </div>
            </div>
          </div>

          {/* Understanding Distribution + Topic-Wise Class Accuracy */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            <section className="xl:col-span-5 rounded-xl bg-white border border-slate-200 p-5 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Student Understanding Distribution
                </h3>
                <p className="text-xs text-slate-500">
                  Automatic classification from 20-question quiz performance
                </p>
              </div>
              <div className="space-y-3 text-xs">
                {[
                  {
                    label: 'Strong Understanding (>=80%)',
                    count: activeReport.understandingDistribution.strong,
                    barClass: 'bg-emerald-600',
                    textClass: 'text-emerald-700',
                  },
                  {
                    label: 'Good / Developing (60–79%)',
                    count: activeReport.understandingDistribution.developing,
                    barClass: 'bg-blue-600',
                    textClass: 'text-blue-700',
                  },
                  {
                    label: 'Needs Review (40–59%)',
                    count: activeReport.understandingDistribution.needsReview,
                    barClass: 'bg-amber-500',
                    textClass: 'text-amber-700',
                  },
                  {
                    label: 'Critical Gap (<40%)',
                    count: activeReport.understandingDistribution.criticalGap,
                    barClass: 'bg-red-600',
                    textClass: 'text-red-700',
                  },
                ].map((tier) => {
                  const pct =
                    activeReport.completedCount > 0
                      ? Math.round((tier.count / activeReport.completedCount) * 100)
                      : 0;
                  return (
                    <div key={tier.label} className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-slate-700">{tier.label}</span>
                        <span className={`font-mono font-semibold tabular-nums ${tier.textClass}`}>
                          {tier.count} ({pct}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div className={`h-full ${tier.barClass}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="xl:col-span-7 rounded-xl bg-white border border-slate-200 p-5 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Topic-Wise Class Understanding Breakdown
                </h3>
                <p className="text-xs text-slate-500">
                  Identifies which topics covered in class need teacher reinforcement
                </p>
              </div>
              <div className="space-y-3">
                {activeReport.topicAnalysis.map((topic) => {
                  const pct = topic.avgAccuracyPct ?? 0;
                  const barColor =
                    topic.status === 'strong'
                      ? 'bg-emerald-600'
                      : topic.status === 'moderate'
                        ? 'bg-amber-500'
                        : 'bg-red-600';
                  return (
                    <div key={topic.topicTitle} className="space-y-1">
                      <div className="flex items-center justify-between gap-3 text-xs">
                        <span className="font-medium text-slate-800 truncate">
                          {topic.topicTitle}{' '}
                          <span className="text-slate-400 font-normal">
                            ({topic.questionCount} Qs)
                          </span>
                        </span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                          {topic.avgAccuracyPct !== null ? `${pct}%` : 'Pending'}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                        <div className={`h-full ${barColor}`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Eligible Students Table + Automated Understanding Reports */}
          <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Student Performance &amp; Automated Understanding Reports
                </h3>
                <p className="text-xs text-slate-500">
                  Every eligible student from the live class or recorded replay must complete all 20 questions.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={studentFilter}
                  onChange={(e) =>
                    setStudentFilter(e.target.value as 'all' | 'completed' | 'pending' | 'needs_help')
                  }
                  aria-label="Filter student results"
                  className="min-h-[36px] rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700"
                >
                  <option value="all">All Eligible ({activeReport.eligibleCount})</option>
                  <option value="completed">Completed ({activeReport.completedCount})</option>
                  <option value="pending">Pending ({activeReport.pendingCount})</option>
                  <option value="needs_help">Needs Attention (&lt;60%)</option>
                </select>

                <button
                  type="button"
                  onClick={() => exportPostClassQuizReportCsv(activeReport)}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Report CSV
                </button>
              </div>
            </div>

            {filteredStudents.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No students match the selected filter yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 font-medium">
                      <th className="py-2.5 pr-3">Student</th>
                      <th className="py-2.5 pr-3">Eligibility</th>
                      <th className="py-2.5 pr-3">Status</th>
                      <th className="py-2.5 pr-3">Score</th>
                      <th className="py-2.5 pr-3">Understanding Level</th>
                      <th className="py-2.5 pr-3">Automated Summary</th>
                      <th className="py-2.5 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredStudents.map((stu) => {
                      const sub = stu.submission;
                      const isOpen = inspectedStudent?.studentId === stu.studentId;
                      return (
                        <tr key={stu.studentId} className="align-top">
                          <td className="py-3 pr-3">
                            <div className="font-semibold text-slate-900">{stu.name}</div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {stu.userId}
                              {stu.rollOrDept ? ` · ${stu.rollOrDept}` : ''}
                            </div>
                          </td>
                          <td className="py-3 pr-3 whitespace-nowrap text-slate-700">
                            {formatEligibilityLabel(stu.eligibilitySource)}
                          </td>
                          <td className="py-3 pr-3 whitespace-nowrap">
                            <span
                              className={`font-semibold ${
                                stu.completed ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              {stu.completed ? 'Completed' : 'Pending Quiz'}
                            </span>
                          </td>
                          <td className="py-3 pr-3 font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {sub ? `${sub.score}/${sub.totalQuestions} (${sub.percentage}%)` : '—'}
                            {sub && sub.attemptCount && sub.attemptCount > 1 ? (
                              <div className="text-[10px] font-sans font-normal text-slate-500">
                                Attempt #{sub.attemptCount}
                              </div>
                            ) : null}
                          </td>
                          <td className="py-3 pr-3 whitespace-nowrap">
                            {sub ? (
                              <span className={`font-semibold ${understandingTextColor(sub.understandingLevel)}`}>
                                {sub.understandingLevel}
                              </span>
                            ) : (
                              <span className="text-slate-400">Awaiting</span>
                            )}
                          </td>
                          <td className="py-3 pr-3 text-slate-600 max-w-sm">
                            {sub ? (
                              <p className="line-clamp-2 leading-relaxed">{sub.analysisSummary}</p>
                            ) : (
                              <span className="text-slate-400">
                                Assigned automatically; student has not submitted yet.
                              </span>
                            )}
                          </td>
                          <td className="py-3 text-right whitespace-nowrap">
                            {sub ? (
                              <button
                                type="button"
                                onClick={() => setInspectedStudent(isOpen ? null : stu)}
                                className="px-2.5 py-1 rounded-md border border-slate-200 text-xs font-medium text-blue-700 hover:bg-blue-50"
                              >
                                {isOpen ? 'Hide' : 'Inspect'}
                              </button>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Expanded Individual Student Detailed Analysis */}
            {inspectedStudent?.submission && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200">
                  <div>
                    <div className="text-xs font-medium text-blue-700">
                      Individual Student Understanding Report
                    </div>
                    <h4 className="text-base font-bold text-slate-900">
                      {inspectedStudent.name} ({inspectedStudent.userId}) ·{' '}
                      <span className="tabular-nums">
                        {inspectedStudent.submission.score}/{inspectedStudent.submission.totalQuestions} (
                        {inspectedStudent.submission.percentage}%)
                      </span>
                    </h4>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectedStudent(null)}
                    className="self-start px-3 py-1 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    Close Report
                  </button>
                </div>

                <p className="text-xs sm:text-sm text-slate-800 leading-relaxed bg-white rounded-lg border border-slate-200 p-3.5">
                  {inspectedStudent.submission.analysisSummary}
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {inspectedStudent.submission.topicBreakdown.map((tb) => (
                    <div
                      key={tb.topicTitle}
                      className="rounded-lg bg-white border border-slate-200 p-3 space-y-1 text-xs"
                    >
                      <div className="font-semibold text-slate-900">{tb.topicTitle}</div>
                      <div className="flex items-center justify-between text-slate-600 tabular-nums">
                        <span>
                          {tb.correct}/{tb.total} correct
                        </span>
                        <span
                          className={`font-mono font-semibold ${
                            tb.status === 'mastered'
                              ? 'text-emerald-700'
                              : tb.status === 'developing'
                                ? 'text-blue-700'
                                : 'text-red-700'
                          }`}
                        >
                          {tb.pct}%
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* 20-Question Item Accuracy Breakdown */}
          <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Question-by-Question Class Accuracy (20 Items)
              </h3>
              <span className="text-xs text-slate-500">
                Based on {activeReport.completedCount} submission(s)
              </span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {activeReport.questionAnalysis.map((qa) => (
                <div
                  key={qa.questionId}
                  className="rounded-lg border border-slate-200 p-3 flex items-start justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-medium text-blue-700">
                      Q{qa.index + 1} · {qa.topicTitle}
                    </div>
                    <p className="text-slate-800 line-clamp-2">{qa.question}</p>
                  </div>
                  <div className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                    {qa.accuracyPct !== null ? `${qa.accuracyPct}%` : '—'}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* VIEW B: 20-QUESTION BUILDER / UPLOADER / INSPECTOR */}
      {(!isPublished || subView === 'questions') && activeOnlineClass && (
        <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-slate-200">
            <div className="flex-1 space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                Post-Class Quiz Title
              </label>
              <input
                type="text"
                value={quizTitle}
                disabled={isPublished}
                onChange={(e) => setQuizTitle(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-medium text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 disabled:opacity-75"
              />
            </div>

            <div className="flex items-center gap-3">
              <div className="rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2 text-xs">
                <span className="text-slate-500">Questions Ready: </span>
                <span
                  className={`font-mono font-bold tabular-nums ${
                    questions.length === 20 ? 'text-emerald-700' : 'text-blue-700'
                  }`}
                >
                  {questions.length} / 20
                </span>
              </div>
            </div>
          </div>

          {!isPublished && (
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={openNewQuestionEditor}
                disabled={questions.length >= 20}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Question ({questions.length}/20)
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                Upload CSV / JSON
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.json,text/csv,application/json"
                onChange={handleFileUpload}
                className="hidden"
              />

              <button
                type="button"
                onClick={handleDownloadTemplate}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                CSV Template (20Q)
              </button>

              <button
                type="button"
                onClick={handleGenerateAi20}
                disabled={busyAction !== null}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-xs font-semibold text-blue-800 hover:bg-blue-100 disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {busyAction === 'ai' ? 'Generating 20 Questions...' : 'AI Generate 20 Questions'}
              </button>
            </div>
          )}

          {/* Inline Question Create/Edit Form */}
          {editingIndex !== null && !isPublished && (
            <form
              onSubmit={handleSaveQuestionItem}
              className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-900">
                  {editingIndex < questions.length
                    ? `Editing Question ${editingIndex + 1}`
                    : `New Question ${questions.length + 1} of 20`}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingIndex(null)}
                  className="text-xs text-slate-500 hover:text-slate-900"
                >
                  Cancel
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Lesson Topic Tag
                  </label>
                  <input
                    type="text"
                    list="post-quiz-topic-list"
                    value={draftTopic}
                    onChange={(e) => setDraftTopic(e.target.value)}
                    placeholder="Select or enter topic"
                    className="w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                  />
                  <datalist id="post-quiz-topic-list">
                    {classTopicTitles.map((t) => (
                      <option key={t} value={t} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    Correct Option
                  </label>
                  <select
                    value={draftCorrect}
                    onChange={(e) => setDraftCorrect(Number(e.target.value))}
                    className="w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
                  >
                    <option value={0}>Option A</option>
                    <option value={1}>Option B</option>
                    <option value={2}>Option C</option>
                    <option value={3}>Option D</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Question Prompt
                </label>
                <textarea
                  rows={2}
                  value={draftPrompt}
                  onChange={(e) => setDraftPrompt(e.target.value)}
                  placeholder="Enter the concept-check question based on the online lesson..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(['A', 'B', 'C', 'D'] as const).map((letter, idx) => (
                  <div key={letter}>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Option {letter} {idx < 2 ? '(required)' : ''}
                    </label>
                    <input
                      type="text"
                      value={draftOpts[idx]}
                      onChange={(e) => {
                        const copy: [string, string, string, string] = [...draftOpts] as [
                          string,
                          string,
                          string,
                          string,
                        ];
                        copy[idx] = e.target.value;
                        setDraftOpts(copy);
                      }}
                      className="w-full min-h-[36px] rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs text-slate-900"
                    />
                  </div>
                ))}
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  Explanation (shown to student after submission)
                </label>
                <input
                  type="text"
                  value={draftExplanation}
                  onChange={(e) => setDraftExplanation(e.target.value)}
                  placeholder="Why this answer is correct..."
                  className="w-full min-h-[36px] rounded-lg border border-slate-200 bg-white px-3 py-1 text-xs text-slate-900"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  className="min-h-[36px] px-4 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800"
                >
                  Save Question
                </button>
              </div>
            </form>
          )}

          {/* Question List (1..20) */}
          {questions.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center space-y-2">
              <p className="text-sm font-medium text-slate-800">
                No questions added yet for {activeOnlineClass.subject}
              </p>
              <p className="text-xs text-slate-500 max-w-lg mx-auto">
                Click <strong>AI Generate 20 Questions</strong> to auto-create 20 questions from your covered lesson topics, upload a 20-row CSV/JSON file, or add questions manually.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {questions.map((q, idx) => (
                <div
                  key={q.id || idx}
                  className="rounded-xl border border-slate-200 p-4 space-y-2 bg-white"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="text-[11px] font-semibold text-blue-700">
                        Question {idx + 1} · {q.topicTitle}
                      </div>
                      <div className="text-sm font-medium text-slate-900">{q.question}</div>
                    </div>

                    {!isPublished && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditQuestionEditor(idx)}
                          aria-label={`Edit question ${idx + 1}`}
                          className="p-1.5 rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteQuestion(idx)}
                          aria-label={`Delete question ${idx + 1}`}
                          className="p-1.5 rounded-md border border-slate-200 text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs pt-1">
                    {q.options.map((opt, oIdx) => {
                      const isCorrect = oIdx === q.correctIndex;
                      return (
                        <div
                          key={oIdx}
                          className={`rounded-md px-2.5 py-1.5 border ${
                            isCorrect
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-900 font-medium'
                              : 'border-slate-200 bg-slate-50 text-slate-700'
                          }`}
                        >
                          <span className="font-mono mr-1.5">
                            {String.fromCharCode(65 + oIdx)}.
                          </span>
                          {opt}
                        </div>
                      );
                    })}
                  </div>

                  {q.explanation && (
                    <div className="text-[11px] text-slate-500 pt-0.5">
                      Explanation: {q.explanation}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Save Draft / Publish / Delete Footer */}
          <div className="pt-4 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              {existingQuiz && (
                confirmDelete ? (
                  <div className="flex items-center gap-2 text-xs">
                    <span className="text-red-700 font-medium">Delete quiz &amp; all results?</span>
                    <button
                      type="button"
                      onClick={handleDeleteCurrentQuiz}
                      disabled={busyAction !== null}
                      className="px-2.5 py-1 rounded-md bg-red-700 text-white font-semibold hover:bg-red-800"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-2.5 py-1 rounded-md border border-slate-200 text-slate-600"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="text-xs font-medium text-red-700 hover:underline"
                  >
                    Delete Quiz
                  </button>
                )
              )}
            </div>

            {!isPublished && (
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => handleSaveOrPublish(false)}
                  disabled={busyAction !== null || questions.length === 0}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {busyAction === 'save' ? 'Saving Draft...' : 'Save Draft'}
                </button>

                <button
                  type="button"
                  onClick={() => handleSaveOrPublish(true)}
                  disabled={busyAction !== null || questions.length !== 20}
                  className="min-h-[40px] px-5 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  {busyAction === 'publish'
                    ? 'Publishing...'
                    : questions.length === 20
                      ? 'Publish & Assign 20Q Quiz'
                      : `Need ${20 - questions.length} More to Publish`}
                </button>
              </div>
            )}

            {isPublished && (
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                Published &amp; Assigned to All Eligible Students
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
