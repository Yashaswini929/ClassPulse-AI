import type {
  PostClassQuizQuestion,
  TeacherPostClassQuizReport,
} from './types';

function splitCsvLines(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const clean = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }
  return rows;
}

function resolveCorrectIndex(rawVal: unknown, options: string[]): number {
  if (typeof rawVal === 'number' && Number.isInteger(rawVal)) {
    if (rawVal >= 0 && rawVal < options.length) return rawVal;
    if (rawVal >= 1 && rawVal <= options.length) return rawVal - 1;
  }
  const str = String(rawVal ?? '').trim();
  const upper = str.toUpperCase();
  if (upper === 'A' || upper === 'OPTION A' || upper === 'OPTIONA') return 0;
  if (upper === 'B' || upper === 'OPTION B' || upper === 'OPTIONB') return 1;
  if (upper === 'C' || upper === 'OPTION C' || upper === 'OPTIONC') return 2;
  if (upper === 'D' || upper === 'OPTION D' || upper === 'OPTIOND') return 3;

  if (/^[0-3]$/.test(str)) {
    const n = Number(str);
    return n < options.length ? n : 0;
  }
  if (/^[1-4]$/.test(str)) {
    const n = Number(str) - 1;
    return n < options.length ? n : 0;
  }

  const matchedIdx = options.findIndex((o) => o.toLowerCase() === str.toLowerCase());
  if (matchedIdx >= 0) return matchedIdx;

  return -1;
}

export interface ParsedQuizImportResult {
  questions: PostClassQuizQuestion[];
  errors: Array<{ row: number; reason: string }>;
}

export function parsePostClassQuizUpload(
  rawText: string,
  fallbackTopic = 'Core Lesson Concept',
): ParsedQuizImportResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { questions: [], errors: [{ row: 1, reason: 'Uploaded file is empty.' }] };
  }

  // Try JSON format first if it starts with [ or {
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      const arr = Array.isArray(parsed)
        ? parsed
        : Array.isArray((parsed as { questions?: unknown[] })?.questions)
          ? (parsed as { questions: unknown[] }).questions
          : null;
      if (!arr) {
        return {
          questions: [],
          errors: [{ row: 1, reason: 'JSON must be an array of questions or { "questions": [...] }.' }],
        };
      }

      const questions: PostClassQuizQuestion[] = [];
      const errors: Array<{ row: number; reason: string }> = [];

      arr.forEach((rawItem, idx) => {
        const item = (rawItem ?? {}) as Record<string, unknown>;
        const qText = String(item.question ?? item.prompt ?? '').trim();
        const optsRaw = Array.isArray(item.options)
          ? item.options.map((o) => String(o ?? '').trim()).filter(Boolean)
          : [item.optionA, item.optionB, item.optionC, item.optionD]
              .map((o) => String(o ?? '').trim())
              .filter(Boolean);

        if (!qText) {
          errors.push({ row: idx + 1, reason: 'Missing question text.' });
          return;
        }
        if (optsRaw.length < 2) {
          errors.push({ row: idx + 1, reason: 'Needs at least 2 answer options.' });
          return;
        }
        const options = optsRaw.slice(0, 4);
        const corrRaw = item.correctIndex ?? item.correctOption ?? item.answer ?? 0;
        const correctIndex = resolveCorrectIndex(corrRaw, options);
        if (correctIndex < 0 || correctIndex >= options.length) {
          errors.push({ row: idx + 1, reason: 'Invalid correct option/index.' });
          return;
        }
        questions.push({
          id: `imp_${idx + 1}_${Math.random().toString(36).slice(2, 6)}`,
          topicTitle: String(item.topicTitle ?? item.topic ?? fallbackTopic).trim() || fallbackTopic,
          question: qText,
          options,
          correctIndex,
          explanation: String(item.explanation ?? '').trim(),
        });
      });

      return { questions: questions.slice(0, 20), errors };
    } catch {
      return {
        questions: [],
        errors: [{ row: 1, reason: 'Invalid JSON syntax in uploaded quiz file.' }],
      };
    }
  }

  // CSV parsing
  const rows = splitCsvLines(trimmed);
  if (rows.length === 0) {
    return { questions: [], errors: [{ row: 1, reason: 'No rows found in CSV.' }] };
  }

  const firstRowLower = rows[0].map((c) => c.toLowerCase().replace(/\s+/g, ''));
  const hasHeader =
    firstRowLower.some((c) => c === 'question' || c === 'prompt') &&
    firstRowLower.some((c) => c.includes('option'));

  const headerMap = new Map<string, number>();
  if (hasHeader) {
    firstRowLower.forEach((h, i) => headerMap.set(h, i));
  }

  const col = (names: string[], fallbackIndex: number) => {
    for (const n of names) {
      const idx = headerMap.get(n);
      if (idx !== undefined) return idx;
    }
    return fallbackIndex;
  };

  const dataRows = hasHeader ? rows.slice(1) : rows;
  const questions: PostClassQuizQuestion[] = [];
  const errors: Array<{ row: number; reason: string }> = [];

  dataRows.forEach((r, idx) => {
    const rowNum = hasHeader ? idx + 2 : idx + 1;
    const topicIdx = hasHeader ? col(['topic', 'topictitle'], 0) : 0;
    const qIdx = hasHeader ? col(['question', 'prompt'], 1) : 1;
    const aIdx = hasHeader ? col(['optiona', 'a', 'option1'], 2) : 2;
    const bIdx = hasHeader ? col(['optionb', 'b', 'option2'], 3) : 3;
    const cIdx = hasHeader ? col(['optionc', 'c', 'option3'], 4) : 4;
    const dIdx = hasHeader ? col(['optiond', 'd', 'option4'], 5) : 5;
    const corrIdx = hasHeader ? col(['correctoption', 'correct', 'answer', 'correctindex'], 6) : 6;
    const expIdx = hasHeader ? col(['explanation', 'rationale'], 7) : 7;

    const qText = (r[qIdx] ?? '').trim();
    const options = [r[aIdx], r[bIdx], r[cIdx], r[dIdx]]
      .map((o) => (o ?? '').trim())
      .filter(Boolean);

    if (!qText) {
      errors.push({ row: rowNum, reason: 'Missing question text.' });
      return;
    }
    if (options.length < 2) {
      errors.push({ row: rowNum, reason: 'Requires at least Option A and Option B.' });
      return;
    }
    const correctIndex = resolveCorrectIndex(r[corrIdx] ?? 'A', options);
    if (correctIndex < 0 || correctIndex >= options.length) {
      errors.push({
        row: rowNum,
        reason: `Unrecognized correct answer "${r[corrIdx] ?? ''}". Use A, B, C, or D.`,
      });
      return;
    }

    questions.push({
      id: `csv_${rowNum}_${Math.random().toString(36).slice(2, 6)}`,
      topicTitle: (r[topicIdx] ?? '').trim() || fallbackTopic,
      question: qText,
      options,
      correctIndex,
      explanation: (r[expIdx] ?? '').trim(),
    });
  });

  if (questions.length > 20) {
    errors.push({
      row: 21,
      reason: `Uploaded ${questions.length} valid questions; keeping the first 20.`,
    });
  }

  return { questions: questions.slice(0, 20), errors };
}

