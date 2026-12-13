import { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Play,
  Plus,
  Square,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import type {
  AnonymousDoubtRecord,
  ClassroomClass,
  ClassTopic,
  LearningProgressRecord,
  PracticeQuestion,
  QuizRecord,
  StudentFeedbackRecord,
} from '../../shared/types';
import { computeTopicStats } from '../lib/analytics';

interface BeforeAfterTrackerProps {
  cls: ClassroomClass;
  topics: ClassTopic[];
  feedback: StudentFeedbackRecord[];
  doubts: AnonymousDoubtRecord[];
  quizzes: QuizRecord[];
  quizSubmissions: LearningProgressRecord[];
  cachedQuestionsByTopic: Record<string, PracticeQuestion[]>;
  onLaunchCheck: (topicId: string, questions?: PracticeQuestion[]) => Promise<void>;
  onCloseCheck: (quizId: string) => Promise<void>;
}

export function summarizeQuiz(quiz: QuizRecord, submissions: LearningProgressRecord[]) {
  const responses = submissions.filter((s) => s.kind === 'quiz_submission' && s.quizId === quiz.id);
  const totalResponses = responses.length;
  const clearCount = responses.filter((r) => r.understandingAfter === 'clear').length;
  const afterUnderstandingPct =
    totalResponses > 0 ? Math.round((clearCount / totalResponses) * 100) : null;

  const avgQuizPct =
    totalResponses > 0 && quiz.questions.length > 0
      ? Math.round(
          (responses.reduce(
            (acc, r) => acc + (r.score ?? 0) / Math.max(1, r.totalQuestions ?? 1),
            0,
          ) /
            totalResponses) *
            100,
        )
      : null;

  const deltaPts =
    afterUnderstandingPct !== null ? afterUnderstandingPct - quiz.beforeUnderstandingPct : null;

  return {
    responses,
    totalResponses,
    clearCount,
    afterUnderstandingPct,
    avgQuizPct,
    deltaPts,
  };
}

export function BeforeAfterTracker({
  cls,
  topics,
  feedback,
  doubts,
  quizzes,
  quizSubmissions,
  cachedQuestionsByTopic,
  onLaunchCheck,
  onCloseCheck,
}: BeforeAfterTrackerProps) {
  const [selectedTopicId, setSelectedTopicId] = useState(cls.activeTopicId);
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customPrompt, setCustomPrompt] = useState('');
  const [customOptions, setCustomOptions] = useState(['', '', '']);
  const [customCorrect, setCustomCorrect] = useState(0);
  const [customQuestions, setCustomQuestions] = useState<PracticeQuestion[]>([]);
  const [busy, setBusy] = useState(false);

  const activeQuiz = cls.activeQuizId
    ? quizzes.find((q) => q.id === cls.activeQuizId && q.status === 'live') ?? null
    : quizzes.find((q) => q.status === 'live') ?? null;

  const selectedTopic = topics.find((t) => t.id === selectedTopicId) ?? topics[0];
  const selectedStats = selectedTopic
    ? computeTopicStats(selectedTopic, feedback, doubts, 'initial')
    : null;

  const cachedTopicQuestions = selectedTopic
    ? cachedQuestionsByTopic[selectedTopic.id] ?? []
    : [];

  function handleAddCustomQuestion() {
    const cleanOpts = customOptions.map((o) => o.trim()).filter(Boolean);
    if (!customPrompt.trim() || cleanOpts.length < 2) return;
    const next: PracticeQuestion = {
      id: `q_custom_${Date.now().toString(36)}`,
      question: customPrompt.trim(),
      options: cleanOpts,
      correctIndex: Math.min(customCorrect, cleanOpts.length - 1),
      explanation: 'Instructor follow-up checkpoint question.',
    };
    setCustomQuestions((prev) => [...prev.slice(0, 2), next]);
    setCustomPrompt('');
    setCustomOptions(['', '', '']);
    setCustomCorrect(0);
    setShowCustomForm(false);
  }

  async function handleLaunch() {
    if (!selectedTopic || busy) return;
    setBusy(true);
    try {
      const qs =
        customQuestions.length > 0
          ? customQuestions
          : cachedTopicQuestions.length > 0
            ? cachedTopicQuestions
            : undefined;
      await onLaunchCheck(selectedTopic.id, qs);
      setCustomQuestions([]);
    } finally {
      setBusy(false);
    }
  }

  async function handleClose(quizId: string) {
    if (busy) return;
    setBusy(true);
    try {
      await onCloseCheck(quizId);
    } finally {
      setBusy(false);
    }
  }

  const chartQuizzes = quizzes
    .map((quiz) => ({ quiz, summary: summarizeQuiz(quiz, quizSubmissions) }))
    .filter((item) => item.summary.afterUnderstandingPct !== null);

  return (
    <div className="space-y-6">
      <section className="rounded-xl bg-white border border-slate-200 p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="max-w-2xl">
            <h2 className="text-lg font-semibold text-slate-900">
              Before &amp; After Learning Improvement Check
            </h2>
            <p className="mt-1 text-sm text-slate-600 leading-relaxed">
              After re-explaining a confusing topic, push a short follow-up assessment to students&apos; phones.
              ClassPulse compares baseline understanding against post-explanation mastery.
            </p>
          </div>

          {activeQuiz ? (
            <div className="flex flex-col sm:flex-row sm:items-center gap-4 rounded-xl bg-blue-50 border border-blue-200 px-4 py-3 shrink-0">
              <div>
                <div className="text-xs font-medium text-blue-800 tabular-nums">
                  Live Follow-Up Active · {summarizeQuiz(activeQuiz, quizSubmissions).totalResponses}{' '}
                  submitted
                </div>
                <div className="text-sm font-semibold text-slate-900 truncate max-w-[260px]">
                  {activeQuiz.topicTitle}
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleClose(activeQuiz.id)}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-60 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Square className="w-3.5 h-3.5" />
                End Check
              </button>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
              <label className="sr-only" htmlFor="followup-topic-select">
                Select topic for follow-up check
              </label>
              <select
                id="followup-topic-select"
                value={selectedTopic?.id ?? ''}
                onChange={(e) => setSelectedTopicId(e.target.value)}
                className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy || !selectedTopic}
                onClick={handleLaunch}
                className="min-h-[44px] px-4 py-2 rounded-lg bg-blue-700 text-white text-sm font-medium hover:bg-blue-800 disabled:opacity-60 transition-colors inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
              >
                <Play className="w-4 h-4" />
                {busy ? 'Launching...' : 'Launch Follow-Up Check'}
              </button>
            </div>
          )}
        </div>

        {!activeQuiz && selectedTopic && selectedStats && (
          <div className="mt-5 pt-4 border-t border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-slate-600">
              <div>
                Current baseline for{' '}
                <span className="font-medium text-slate-900">{selectedTopic.title}</span>:{' '}
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {selectedStats.understandingPct}% understanding
                </span>{' '}
                ({selectedStats.total} responses)
              </div>

              <div className="flex items-center gap-3">
                <span>
                  {customQuestions.length > 0
                    ? `Using ${customQuestions.length} custom question${customQuestions.length === 1 ? '' : 's'}`
                    : cachedTopicQuestions.length > 0
                      ? `Includes ${cachedTopicQuestions.length} AI practice questions`
                      : 'Includes quick comprehension checkpoint'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowCustomForm((v) => !v)}
                  className="min-h-[34px] px-3 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-700 hover:bg-slate-100 transition-colors inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  {showCustomForm ? 'Close Builder' : 'Add Custom Question'}
                </button>
              </div>
            </div>

            {customQuestions.length > 0 && (
              <div className="space-y-2">
                {customQuestions.map((q, idx) => (
                  <div
                    key={q.id}
                    className="flex items-center justify-between gap-3 rounded-lg bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs"
                  >
                    <span className="font-medium text-slate-800 truncate">
                      Q{idx + 1}. {q.question}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setCustomQuestions((prev) => prev.filter((item) => item.id !== q.id))
                      }
                      aria-label="Remove custom question"
                      className="text-slate-500 hover:text-red-600 p-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {showCustomForm && (
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
                <div className="text-xs font-semibold text-slate-900">
                  Add Follow-Up Multiple-Choice Question
                </div>
                <input
                  type="text"
                  value={customPrompt}
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  placeholder="Enter a quick concept-check question..."
                  className="w-full min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  {customOptions.map((opt, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="custom_correct"
                        checked={customCorrect === idx}
                        onChange={() => setCustomCorrect(idx)}
                        aria-label={`Mark option ${idx + 1} as correct`}
                        className="accent-emerald-600"
                      />
                      <input
                        type="text"
                        value={opt}
                        onChange={(e) =>
                          setCustomOptions((prev) =>
                            prev.map((item, i) => (i === idx ? e.target.value : item)),
                          )
                        }
                        placeholder={`Option ${idx + 1}`}
                        className="w-full min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  ))}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCustomForm(false)}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleAddCustomQuestion}
                    className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                  >
                    Attach Question
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* SVG Before-vs-After Slope Overview */}
      {chartQuizzes.length > 0 && (
        <section className="rounded-xl bg-white border border-slate-200 p-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-slate-200">
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Comprehension Shift After Re-Explanation
              </h3>
              <p className="text-xs text-slate-500">
                Comparison of initial topic clarity versus follow-up understanding rate
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-slate-400" aria-hidden="true" />
                Before
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-600" aria-hidden="true" />
                After
              </span>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {chartQuizzes.map(({ quiz, summary }) => {
              const beforeY = 100 - quiz.beforeUnderstandingPct;
              const afterY = 100 - (summary.afterUnderstandingPct ?? 0);

              return (
                <div key={quiz.id} className="rounded-lg bg-slate-50 border border-slate-200 p-4">
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {quiz.topicTitle}
                  </div>
                  <div className="mt-3 flex items-center gap-4">
                    <svg
                      viewBox="0 0 140 110"
                      className="w-36 h-28 shrink-0"
                      role="img"
                      aria-label={`${quiz.topicTitle}: rose from ${quiz.beforeUnderstandingPct}% before to ${summary.afterUnderstandingPct}% after`}
                    >
                      <line x1="20" y1="10" x2="120" y2="10" stroke="#E2E8F0" strokeDasharray="3 3" />
                      <line x1="20" y1="55" x2="120" y2="55" stroke="#E2E8F0" strokeDasharray="3 3" />
                      <line x1="20" y1="100" x2="120" y2="100" stroke="#E2E8F0" />

                      <line
                        x1="35"
                        y1={10 + beforeY * 0.9}
                        x2="105"
                        y2={10 + afterY * 0.9}
                        stroke="#059669"
                        strokeWidth="2.5"
                      />
                      <circle cx="35" cy={10 + beforeY * 0.9} r="5" fill="#94A3B8" />
                      <circle cx="105" cy={10 + afterY * 0.9} r="5.5" fill="#059669" />
                    </svg>

                    <div className="space-y-1.5 text-xs tabular-nums">
                      <div className="text-slate-600">
                        Before:{' '}
                        <span className="font-mono font-semibold text-slate-900">
                          {quiz.beforeUnderstandingPct}%
                        </span>
                      </div>
                      <div className="text-slate-600">
                        After:{' '}
                        <span className="font-mono font-semibold text-emerald-700">
                          {summary.afterUnderstandingPct}%
                        </span>
                      </div>
                      {summary.deltaPts !== null && (
                        <div className="font-mono font-semibold text-emerald-700">
                          {summary.deltaPts >= 0 ? `+${summary.deltaPts}` : summary.deltaPts} pts shift
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {quizzes.length === 0 ? (
        <section className="rounded-xl bg-white border border-slate-200 p-10 text-center">
          <TrendingUp className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="mt-3 text-base font-semibold text-slate-900">
            No follow-up assessments completed yet
          </h3>
          <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
            When students signal confusion on a topic, re-explain it and launch a follow-up check above to measure learning gains.
          </p>
        </section>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {quizzes.map((quiz) => {
            const summary = summarizeQuiz(quiz, quizSubmissions);
            const isOpen = quiz.status === 'live';

            return (
              <article
                key={quiz.id}
                className="rounded-xl bg-white border border-slate-200 p-6 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className={isOpen ? 'font-medium text-blue-700' : 'text-slate-600'}>
                          {isOpen ? 'In progress' : 'Completed check'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {summary.totalResponses} student response{summary.totalResponses === 1 ? '' : 's'}
                        </span>
                        {summary.avgQuizPct !== null && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              Quiz mastery {summary.avgQuizPct}%
                            </span>
                          </>
                        )}
                      </div>
                      <h3 className="mt-1.5 text-base font-semibold text-slate-900">
                        {quiz.topicTitle}
                      </h3>
                    </div>

                    {summary.deltaPts !== null && (
                      <div className="text-right shrink-0">
                        <div
                          className={`font-mono text-xl font-semibold tabular-nums ${
                            summary.deltaPts >= 0 ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {summary.deltaPts >= 0 ? `+${summary.deltaPts}` : summary.deltaPts} pts
                        </div>
                        <div className="text-xs text-slate-500">net shift</div>
                      </div>
                    )}
                  </div>

                  <div className="mt-6 space-y-4">
                    <div>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className="font-medium text-slate-600">
                          Before re-explanation ({quiz.beforeTotalVotes} baseline pulses)
                        </span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {quiz.beforeUnderstandingPct}%
                        </span>
                      </div>
                      <div className="h-3.5 w-full rounded-md bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-slate-400 transition-all duration-300"
                          style={{ width: `${quiz.beforeUnderstandingPct}%` }}
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between text-xs mb-1.5">
                        <span className="font-medium text-slate-900">
                          After re-explanation ({summary.totalResponses} follow-up responses)
                        </span>
                        <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                          {summary.afterUnderstandingPct !== null
                            ? `${summary.afterUnderstandingPct}%`
                            : 'Waiting...'}
                        </span>
                      </div>
                      <div className="h-3.5 w-full rounded-md bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-emerald-600 transition-all duration-300"
                          style={{ width: `${summary.afterUnderstandingPct ?? 0}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {quiz.questions.length > 0 && (
                  <div className="mt-6 pt-4 border-t border-slate-200 space-y-2.5">
                    <div className="text-xs font-medium text-slate-500">
                      Follow-Up Practice Questions ({quiz.questions.length})
                    </div>
                    {quiz.questions.map((q, idx) => {
                      const answeredCount = summary.responses.filter(
                        (r) => Array.isArray(r.answers) && typeof r.answers[idx] === 'number',
                      ).length;
                      const correctCount = summary.responses.filter(
                        (r) => Array.isArray(r.answers) && r.answers[idx] === q.correctIndex,
                      ).length;
                      const qPct =
                        answeredCount > 0 ? Math.round((correctCount / answeredCount) * 100) : null;

                      return (
                        <div
                          key={q.id}
                          className="flex items-start justify-between gap-3 text-xs text-slate-700"
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 mt-0.5 shrink-0" />
                            <span className="line-clamp-2">{q.question}</span>
                          </div>
                          <span className="font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap shrink-0">
                            {qPct !== null ? `${qPct}% correct` : 'Pending'}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {summary.deltaPts !== null && summary.deltaPts > 0 && (
                  <div className="mt-4 pt-3 border-t border-slate-100 flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                    <ArrowRight className="w-3.5 h-3.5" />
                    Understanding rose from {quiz.beforeUnderstandingPct}% to{' '}
                    {summary.afterUnderstandingPct}% after targeted re-explanation.
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
