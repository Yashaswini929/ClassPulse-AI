import { AlertTriangle, CheckCircle2, Clock, HelpCircle, Play, Sparkles } from 'lucide-react';
import type {
  AnonymousDoubtRecord,
  ClassroomClass,
  ClassTopic,
  StudentFeedbackRecord,
} from '../../shared/types';
import { computeTopicStats } from '../lib/analytics';

interface TopicConfusionChartProps {
  cls: ClassroomClass;
  topics: ClassTopic[];
  feedback: StudentFeedbackRecord[];
  doubts: AnonymousDoubtRecord[];
  onSelectTopic: (topicId: string) => void;
  onGenerateAiSupport: (topicId: string) => void;
  onLaunchFollowUp?: (topicId: string) => void;
  generatingTopicId: string | null;
}

function statusMeta(status: ClassTopic['status']) {
  switch (status) {
    case 'needs_review':
      return {
        label: 'Needs review',
        colorClass: 'text-red-700',
        Icon: AlertTriangle,
      };
    case 're_explained':
      return {
        label: 'Re-explained',
        colorClass: 'text-blue-700',
        Icon: CheckCircle2,
      };
    case 'active':
      return {
        label: 'Active topic',
        colorClass: 'text-emerald-700',
        Icon: Clock,
      };
    default:
      return {
        label: 'Clear',
        colorClass: 'text-slate-600',
        Icon: HelpCircle,
      };
  }
}

