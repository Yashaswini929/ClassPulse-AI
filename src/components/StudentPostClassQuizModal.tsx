import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react';
import type {
  PostClassQuizQuestion,
  StudentQuizAssignmentView,
  UnderstandingLevel,
} from '../../shared/types';

interface StudentPostClassQuizModalProps {
  assignment: StudentQuizAssignmentView;
  onSubmitAnswers: (quizId: string, answers: number[]) => Promise<void>;
  onClose: () => void;
}

function levelStyles(level: UnderstandingLevel): {
  text: string;
  bg: string;
  border: string;
} {
  switch (level) {
    case 'Strong Understanding':
      return {
        text: 'text-emerald-800',
        bg: 'bg-emerald-50',
        border: 'border-emerald-200',
      };
    case 'Good / Developing':
      return {
        text: 'text-blue-800',
        bg: 'bg-blue-50',
        border: 'border-blue-200',
      };
    case 'Needs Review':
      return {
        text: 'text-amber-900',
        bg: 'bg-amber-50',
        border: 'border-amber-200',
      };
    case 'Critical Gap':
      return {
        text: 'text-red-900',
        bg: 'bg-red-50',
        border: 'border-red-200',
      };
  }
}

export function StudentPostClassQuizModal({
  assignment,
  onSubmitAnswers,
  onClose,
}: StudentPostClassQuizModalProps) {
  const { quiz, completed, submission, eligibilitySource } = assignment;
  const totalQuestions = quiz.questions.length;

  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [currentIdx, setCurrentIdx] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isRetaking, setIsRetaking] = useState(false);

  const showingResults = Boolean(completed && submission && !isRetaking);

  const answeredCount = useMemo(
    () =>
      quiz.questions.reduce(
        (acc, _q, idx) => (typeof answers[idx] === 'number' ? acc + 1 : acc),
        0,
      ),
    [answers, quiz.questions],
  );

  const firstUnansweredIdx = useMemo(() => {
    for (let i = 0; i < totalQuestions; i++) {
      if (typeof answers[i] !== 'number') return i;
    }
    return -1;
  }, [answers, totalQuestions]);

  const eligibilityLabel =
    eligibilitySource === 'both'
      ? 'Attended Live Class & Watched Recording'
      : eligibilitySource === 'live_class'
        ? 'Assigned via Live Class Attendance'
        : 'Assigned via Recorded Session Watch';

  function handleStartRetake() {
    if (!quiz.allowRetakes) return;
    setAnswers({});
    setCurrentIdx(0);
    setSubmitError(null);
    setIsRetaking(true);
  }

  async function handleSubmit() {
    setSubmitError(null);
    if (firstUnansweredIdx !== -1) {
      setCurrentIdx(firstUnansweredIdx);
      setSubmitError(
        `Please answer all ${totalQuestions} questions before submitting (Question ${firstUnansweredIdx + 1} is unanswered).`,
      );
      return;
    }
    const orderedAnswers = quiz.questions.map((_q, idx) => answers[idx]);
    setSubmitting(true);
    try {
      await onSubmitAnswers(quiz.id, orderedAnswers);
      setIsRetaking(false);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to submit quiz answers.');
    } finally {
      setSubmitting(false);
    }
  }

  const currentQuestion = quiz.questions[currentIdx];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={quiz.title}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-xl overflow-hidden my-auto">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-white">
          <div className="min-w-0">
            <div className="text-xs font-medium text-blue-700">
              {quiz.subject} · {quiz.className} · {eligibilityLabel}
            </div>
            <h2 className="mt-0.5 text-lg font-bold text-slate-900 truncate">{quiz.title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quiz window"
            className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-50 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
          {showingResults && submission ? (
            <div className="space-y-6">
              {/* Automated Understanding Analysis Banner */}
              {(() => {
                const st = levelStyles(submission.understandingLevel);
                return (
                  <section className={`rounded-xl border ${st.border} ${st.bg} p-5 space-y-3`}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <Award className={`w-6 h-6 ${st.text}`} />
                        <div>
                          <div className="text-xs font-medium text-slate-600">
                            Automated Understanding Analysis
                            {submission.attemptCount && submission.attemptCount > 1
                              ? ` · Attempt #${submission.attemptCount}`
                              : ''}
                          </div>
                          <h3 className={`text-lg font-bold ${st.text}`}>
                            {submission.understandingLevel}
                          </h3>
                        </div>
                      </div>
                      <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                        {submission.score}/{submission.totalQuestions} ({submission.percentage}%)
                      </div>
                    </div>
                    <p className="text-xs sm:text-sm text-slate-800 leading-relaxed">
                      {submission.analysisSummary}
                    </p>
                    <div className="pt-2 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-slate-600">
                        {quiz.allowRetakes
                          ? 'Teacher has enabled quiz retakes if you want to improve your mastery.'
                          : 'Single attempt submitted (retakes locked by teacher).'}
                      </span>
                      {quiz.allowRetakes && (
                        <button
                          type="button"
                          onClick={handleStartRetake}
                          className="min-h-[40px] px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 inline-flex items-center gap-1.5"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          Retake Quiz
                        </button>
                      )}
                    </div>
                  </section>
                );
              })()}

              {/* Topic-Wise Mastery Breakdown */}
              <section className="rounded-xl border border-slate-200 p-5 space-y-3">
                <h4 className="text-sm font-semibold text-slate-900">
                  Topic-Wise Understanding Breakdown
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {submission.topicBreakdown.map((tb) => {
                    const barColor =
                      tb.status === 'mastered'
                        ? 'bg-emerald-600'
                        : tb.status === 'developing'
                          ? 'bg-blue-600'
                          : 'bg-red-600';
                    return (
                      <div
                        key={tb.topicTitle}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-900 truncate">
                            {tb.topicTitle}
                          </span>
                          <span className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                            {tb.correct}/{tb.total} ({tb.pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-200 overflow-hidden">
                          <div className={`h-full ${barColor}`} style={{ width: `${tb.pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Answer Key & Explanations */}
              <section className="space-y-3">
                <h4 className="text-sm font-semibold text-slate-900">
                  Question Review &amp; Explanations ({totalQuestions} Questions)
                </h4>
                {quiz.questions.map((rawQ, idx) => {
                  const fullQ = rawQ as Partial<PostClassQuizQuestion>;
                  const studentAns = submission.answers[idx];
                  const correctIdx =
                    typeof fullQ.correctIndex === 'number' ? fullQ.correctIndex : -1;
                  const isCorrect = correctIdx >= 0 && studentAns === correctIdx;
                  return (
                    <div
                      key={rawQ.id || idx}
                      className="rounded-xl border border-slate-200 p-4 space-y-2 text-xs"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <span className="font-semibold text-blue-700">
                            Q{idx + 1} · {rawQ.topicTitle}
                          </span>
                          <p className="mt-0.5 text-sm font-medium text-slate-900">
                            {rawQ.question}
                          </p>
                        </div>
                        {correctIdx >= 0 && (
                          isCorrect ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 shrink-0">
                              <CheckCircle2 className="w-4 h-4" />
                              Correct
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-semibold text-red-700 shrink-0">
                              <XCircle className="w-4 h-4" />
                              Review
                            </span>
                          )
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                        {rawQ.options.map((opt, oIdx) => {
                          const picked = studentAns === oIdx;
                          const right = correctIdx === oIdx;
                          let cls = 'border-slate-200 bg-slate-50 text-slate-700';
                          if (right) {
                            cls = 'border-emerald-300 bg-emerald-50 text-emerald-900 font-semibold';
                          } else if (picked && !right) {
                            cls = 'border-red-300 bg-red-50 text-red-900 font-medium';
                          }
                          return (
                            <div key={oIdx} className={`rounded-md border px-2.5 py-1.5 ${cls}`}>
                              <span className="font-mono mr-1.5">
                                {String.fromCharCode(65 + oIdx)}.
                              </span>
                              {opt}
                              {picked && ' (Your answer)'}
                            </div>
                          );
                        })}
                      </div>

                      {fullQ.explanation && (
                        <div className="text-slate-600 pt-1">
                          <strong>Explanation:</strong> {fullQ.explanation}
                        </div>
                      )}
                    </div>
                  );
                })}
              </section>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Progress & Question Number Jump Grid */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900">
                    Mandatory Post-Class Assessment ({totalQuestions} Questions)
                  </span>
                  <span className="font-mono font-semibold text-blue-700 tabular-nums">
                    Answered {answeredCount} / {totalQuestions}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {quiz.questions.map((_q, idx) => {
                    const isAnswered = typeof answers[idx] === 'number';
                    const isCurrent = idx === currentIdx;
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setCurrentIdx(idx)}
                        className={`w-8 h-8 rounded-lg text-xs font-mono font-semibold transition-colors ${
                          isCurrent
                            ? 'bg-blue-700 text-white ring-2 ring-blue-300'
                            : isAnswered
                              ? 'bg-emerald-100 text-emerald-900 border border-emerald-300'
                              : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>
              </div>

              {submitError && (
                <div
                  role="alert"
                  className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-800 flex items-start gap-2"
                >
                  <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
              )}

              {/* Active Question Card */}
              {currentQuestion && (
                <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                  <div>
                    <div className="text-xs font-semibold text-blue-700">
                      Question {currentIdx + 1} of {totalQuestions} · Topic:{' '}
                      {currentQuestion.topicTitle}
                    </div>
                    <h3 className="mt-1.5 text-base sm:text-lg font-semibold text-slate-900 leading-snug">
                      {currentQuestion.question}
                    </h3>
                  </div>

                  <div className="space-y-2.5">
                    {currentQuestion.options.map((opt, oIdx) => {
                      const selected = answers[currentIdx] === oIdx;
                      return (
                        <button
                          key={oIdx}
                          type="button"
                          onClick={() => {
                            setAnswers((prev) => ({ ...prev, [currentIdx]: oIdx }));
                            setSubmitError(null);
                          }}
                          className={`w-full text-left rounded-xl border p-3.5 text-sm flex items-center gap-3 transition-colors ${
                            selected
                              ? 'border-blue-700 bg-blue-50 text-slate-900 ring-1 ring-blue-700 font-medium'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <span
                            className={`w-6 h-6 rounded-full border flex items-center justify-center text-xs font-mono font-semibold shrink-0 ${
                              selected
                                ? 'border-blue-700 bg-blue-700 text-white'
                                : 'border-slate-300 bg-slate-50 text-slate-700'
                            }`}
                          >
                            {String.fromCharCode(65 + oIdx)}
                          </span>
                          <span>{opt}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="pt-3 border-t border-slate-200 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      disabled={currentIdx === 0}
                      onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      Previous
                    </button>

                    <div className="flex items-center gap-2">
                      {currentIdx < totalQuestions - 1 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setCurrentIdx((i) => Math.min(totalQuestions - 1, i + 1))
                          }
                          className="min-h-[38px] px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 inline-flex items-center gap-1"
                        >
                          Next Question
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={handleSubmit}
                          disabled={submitting}
                          className="min-h-[40px] px-5 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-50"
                        >
                          {submitting
                            ? 'Analyzing Understanding...'
                            : `Submit All ${totalQuestions} Answers`}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {!showingResults && (
          <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <span className="text-xs text-slate-600">
              {answeredCount === totalQuestions
                ? `All ${totalQuestions} questions answered — ready to submit.`
                : `${totalQuestions - answeredCount} question(s) remaining.`}
            </span>
            <div className="flex items-center gap-2">
              {isRetaking && (
                <button
                  type="button"
                  onClick={() => setIsRetaking(false)}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  Cancel Retake
                </button>
              )}
              <button
                type="button"
                onClick={handleSubmit}
                disabled={submitting}
                className="min-h-[44px] px-5 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-50"
              >
                {submitting ? 'Submitting...' : `Submit Quiz (${answeredCount}/${totalQuestions})`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