export function buildQuizCsvTemplate(topics: string[]): string {
  const safeTopic = (idx: number) =>
    `"${(topics[idx % Math.max(1, topics.length)] || 'Core Topic').replace(/"/g, '""')}"`;

  const lines = [
    'topic,question,optionA,optionB,optionC,optionD,correctOption,explanation',
  ];
  for (let i = 1; i <= 20; i++) {
    lines.push(
      `${safeTopic(i - 1)},"Sample question ${i} covering lesson concepts?","Concept option A","Concept option B","Concept option C","Concept option D",A,"Brief explanation for why option A is correct."`,
    );
  }
  return lines.join('\n');
}

function escapeCsvCell(val: string | number | null | undefined): string {
  const raw = val === null || val === undefined ? '' : String(val);
  return `"${raw.replace(/"/g, '""')}"`;
}

export function exportPostClassQuizReportCsv(report: TeacherPostClassQuizReport): void {
  const rows: string[][] = [
    ['Post-Class 20-Question Quiz Performance Report'],
    ['Quiz Title', report.quiz.title],
    ['Subject', report.quiz.subject],
    ['Class', report.quiz.className],
    ['Eligible Students', String(report.eligibleCount)],
    ['Completed', String(report.completedCount)],
    ['Pending', String(report.pendingCount)],
    ['Completion Rate', `${report.completionRatePct}%`],
    ['Class Average Score', report.averageScore !== null ? `${report.averageScore}/20 (${report.averagePct}%)` : 'N/A'],
    [],
    [
      'Student Name',
      'Student ID',
      'Roll / Dept',
      'Attendance / Watch Source',
      'Quiz Status',
      'Score (/20)',
      'Percentage (%)',
      'Understanding Level',
      'Strong Topics',
      'Topics Needing Review',
      'Automated Understanding Analysis',
      'Submitted At',
    ],
  ];

  for (const stu of report.eligibleStudents) {
    const sourceLabel =
      stu.eligibilitySource === 'both'
        ? 'Live Class + Recording'
        : stu.eligibilitySource === 'live_class'
          ? 'Attended Live Class'
          : 'Watched Recording';
    const sub = stu.submission;
    rows.push([
      stu.name,
      stu.userId,
      stu.rollOrDept || '-',
      sourceLabel,
      stu.completed ? 'Completed' : 'Pending',
      sub ? `${sub.score}/${sub.totalQuestions}` : '-',
      sub ? `${sub.percentage}%` : '-',
      sub ? sub.understandingLevel : 'Pending',
      sub ? sub.strongTopics.join('; ') : '-',
      sub ? sub.weakTopics.join('; ') : '-',
      sub ? sub.analysisSummary : 'Awaiting student completion.',
      sub ? new Date(sub.submittedAt).toLocaleString() : '-',
    ]);
  }

  const csvContent = rows.map((r) => r.map(escapeCsvCell).join(',')).join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `ClassPulse-${report.quiz.subject.replace(/\s+/g, '_')}-20Q-Report.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
