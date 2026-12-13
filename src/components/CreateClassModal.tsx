import { useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import type { ClassMode } from '../../shared/types';
import { validateClassDraft } from '../lib/validation';

interface CreateClassModalProps {
  onClose: () => void;
  onCreate: (input: {
    subject: string;
    className: string;
    topic: string;
    mode: ClassMode;
    scheduledDate: string;
    scheduledTime: string;
    lessonNotes: string;
  }) => Promise<void>;
}

export function CreateClassModal({ onClose, onCreate }: CreateClassModalProps) {
  const today = new Date().toISOString().slice(0, 10);
  const nowTime = new Date().toTimeString().slice(0, 5);

  const [subject, setSubject] = useState('');
  const [className, setClassName] = useState('');
  const [topic, setTopic] = useState('');
  const [mode, setMode] = useState<ClassMode>('online');
  const [scheduledDate, setScheduledDate] = useState(today);
  const [scheduledTime, setScheduledTime] = useState(nowTime);
  const [lessonNotes, setLessonNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const validationErr = validateClassDraft({
      subject,
      className,
      topic,
      scheduledDate,
      scheduledTime,
    });
    if (validationErr) {
      setErr(validationErr);
      return;
    }

    setSubmitting(true);
    setErr(null);
    try {
      await onCreate({
        subject,
        className,
        topic,
        mode,
        scheduledDate,
        scheduledTime,
        lessonNotes,
      });
      onClose();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Unable to create class.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-class-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-xl p-6 sm:p-8 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="create-class-title" className="text-xl font-semibold text-slate-900">
              Create New Class
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Schedule a physical or online class with an automatic join code and QR code.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {err && (
            <div className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
              {err}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setMode('online')}
              className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                mode === 'online'
                  ? 'border-blue-600 bg-blue-50 text-blue-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Online Video Class
            </button>
            <button
              type="button"
              onClick={() => setMode('physical')}
              className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold transition-colors ${
                mode === 'physical'
                  ? 'border-blue-600 bg-blue-50 text-blue-800'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              Physical Classroom
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="cls-subject" className="block text-xs font-medium text-slate-700 mb-1">
                Subject
              </label>
              <input
                id="cls-subject"
                type="text"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="e.g., Mathematics"
                className="w-full min-h-[42px] rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <div>
              <label htmlFor="cls-name" className="block text-xs font-medium text-slate-700 mb-1">
                Class Name
              </label>
              <input
                id="cls-name"
                type="text"
                value={className}
                onChange={(e) => setClassName(e.target.value)}
                placeholder="e.g., Grade 12 · Calculus A"
                className="w-full min-h-[42px] rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div>
            <label htmlFor="cls-topic" className="block text-xs font-medium text-slate-700 mb-1">
              Starting Topic
            </label>
            <input
              id="cls-topic"
              type="text"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="e.g., Integration by Parts & Applications"
              className="w-full min-h-[42px] rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="cls-date" className="block text-xs font-medium text-slate-700 mb-1">
                Date
              </label>
              <input
                id="cls-date"
                type="date"
                value={scheduledDate}
                onChange={(e) => setScheduledDate(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label htmlFor="cls-time" className="block text-xs font-medium text-slate-700 mb-1">
                Time
              </label>
              <input
                id="cls-time"
                type="time"
                value={scheduledTime}
                onChange={(e) => setScheduledTime(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div>
            <label htmlFor="cls-notes" className="block text-xs font-medium text-slate-700 mb-1">
              Lesson Notes &amp; Revision Material (optional)
            </label>
            <textarea
              id="cls-notes"
              rows={3}
              value={lessonNotes}
              onChange={(e) => setLessonNotes(e.target.value)}
              placeholder="Key formulas, reading links, or summary notes for students..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[42px] px-5 py-2 rounded-lg bg-blue-700 text-white text-sm font-medium hover:bg-blue-800 disabled:opacity-60 inline-flex items-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              {submitting ? 'Creating...' : 'Create Class'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
