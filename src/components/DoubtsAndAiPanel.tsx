import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Lightbulb,
  MessageSquare,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  ThumbsUp,
} from 'lucide-react';
import type {
  AnonymousDoubtRecord,
  ClassroomClass,
  ClassTopic,
  PracticeQuestion,
} from '../../shared/types';

interface DoubtsAndAiPanelProps {
  cls: ClassroomClass;
  topics: ClassTopic[];
  doubts: AnonymousDoubtRecord[];
  focusTopicId: string;
  cachedQuestionsByTopic: Record<string, PracticeQuestion[]>;
  layout?: 'stacked' | 'columns';
  onSelectTopic?: (topicId: string) => void;
  onGenerateTopicAi: (topicId: string) => Promise<void>;
  onGenerateDoubtAi: (doubtId: string) => Promise<void>;
  onMarkDoubtAddressed: (doubtId: string, addressed: boolean) => Promise<void>;
  onLaunchFollowUp: (topicId: string, questions?: PracticeQuestion[]) => Promise<void>;
  generatingTopicId: string | null;
  aiError: string | null;
}

function toMs(val: unknown): number {
  if (!val) return Date.now();
  if (typeof val === 'string') return new Date(val).getTime();
  if (typeof val === 'object' && 'toMillis' in val && typeof (val as { toMillis: () => number }).toMillis === 'function') {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function formatTimeAgo(val: unknown): string {
  const diffMin = Math.max(0, Math.round((Date.now() - toMs(val)) / 60_000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.round(diffMin / 60);
  return `${hrs}h ago`;
}

export function DoubtsAndAiPanel({
  cls,
  topics,
  doubts,
  focusTopicId,
  cachedQuestionsByTopic,
  layout = 'stacked',
  onSelectTopic,
  onGenerateTopicAi,
  onGenerateDoubtAi,
  onMarkDoubtAddressed,
  onLaunchFollowUp,
  generatingTopicId,
  aiError,
}: DoubtsAndAiPanelProps) {
  const [doubtFilter, setDoubtFilter] = useState<'open' | 'all'>('open');
  const [topicFilter, setTopicFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyDoubtId, setBusyDoubtId] = useState<string | null>(null);
  const [launchingCheck, setLaunchingCheck] = useState(false);

  const focusTopic = topics.find((t) => t.id === focusTopicId) ?? topics[0];

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const sortedDoubts = [...doubts]
    .filter((d) => (doubtFilter === 'open' ? !d.addressed : true))
    .filter((d) => (topicFilter === 'all' ? true : d.topicId === topicFilter))
    .filter((d) =>
      normalizedQuery ? d.text.toLowerCase().includes(normalizedQuery) : true,
    )
    .sort((a, b) => {
      if (a.addressed !== b.addressed) return a.addressed ? 1 : -1;
      if (b.upvoteCount !== a.upvoteCount) return b.upvoteCount - a.upvoteCount;
      return toMs(b.createdAt) - toMs(a.createdAt);
    });

  async function handleDoubtAi(doubtId: string) {
    setBusyDoubtId(doubtId);
    try {
      await onGenerateDoubtAi(doubtId);
    } finally {
      setBusyDoubtId(null);
    }
  }

  async function handleLaunch() {
    if (!focusTopic || launchingCheck) return;
    setLaunchingCheck(true);
    try {
      const qs = cachedQuestionsByTopic[focusTopic.id];
      await onLaunchFollowUp(focusTopic.id, qs);
    } finally {
      setLaunchingCheck(false);
    }
  }

  const isGeneratingTopic = focusTopic ? generatingTopicId === focusTopic.id : false;
  const hasAiKit = Boolean(focusTopic?.aiExplanation);
  const practiceQuestions = focusTopic ? cachedQuestionsByTopic[focusTopic.id] ?? [] : [];

  const containerClass =
    layout === 'columns'
      ? 'grid grid-cols-1 lg:grid-cols-12 gap-6 items-start'
      : 'space-y-6';

  return (
    <div className={containerClass}>
      {/* AI Teaching Support Kit */}
      <section
        className={`rounded-xl bg-white border border-slate-200 p-6 ${
          layout === 'columns' ? 'lg:col-span-6' : ''
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-slate-200">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-blue-700">
              AI Teaching Support Kit
            </div>
            {onSelectTopic && layout === 'columns' ? (
              <select
                value={focusTopic?.id ?? ''}
                onChange={(e) => onSelectTopic(e.target.value)}
                aria-label="Select topic for AI support"
                className="mt-1.5 w-full min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            ) : (
              <h2 className="mt-1 text-lg font-semibold text-slate-900">
                {focusTopic ? focusTopic.title : 'Select a topic'}
              </h2>
            )}
          </div>

          {focusTopic && (
            <button
              type="button"
              disabled={isGeneratingTopic}
              onClick={() => onGenerateTopicAi(focusTopic.id)}
              className="min-h-[42px] px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 disabled:opacity-60 transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-4 h-4" />
              {isGeneratingTopic
                ? 'Synthesizing...'
                : hasAiKit
                  ? 'Regenerate Support Kit'
                  : 'Generate Explanation & Examples'}
            </button>
          )}
        </div>

        {aiError && (
          <div className="mt-4 rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-700">
            {aiError}
          </div>
        )}

        {!hasAiKit ? (
          <div className="py-8 text-center">
            <Lightbulb className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="mt-2.5 text-sm font-medium text-slate-800">
              Ready to build a clarification kit for this topic
            </p>
            <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto leading-relaxed">
              Uses live confusion counts and open student doubts to draft a plain-language explanation,
              a worked practical example, and short practice questions.
            </p>
          </div>
        ) : (
          <div className="mt-5 space-y-5">
            {focusTopic?.aiSummary && (
              <div>
                <div className="text-xs font-medium text-slate-500">Diagnostic Summary</div>
                <p className="mt-1 text-sm text-slate-800 leading-relaxed">{focusTopic.aiSummary}</p>
              </div>
            )}

            <div className="pt-4 border-t border-slate-200">
              <div className="text-xs font-medium text-slate-500">Plain-Language Explanation</div>
              <p className="mt-1.5 text-sm text-slate-800 leading-relaxed">
                {focusTopic?.aiExplanation}
              </p>
            </div>

            {focusTopic?.aiExample && (
              <div className="pt-4 border-t border-slate-200">
                <div className="text-xs font-medium text-slate-500">Practical Example</div>
                <div className="mt-1.5 rounded-lg bg-slate-50 border border-slate-200 p-4 text-sm text-slate-800 leading-relaxed">
                  {focusTopic.aiExample}
                </div>
              </div>
            )}

            {focusTopic?.aiTeachingTip && (
              <div className="pt-4 border-t border-slate-200">
                <div className="text-xs font-medium text-slate-500">Delivery Tip</div>
                <p className="mt-1 text-sm text-slate-700 leading-relaxed">
                  {focusTopic.aiTeachingTip}
                </p>
              </div>
            )}

            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="text-xs font-medium text-slate-500">
                  Short Practice Questions ({practiceQuestions.length})
                </div>
                <button
                  type="button"
                  disabled={launchingCheck || Boolean(cls.activeQuizId)}
                  onClick={handleLaunch}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-xs font-medium text-blue-800 hover:bg-blue-100 disabled:opacity-50 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Play className="w-3.5 h-3.5" />
                  {cls.activeQuizId
                    ? 'Follow-Up Active'
                    : launchingCheck
                      ? 'Launching...'
                      : 'Push as Follow-Up Check'}
                </button>
              </div>

              {practiceQuestions.length > 0 && (
                <div className="space-y-3">
                  {practiceQuestions.map((q, idx) => (
                    <div
                      key={q.id}
                      className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 text-xs"
                    >
                      <div className="font-semibold text-slate-900">
                        Q{idx + 1}. {q.question}
                      </div>
                      <ul className="mt-2 space-y-1 text-slate-600">
                        {q.options.map((opt, optIdx) => (
                          <li
                            key={optIdx}
                            className={
                              optIdx === q.correctIndex ? 'font-medium text-emerald-700' : ''
                            }
                          >
                            {String.fromCharCode(65 + optIdx)}. {opt}{' '}
                            {optIdx === q.correctIndex ? '(Answer)' : ''}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* Live Anonymous Doubts Queue */}
      <section
        className={`rounded-xl bg-white border border-slate-200 p-6 ${
          layout === 'columns' ? 'lg:col-span-6' : ''
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Anonymous Student Doubts</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Questions submitted privately by students, ranked by peer upvotes.
            </p>
          </div>

          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setDoubtFilter('open')}
              className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                doubtFilter === 'open'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Open ({doubts.filter((d) => !d.addressed).length})
            </button>
            <button
              type="button"
              onClick={() => setDoubtFilter('all')}
              className={`min-h-[34px] px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                doubtFilter === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All ({doubts.length})
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search student doubts..."
              aria-label="Search student doubts"
              className="w-full min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
          <select
            value={topicFilter}
            onChange={(e) => setTopicFilter(e.target.value)}
            aria-label="Filter doubts by topic"
            className="min-h-[38px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-600 sm:max-w-[200px]"
          >
            <option value="all">All Topics</option>
            {topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
        </div>

        {sortedDoubts.length === 0 ? (
          <div className="py-10 text-center">
            <MessageSquare className="w-7 h-7 text-slate-400 mx-auto" />
            <p className="mt-2 text-sm text-slate-600">
              {searchQuery || topicFilter !== 'all'
                ? 'No doubts match your current filter.'
                : doubtFilter === 'open'
                  ? 'No open anonymous doubts right now.'
                  : 'No questions have been submitted yet.'}
            </p>
          </div>
        ) : (
          <div className="mt-2 divide-y divide-slate-200">
            {sortedDoubts.map((doubt) => {
              const topic = topics.find((t) => t.id === doubt.topicId);
              const isBusy = busyDoubtId === doubt.id;

              return (
                <article key={doubt.id} className="py-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1 font-medium text-slate-700 tabular-nums">
                          <ThumbsUp className="w-3.5 h-3.5 text-blue-700" />
                          {doubt.upvoteCount} asking
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate max-w-[220px]">
                          {topic?.title ?? 'General'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{formatTimeAgo(doubt.createdAt)}</span>
                        {doubt.addressed && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Addressed
                            </span>
                          </>
                        )}
                      </div>

                      <p
                        className={`mt-1.5 text-sm leading-relaxed ${
                          doubt.addressed ? 'text-slate-500' : 'text-slate-900 font-medium'
                        }`}
                      >
                        {doubt.text}
                      </p>
                    </div>
                  </div>

                  {doubt.aiQuickAnswer && (
                    <div className="mt-3 rounded-lg bg-slate-50 border border-slate-200 p-3 text-xs text-slate-700 leading-relaxed">
                      <span className="font-semibold text-slate-900">AI Suggested Answer: </span>
                      {doubt.aiQuickAnswer}
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {!doubt.aiQuickAnswer && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleDoubtAi(doubt.id)}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors inline-flex items-center gap-1.5"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-blue-700" />
                        {isBusy ? 'Drafting...' : 'AI Draft Answer'}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onMarkDoubtAddressed(doubt.id, !doubt.addressed)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors inline-flex items-center gap-1.5"
                    >
                      {doubt.addressed ? (
                        <>
                          <RotateCcw className="w-3.5 h-3.5" />
                          Reopen
                        </>
                      ) : (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          Mark Addressed
                        </>
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
