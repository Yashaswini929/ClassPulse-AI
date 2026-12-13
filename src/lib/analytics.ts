import type {
  AnonymousDoubtRecord,
  ClassroomClass,
  ClassTopic,
  PulseKind,
  StudentFeedbackRecord,
} from '../../shared/types';

export interface TopicPulseStats {
  topic: ClassTopic;
  total: number;
  understanding: number;
  needExample: number;
  tooFast: number;
  confused: number;
  understandingPct: number;
  confusionPct: number;
  needExamplePct: number;
  tooFastPct: number;
  frictionPct: number;
  openDoubtsCount: number;
}

export function computeTopicStats(
  topic: ClassTopic,
  feedback: StudentFeedbackRecord[],
  doubts: AnonymousDoubtRecord[],
  phase: 'initial' | 'after' = 'initial',
): TopicPulseStats {
  const votes = feedback.filter((p) => p.topicId === topic.id && p.phase === phase);
  const total = votes.length;

  const counts: Record<PulseKind, number> = {
    understanding: 0,
    need_example: 0,
    too_fast: 0,
    confused: 0,
  };
  for (const v of votes) {
    counts[v.kind]++;
  }

  const pct = (n: number) => (total > 0 ? Math.round((n / total) * 100) : 0);
  const understandingPct = pct(counts.understanding);
  const confusionPct = pct(counts.confused);
  const needExamplePct = pct(counts.need_example);
  const tooFastPct = pct(counts.too_fast);
  const frictionPct =
    total > 0
      ? Math.round(((counts.confused + counts.need_example + counts.too_fast) / total) * 100)
      : 0;

  const openDoubtsCount = doubts.filter(
    (d) => d.topicId === topic.id && !d.addressed,
  ).length;

  return {
    topic,
    total,
    understanding: counts.understanding,
    needExample: counts.need_example,
    tooFast: counts.too_fast,
    confused: counts.confused,
    understandingPct,
    confusionPct,
    needExamplePct,
    tooFastPct,
    frictionPct,
    openDoubtsCount,
  };
}

export function exportClassReportCsv(
  cls: ClassroomClass,
  topics: ClassTopic[],
  feedback: StudentFeedbackRecord[],
  doubts: AnonymousDoubtRecord[],
): void {
  const headers = [
    'Subject',
    'Class Name',
    'Topic',
    'Status',
    'Total Pulses',
    'Understanding',
    'Need Example',
    'Pace Too Fast',
    'Confused',
    'Understanding %',
    'After Re-Explanation %',
    'Open Doubts',
  ];

  const rows = topics.map((topic) => {
    const initial = computeTopicStats(topic, feedback, doubts, 'initial');
    const after = computeTopicStats(topic, feedback, doubts, 'after');
    return [
      `"${cls.subject.replace(/"/g, '""')}"`,
      `"${cls.className.replace(/"/g, '""')}"`,
      `"${topic.title.replace(/"/g, '""')}"`,
      topic.status,
      initial.total,
      initial.understanding,
      initial.needExample,
      initial.tooFast,
      initial.confused,
      `${initial.understandingPct}%`,
      after.total > 0 ? `${after.understandingPct}%` : 'N/A',
      initial.openDoubtsCount,
    ].join(',');
  });

  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `classpulse-${cls.joinCode.toLowerCase()}-${cls.scheduledDate}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
