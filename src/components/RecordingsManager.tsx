import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Eye,
  Film,
  Lock,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import type { ClassRecordingRecord, ClassroomClass } from '../../shared/types';
import { normalizeClassRecordingStatus } from '../../shared/types';
import { backendApi } from '../lib/apiClient';
import {
  deleteRecordingRecord,
  updateRecordingStatus,
} from '../lib/firestoreService';
import { ProtectedRecordingThumbnail } from './ProtectedRecordingThumbnail';
import { failedUploadCache } from './VideoMeetingStudio';

interface RecordingsManagerProps {
  recordings: ClassRecordingRecord[];
  classes?: ClassroomClass[];
  onWatchRecording: (rec: ClassRecordingRecord) => void;
  onUpdateRecording?: (
    recordingId: string,
    classId: string,
    updates: {
      status: ClassRecordingRecord['status'];
      durationSec?: number;
      fileSizeBytes?: number;
      thumbnailPath?: string;
      failureReason?: string;
      accessScope?: 'enrolled_subject' | 'restricted_list';
      allowedStudentIds?: string[];
      retentionDays?: number;
    },
  ) => Promise<void>;
  onDeleteRecording?: (recordingId: string) => Promise<void>;
  onUploadedRecording?: () => Promise<void>;
  onToast: (msg: string) => void;
}

