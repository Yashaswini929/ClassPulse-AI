import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  BookOpen,
  Download,
  ExternalLink,
  FileText,
  Link2,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type { ClassMaterialRecord, ClassroomClass } from '../../shared/types';
import { backendApi } from '../lib/apiClient';

interface StudyMaterialsPanelProps {
  mode: 'teacher' | 'student';
  classes: ClassroomClass[];
  selectedClassId?: string | null;
  materials: ClassMaterialRecord[];
  onRefreshWorkspace?: () => Promise<void>;
  onToast: (msg: string) => void;
}

const MAX_MATERIAL_BYTES = 25 * 1024 * 1024;
const ALLOWED_MATERIAL_EXTS = new Set([
  'pdf',
  'txt',
  'md',
  'csv',
  'doc',
  'docx',
  'ppt',
  'pptx',
  'png',
  'jpg',
  'jpeg',
  'webp',
]);

function formatBytes(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function StudyMaterialsPanel({
  mode,
  classes,
  selectedClassId,
  materials,
  onRefreshWorkspace,
  onToast,
}: StudyMaterialsPanelProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [targetClassId, setTargetClassId] = useState(selectedClassId || classes[0]?.id || '');
  const [kind, setKind] = useState<'file' | 'link'>('file');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [busyDeleteId, setBusyDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [subjectFilter, setSubjectFilter] = useState('all');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveClassId = classes.some((c) => c.id === targetClassId)
    ? targetClassId
    : selectedClassId && classes.some((c) => c.id === selectedClassId)
      ? selectedClassId
      : classes[0]?.id || '';

  const subjects = Array.from(new Set(materials.map((m) => m.subject)));
  const visibleMaterials = materials.filter((m) =>
    subjectFilter === 'all' ? true : m.subject === subjectFilter,
  );

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    setError(null);
    const chosen = e.target.files?.[0] ?? null;
    if (!chosen) {
      setFile(null);
      return;
    }
    const ext = chosen.name.split('.').pop()?.toLowerCase() ?? '';
    if (!ALLOWED_MATERIAL_EXTS.has(ext)) {
      setError(
        'Unsupported file type. Allowed: PDF, DOC, DOCX, PPT, PPTX, TXT, MD, CSV, PNG, JPG, WEBP.',
      );
      setFile(null);
      e.target.value = '';
      return;
    }
    if (chosen.size === 0) {
      setError('Selected file is empty.');
      setFile(null);
      e.target.value = '';
      return;
    }
    if (chosen.size > MAX_MATERIAL_BYTES) {
      setError('Study material exceeds 25 MB size limit.');
      setFile(null);
      e.target.value = '';
      return;
    }
    setFile(chosen);
    if (!title.trim()) {
      setTitle(chosen.name.replace(/\.[^.]+$/, ''));
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);

    if (!effectiveClassId) {
      setError('Please create a class before adding study materials.');
      return;
    }
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError('Please enter a material title.');
      return;
    }
    if (kind === 'file' && !file) {
      setError('Please select a document, PDF, slide deck, or image to upload.');
      return;
    }
    if (kind === 'link' && !/^https?:\/\//i.test(externalUrl.trim())) {
      setError('Please enter a valid http:// or https:// resource link.');
      return;
    }

    setBusy(true);
    try {
      const { material } = await backendApi.createClassMaterial(effectiveClassId, {
        title: cleanTitle,
        description: description.trim() || undefined,
        kind,
        externalUrl: kind === 'link' ? externalUrl.trim() : undefined,
        fileName: kind === 'file' && file ? file.name : undefined,
        mimeType: kind === 'file' && file ? file.type : undefined,
      });

      if (kind === 'file' && file) {
        await backendApi.uploadMaterialBlob(material.id, file);
      }

      setTitle('');
      setDescription('');
      setExternalUrl('');
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setShowAddForm(false);
      await onRefreshWorkspace?.();
      onToast(`Published study material "${cleanTitle}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload study material.');
    } finally {
      setBusy(false);
    }
  }

  async function handleDownloadMaterial(mat: ClassMaterialRecord) {
    try {
      const url = await backendApi.getProtectedMaterialDownloadUrl(mat.id);
      const a = document.createElement('a');
      a.href = url;
      a.download = mat.fileName || `${mat.title}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => {
        onRefreshWorkspace?.().catch(() => {});
      }, 600);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to download study material.');
    }
  }

  async function handleDelete(mat: ClassMaterialRecord) {
    setBusyDeleteId(mat.id);
    try {
      await backendApi.deleteClassMaterial(mat.id);
      await onRefreshWorkspace?.();
      onToast(`Removed study material "${mat.title}".`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Unable to remove study material.');
    } finally {
      setBusyDeleteId(null);
    }
  }

  return (
    <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
        <div>
          <h2 className="text-base sm:text-lg font-semibold text-slate-900 flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-blue-700" />
            Study Materials, Notes &amp; Handouts ({visibleMaterials.length})
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            {mode === 'teacher'
              ? 'Upload PDFs, slide decks, worksheets, or reference links for your enrolled students.'
              : 'View and download lecture handouts, notes, and revision materials shared by your teachers.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subjects.length > 1 && (
            <select
              value={subjectFilter}
              onChange={(e) => setSubjectFilter(e.target.value)}
              aria-label="Filter study materials by subject"
              className="min-h-[40px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="all">All Subjects</option>
              {subjects.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}

          {mode === 'teacher' && classes.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowAddForm((v) => !v);
                setError(null);
              }}
              className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 inline-flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              {showAddForm ? 'Close' : 'Add Material'}
            </button>
          )}
        </div>
      </div>

      {mode === 'teacher' && showAddForm && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3.5"
        >
          {error && (
            <div
              role="alert"
              className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Classroom</label>
              <select
                value={effectiveClassId}
                onChange={(e) => setTargetClassId(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-900"
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.subject} — {c.className}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Material Type</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setKind('file')}
                  className={`min-h-[42px] rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                    kind === 'file'
                      ? 'border-blue-700 bg-blue-50 text-blue-800'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Upload File
                </button>
                <button
                  type="button"
                  onClick={() => setKind('link')}
                  className={`min-h-[42px] rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 ${
                    kind === 'link'
                      ? 'border-blue-700 bg-blue-50 text-blue-800'
                      : 'border-slate-200 bg-white text-slate-600'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" />
                  Reference Link
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Chapter 4 Formula Sheet & Practice Notes"
                className="w-full min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Short Description (optional)
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Key topics or instructions..."
                className="w-full min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              />
            </div>
          </div>

          {kind === 'file' ? (
            <label className="min-h-[44px] rounded-lg border border-dashed border-slate-300 bg-white px-3.5 py-2 flex items-center justify-between gap-3 cursor-pointer hover:border-blue-400">
              <span className="text-xs text-slate-700 truncate">
                {file
                  ? `${file.name} (${formatBytes(file.size)})`
                  : 'Select PDF, DOC/DOCX, PPT/PPTX, TXT, CSV, or image (max 25 MB)'}
              </span>
              <span className="text-xs font-semibold text-blue-700 shrink-0">Choose File</span>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.doc,.docx,.ppt,.pptx,.txt,.md,.csv,.png,.jpg,.jpeg,.webp"
                onChange={handleFileChange}
                className="hidden"
              />
            </label>
          ) : (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Resource URL (https://...)
              </label>
              <input
                type="url"
                required
                value={externalUrl}
                onChange={(e) => setExternalUrl(e.target.value)}
                placeholder="https://example.edu/notes.pdf"
                className="w-full min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              />
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="min-h-[42px] px-5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              {busy ? 'Uploading Material...' : 'Publish Study Material'}
            </button>
          </div>
        </form>
      )}

      {visibleMaterials.length === 0 ? (
        <div className="py-8 text-center text-xs text-slate-500">
          {mode === 'teacher'
            ? 'No study files or reference links uploaded yet. Click Add Material to share notes or PDFs.'
            : 'No downloadable study materials published for your enrolled subjects yet.'}
        </div>
      ) : (
        <div className="divide-y divide-slate-200">
          {visibleMaterials.map((mat) => (
            <article
              key={mat.id}
              className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0 mt-0.5">
                  {mat.kind === 'link' ? (
                    <Link2 className="w-4 h-4" />
                  ) : (
                    <FileText className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-semibold text-blue-700">{mat.subject}</span>
                    <span aria-hidden="true">·</span>
                    <span>{mat.className}</span>
                    <span aria-hidden="true">·</span>
                    <span>{mat.teacherName}</span>
                    {mat.fileSizeBytes ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatBytes(mat.fileSizeBytes)}
                        </span>
                      </>
                    ) : null}
                  </div>
                  <h3 className="mt-0.5 text-sm font-semibold text-slate-900 truncate">
                    {mat.title}
                  </h3>
                  {mat.description && (
                    <p className="mt-0.5 text-xs text-slate-600 line-clamp-2">{mat.description}</p>
                  )}
                  <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                    {mat.fileName ? `${mat.fileName} · ` : ''}
                    {mat.downloadCount} download{mat.downloadCount === 1 ? '' : 's'}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {mat.kind === 'link' && mat.externalUrl ? (
                  <a
                    href={mat.externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open Resource
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleDownloadMaterial(mat)}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download
                  </button>
                )}

                {mode === 'teacher' && (
                  <button
                    type="button"
                    disabled={busyDeleteId === mat.id}
                    onClick={() => handleDelete(mat)}
                    aria-label={`Delete material ${mat.title}`}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 inline-flex items-center gap-1"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
