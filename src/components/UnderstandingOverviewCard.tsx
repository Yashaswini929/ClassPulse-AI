import { CheckCircle2, Gauge, HelpCircle, Lightbulb } from 'lucide-react';
import type { TopicPulseStats } from '../lib/analytics';

interface UnderstandingOverviewCardProps {
  stats: TopicPulseStats | null;
  connectedStudents: number;
}

export function UnderstandingOverviewCard({
  stats,
  connectedStudents,
}: UnderstandingOverviewCardProps) {
  const understandingPct = stats?.understandingPct ?? 0;
  const total = stats?.total ?? 0;

  // SVG Ring geometry
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (understandingPct / 100) * circumference;

  const ringColor =
    total === 0
      ? '#CBD5E1'
      : understandingPct >= 70
        ? '#059669'
        : understandingPct >= 50
          ? '#D97706'
          : '#DC2626';

  const breakdownRows = [
    {
      label: 'Understanding',
      count: stats?.understanding ?? 0,
      pct: stats?.understandingPct ?? 0,
      barClass: 'bg-emerald-600',
      textClass: 'text-emerald-700',
      Icon: CheckCircle2,
    },
    {
      label: 'Need Example',
      count: stats?.needExample ?? 0,
      pct: stats?.needExamplePct ?? 0,
      barClass: 'bg-sky-600',
      textClass: 'text-sky-700',
      Icon: Lightbulb,
    },
    {
      label: 'Pace Too Fast',
      count: stats?.tooFast ?? 0,
      pct: stats?.tooFastPct ?? 0,
      barClass: 'bg-amber-500',
      textClass: 'text-amber-700',
      Icon: Gauge,
    },
    {
      label: 'Feeling Confused',
      count: stats?.confused ?? 0,
      pct: stats?.confusionPct ?? 0,
      barClass: 'bg-red-600',
      textClass: 'text-red-700',
      Icon: HelpCircle,
    },
  ];

  return (
    <section className="rounded-xl bg-white border border-slate-200 p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-5 border-b border-slate-200">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Live Classroom Pulse
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {stats ? stats.topic.title : 'Waiting for active topic'}
          </p>
        </div>
        <div className="text-xs text-slate-500 tabular-nums">
          {total} response{total === 1 ? '' : 's'} · {connectedStudents} live device
          {connectedStudents === 1 ? '' : 's'}
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
        {/* Radial Understanding Meter */}
        <div className="md:col-span-5 flex flex-col items-center justify-center py-2">
          <div className="relative w-36 h-36 flex items-center justify-center">
            <svg
              className="w-36 h-36 -rotate-90"
              viewBox="0 0 128 128"
              role="img"
              aria-label={`Active topic understanding: ${understandingPct}%`}
            >
              <circle
                cx="64"
                cy="64"
                r={radius}
                fill="none"
                stroke="#F1F5F9"
                strokeWidth="12"
              />
              <circle
                cx="64"
                cy="64"
                r={radius}
                fill="none"
                stroke={ringColor}
                strokeWidth="12"
                strokeLinecap="round"
                strokeDasharray={circumference}
                strokeDashoffset={total > 0 ? dashOffset : circumference}
                className="transition-all duration-300"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="font-mono text-3xl font-bold text-slate-900 tabular-nums">
                {total > 0 ? `${understandingPct}%` : '—'}
              </span>
              <span className="text-[11px] font-medium text-slate-500 mt-0.5">
                Clear grasp
              </span>
            </div>
          </div>

          <div className="mt-3 text-center">
            <div className="text-xs font-medium text-slate-700">
              {total === 0
                ? 'Waiting for first student pulse'
                : understandingPct >= 70
                  ? 'Strong comprehension — safe to advance'
                  : understandingPct >= 50
                    ? 'Moderate clarity — consider one more example'
                    : 'High confusion — pause and clarify'}
            </div>
          </div>
        </div>

        {/* 4-Channel Horizontal Bars */}
        <div className="md:col-span-7 space-y-3.5">
          {breakdownRows.map(({ label, count, pct, barClass, textClass, Icon }) => (
            <div key={label}>
              <div className="flex items-center justify-between text-xs mb-1.5">
                <span className="inline-flex items-center gap-2 font-medium text-slate-700">
                  <Icon className={`w-3.5 h-3.5 ${textClass}`} />
                  {label}
                </span>
                <span className="font-mono text-slate-900 tabular-nums">
                  {count} <span className="text-slate-400">({pct}%)</span>
                </span>
              </div>
              <div className="h-2.5 w-full rounded-md bg-slate-100 overflow-hidden">
                <div
                  className={`h-full ${barClass} transition-all duration-300`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
