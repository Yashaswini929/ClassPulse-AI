import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  Camera,
  Circle,
  Eraser,
  MonitorUp,
  Pencil,
  RotateCcw,
  ShieldAlert,
  Square,
  Users,
  VideoOff,
} from 'lucide-react';
import type { ClassroomClass, RecordingStatus } from '../../shared/types';
import { normalizeRecordingStatus } from '../../shared/types';
import { backendApi } from '../lib/apiClient';
import {
  createRecordingRecord,
  updateRecordingStatus,
} from '../lib/firestoreService';
import { makeSafeId } from '../lib/validation';

export interface CachedFailedUpload {
  blob: Blob;
  thumbnailBlob: Blob | null;
  durationSec: number;
  classId: string;
}

export const failedUploadCache = new Map<string, CachedFailedUpload>();

export interface VideoMeetingStudioHandle {
  stopAndFinalizeIfRecording: () => Promise<void>;
  isRecording: () => boolean;
}

interface Participant {
  uid: string;
  role: 'teacher' | 'student';
  displayName: string;
}

interface RecordingUpdatePayload {
  status: RecordingStatus;
  durationSec?: number;
  fileSizeBytes?: number;
  thumbnailPath?: string;
  failureReason?: string;
}

interface VideoMeetingStudioProps {
  cls: ClassroomClass;
  currentUid: string;
  displayName: string;
  role: 'teacher' | 'student';
  onStatusToast: (msg: string) => void;
  onInitRecording?: (input: {
    recordingId: string;
    classDoc: ClassroomClass;
    accessScope: 'enrolled_subject' | 'restricted_list';
    retentionDays: number;
  }) => Promise<void>;
  onUpdateRecording?: (
    recordingId: string,
    classId: string,
    updates: RecordingUpdatePayload,
  ) => Promise<void>;
}