const MAX_VIDEO_UPLOAD_BYTES = 250 * 1024 * 1024;
const ALLOWED_VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogg']);

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s.toString().padStart(2, '0')}s`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function probeVideoFileMetadata(
  file: File,
): Promise<{ durationSec: number; thumbnailBlob: Blob | null }> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    let settled = false;
    const finish = (durationSec: number, thumbnailBlob: Blob | null) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(objectUrl);
      video.removeAttribute('src');
      video.load();
      resolve({ durationSec: Math.max(1, Math.round(durationSec || 1)), thumbnailBlob });
    };

    const timer = window.setTimeout(() => finish(1, null), 3500);

    video.onloadeddata = () => {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
      try {
        video.currentTime = Math.min(1, dur * 0.15);
      } catch {
        window.clearTimeout(timer);
        finish(dur, null);
      }
    };

    video.onseeked = () => {
      const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 480;
        canvas.height = 270;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          canvas.toBlob(
            (blob) => {
              window.clearTimeout(timer);
              finish(dur, blob);
            },
            'image/jpeg',
            0.78,
          );
          return;
        }
      } catch {
        // Ignore thumbnail generation error
      }
      window.clearTimeout(timer);
      finish(dur, null);
    };

    video.onerror = () => {
      window.clearTimeout(timer);
      finish(1, null);
    };

    video.src = objectUrl;
  });
}

export function RecordingsManager({
  recordings,
  classes = [],
  onWatchRecording,
  onUpdateRecording,
  onDeleteRecording,
  onUploadedRecording,
  onToast,
}: RecordingsManagerProps) {
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [uidInput, setUidInput] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Manual Video Recording Upload Form
  const [showUploadForm, setShowUploadForm] = useState(false);
  const [uploadClassId, setUploadClassId] = useState<string>(classes[0]?.id ?? '');
  const [uploadTopic, setUploadTopic] = useState('');
  const [uploadScope, setUploadScope] = useState<'enrolled_subject' | 'restricted_list'>(
    'enrolled_subject',
  );
  const [uploadRetention, setUploadRetention] = useState(90);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const effectiveUploadClassId =
    classes.some((c) => c.id === uploadClassId) ? uploadClassId : classes[0]?.id ?? '';

  const subjects = Array.from(new Set(recordings.map((r) => r.subject)));
  const visible = recordings.filter((r) =>
    subjectFilter === 'all' ? true : r.subject === subjectFilter,
  );

  async function applyUpdate(
    rec: ClassRecordingRecord,
    updates: {
      status: ClassRecordingRecord['status'];
      durationSec?: number;
      fileSizeBytes?: number;
      thumbnailPath?: string;
      failureReason?: string;
      accessScope?: 'enrolled_subject' | 'restricted_list';
      allowedStudentIds?: string[];
      retentionDays?: number;
    },
  ) {
    if (onUpdateRecording) {
      await onUpdateRecording(rec.id, rec.classId, updates);
    } else {
      await updateRecordingStatus(rec.id, rec.classId, updates);
    }
  }

  function handleSelectVideoFile(e: ChangeEvent<HTMLInputElement>) {
    setUploadError(null);
    const file = e.target.files?.[0] ?? null;
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const isVideoMime = file.type.startsWith('video/');
    if (!isVideoMime && !ALLOWED_VIDEO_EXTS.has(ext)) {
      setUploadError('Unsupported file format. Please choose an MP4, WebM, MOV, M4V, or OGG video.');
      setSelectedFile(null);
      e.target.value = '';
      return;
    }
    if (file.size === 0) {
      setUploadError('Selected video file is empty.');
      setSelectedFile(null);
      e.target.value = '';
      return;
    }
    if (file.size > MAX_VIDEO_UPLOAD_BYTES) {
      setUploadError('Video exceeds 250 MB upload limit. Please compress or trim the recording.');
      setSelectedFile(null);
      e.target.value = '';
      return;
    }
    setSelectedFile(file);
  }

  async function handleUploadRecordingSubmit(e: FormEvent) {
    e.preventDefault();
    if (uploading) return;
    setUploadError(null);

    const targetCls = classes.find((c) => c.id === effectiveUploadClassId);
    if (!targetCls) {
      setUploadError('Please create a class first before uploading a recording.');
      return;
    }
    if (!selectedFile) {
      setUploadError('Please choose a video file (.mp4, .webm, .mov, .ogg) to upload.');
      return;
    }

    const recordingId = `rec_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const topicTitle = uploadTopic.trim() || targetCls.topic || `${targetCls.subject} Recorded Lesson`;
    const recordedDate = new Date().toISOString().slice(0, 10);

    setUploading(true);
    let initialized = false;
    let durationSec = 1;
    let thumbnailBlob: Blob | null = null;

    try {
      const meta = await probeVideoFileMetadata(selectedFile);
      durationSec = meta.durationSec;
      thumbnailBlob = meta.thumbnailBlob;

      await backendApi.initRecording({
        recordingId,
        classId: targetCls.id,
        accessScope: uploadScope,
        retentionDays: uploadRetention,
        topic: topicTitle,
        recordedDate,
      });
      initialized = true;

      let thumbnailPath: string | undefined;
      if (thumbnailBlob && thumbnailBlob.size >= 32) {
        const thumbRes = await backendApi
          .uploadRecordingThumbnail(recordingId, thumbnailBlob)
          .catch(() => null);
        if (thumbRes?.ok) {
          thumbnailPath = thumbRes.thumbnailPath;
        }
      }

      const confirmed = await backendApi.uploadRecordingBlob(recordingId, selectedFile);

      await backendApi.updateRecording(recordingId, {
        status: 'AVAILABLE',
        durationSec,
        fileSizeBytes: confirmed.fileSizeBytes,
        ...(thumbnailPath ? { thumbnailPath } : {}),
      });

      setSelectedFile(null);
      setUploadTopic('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setShowUploadForm(false);
      await onUploadedRecording?.();
      onToast(`Uploaded & published recording "${topicTitle}" for ${targetCls.subject}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to upload recording video.';
      setUploadError(msg);
      if (initialized) {
        failedUploadCache.set(recordingId, {
          blob: selectedFile,
          thumbnailBlob,
          durationSec,
          classId: targetCls.id,
        });
        await backendApi
          .updateRecording(recordingId, {
            status: 'FAILED',
            failureReason: msg,
          })
          .catch(() => {});
        await onUploadedRecording?.();
      }
    } finally {
      setUploading(false);
    }
  }

  async function handleScopeChange(
    rec: ClassRecordingRecord,
    accessScope: 'enrolled_subject' | 'restricted_list',
  ) {
    setBusyId(rec.id);
    try {
      await applyUpdate(rec, {
        status: normalizeClassRecordingStatus(rec.status),
        accessScope,
      });
      onToast(
        accessScope === 'enrolled_subject'
          ? `Shared with enrolled ${rec.subject} students.`
          : 'Switched to restricted authorized list.',
      );
    } finally {
      setBusyId(null);
    }
  }

  async function handleRetentionChange(rec: ClassRecordingRecord, retentionDays: number) {
    setBusyId(rec.id);
    try {
      await applyUpdate(rec, {
        status: normalizeClassRecordingStatus(rec.status),
        retentionDays,
      });
      onToast(`Retention policy updated to ${retentionDays} days.`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveAllowedStudents(rec: ClassRecordingRecord) {
    const cleanIds = uidInput
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^[a-zA-Z0-9_-]{1,128}$/.test(s));
    setBusyId(rec.id);
    try {
      await applyUpdate(rec, {
        status: normalizeClassRecordingStatus(rec.status),
        accessScope: 'restricted_list',
        allowedStudentIds: cleanIds,
      });
      setEditingId(null);
      onToast(`Updated restricted viewer list (${cleanIds.length} student IDs).`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleRetryUpload(rec: ClassRecordingRecord) {
    const cached = failedUploadCache.get(rec.id);
    if (!cached) {
      onToast('Original video buffer is no longer in this browser session. Upload a video file or re-record.');
      return;
    }
    setBusyId(rec.id);
    try {
      await applyUpdate(rec, { status: 'PROCESSING', durationSec: cached.durationSec });

      let thumbnailPath: string | undefined;
      if (cached.thumbnailBlob && cached.thumbnailBlob.size >= 32) {
        const thumbRes = await backendApi
          .uploadRecordingThumbnail(rec.id, cached.thumbnailBlob)
          .catch(() => null);
        if (thumbRes?.ok) {
          thumbnailPath = thumbRes.thumbnailPath;
        }
      }

      const confirmed = await backendApi.uploadRecordingBlob(rec.id, cached.blob);
      failedUploadCache.delete(rec.id);
      await applyUpdate(rec, {
        status: 'AVAILABLE',
        durationSec: cached.durationSec,
        fileSizeBytes: confirmed.fileSizeBytes,
        ...(thumbnailPath ? { thumbnailPath } : {}),
      });
      onToast(`Recording for "${rec.topic}" uploaded and published.`);
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Retry upload failed.';
      await applyUpdate(rec, {
        status: 'FAILED',
        failureReason: reason,
      }).catch(() => {});
      onToast(reason);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDelete(rec: ClassRecordingRecord) {
    setBusyId(rec.id);
    try {
      failedUploadCache.delete(rec.id);
      if (onDeleteRecording) {
        await onDeleteRecording(rec.id);
      } else {
        await backendApi.deleteRecordingMedia(rec.id).catch(() => {});
        await deleteRecordingRecord(rec.id);
      }
      onToast(`Deleted recording for "${rec.topic}".`);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Recorded Class Library &amp; Access Controls
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Record live online classes or upload video lectures (.mp4, .webm, .mov). Recordings are linked to their classroom and protected for enrolled students.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {classes.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setShowUploadForm((v) => !v);
                setUploadError(null);
              }}
              className="min-h-[42px] px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 inline-flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              {showUploadForm ? 'Hide Upload Form' : 'Upload Recording'}
            </button>
          )}

          <select
            value={subjectFilter}
            onChange={(e) => setSubjectFilter(e.target.value)}
            aria-label="Filter recordings by subject"
            className="min-h-[42px] rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700"
          >
            <option value="all">All Subjects ({recordings.length})</option>
            {subjects.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Upload Video Recording Form */}
      {showUploadForm && classes.length > 0 && (
        <form
          onSubmit={handleUploadRecordingSubmit}
          className="rounded-xl bg-slate-50 border border-slate-200 p-4 sm:p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-blue-700" />
                Upload Class Recording Video
              </h3>
              <p className="text-xs text-slate-500">
                Upload pre-recorded lectures or offline screen captures directly to your classroom library.
              </p>
            </div>
          </div>

          {uploadError && (
            <div
              role="alert"
              className="rounded-lg bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800 flex items-center gap-2"
            >
              <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Target Classroom
              </label>
              <select
                value={effectiveUploadClassId}
                onChange={(e) => setUploadClassId(e.target.value)}
                className="w-full min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-900"
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.subject} — {c.className} ({c.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Recording Topic / Title
              </label>
              <input
                type="text"
                value={uploadTopic}
                onChange={(e) => setUploadTopic(e.target.value)}
                placeholder={
                  classes.find((c) => c.id === effectiveUploadClassId)?.topic ||
                  'e.g., Wave Optics Lecture Replay'
                }
                className="w-full min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Student Access Permission
              </label>
              <select
                value={uploadScope}
                onChange={(e) =>
                  setUploadScope(e.target.value as 'enrolled_subject' | 'restricted_list')
                }
                className="w-full min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              >
                <option value="enrolled_subject">Enrolled Subject / Class Students</option>
                <option value="restricted_list">Restricted Student List Only</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Retention Period
              </label>
              <select
                value={uploadRetention}
                onChange={(e) => setUploadRetention(Number(e.target.value))}
                className="w-full min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900"
              >
                <option value={30}>30 days</option>
                <option value={90}>90 days</option>
                <option value={180}>180 days</option>
                <option value={365}>365 days</option>
              </select>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <label className="flex-1 min-h-[44px] rounded-lg border border-dashed border-slate-300 bg-white px-3.5 py-2 flex items-center justify-between gap-3 cursor-pointer hover:border-blue-400">
              <span className="text-xs text-slate-700 truncate">
                {selectedFile
                  ? `${selectedFile.name} (${formatBytes(selectedFile.size)})`
                  : 'Choose video file (.mp4, .webm, .mov, .ogg — max 250 MB)'}
              </span>
              <span className="text-xs font-semibold text-blue-700 shrink-0">Browse</span>
              <input
                ref={fileInputRef}
                type="file"
                accept="video/mp4,video/webm,video/quicktime,video/ogg,.mp4,.webm,.mov,.m4v,.ogg"
                onChange={handleSelectVideoFile}
                className="hidden"
              />
            </label>

            <button
              type="submit"
              disabled={uploading || !selectedFile}
              className="min-h-[44px] px-5 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              {uploading ? 'Uploading Video...' : 'Publish Recording'}
            </button>
          </div>
        </form>
      )}

      {visible.length === 0 ? (
        <div className="py-12 text-center">
          <Film className="w-8 h-8 text-slate-400 mx-auto" />
          <h3 className="mt-3 text-base font-semibold text-slate-900">No class recordings yet</h3>
          <p className="mt-1 text-xs text-slate-500 max-w-md mx-auto">
            Start an online class and click Start Recording in the Video Meeting Studio, or click Upload Recording above to publish a recorded lecture video.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-slate-200">
          {visible.map((rec) => {
            const status = normalizeClassRecordingStatus(rec.status);
            const isBusy = busyId === rec.id;
            const isEditingList = editingId === rec.id;
            const canRetry = status === 'FAILED' && failedUploadCache.has(rec.id);
            const mediaMissing = status === 'AVAILABLE' && rec.mediaAvailable === false;

            return (
              <article key={rec.id} className="py-5 space-y-3">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-start gap-3.5 min-w-0 flex-1">
                    <ProtectedRecordingThumbnail
                      recording={rec}
                      className="hidden sm:flex w-32 h-20 rounded-lg border border-slate-200 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span
                          className={`font-semibold ${
                            mediaMissing
                              ? 'text-red-700'
                              : status === 'AVAILABLE'
                                ? 'text-emerald-700'
                                : status === 'FAILED'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                          }`}
                        >
                          {mediaMissing
                            ? 'Video file missing'
                            : status === 'AVAILABLE'
                              ? 'Available for students'
                              : status === 'PROCESSING'
                                ? 'Processing upload'
                                : status === 'RECORDING'
                                  ? 'Recording active'
                                  : 'Upload failed'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-700">{rec.subject}</span>
                        <span aria-hidden="true">·</span>
                        <span>{rec.recordedDate}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDuration(rec.durationSec)} · {formatBytes(rec.fileSizeBytes)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-slate-600 tabular-nums">
                          <Eye className="w-3 h-3" />
                          {rec.viewCount ?? 0} view{(rec.viewCount ?? 0) === 1 ? '' : 's'}
                        </span>
                      </div>

                      <h3 className="mt-1 text-base font-semibold text-slate-900 truncate">
                        {rec.topic}
                      </h3>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {rec.className} · Instructor: {rec.teacherName}
                      </div>
                      {(status === 'FAILED' || mediaMissing) && (
                        <div className="mt-1.5 text-xs text-red-700 inline-flex items-center gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {mediaMissing
                              ? 'Media file is unavailable on server storage. Delete this entry and re-upload.'
                              : rec.failureReason || 'Recording upload failed.'}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {status === 'AVAILABLE' && !mediaMissing && (
                      <button
                        type="button"
                        onClick={() => onWatchRecording(rec)}
                        className="min-h-[42px] px-3.5 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 inline-flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Preview Recording
                      </button>
                    )}

                    {canRetry && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleRetryUpload(rec)}
                        className="min-h-[42px] px-3.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 disabled:opacity-60 inline-flex items-center gap-1.5"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Retry Upload
                      </button>
                    )}

                    <select
                      value={rec.accessScope}
                      disabled={isBusy}
                      onChange={(e) =>
                        handleScopeChange(
                          rec,
                          e.target.value as 'enrolled_subject' | 'restricted_list',
                        )
                      }
                      aria-label="Recording access scope"
                      className="min-h-[42px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                    >
                      <option value="enrolled_subject">Enrolled Subject Students</option>
                      <option value="restricted_list">Restricted List Only</option>
                    </select>

                    <select
                      value={rec.retentionDays}
                      disabled={isBusy}
                      onChange={(e) => handleRetentionChange(rec, Number(e.target.value))}
                      aria-label="Recording retention days"
                      className="min-h-[42px] rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-700"
                    >
                      <option value={30}>30d retention</option>
                      <option value={90}>90d retention</option>
                      <option value={180}>180d retention</option>
                      <option value={365}>365d retention</option>
                    </select>

                    {rec.accessScope === 'restricted_list' && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(isEditingList ? null : rec.id);
                          setUidInput(rec.allowedStudentIds.join(', '));
                        }}
                        className="min-h-[42px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
                      >
                        <Users className="w-3.5 h-3.5" />
                        Allowed ({rec.allowedStudentIds.length})
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleDelete(rec)}
                      aria-label={`Delete recording ${rec.topic}`}
                      className="min-h-[42px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  </div>
                </div>

                {isEditingList && (
                  <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 space-y-2.5">
                    <div className="text-xs font-medium text-slate-800 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5 text-blue-700" />
                      Authorized Student IDs (comma-separated)
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={uidInput}
                        onChange={(e) => setUidInput(e.target.value)}
                        placeholder="Paste student IDs separated by commas (e.g., STU101)..."
                        className="flex-1 min-h-[42px] rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-mono text-slate-900"
                      />
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => handleSaveAllowedStudents(rec)}
                        className="min-h-[42px] px-4 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                      >
                        Save Access List
                      </button>
                    </div>
                  </div>
                )}

                <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  Consent confirmed ·{' '}
                  {rec.accessScope === 'enrolled_subject'
                    ? `Accessible to students enrolled in ${rec.subject} (${rec.className})`
                    : `Restricted to ${rec.allowedStudentIds.length} authorized student(s)`}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