export function TopicConfusionChart({
  cls,
  topics,
  feedback,
  doubts,
  onSelectTopic,
  onGenerateAiSupport,
  onLaunchFollowUp,
  generatingTopicId,
}: TopicConfusionChartProps) {
  const stats = topics.map((topic) => computeTopicStats(topic, feedback, doubts, 'initial'));

  return (
    <section className="rounded-xl bg-white border border-slate-200 p-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Topic-Wise Understanding &amp; Confusion Report
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Select any topic to set it live for students, generate AI clarification, or trigger a follow-up check.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600" aria-hidden="true" />
            Understanding
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-sky-600" aria-hidden="true" />
            Example
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" aria-hidden="true" />
            Too Fast
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-red-600" aria-hidden="true" />
            Confused
          </span>
        </div>
      </div>

      {/* Comparative Multi-Topic Visual Summary Bars */}
      {stats.length > 0 && (
        <div className="py-5 border-b border-slate-200">
          <div className="text-xs font-medium text-slate-500 mb-3">
            Cross-Topic Clarity Comparison
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {stats.map((row) => {
              const isActive = row.topic.id === cls.activeTopicId;
              return (
                <button
                  key={row.topic.id}
                  type="button"
                  onClick={() => onSelectTopic(row.topic.id)}
                  className={`text-left rounded-lg border p-3.5 transition-colors ${
                    isActive
                      ? 'border-blue-600 bg-blue-50/40'
                      : 'border-slate-200 bg-slate-50/50 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-slate-900 truncate">
                      {row.topic.title}
                    </span>
                    <span className="font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                      {row.total > 0 ? `${row.understandingPct}%` : '—'}
                    </span>
                  </div>
                  <div className="mt-2 h-2 w-full rounded-full bg-slate-200/70 overflow-hidden flex">
                    {row.total > 0 && (
                      <>
                        <div
                          className="h-full bg-emerald-600"
                          style={{ width: `${row.understandingPct}%` }}
                        />
                        <div
                          className="h-full bg-amber-500"
                          style={{ width: `${row.needExamplePct + row.tooFastPct}%` }}
                        />
                        <div
                          className="h-full bg-red-600"
                          style={{ width: `${row.confusionPct}%` }}
                        />
                      </>
                    )}
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                    <span>{row.total} pulses</span>
                    <span>{row.frictionPct}% need help</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {stats.length === 0 ? (
        <div className="py-12 text-center text-sm text-slate-500">
          Add a lecture topic above to begin collecting anonymous student feedback.
        </div>
      ) : (
        <div className="divide-y divide-slate-200">
          {stats.map((row) => {
            const isActive = row.topic.id === cls.activeTopicId;
            const meta = statusMeta(row.topic.status);
            const StatusIcon = meta.Icon;
            const isGenerating = generatingTopicId === row.topic.id;
            const hasAi = Boolean(row.topic.aiExplanation);

            return (
              <div
                key={row.topic.id}
                className={`py-5 transition-colors ${isActive ? 'bg-blue-50/35 -mx-6 px-6' : ''}`}
              >
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className={`inline-flex items-center gap-1 font-medium ${meta.colorClass}`}>
                        <StatusIcon className="w-3.5 h-3.5" />
                        {meta.label}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {row.total} response{row.total === 1 ? '' : 's'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {row.openDoubtsCount} open doubt{row.openDoubtsCount === 1 ? '' : 's'}
                      </span>
                      {isActive && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-blue-700">Live for students</span>
                        </>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelectTopic(row.topic.id)}
                      className="mt-1.5 text-left text-base font-semibold text-slate-900 hover:text-blue-700 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-sm"
                    >
                      {row.topic.title}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                    <div className="text-right mr-1">
                      <div className="font-mono text-lg font-semibold text-slate-900 tabular-nums">
                        {row.understandingPct}%
                      </div>
                      <div className="text-[11px] text-slate-500">understood</div>
                    </div>

                    <button
                      type="button"
                      disabled={isGenerating}
                      onClick={() => onGenerateAiSupport(row.topic.id)}
                      className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 hover:border-slate-300 disabled:opacity-60 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Sparkles className="w-3.5 h-3.5 text-blue-700" />
                      {isGenerating
                        ? 'Generating...'
                        : hasAi
                          ? 'Refresh AI Guide'
                          : 'AI Explain & Quiz'}
                    </button>

                    {onLaunchFollowUp && !cls.activeQuizId && (
                      <button
                        type="button"
                        onClick={() => onLaunchFollowUp(row.topic.id)}
                        className="min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 hover:border-slate-300 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                      >
                        <Play className="w-3.5 h-3.5 text-emerald-700" />
                        Follow-Up Check
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-3">
                  <div
                    className="h-3 w-full rounded-md bg-slate-100 overflow-hidden flex"
                    role="img"
                    aria-label={`${row.topic.title}: ${row.understandingPct}% understanding, ${row.needExamplePct}% need example, ${row.tooFastPct}% pace too fast, ${row.confusionPct}% confused`}
                  >
                    {row.total > 0 ? (
                      <>
                        {row.understanding > 0 && (
                          <div
                            style={{ width: `${(row.understanding / row.total) * 100}%` }}
                            className="bg-emerald-600 h-full transition-all duration-300"
                            title={`Understanding: ${row.understanding}`}
                          />
                        )}
                        {row.needExample > 0 && (
                          <div
                            style={{ width: `${(row.needExample / row.total) * 100}%` }}
                            className="bg-sky-600 h-full transition-all duration-300"
                            title={`Need Example: ${row.needExample}`}
                          />
                        )}
                        {row.tooFast > 0 && (
                          <div
                            style={{ width: `${(row.tooFast / row.total) * 100}%` }}
                            className="bg-amber-500 h-full transition-all duration-300"
                            title={`Pace Too Fast: ${row.tooFast}`}
                          />
                        )}
                        {row.confused > 0 && (
                          <div
                            style={{ width: `${(row.confused / row.total) * 100}%` }}
                            className="bg-red-600 h-full transition-all duration-300"
                            title={`Confused: ${row.confused}`}
                          />
                        )}
                      </>
                    ) : (
                      <div className="w-full h-full bg-slate-100" />
                    )}
                  </div>

                  <div className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs text-slate-600 tabular-nums">
                    <div>
                      Understanding: <span className="font-mono font-medium text-slate-900">{row.understanding}</span> ({row.understandingPct}%)
                    </div>
                    <div>
                      Need example: <span className="font-mono font-medium text-slate-900">{row.needExample}</span> ({row.needExamplePct}%)
                    </div>
                    <div>
                      Too fast: <span className="font-mono font-medium text-slate-900">{row.tooFast}</span> ({row.tooFastPct}%)
                    </div>
                    <div>
                      Confused: <span className="font-mono font-medium text-red-700">{row.confused}</span> ({row.confusionPct}%)
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