function formatTimer(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m.toString().padStart(2, '0')}:${rem.toString().padStart(2, '0')}`;
}

function pickSupportedWebmMimeType(stream: MediaStream): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const hasAudio = stream.getAudioTracks().length > 0;
  const candidates = hasAudio
    ? [
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8',
        'video/webm',
      ]
    : ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type));
}

export const VideoMeetingStudio = forwardRef<VideoMeetingStudioHandle, VideoMeetingStudioProps>(
  function VideoMeetingStudio(
    {
      cls,
      currentUid,
      displayName,
      role,
      onStatusToast,
      onInitRecording,
      onUpdateRecording,
    },
    ref,
  ) {
    const localVideoRef = useRef<HTMLVideoElement | null>(null);
    const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const wsRef = useRef<WebSocket | null>(null);
    const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
    const localStreamRef = useRef<MediaStream | null>(null);
    const recorderRef = useRef<MediaRecorder | null>(null);
    const recordedChunksRef = useRef<BlobPart[]>([]);
    const recordingStartRef = useRef<number>(0);
    const activeRecordingIdRef = useRef<string | null>(null);
    const stopPromiseResolverRef = useRef<(() => void) | null>(null);
    const autoStartedClassIdsRef = useRef<Set<string>>(new Set());

    const [participants, setParticipants] = useState<Participant[]>([]);
    const [sourceMode, setSourceMode] = useState<'none' | 'camera' | 'screen' | 'board'>('none');
    const [remoteStreamActive, setRemoteStreamActive] = useState(false);
    const [recordingActive, setRecordingActive] = useState(false);
    const [recordingBusy, setRecordingBusy] = useState(false);
    const [recordingElapsedSec, setRecordingElapsedSec] = useState(0);
    const [showConsentModal, setShowConsentModal] = useState(false);
    const [consentChecked, setConsentChecked] = useState(false);
    const [autoRecordOnLive, setAutoRecordOnLive] = useState(false);
    const [accessScope, setAccessScope] = useState<'enrolled_subject' | 'restricted_list'>(
      'enrolled_subject',
    );
    const [retentionDays, setRetentionDays] = useState(90);
    const [remoteRecordingNotice, setRemoteRecordingNotice] = useState(false);
    const [mediaError, setMediaError] = useState<string | null>(null);
    const [lastFailedRecordingId, setLastFailedRecordingId] = useState<string | null>(null);
    const [isDrawing, setIsDrawing] = useState(false);

    const normalizedClsRecStatus = normalizeRecordingStatus(cls.recordingStatus);

    const supportsRecording =
      typeof MediaRecorder !== 'undefined' &&
      (MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus') ||
        MediaRecorder.isTypeSupported('video/webm;codecs=vp8') ||
        MediaRecorder.isTypeSupported('video/webm'));

    const paintBoardHeader = useCallback(
      (ctx: CanvasRenderingContext2D, width: number, height: number, clearAll: boolean) => {
        if (clearAll) {
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(0, 0, width, height);
        } else {
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(0, 0, width, 102);
        }
        ctx.fillStyle = '#E2E8F0';
        ctx.font = '600 22px sans-serif';
        ctx.fillText(`${cls.subject} — ${cls.className}`, 32, 46);
        ctx.fillStyle = '#94A3B8';
        ctx.font = '400 16px sans-serif';
        ctx.fillText(`Topic: ${cls.topic}`, 32, 78);
        ctx.fillStyle = '#64748B';
        ctx.font = '500 13px monospace';
        ctx.fillText(new Date().toLocaleTimeString(), width - 135, 44);
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(32, 100);
        ctx.lineTo(width - 32, 100);
        ctx.stroke();
      },
      [cls.subject, cls.className, cls.topic],
    );

    // Draw whiteboard frame + keep 1fps lightweight pulse when board mode is active
    useEffect(() => {
      if (sourceMode !== 'board') return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      paintBoardHeader(ctx, canvas.width, canvas.height, true);
      const id = window.setInterval(() => {
        paintBoardHeader(ctx, canvas.width, canvas.height, false);
      }, 1000);
      return () => window.clearInterval(id);
    }, [sourceMode, paintBoardHeader]);

    // Recording elapsed timer
    useEffect(() => {
      if (!recordingActive) {
        setRecordingElapsedSec(0);
        return;
      }
      const id = window.setInterval(() => {
        setRecordingElapsedSec(Math.max(1, Math.round((Date.now() - recordingStartRef.current) / 1000)));
      }, 1000);
      return () => window.clearInterval(id);
    }, [recordingActive]);

    // WebRTC & Signaling WebSocket Lifecycle
    useEffect(() => {
      if (cls.mode !== 'online') return;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const instParam = cls.institutionId
        ? `&institutionId=${encodeURIComponent(cls.institutionId)}`
        : '';
      const wsUrl = `${proto}//${window.location.host}/ws?classId=${encodeURIComponent(cls.id)}${instParam}&uid=${encodeURIComponent(currentUid)}&role=${role}&name=${encodeURIComponent(displayName)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      function createPeerConnection(targetUid: string): RTCPeerConnection {
        const existing = peersRef.current.get(targetUid);
        if (existing) return existing;

        const pc = new RTCPeerConnection({
          iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
        });

        if (localStreamRef.current) {
          localStreamRef.current.getTracks().forEach((track) => {
            pc.addTrack(track, localStreamRef.current!);
          });
        }

        pc.onicecandidate = (event) => {
          if (event.candidate && ws.readyState === WebSocket.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'signal:ice',
                targetUid,
                candidate: event.candidate,
              }),
            );
          }
        };

        pc.ontrack = (event) => {
          const [stream] = event.streams;
          if (stream && remoteVideoRef.current) {
            remoteVideoRef.current.srcObject = stream;
            setRemoteStreamActive(true);
          }
        };

        peersRef.current.set(targetUid, pc);
        return pc;
      }

      ws.onmessage = async (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            type: string;
            participants?: Participant[];
            fromUid?: string;
            sdp?: RTCSessionDescriptionInit;
            candidate?: RTCIceCandidateInit;
            recordingActive?: boolean;
          };

          if (msg.type === 'room:participants' && msg.participants) {
            setParticipants(msg.participants);
            if (role === 'teacher' && localStreamRef.current) {
              for (const p of msg.participants) {
                if (p.uid !== currentUid && !peersRef.current.has(p.uid)) {
                  const pc = createPeerConnection(p.uid);
                  const offer = await pc.createOffer();
                  await pc.setLocalDescription(offer);
                  ws.send(
                    JSON.stringify({
                      type: 'signal:offer',
                      targetUid: p.uid,
                      sdp: offer,
                    }),
                  );
                }
              }
            }
          } else if (msg.type === 'signal:offer' && msg.fromUid && msg.sdp) {
            const pc = createPeerConnection(msg.fromUid);
            await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            ws.send(
              JSON.stringify({
                type: 'signal:answer',
                targetUid: msg.fromUid,
                sdp: answer,
              }),
            );
          } else if (msg.type === 'signal:answer' && msg.fromUid && msg.sdp) {
            const pc = peersRef.current.get(msg.fromUid);
            if (pc) {
              await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp));
            }
          } else if (msg.type === 'signal:ice' && msg.fromUid && msg.candidate) {
            const pc = peersRef.current.get(msg.fromUid);
            if (pc) {
              await pc.addIceCandidate(new RTCIceCandidate(msg.candidate));
            }
          } else if (msg.type === 'recording:notice') {
            setRemoteRecordingNotice(Boolean(msg.recordingActive));
          }
        } catch {
          // Ignore transient signaling errors
        }
      };

      const currentPeers = peersRef.current;
      return () => {
        ws.close();
        for (const pc of currentPeers.values()) {
          pc.close();
        }
        currentPeers.clear();
      };
    }, [cls.id, cls.institutionId, cls.mode, currentUid, displayName, role]);

    // Cleanup local stream on unmount
    useEffect(() => {
      return () => {
        if (localStreamRef.current) {
          localStreamRef.current.getTracks().forEach((t) => t.stop());
        }
      };
    }, []);

    const broadcastStreamToPeers = useCallback(
      async (stream: MediaStream) => {
        localStreamRef.current = stream;
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }
        const ws = wsRef.current;
        if (!ws || ws.readyState !== WebSocket.OPEN) return;

        for (const p of participants) {
          if (p.uid === currentUid) continue;
          let pc = peersRef.current.get(p.uid);
          if (!pc) {
            pc = new RTCPeerConnection({
              iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
            });
            pc.onicecandidate = (ev) => {
              if (ev.candidate && ws.readyState === WebSocket.OPEN) {
                ws.send(
                  JSON.stringify({ type: 'signal:ice', targetUid: p.uid, candidate: ev.candidate }),
                );
              }
            };
            peersRef.current.set(p.uid, pc);
          }
          stream.getTracks().forEach((track) => pc!.addTrack(track, stream));
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          ws.send(JSON.stringify({ type: 'signal:offer', targetUid: p.uid, sdp: offer }));
        }
      },
      [currentUid, participants],
    );

    function stopLocalMedia() {
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = null;
      }
      setSourceMode('none');
    }

    async function startCameraStream() {
      setMediaError(null);
      try {
        stopLocalMedia();
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        setSourceMode('camera');
        await broadcastStreamToPeers(stream);
      } catch {
        setMediaError(
          'Camera or microphone was unavailable. You can share your screen or launch the Interactive Lesson Board instead.',
        );
      }
    }

    async function startScreenShare() {
      setMediaError(null);
      try {
        stopLocalMedia();
        const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        setSourceMode('screen');
        await broadcastStreamToPeers(stream);
      } catch {
        setMediaError('Screen sharing was cancelled or is not supported in this frame.');
      }
    }

    const startInteractiveBoard = useCallback(async (): Promise<MediaStream | null> => {
      setMediaError(null);
      stopLocalMedia();
      setSourceMode('board');
      return new Promise((resolve) => {
        window.setTimeout(async () => {
          const canvas = canvasRef.current;
          if (!canvas) {
            resolve(null);
            return;
          }
          const ctx = canvas.getContext('2d');
          if (ctx) {
            paintBoardHeader(ctx, canvas.width, canvas.height, true);
          }
          const stream = canvas.captureStream(30);
          await broadcastStreamToPeers(stream);
          resolve(stream);
        }, 80);
      });
    }, [broadcastStreamToPeers, paintBoardHeader]);

    function handleCanvasDraw(e: React.PointerEvent<HTMLCanvasElement>) {
      if (!isDrawing || sourceMode !== 'board') return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const rect = canvas.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / rect.width) * canvas.width;
      const y = ((e.clientY - rect.top) / rect.height) * canvas.height;
      ctx.fillStyle = '#38BDF8';
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    function clearBoard() {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      paintBoardHeader(ctx, canvas.width, canvas.height, true);
    }

    const captureThumbnailBlob = useCallback(async (): Promise<Blob | null> => {
      try {
        if (sourceMode === 'board' && canvasRef.current) {
          return await new Promise<Blob | null>((resolve) =>
            canvasRef.current!.toBlob((b) => resolve(b), 'image/jpeg', 0.82),
          );
        }
        const off = document.createElement('canvas');
        off.width = 640;
        off.height = 360;
        const ctx = off.getContext('2d');
        if (!ctx) return null;

        const vid = localVideoRef.current;
        if (vid && vid.videoWidth > 0 && vid.videoHeight > 0) {
          ctx.drawImage(vid, 0, 0, off.width, off.height);
        } else {
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(0, 0, off.width, off.height);
          ctx.fillStyle = '#38BDF8';
          ctx.font = '600 18px sans-serif';
          ctx.fillText(cls.subject, 32, 64);
          ctx.fillStyle = '#F8FAFC';
          ctx.font = '700 24px sans-serif';
          ctx.fillText(cls.topic.slice(0, 42), 32, 112);
          ctx.fillStyle = '#94A3B8';
          ctx.font = '400 16px sans-serif';
          ctx.fillText(`${cls.className} · ${cls.teacherName}`, 32, 152);
        }
        return await new Promise<Blob | null>((resolve) =>
          off.toBlob((b) => resolve(b), 'image/jpeg', 0.82),
        );
      } catch {
        return null;
      }
    }, [cls.className, cls.subject, cls.teacherName, cls.topic, sourceMode]);

    const applyRecordingUpdate = useCallback(
      async (recordingId: string, classId: string, updates: RecordingUpdatePayload) => {
        if (onUpdateRecording) {
          await onUpdateRecording(recordingId, classId, updates);
        } else {
          await updateRecordingStatus(recordingId, classId, updates);
        }
      },
      [onUpdateRecording],
    );

    const finalizeAndUploadRecording = useCallback(
      async (
        recId: string,
        classId: string,
        blob: Blob,
        thumbnailBlob: Blob | null,
        durationSec: number,
      ) => {
        try {
          if (blob.size < 128) {
            throw new Error('Recorded video stream was empty or too short.');
          }
          await applyRecordingUpdate(recId, classId, { status: 'PROCESSING', durationSec });
          onStatusToast('Recording stopped. Uploading and verifying video stream...');

          let thumbnailPath: string | undefined;
          if (thumbnailBlob && thumbnailBlob.size >= 32) {
            const thumbRes = await backendApi
              .uploadRecordingThumbnail(recId, thumbnailBlob)
              .catch(() => null);
            if (thumbRes?.ok) {
              thumbnailPath = thumbRes.thumbnailPath;
            }
          }

          const confirmed = await backendApi.uploadRecordingBlob(recId, blob);
          failedUploadCache.delete(recId);
          setLastFailedRecordingId((prev) => (prev === recId ? null : prev));

          await applyRecordingUpdate(recId, classId, {
            status: 'AVAILABLE',
            durationSec,
            fileSizeBytes: confirmed.fileSizeBytes,
            ...(thumbnailPath ? { thumbnailPath } : {}),
          });
          onStatusToast('Class recording verified and published to authorized students.');
        } catch (err) {
          const reason =
            err instanceof Error
              ? err.message
              : 'Recording upload failed; video was not marked available.';
          failedUploadCache.set(recId, { blob, thumbnailBlob, durationSec, classId });
          setLastFailedRecordingId(recId);
          await applyRecordingUpdate(recId, classId, {
            status: 'FAILED',
            durationSec,
            failureReason: reason,
          }).catch(() => {});
          setMediaError(reason);
        }
      },
      [applyRecordingUpdate, onStatusToast],
    );

    const beginRecordingWithStream = useCallback(
      async (stream: MediaStream) => {
        setRecordingBusy(true);
        setMediaError(null);

        const recordingId = makeSafeId('rec');
        activeRecordingIdRef.current = recordingId;
        recordedChunksRef.current = [];
        recordingStartRef.current = Date.now();
        autoStartedClassIdsRef.current.add(cls.id);

        try {
          if (onInitRecording) {
            await onInitRecording({
              recordingId,
              classDoc: cls,
              accessScope,
              retentionDays,
            });
          } else {
            await createRecordingRecord({
              recordingId,
              classDoc: cls,
              accessScope,
              retentionDays,
            });
          }

          const mimeType = pickSupportedWebmMimeType(stream);
          const recorder = mimeType
            ? new MediaRecorder(stream, { mimeType })
            : new MediaRecorder(stream);
          recorderRef.current = recorder;

          recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) {
              recordedChunksRef.current.push(ev.data);
            }
          };

          recorder.onstop = async () => {
            const recId = activeRecordingIdRef.current;
            const durationSec = Math.max(
              1,
              Math.round((Date.now() - recordingStartRef.current) / 1000),
            );
            const blob = new Blob(recordedChunksRef.current, { type: 'video/webm' });
            const thumbBlob = await captureThumbnailBlob();

            try {
              if (recId) {
                await finalizeAndUploadRecording(recId, cls.id, blob, thumbBlob, durationSec);
              }
            } finally {
              setRecordingActive(false);
              setRecordingBusy(false);
              if (wsRef.current?.readyState === WebSocket.OPEN) {
                wsRef.current.send(
                  JSON.stringify({ type: 'recording:notice', recordingActive: false }),
                );
              }
              const resolver = stopPromiseResolverRef.current;
              stopPromiseResolverRef.current = null;
              resolver?.();
            }
          };

          recorder.start(1000);
          setRecordingActive(true);
          setRecordingBusy(false);
          if (wsRef.current?.readyState === WebSocket.OPEN) {
            wsRef.current.send(JSON.stringify({ type: 'recording:notice', recordingActive: true }));
          }
          onStatusToast('Recording started. Participants have been notified.');
        } catch (err) {
          setRecordingBusy(false);
          setMediaError(err instanceof Error ? err.message : 'Unable to start recording.');
        }
      },
      [
        accessScope,
        captureThumbnailBlob,
        cls,
        finalizeAndUploadRecording,
        onInitRecording,
        onStatusToast,
        retentionDays,
      ],
    );

    async function handleConfirmAndStartRecording() {
      if (!consentChecked || recordingBusy) return;
      setShowConsentModal(false);

      if (cls.status !== 'live') {
        onStatusToast('Auto-record armed. Recording will begin automatically when you start the class.');
        return;
      }

      let stream = localStreamRef.current;
      if (!stream) {
        stream = await startInteractiveBoard();
      }
      if (!stream) {
        setMediaError('Start Camera, Screen Share, or the Interactive Lesson Board before recording.');
        return;
      }
      await beginRecordingWithStream(stream);
    }

    const stopAndFinalizeIfRecording = useCallback(async () => {
      const rec = recorderRef.current;
      if (!rec || rec.state === 'inactive') {
        return;
      }
      setRecordingBusy(true);
      await new Promise<void>((resolve) => {
        stopPromiseResolverRef.current = resolve;
        try {
          rec.stop();
        } catch {
          stopPromiseResolverRef.current = null;
          setRecordingActive(false);
          setRecordingBusy(false);
          resolve();
        }
      });
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        stopAndFinalizeIfRecording,
        isRecording: () =>
          Boolean(
            recordingActive ||
              recordingBusy ||
              (recorderRef.current && recorderRef.current.state !== 'inactive'),
          ),
      }),
      [recordingActive, recordingBusy, stopAndFinalizeIfRecording],
    );

    // Auto-record when class goes live if teacher enabled auto-record + confirmed consent
    useEffect(() => {
      if (
        role !== 'teacher' ||
        cls.mode !== 'online' ||
        cls.status !== 'live' ||
        !autoRecordOnLive ||
        !consentChecked ||
        !supportsRecording ||
        recordingActive ||
        recordingBusy ||
        autoStartedClassIdsRef.current.has(cls.id)
      ) {
        return;
      }
      autoStartedClassIdsRef.current.add(cls.id);
      (async () => {
        const stream = localStreamRef.current ?? (await startInteractiveBoard());
        if (stream) {
          await beginRecordingWithStream(stream);
        }
      })();
    }, [
      autoRecordOnLive,
      beginRecordingWithStream,
      cls.id,
      cls.mode,
      cls.status,
      consentChecked,
      recordingActive,
      recordingBusy,
      role,
      startInteractiveBoard,
      supportsRecording,
    ]);

    function handleStopRecording() {
      if (!recorderRef.current || recorderRef.current.state === 'inactive') return;
      setRecordingBusy(true);
      recorderRef.current.stop();
    }

    async function handleRetryLastUpload() {
      if (!lastFailedRecordingId) return;
      const cached = failedUploadCache.get(lastFailedRecordingId);
      if (!cached) {
        setMediaError('No local recording buffer available to retry.');
        return;
      }
      setRecordingBusy(true);
      setMediaError(null);
      try {
        await finalizeAndUploadRecording(
          lastFailedRecordingId,
          cached.classId,
          cached.blob,
          cached.thumbnailBlob,
          cached.durationSec,
        );
      } finally {
        setRecordingBusy(false);
      }
    }

    if (cls.mode !== 'online') {
      return null;
    }

    const isActivelyRecording = recordingActive || normalizedClsRecStatus === 'RECORDING';

    return (
      <section className="rounded-xl bg-white border border-slate-200 p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <div className="text-xs font-medium text-blue-700">
              Integrated Online Classroom Video
            </div>
            <h2 className="mt-0.5 text-lg font-semibold text-slate-900">
              {cls.subject} · {cls.className}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <Users className="w-4 h-4 text-slate-500" />
              {participants.length} in room
            </span>
            {(isActivelyRecording || remoteRecordingNotice) && (
              <span
                role="status"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-red-50 border border-red-200 font-semibold text-red-700"
              >
                <Circle className="w-2.5 h-2.5 fill-red-600 text-red-600 animate-pulse" />
                Recording Active{recordingActive ? ` (${formatTimer(recordingElapsedSec)})` : ''}
              </span>
            )}
            {(recordingBusy || normalizedClsRecStatus === 'PROCESSING') && !recordingActive && (
              <span className="font-medium text-amber-700">
                Processing &amp; saving recording...
              </span>
            )}
            {normalizedClsRecStatus === 'AVAILABLE' && !recordingActive && !recordingBusy && (
              <span className="font-medium text-emerald-700">Recording saved</span>
            )}
            {normalizedClsRecStatus === 'FAILED' && !recordingActive && !recordingBusy && (
              <span className="font-medium text-red-700">Recording upload failed</span>
            )}
          </div>
        </div>

        {remoteRecordingNotice && role === 'student' && (
          <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-2.5 text-xs text-red-800 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            Notice: Your teacher is recording this online class for enrolled student revision.
          </div>
        )}

        {mediaError && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
            <span>{mediaError}</span>
            {lastFailedRecordingId && failedUploadCache.has(lastFailedRecordingId) && (
              <button
                type="button"
                disabled={recordingBusy}
                onClick={handleRetryLastUpload}
                className="min-h-[32px] px-3 py-1 rounded-md bg-amber-900 text-white text-xs font-semibold hover:bg-amber-800 inline-flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Retry Upload
              </button>
            )}
          </div>
        )}

        {/* Video Stage */}
        <div className="relative rounded-xl bg-slate-900 overflow-hidden aspect-video flex items-center justify-center">
          {role === 'teacher' ? (
            <>
              {sourceMode === 'board' ? (
                <div className="relative w-full h-full">
                  <canvas
                    ref={canvasRef}
                    width={960}
                    height={540}
                    onPointerDown={() => setIsDrawing(true)}
                    onPointerUp={() => setIsDrawing(false)}
                    onPointerLeave={() => setIsDrawing(false)}
                    onPointerMove={handleCanvasDraw}
                    className="w-full h-full cursor-crosshair touch-none"
                  />
                  <button
                    type="button"
                    onClick={clearBoard}
                    className="absolute top-3 right-3 min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-800/90 text-white text-xs font-medium hover:bg-slate-700 inline-flex items-center gap-1.5"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    Clear Board
                  </button>
                </div>
              ) : (
                <video
                  ref={localVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`w-full h-full object-cover ${sourceMode === 'none' ? 'hidden' : ''}`}
                />
              )}

              {sourceMode === 'none' && (
                <div className="text-center p-6 max-w-md">
                  <VideoOff className="w-10 h-10 text-slate-400 mx-auto" />
                  <p className="mt-3 text-sm font-medium text-white">
                    Choose a video source to broadcast &amp; record
                  </p>
                  <p className="mt-1 text-xs text-slate-300">
                    Start your Camera, Share Screen, or use the Interactive Lesson Board.
                  </p>
                </div>
              )}
            </>
          ) : (
            <>
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                controls
                className={`w-full h-full object-contain ${!remoteStreamActive ? 'hidden' : ''}`}
              />
              {!remoteStreamActive && (
                <div className="text-center p-6 max-w-md">
                  <Users className="w-9 h-9 text-slate-400 mx-auto" />
                  <p className="mt-3 text-sm font-medium text-white">
                    Connected to {cls.subject} Live Room
                  </p>
                  <p className="mt-1 text-xs text-slate-300">
                    Teacher video will appear automatically when {cls.teacherName} starts camera, screen share, or lesson board.
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        {/* Teacher Controls */}
        {role === 'teacher' && (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pt-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={startCameraStream}
                className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                  sourceMode === 'camera'
                    ? 'border-blue-600 bg-blue-50 text-blue-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Camera className="w-4 h-4" />
                Camera &amp; Mic
              </button>
              <button
                type="button"
                onClick={startScreenShare}
                className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                  sourceMode === 'screen'
                    ? 'border-blue-600 bg-blue-50 text-blue-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <MonitorUp className="w-4 h-4" />
                Share Screen
              </button>
              <button
                type="button"
                onClick={() => startInteractiveBoard()}
                className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                  sourceMode === 'board'
                    ? 'border-blue-600 bg-blue-50 text-blue-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Pencil className="w-4 h-4" />
                Lesson Board
              </button>
              {sourceMode !== 'none' && !recordingActive && (
                <button
                  type="button"
                  onClick={stopLocalMedia}
                  className="min-h-[40px] px-3 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50"
                >
                  Stop Feed
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {supportsRecording ? (
                <>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoRecordOnLive}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setAutoRecordOnLive(next);
                        if (next && !consentChecked) {
                          setShowConsentModal(true);
                        }
                      }}
                      className="accent-blue-700"
                    />
                    Auto-record when live
                  </label>

                  {recordingActive ? (
                    <button
                      type="button"
                      disabled={recordingBusy}
                      onClick={handleStopRecording}
                      className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-60 inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      <Square className="w-3.5 h-3.5 fill-white" />
                      {recordingBusy ? 'Saving Video...' : 'Stop & Save Recording'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={recordingBusy || cls.status !== 'live'}
                      onClick={() => {
                        setShowConsentModal(true);
                      }}
                      className="min-h-[42px] px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50 inline-flex items-center gap-2 whitespace-nowrap"
                    >
                      <Circle className="w-3.5 h-3.5 fill-white" />
                      {recordingBusy
                        ? 'Processing Video...'
                        : cls.status !== 'live'
                          ? 'Start Class to Record'
                          : 'Start Recording'}
                    </button>
                  )}
                </>
              ) : (
                <span className="text-xs text-slate-500">
                  Recording not supported by this browser
                </span>
              )}
            </div>
          </div>
        )}

        {/* Recording Consent & Policy Modal */}
        {showConsentModal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl p-6 space-y-4">
              <h3 className="text-lg font-semibold text-slate-900">
                Recording Consent &amp; Access Policy
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Before recording begins, all connected students receive a visible recording notice.
                Video media and thumbnails are saved securely on storage with protected playback URLs.
              </p>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Student Access Control
                  </label>
                  <select
                    value={accessScope}
                    onChange={(e) =>
                      setAccessScope(e.target.value as 'enrolled_subject' | 'restricted_list')
                    }
                    className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-slate-900"
                  >
                    <option value="enrolled_subject">
                      Enrolled {cls.subject} students only
                    </option>
                    <option value="restricted_list">
                      Restricted (authorized list only)
                    </option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Retention Policy
                  </label>
                  <select
                    value={retentionDays}
                    onChange={(e) => setRetentionDays(Number(e.target.value))}
                    className="w-full min-h-[40px] rounded-lg border border-slate-200 px-3 py-1.5 text-slate-900"
                  >
                    <option value={30}>Auto-expire after 30 days</option>
                    <option value={90}>Auto-expire after 90 days</option>
                    <option value={180}>Auto-expire after 180 days</option>
                    <option value={365}>Auto-expire after 365 days</option>
                  </select>
                </div>

                <label className="flex items-start gap-2.5 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={consentChecked}
                    onChange={(e) => setConsentChecked(e.target.checked)}
                    className="mt-0.5 accent-blue-700"
                  />
                  <span className="text-slate-700 leading-relaxed">
                    I confirm participants have been informed that this class session will be recorded and stored for authorized educational playback.
                  </span>
                </label>
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setShowConsentModal(false)}
                  className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-200 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!consentChecked}
                  onClick={handleConfirmAndStartRecording}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold hover:bg-red-700 disabled:opacity-50"
                >
                  {cls.status === 'live' ? 'Notify Class & Record' : 'Save Policy & Consent'}
                </button>
              </div>
            </div>
          </div>
        )}
      </section>
    );
  },
);
