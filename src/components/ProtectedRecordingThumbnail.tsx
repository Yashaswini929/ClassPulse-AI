import { useEffect, useState } from 'react';
import { Film } from 'lucide-react';
import type { ClassRecordingRecord } from '../../shared/types';
import { backendApi } from '../lib/apiClient';

interface ProtectedRecordingThumbnailProps {
  recording: ClassRecordingRecord;
  className?: string;
}

export function ProtectedRecordingThumbnail({
  recording,
  className = '',
}: ProtectedRecordingThumbnailProps) {
  const [thumbUrl, setThumbUrl] = useState<string>('');
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setFailed(false);
    if (!recording.thumbnailPath) {
      setThumbUrl('');
      return;
    }
    backendApi
      .getProtectedThumbnailUrl(recording.id)
      .then((url) => {
        if (active) setThumbUrl(url);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [recording.id, recording.thumbnailPath]);

  if (thumbUrl && !failed) {
    return (
      <img
        src={thumbUrl}
        alt={`${recording.subject} — ${recording.topic} recording thumbnail`}
        onError={() => setFailed(true)}
        className={`object-cover bg-slate-900 ${className}`}
      />
    );
  }

  return (
    <div
      className={`bg-slate-900 text-slate-200 flex flex-col justify-between p-3 select-none ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] font-semibold uppercase tracking-wide text-sky-300 truncate">
          {recording.subject}
        </span>
        <Film className="w-3.5 h-3.5 text-slate-400 shrink-0" />
      </div>
      <div className="min-w-0">
        <div className="text-xs font-semibold text-white line-clamp-2 leading-snug">
          {recording.topic}
        </div>
        <div className="mt-0.5 text-[10px] text-slate-400 truncate">
          {recording.teacherName}
        </div>
      </div>
    </div>
  );
}
