import { useEffect, useRef, useState } from 'react';
import {
  FastForward,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Rewind,
  RotateCcw,
  ShieldCheck,
  WifiOff,
  X,
} from 'lucide-react';
import type { ClassRecordingRecord, LearningProgressRecord } from '../../shared/types';
import { backendApi } from '../lib/apiClient';
import { saveVideoResumePosition } from '../lib/firestoreService';

interface RecordingPlayerModalProps {
  recording: ClassRecordingRecord;
  studentUid: string;
  initialProgress?: LearningProgressRecord;
  onSaveProgress?: (input: {
    recording: ClassRecordingRecord;
    lastPositionSec: number;
    durationSec: number;
    completed: boolean;
  }) => Promise<void>;
  onClose: () => void;
}

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem.toString().padStart(2, '0')}`;
}

export function RecordingPlayerModal({
  recording,
  studentUid,
  initialProgress,
  onSaveProgress,
  onClose,
}: RecordingPlayerModalProps) {
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lastSavedRef = useRef<number>(0);

  const [streamUrl, setStreamUrl] = useState<string>('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [retryCount, setRetryCount] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [currentTime, setCurrentTime] = useState(initialProgress?.lastPositionSec ?? 0);
  const [duration, setDuration] = useState(recording.durationSec || 0);
  const resumeAppliedRef = useRef(false);

  useEffect(() => {
    const onOffline = () => setIsOffline(true);
    const onOnline = () => {
      setIsOffline(false);
      setLoadError(null);
      setRetryCount((n) => n + 1);
    };
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    window.addEventListener('offline', onOffline);
    window.addEventListener('online', onOnline);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('fullscreenchange', onFsChange);
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoadError(null);
    if (recording.mediaAvailable === false) {
      setLoadError(
        'Recording video file is missing or unavailable on server storage. Please ask your teacher to re-upload this class recording.',
      );
      return;
    }
    if (!navigator.onLine) {
      setLoadError('Internet connection problem detected. Check your network and retry playback.');
      return;
    }
    backendApi
      .getProtectedStreamUrl(recording.id)
      .then((url) => {
        if (active) setStreamUrl(url);
      })
      .catch((err) => {
        if (active) {
          setLoadError(
            !navigator.onLine
              ? 'Internet connection problem detected. Check your network and retry.'
              : err instanceof Error
                ? err.message
                : 'Unable to authorize playback stream.',
          );
        }
      });
    return () => {
      active = false;
    };
  }, [recording.id, recording.mediaAvailable, retryCount]);

  function persistProgress(pos: number, dur: number, completed = false) {
    if (onSaveProgress) {
      onSaveProgress({
        recording,
        lastPositionSec: pos,
        durationSec: dur,
        completed,
      }).catch(() => {});
      return;
    }
    saveVideoResumePosition({
      studentId: studentUid,
      recording,
      lastPositionSec: pos,
      durationSec: dur,
      completed,
    }).catch(() => {});
  }

  function handleLoadedMetadata() {
    const v = videoRef.current;
    if (!v) return;
    if (Number.isFinite(v.duration) && v.duration > 0) {
      setDuration(v.duration);
    }
    if (
      !resumeAppliedRef.current &&
      initialProgress?.lastPositionSec &&
      initialProgress.lastPositionSec > 1
    ) {
      resumeAppliedRef.current = true;
      const target = Math.min(
        initialProgress.lastPositionSec,
        Number.isFinite(v.duration) && v.duration > 2
          ? v.duration - 1
          : initialProgress.lastPositionSec,
      );
      v.currentTime = target;
      setCurrentTime(target);
    }
  }

  function handleTimeUpdate() {
    const v = videoRef.current;
    if (!v) return;
    setCurrentTime(v.currentTime);
    if (Math.abs(v.currentTime - lastSavedRef.current) >= 5) {
      lastSavedRef.current = v.currentTime;
      persistProgress(v.currentTime, v.duration || duration, false);
    }
  }

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
      setIsPlaying(true);
    } else {
      v.pause();
      setIsPlaying(false);
      persistProgress(v.currentTime, v.duration || duration, false);
    }
  }

  function seekBy(deltaSec: number) {
    const v = videoRef.current;
    if (!v) return;
    const maxD = Number.isFinite(v.duration) ? v.duration : duration;
    const next = Math.max(0, Math.min(maxD || 99999, v.currentTime + deltaSec));
    v.currentTime = next;
    setCurrentTime(next);
  }

  function changeSpeed(rate: number) {
    const v = videoRef.current;
    setPlaybackRate(rate);
    if (v) v.playbackRate = rate;
  }

  async function toggleFullscreen() {
    const container = playerContainerRef.current;
    const v = videoRef.current;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (container?.requestFullscreen) {
        await container.requestFullscreen();
      } else if (v?.requestFullscreen) {
        await v.requestFullscreen();
      }
    } catch {
      // Fullscreen denied or unsupported
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="recording-player-title"
    >
      <div
        ref={playerContainerRef}
        className={`w-full rounded-2xl bg-white border border-slate-200 shadow-xl overflow-hidden flex flex-col ${
          isFullscreen ? 'max-w-none h-full rounded-none' : 'max-w-3xl'
        }`}
      >
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                <ShieldCheck className="w-3.5 h-3.5" />
                Protected Replay
              </span>
              <span aria-hidden="true">·</span>
              <span>{recording.subject}</span>
              <span aria-hidden="true">·</span>
              <span>{recording.teacherName}</span>
              <span aria-hidden="true">·</span>
              <span>{recording.recordedDate}</span>
            </div>
            <h2
              id="recording-player-title"
              className="mt-1 text-lg font-semibold text-slate-900 truncate"
            >
              {recording.topic}
            </h2>
          </div>

          <button
            type="button"
            onClick={() => {
              if (document.fullscreenElement) {
                document.exitFullscreen().catch(() => {});
              }
              const v = videoRef.current;
              if (v) persistProgress(v.currentTime, v.duration || duration, false);
              onClose();
            }}
            aria-label="Close video player"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div
          className={`bg-slate-950 flex items-center justify-center ${
            isFullscreen ? 'flex-1 min-h-0' : 'aspect-video'
          }`}
        >
          {loadError || isOffline ? (
            <div className="p-6 text-center space-y-3 max-w-md">
              <WifiOff className="w-8 h-8 text-amber-400 mx-auto" />
              <div className="text-sm font-medium text-red-200">
                {isOffline
                  ? 'Internet connection problem: you appear to be offline.'
                  : loadError}
              </div>
              <button
                type="button"
                onClick={() => setRetryCount((n) => n + 1)}
                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-white text-slate-900 text-xs font-semibold hover:bg-slate-100 inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Retry Playback
              </button>
            </div>
          ) : streamUrl ? (
            <video
              key={`${recording.id}_${retryCount}`}
              ref={videoRef}
              src={streamUrl}
              onLoadedMetadata={handleLoadedMetadata}
              onTimeUpdate={handleTimeUpdate}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => {
                setIsPlaying(false);
                persistProgress(duration, duration, true);
              }}
              onError={() => {
                const code = videoRef.current?.error?.code;
                if (!navigator.onLine) {
                  setLoadError('Internet connection problem while streaming the recording.');
                } else if (code === 2) {
                  setLoadError('Network interruption while loading the video stream. Tap Retry Playback.');
                } else if (code === 3 || code === 4) {
                  setLoadError(
                    'Video format unsupported or recording file could not be loaded. Ask your teacher to upload MP4/WebM.',
                  );
                } else {
                  setLoadError(
                    'Unable to load the video stream. You may not be authorized or the media file is unavailable.',
                  );
                }
              }}
              playsInline
              preload="metadata"
              className="w-full h-full object-contain"
            />
          ) : (
            <div className="text-xs text-slate-300">Verifying recording access...</div>
          )}
        </div>

        {/* Custom Playback Controls */}
        <div className="px-6 py-4 bg-white border-t border-slate-200 space-y-3">
          <div className="flex items-center gap-3">
            <span className="font-mono text-xs text-slate-600 tabular-nums w-11">
              {formatDuration(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(1, duration)}
              value={Math.min(currentTime, Math.max(1, duration))}
              onChange={(e) => {
                const val = Number(e.target.value);
                if (videoRef.current) videoRef.current.currentTime = val;
                setCurrentTime(val);
              }}
              aria-label="Seek recording timeline"
              className="flex-1 accent-blue-700 cursor-pointer"
            />
            <span className="font-mono text-xs text-slate-600 tabular-nums w-11 text-right">
              {formatDuration(duration)}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => seekBy(-10)}
                className="min-h-[44px] px-3.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
              >
                <Rewind className="w-3.5 h-3.5" />
                -10s
              </button>
              <button
                type="button"
                onClick={togglePlay}
                className="min-h-[44px] px-4 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-semibold hover:bg-blue-800 inline-flex items-center gap-1.5"
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {isPlaying ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                onClick={() => seekBy(10)}
                className="min-h-[44px] px-3.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
              >
                +10s
                <FastForward className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-slate-500 mr-1">Speed:</span>
                {SPEEDS.map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => changeSpeed(rate)}
                    className={`min-h-[40px] px-2.5 py-1 rounded-md text-xs font-mono font-medium transition-colors ${
                      playbackRate === rate
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {rate}x
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Exit full screen' : 'Full screen'}
                className="min-h-[40px] px-3 py-1 rounded-md border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5"
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    Exit Fullscreen
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    Fullscreen
                  </>
                )}
              </button>
            </div>
          </div>

          {initialProgress?.lastPositionSec ? (
            <div className="text-[11px] text-slate-500">
              Resumed from saved position ({formatDuration(initialProgress.lastPositionSec)}). Watching recordings does not lock live class attendance.
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
