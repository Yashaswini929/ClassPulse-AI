import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  fetchFirestoreDocAsUser,
  verifyPortalAuth,
  type PortalAuthContext,
} from './server/authVerify.ts';
import {
  generateDoubtAnswer,
  generatePostClassQuizQuestions,
  generateStudentTutorHelp,
  generateTopicSupportKit,
} from './server/ai.ts';
import {
  addInstitutionClassTopic,
  canAccessMaterial,
  canAccessRecording,
  closeInstitutionFollowUpQuiz,
  createClassMaterial,
  createInstitutionClass,
  createInstitutionRecording,
  deleteClassMaterial,
  deleteInstitutionRecording,
  deletePostClassQuiz,
  ensureStudentRecordingWatchRecorded,
  findMemberByCredentials,
  findMembersByUserId,
  getEligibleStudentsForClass,
  getInstitutionById,
  getInstitutionReport,
  getPostClassQuizReportForTeacher,
  getSavedRecordingMediaSize,
  getWorkspaceBootstrap,
  heartbeatInstitutionAttendance,
  importMembersFromCsv,
  incrementMaterialDownload,
  joinInstitutionLiveClass,
  launchInstitutionFollowUpQuiz,
  leaveInstitutionLiveClass,
  listInstitutionsForAdmin,
  listMembersByInstitution,
  markMaterialUploaded,
  markRecordingMediaUploaded,
  markRecordingThumbnailSaved,
  normalizeInstitutionId,
  normalizeMemberUserId,
  removeMember,
  resolveMaterialFilePath,
  resolveRecordingMediaInfo,
  saveInstitutionTopicAi,
  saveInstitutionVideoProgress,
  saveOrPublishPostClassQuiz,
  setInstitutionActiveTopic,
  submitInstitutionDoubt,
  submitInstitutionFeedback,
  submitInstitutionQuizResponse,
  submitPostClassQuizAnswers,
  toggleInstitutionDoubtUpvote,
  updateInstitutionClassNotes,
  updateInstitutionClassStatus,
  updateInstitutionDoubtTeacherAction,
  updateInstitutionRecording,
  updateMemberDetails,
  updatePostClassQuizSettings,
  upsertInstitution,
  upsertInstitutionMember,
} from './server/institutionStore.ts';
import {
  checkIpRateLimit,
  getAdminSmsSandboxOutbox,
  isTwilioConfigured,
  issueOtpChallenge,
  phonesMatch,
  revokeSessionToken,
  signSessionToken,
  verifyOtpChallenge,
} from './server/otpAuth.ts';
import type {
  ClassMode,
  ClassStatus,
  InstitutionType,
  MemberRole,
  MemberStatus,
  PortalSessionInfo,
  PostClassQuizQuestion,
  PracticeQuestion,
  PulseKind,
  RecordingStatus,
} from './shared/types.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
const RECORDINGS_DIR = path.resolve(process.cwd(), 'data', 'recordings');
const MATERIALS_DIR = path.resolve(process.cwd(), 'data', 'materials');
fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
fs.mkdirSync(MATERIALS_DIR, { recursive: true });

const UNREGISTERED_MEMBER_MESSAGE =
  'Your details are not registered with this institution. Please contact your school or college administrator.';

const app = express();
app.set('trust proxy', true);

function extractBearer(req: express.Request): string {
  const h = req.headers.authorization || '';
  if (h.startsWith('Bearer ')) return h.slice(7).trim();
  const q = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  return q;
}

function sendRouteError(res: express.Response, err: unknown, fallback = 'Request failed.'): void {
  const status =
    typeof (err as { statusCode?: unknown })?.statusCode === 'number'
      ? (err as { statusCode: number }).statusCode
      : 400;
  const msg = err instanceof Error ? err.message : fallback;
  res.status(status).json({ error: msg });
}

async function requirePortalAuth(
  req: express.Request,
  res: express.Response,
): Promise<PortalAuthContext | null> {
  try {
    const token = extractBearer(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    return await verifyPortalAuth(token);
  } catch (err) {
    const status =
      typeof (err as { statusCode?: unknown })?.statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 401;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Invalid token.' });
    return null;
  }
}

function requireAdminAuth(
  authCtx: PortalAuthContext | null,
  res: express.Response,
): authCtx is Extract<PortalAuthContext, { type: 'firebase' }> {
  if (!authCtx) return false;
  if (authCtx.type !== 'firebase') {
    res.status(403).json({ error: 'Access denied: Institution Administrator privileges required.' });
    return false;
  }
  return true;
}

function assertOwnsInstitutionOrSuper(
  authCtx: Extract<PortalAuthContext, { type: 'firebase' }>,
  institutionId: string,
): void {
  const inst = getInstitutionById(institutionId);
  if (!inst) {
    throw Object.assign(new Error('Institution not found.'), { statusCode: 404 });
  }
  if (!authCtx.isSuperAdmin && inst.adminUid !== authCtx.user.uid) {
    throw Object.assign(new Error('Access denied: you do not administer this institution.'), {
      statusCode: 403,
    });
  }
}

function resolveWorkspaceScope(
  authCtx: PortalAuthContext,
  req: express.Request,
): {
  institutionId: string;
  uid: string;
  memberUserId?: string;
  role: 'student' | 'teacher' | 'admin';
  displayName: string;
  enrolledSubjects: string[];
  assignedClasses: string[];
  isAdmin: boolean;
} {
  if (authCtx.type === 'otp') {
    return {
      institutionId: authCtx.institution.id,
      uid: authCtx.member.id,
      memberUserId: authCtx.member.userId,
      role: authCtx.member.role,
      displayName: authCtx.member.name,
      enrolledSubjects: authCtx.member.assignedSubjects,
      assignedClasses: authCtx.member.assignedClasses,
      isAdmin: false,
    };
  }

  const headerInst =
    (req.headers['x-institution-id'] as string | undefined) ||
    (typeof req.query.institutionId === 'string' ? req.query.institutionId : '') ||
    (typeof (req.body as { institutionId?: string } | undefined)?.institutionId === 'string'
      ? (req.body as { institutionId?: string }).institutionId
      : '');
  const cleanInst = normalizeInstitutionId(headerInst || '');
  if (!cleanInst) {
    throw Object.assign(new Error('Institution selection is required.'), { statusCode: 400 });
  }
  assertOwnsInstitutionOrSuper(authCtx, cleanInst);
  return {
    institutionId: cleanInst,
    uid: authCtx.user.uid,
    role: 'admin',
    displayName: authCtx.user.name || authCtx.user.email.split('@')[0] || 'Administrator',
    enrolledSubjects: [],
    assignedClasses: [],
    isAdmin: true,
  };
}

function detectVideoFormat(
  contentTypeHeader: string | undefined,
  buf: Buffer,
): { ext: string; mimeType: string } | null {
  const ct = String(contentTypeHeader || '').toLowerCase().split(';')[0].trim();
  const isEbml =
    buf.byteLength >= 4 &&
    buf[0] === 0x1a &&
    buf[1] === 0x45 &&
    buf[2] === 0xdf &&
    buf[3] === 0xa3;
  const isMp4OrMov = buf.byteLength >= 8 && buf.subarray(4, 8).toString('ascii') === 'ftyp';
  const isOgg = buf.byteLength >= 4 && buf.subarray(0, 4).toString('ascii') === 'OggS';

  if (ct === 'video/mp4' || ct === 'video/x-m4v') {
    return { ext: 'mp4', mimeType: 'video/mp4' };
  }
  if (ct === 'video/quicktime') {
    return { ext: 'mov', mimeType: 'video/quicktime' };
  }
  if (ct === 'video/ogg' || ct === 'application/ogg') {
    return { ext: 'ogg', mimeType: 'video/ogg' };
  }
  if (ct === 'video/webm') {
    return { ext: 'webm', mimeType: 'video/webm' };
  }
  // Fallback inspection for application/octet-stream or browser uploads
  if (isMp4OrMov) {
    const brand = buf.byteLength >= 12 ? buf.subarray(8, 12).toString('ascii').trim() : '';
    if (brand === 'qt') return { ext: 'mov', mimeType: 'video/quicktime' };
    return { ext: 'mp4', mimeType: 'video/mp4' };
  }
  if (isOgg) return { ext: 'ogg', mimeType: 'video/ogg' };
  if (isEbml) return { ext: 'webm', mimeType: 'video/webm' };
  if (ct.startsWith('video/')) {
    return { ext: 'webm', mimeType: 'video/webm' };
  }
  return null;
}

const ALLOWED_MATERIAL_MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

// Raw binary upload route for recorded class video streams BEFORE express.json
app.post(
  '/api/recordings/:recordingId/upload',
  express.raw({ type: ['video/*', 'application/octet-stream'], limit: '250mb' }),
  async (req, res) => {
    try {
      const token = extractBearer(req);
      if (!token) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const authCtx = await verifyPortalAuth(token);
      const recordingId = String(req.params.recordingId || '').trim();
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(recordingId)) {
        res.status(400).json({ error: 'Invalid recording identifier.' });
        return;
      }

      if (authCtx.type === 'otp') {
        if (authCtx.member.role !== 'teacher') {
          res.status(403).json({ error: 'Only teachers can upload class recordings.' });
          return;
        }
        const access = canAccessRecording({
          recordingId,
          institutionId: authCtx.institution.id,
          uid: authCtx.member.id,
          role: 'teacher',
          enrolledSubjects: [],
        });
        if (!access.allowed) {
          res.status(403).json({ error: access.reason || 'Not authorized to upload for this recording.' });
          return;
        }
      } else {
        const instAccess = canAccessRecording({
          recordingId,
          uid: authCtx.user.uid,
          role: 'admin',
          enrolledSubjects: [],
        });
        if (!instAccess.recording) {
          const docData = await fetchFirestoreDocAsUser(`ClassRecordings/${recordingId}`, authCtx.token);
          if (!docData) {
            res.status(403).json({ error: 'Not authorized to upload for this recording.' });
            return;
          }
          const fields = (docData.fields ?? {}) as Record<string, { stringValue?: string }>;
          if (fields.teacherId?.stringValue && fields.teacherId.stringValue !== authCtx.user.uid) {
            res.status(403).json({ error: 'Only the class teacher can upload this recording.' });
            return;
          }
        }
      }

      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuffer.byteLength < 128) {
        res.status(400).json({ error: 'Recorded video stream was empty or too short.' });
        return;
      }

      const detected = detectVideoFormat(req.headers['content-type'], bodyBuffer);
      if (!detected) {
        res.status(400).json({
          error: 'Unsupported video format. Please upload MP4, WebM, MOV, or Ogg video files.',
        });
        return;
      }

      const targetPath = path.resolve(RECORDINGS_DIR, `${recordingId}.${detected.ext}`);
      if (!targetPath.startsWith(RECORDINGS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid recording path.' });
        return;
      }

      // Remove any previous alternate-extension files for this recording
      for (const oldExt of ['webm', 'mp4', 'mov', 'm4v', 'ogg']) {
        if (oldExt === detected.ext) continue;
        const oldPath = path.resolve(RECORDINGS_DIR, `${recordingId}.${oldExt}`);
        if (oldPath.startsWith(RECORDINGS_DIR + path.sep) && fs.existsSync(oldPath)) {
          fs.unlinkSync(oldPath);
        }
      }

      const tmpPath = `${targetPath}.tmp`;
      fs.writeFileSync(tmpPath, bodyBuffer);
      fs.renameSync(tmpPath, targetPath);

      const stat = fs.statSync(targetPath);
      if (!stat.isFile() || stat.size < 128) {
        res.status(500).json({ error: 'Recording verification failed after save.' });
        return;
      }

      const updatedRec = markRecordingMediaUploaded(recordingId, stat.size, {
        mimeType: detected.mimeType,
        mediaExt: detected.ext,
      });
      if (updatedRec?.institutionId) {
        broadcastInstitutionRefresh(updatedRec.institutionId);
      }

      res.json({
        ok: true,
        recordingId,
        fileSizeBytes: stat.size,
        mimeType: detected.mimeType,
        storagePath: `/api/recordings/${recordingId}/stream`,
      });
    } catch (err) {
      sendRouteError(res, err, 'Recording upload failed.');
    }
  },
);

// Raw binary upload route for recording thumbnails BEFORE express.json
app.post(
  '/api/recordings/:recordingId/thumbnail',
  express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '2mb' }),
  async (req, res) => {
    try {
      const token = extractBearer(req);
      if (!token) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const authCtx = await verifyPortalAuth(token);
      const recordingId = String(req.params.recordingId || '').trim();
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(recordingId)) {
        res.status(400).json({ error: 'Invalid recording identifier.' });
        return;
      }

      if (authCtx.type === 'otp') {
        if (authCtx.member.role !== 'teacher') {
          res.status(403).json({ error: 'Only teachers can upload recording thumbnails.' });
          return;
        }
        const access = canAccessRecording({
          recordingId,
          institutionId: authCtx.institution.id,
          uid: authCtx.member.id,
          role: 'teacher',
          enrolledSubjects: [],
        });
        if (!access.allowed) {
          res.status(403).json({ error: access.reason || 'Not authorized for this recording.' });
          return;
        }
      } else {
        const instAccess = canAccessRecording({
          recordingId,
          uid: authCtx.user.uid,
          role: 'admin',
          enrolledSubjects: [],
        });
        if (!instAccess.recording) {
          const docData = await fetchFirestoreDocAsUser(`ClassRecordings/${recordingId}`, authCtx.token);
          if (!docData) {
            res.status(403).json({ error: 'Not authorized for this recording.' });
            return;
          }
        }
      }

      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuffer.byteLength < 32) {
        res.status(400).json({ error: 'Thumbnail image payload was empty.' });
        return;
      }

      const thumbPath = path.resolve(RECORDINGS_DIR, `${recordingId}.thumb.jpg`);
      if (!thumbPath.startsWith(RECORDINGS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid thumbnail path.' });
        return;
      }

      const tmpThumb = `${thumbPath}.tmp`;
      fs.writeFileSync(tmpThumb, bodyBuffer);
      fs.renameSync(tmpThumb, thumbPath);

      const publicThumbPath = `/api/recordings/${recordingId}/thumbnail`;
      const updatedRec = markRecordingThumbnailSaved(recordingId, publicThumbPath);
      if (updatedRec?.institutionId) {
        broadcastInstitutionRefresh(updatedRec.institutionId);
      }

      res.json({ ok: true, thumbnailPath: publicThumbPath });
    } catch (err) {
      sendRouteError(res, err, 'Thumbnail upload failed.');
    }
  },
);

// Raw binary upload route for study materials BEFORE express.json
app.post(
  '/api/materials/:materialId/upload',
  express.raw({
    type: [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.*',
      'application/vnd.ms-powerpoint',
      'text/*',
      'image/*',
      'application/octet-stream',
    ],
    limit: '25mb',
  }),
  async (req, res) => {
    try {
      const token = extractBearer(req);
      if (!token) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }
      const authCtx = await verifyPortalAuth(token);
      const materialId = String(req.params.materialId || '').trim();
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(materialId)) {
        res.status(400).json({ error: 'Invalid material identifier.' });
        return;
      }

      const scope = resolveWorkspaceScope(authCtx, req);
      if (scope.role === 'student') {
        res.status(403).json({ error: 'Only teachers can upload study materials.' });
        return;
      }

      const access = canAccessMaterial({
        materialId,
        institutionId: scope.institutionId,
        uid: scope.uid,
        role: scope.role,
        enrolledSubjects: [],
      });
      if (!access.allowed || !access.material) {
        res.status(403).json({ error: access.reason || 'Not authorized for this study material.' });
        return;
      }

      const rawName = decodeURIComponent(String(req.headers['x-file-name'] || access.material.fileName || 'notes.pdf'));
      const baseName = path.basename(rawName).replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 120) || 'material.pdf';
      const extMatch = baseName.toLowerCase().match(/\.([a-z0-9]+)$/);
      const ext = extMatch ? extMatch[1] : '';
      if (!ext || !ALLOWED_MATERIAL_MIME_BY_EXT[ext]) {
        res.status(400).json({
          error:
            'Unsupported file format. Allowed: PDF, DOC/DOCX, PPT/PPTX, TXT, MD, CSV, PNG, JPG, WEBP.',
        });
        return;
      }

      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      if (bodyBuffer.byteLength < 8) {
        res.status(400).json({ error: 'Uploaded study material file was empty.' });
        return;
      }

      const targetPath = path.resolve(MATERIALS_DIR, `${materialId}.${ext}`);
      if (!targetPath.startsWith(MATERIALS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid material path.' });
        return;
      }

      const tmpPath = `${targetPath}.tmp`;
      fs.writeFileSync(tmpPath, bodyBuffer);
      fs.renameSync(tmpPath, targetPath);

      const mimeType = ALLOWED_MATERIAL_MIME_BY_EXT[ext];
      const updated = markMaterialUploaded(materialId, {
        fileSizeBytes: bodyBuffer.byteLength,
        fileName: baseName,
        mimeType,
      });
      broadcastInstitutionRefresh(scope.institutionId);
      res.json({ ok: true, material: updated });
    } catch (err) {
      sendRouteError(res, err, 'Study material upload failed.');
    }
  },
);

app.use(express.json({ limit: '2mb' }));

// --- Protected Video Stream & Delete ---

app.get('/api/recordings/:recordingId/thumbnail', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;

  const recordingId = String(req.params.recordingId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(recordingId)) {
    res.status(400).json({ error: 'Invalid recording identifier.' });
    return;
  }

  try {
    if (authCtx.type === 'otp') {
      const access = canAccessRecording({
        recordingId,
        institutionId: authCtx.institution.id,
        uid: authCtx.member.id,
        memberUserId: authCtx.member.userId,
        role: authCtx.member.role,
        enrolledSubjects: authCtx.member.assignedSubjects,
        assignedClasses: authCtx.member.assignedClasses,
      });
      if (!access.allowed) {
        res.status(403).json({ error: access.reason || 'Not authorized to view this thumbnail.' });
        return;
      }
    } else {
      const storeAccess = canAccessRecording({
        recordingId,
        uid: authCtx.user.uid,
        role: 'admin',
        enrolledSubjects: [],
      });
      if (!storeAccess.allowed) {
        const docData = await fetchFirestoreDocAsUser(`ClassRecordings/${recordingId}`, authCtx.token);
        if (!docData) {
          res.status(403).json({ error: 'Not authorized to view this thumbnail.' });
          return;
        }
      }
    }

    const thumbPath = path.resolve(RECORDINGS_DIR, `${recordingId}.thumb.jpg`);
    if (!thumbPath.startsWith(RECORDINGS_DIR + path.sep) || !fs.existsSync(thumbPath)) {
      res.status(404).json({ error: 'Thumbnail not found.' });
      return;
    }

    res.setHeader('Content-Type', 'image/jpeg');
    res.setHeader('Cache-Control', 'private, max-age=300');
    fs.createReadStream(thumbPath).pipe(res);
  } catch (err) {
    sendRouteError(res, err, 'Thumbnail fetch failed.');
  }
});

app.get('/api/recordings/:recordingId/stream', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;

  const recordingId = String(req.params.recordingId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(recordingId)) {
    res.status(400).json({ error: 'Invalid recording identifier.' });
    return;
  }

  try {
    if (authCtx.type === 'otp') {
      const access = canAccessRecording({
        recordingId,
        institutionId: authCtx.institution.id,
        uid: authCtx.member.id,
        memberUserId: authCtx.member.userId,
        role: authCtx.member.role,
        enrolledSubjects: authCtx.member.assignedSubjects,
        assignedClasses: authCtx.member.assignedClasses,
      });
      if (!access.allowed) {
        res.status(403).json({ error: access.reason || 'You are not authorized to access this class recording.' });
        return;
      }
    } else {
      const storeAccess = canAccessRecording({
        recordingId,
        uid: authCtx.user.uid,
        role: 'admin',
        enrolledSubjects: [],
      });
      if (!storeAccess.allowed) {
        const docData = await fetchFirestoreDocAsUser(`ClassRecordings/${recordingId}`, authCtx.token);
        if (!docData) {
          res.status(403).json({ error: 'You are not authorized to access this class recording.' });
          return;
        }
      }
    }

    const mediaInfo = resolveRecordingMediaInfo(recordingId);
    if (!mediaInfo) {
      res.status(404).json({ error: 'Recording video file not found or unavailable on storage.' });
      return;
    }

    const { filePath, size: total, mimeType } = mediaInfo;
    const range = req.headers.range;

    if (authCtx.type === 'otp' && authCtx.member.role === 'student') {
      const recordedNewWatch = ensureStudentRecordingWatchRecorded({
        institutionId: authCtx.institution.id,
        studentId: authCtx.member.id,
        recordingId,
      });
      if (recordedNewWatch) {
        broadcastInstitutionRefresh(authCtx.institution.id);
      }
    }

    res.setHeader('Content-Type', mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, no-store');

    if (range) {
      const match = range.match(/bytes=(\d+)-(\d*)/);
      if (match) {
        const start = Number(match[1]);
        const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
        if (start >= total || start > end) {
          res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          return;
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(end - start + 1));
        const stream = fs.createReadStream(filePath, { start, end });
        stream.on('error', () => {
          if (!res.headersSent) res.status(500).json({ error: 'Streaming error.' });
        });
        stream.pipe(res);
        return;
      }
    }

    res.setHeader('Content-Length', String(total));
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).json({ error: 'Streaming error.' });
    });
    stream.pipe(res);
  } catch (err) {
    sendRouteError(res, err, 'Streaming error.');
  }
});

app.delete('/api/recordings/:recordingId', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;

  const recordingId = String(req.params.recordingId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(recordingId)) {
    res.status(400).json({ error: 'Invalid recording identifier.' });
    return;
  }

  try {
    let deletedInstId: string | undefined;
    if (authCtx.type === 'otp') {
      if (authCtx.member.role !== 'teacher') {
        res.status(403).json({ error: 'Students cannot delete recordings.' });
        return;
      }
      deletedInstId = authCtx.institution.id;
      deleteInstitutionRecording({
        institutionId: authCtx.institution.id,
        recordingId,
        callerUid: authCtx.member.id,
        isAdmin: false,
      });
    } else {
      const existing = canAccessRecording({
        recordingId,
        uid: authCtx.user.uid,
        role: 'admin',
        enrolledSubjects: [],
      });
      if (existing.recording) {
        if (existing.recording.institutionId) {
          deletedInstId = existing.recording.institutionId;
          assertOwnsInstitutionOrSuper(authCtx, existing.recording.institutionId);
          deleteInstitutionRecording({
            institutionId: existing.recording.institutionId,
            recordingId,
            callerUid: authCtx.user.uid,
            isAdmin: true,
          });
        }
      } else {
        const docData = await fetchFirestoreDocAsUser(`ClassRecordings/${recordingId}`, authCtx.token);
        if (!docData) {
          res.status(403).json({ error: 'Not authorized to delete this recording.' });
          return;
        }
        const fields = (docData.fields ?? {}) as Record<string, { stringValue?: string }>;
        if (fields.teacherId?.stringValue !== authCtx.user.uid && !authCtx.isSuperAdmin) {
          res.status(403).json({ error: 'Only the owning teacher can delete this recording.' });
          return;
        }
      }
    }

    for (const ext of ['webm', 'mp4', 'mov', 'm4v', 'ogg']) {
      const filePath = path.resolve(RECORDINGS_DIR, `${recordingId}.${ext}`);
      if (filePath.startsWith(RECORDINGS_DIR + path.sep) && fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
    const thumbPath = path.resolve(RECORDINGS_DIR, `${recordingId}.thumb.jpg`);
    if (thumbPath.startsWith(RECORDINGS_DIR + path.sep) && fs.existsSync(thumbPath)) {
      fs.unlinkSync(thumbPath);
    }
    if (deletedInstId) {
      broadcastInstitutionRefresh(deletedInstId);
    }
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err, 'Delete failed.');
  }
});

// --- Study Material Protected Download & Workspace Endpoints ---

app.get('/api/materials/:materialId/download', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;

  const materialId = String(req.params.materialId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(materialId)) {
    res.status(400).json({ error: 'Invalid study material identifier.' });
    return;
  }

  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    const access = canAccessMaterial({
      materialId,
      institutionId: scope.institutionId,
      uid: scope.uid,
      role: scope.role,
      enrolledSubjects: scope.enrolledSubjects,
      assignedClasses: scope.assignedClasses,
    });
    if (!access.allowed || !access.material) {
      res.status(403).json({ error: access.reason || 'Not authorized to download this material.' });
      return;
    }

    const diskPath = resolveMaterialFilePath(materialId);
    if (!diskPath) {
      res.status(404).json({ error: 'Study material file was not found on storage.' });
      return;
    }

    incrementMaterialDownload(materialId);
    const safeDownloadName = (access.material.fileName || path.basename(diskPath)).replace(/"/g, '');
    res.setHeader('Content-Type', access.material.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    const stream = fs.createReadStream(diskPath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).json({ error: 'Download stream error.' });
    });
    stream.pipe(res);
  } catch (err) {
    sendRouteError(res, err, 'Unable to download study material.');
  }
});

// --- Institution Student & Teacher OTP Authentication Routes ---

function validateMemberLoginEligibility(params: {
  institutionId?: string;
  userId?: string;
  role?: string;
  mobileNumber?: string;
}) {
  const cleanInst = normalizeInstitutionId(params.institutionId || '');
  const cleanUser = normalizeMemberUserId(params.userId || '');
  const role: MemberRole | null =
    params.role === 'teacher' ? 'teacher' : params.role === 'student' ? 'student' : null;
  const mobileInput = String(params.mobileNumber || '').trim();

  if (!cleanUser || !role || !mobileInput) {
    throw Object.assign(
      new Error('Please enter your Institution User ID and registered mobile number.'),
      { statusCode: 400 },
    );
  }

  let institution = cleanInst ? getInstitutionById(cleanInst) : null;
  let member: ReturnType<typeof findMemberByCredentials> = null;

  if (cleanInst) {
    if (!institution) {
      throw Object.assign(
        new Error(
          `${UNREGISTERED_MEMBER_MESSAGE} (Institution ID "${cleanInst}" is not active on this server yet — if already created, ask your Admin to open the Admin tab once to sync.)`,
        ),
        { statusCode: 401 },
      );
    }

    member = findMemberByCredentials(cleanInst, cleanUser);
    if (!member) {
      throw Object.assign(
        new Error(
          `${UNREGISTERED_MEMBER_MESSAGE} (User ID "${cleanUser}" was not found under institution "${cleanInst}".)`,
        ),
        { statusCode: 401 },
      );
    }

    if (member.role !== role) {
      const expectedLabel = member.role === 'teacher' ? 'Teacher' : 'Student';
      throw Object.assign(
        new Error(
          `This ID is registered as a ${expectedLabel}. Please switch to the ${expectedLabel} tab above to sign in.`,
        ),
        { statusCode: 401 },
      );
    }

    if (!phonesMatch(member.mobileNumber, mobileInput)) {
      throw Object.assign(
        new Error(
          `${UNREGISTERED_MEMBER_MESSAGE} (The mobile number entered does not match our record for "${cleanUser}" — please check for extra or missing digits.)`,
        ),
        { statusCode: 401 },
      );
    }
  } else {
    const candidates = findMembersByUserId(cleanUser);
    if (candidates.length === 0) {
      throw Object.assign(
        new Error(
          `${UNREGISTERED_MEMBER_MESSAGE} (User ID "${cleanUser}" was not found. If your institution was recently created, ask your Admin to open the Admin Portal once.)`,
        ),
        { statusCode: 401 },
      );
    }

    const roleMatches = candidates.filter((m) => m.role === role);
    if (roleMatches.length === 0) {
      const expectedLabel = candidates[0].role === 'teacher' ? 'Teacher' : 'Student';
      throw Object.assign(
        new Error(
          `This ID is registered as a ${expectedLabel}. Please switch to the ${expectedLabel} tab above to sign in.`,
        ),
        { statusCode: 401 },
      );
    }

    const phoneMatches = roleMatches.filter((m) => phonesMatch(m.mobileNumber, mobileInput));
    if (phoneMatches.length === 0) {
      throw Object.assign(
        new Error(
          `${UNREGISTERED_MEMBER_MESSAGE} (The mobile number entered does not match our record for "${cleanUser}" — please check for extra or missing digits.)`,
        ),
        { statusCode: 401 },
      );
    }

    if (phoneMatches.length > 1) {
      throw Object.assign(
        new Error(
          'Multiple institutions matched this User ID and mobile number. Please enter your School / College Unique ID to continue.',
        ),
        { statusCode: 400 },
      );
    }

    member = phoneMatches[0];
    institution = getInstitutionById(member.institutionId);
    if (!institution) {
      throw Object.assign(new Error(UNREGISTERED_MEMBER_MESSAGE), { statusCode: 401 });
    }
  }

  if (member.status !== 'active') {
    throw Object.assign(
      new Error(
        'Your account has been deactivated by your institution administrator. Please contact your school or college administrator.',
      ),
      { statusCode: 403 },
    );
  }

  return { institution, member, role };
}

app.post('/api/auth/login', (req, res) => {
  try {
    const rate = checkIpRateLimit(req.ip || '');
    if (!rate.allowed) {
      res.status(429).json({
        error: `Too many sign-in attempts from this network. Please retry in ${rate.retryAfterSec}s.`,
      });
      return;
    }

    const body = (req.body ?? {}) as {
      institutionId?: string;
      userId?: string;
      role?: string;
      mobileNumber?: string;
    };

    const { institution, member, role } = validateMemberLoginEligibility(body);
    const signed = signSessionToken({
      memberId: member.id,
      institutionId: institution.id,
      userId: member.userId,
      role,
      name: member.name,
    });

    const sessionInfo: PortalSessionInfo = {
      authMode: 'otp_institution',
      uid: member.id,
      role,
      institutionId: institution.id,
      institutionName: institution.name,
      institutionType: institution.type,
      userId: member.userId,
      name: member.name,
      assignedSubjects: member.assignedSubjects,
      assignedClasses: member.assignedClasses,
      rollOrDept: member.rollOrDept,
      status: member.status,
    };

    res.json({
      ok: true,
      token: signed.token,
      expiresAt: signed.expiresAt,
      session: sessionInfo,
    });
  } catch (err) {
    sendRouteError(res, err, 'Sign-in failed.');
  }
});

app.post('/api/auth/otp/request', async (req, res) => {
  try {
    const rate = checkIpRateLimit(req.ip || '');
    if (!rate.allowed) {
      res.status(429).json({
        error: `Too many requests from this network. Please retry in ${rate.retryAfterSec}s.`,
      });
      return;
    }

    const body = (req.body ?? {}) as {
      institutionId?: string;
      userId?: string;
      role?: string;
      mobileNumber?: string;
    };

    const { institution, member, role } = validateMemberLoginEligibility(body);
    const result = await issueOtpChallenge({
      institutionId: institution.id,
      userId: member.userId,
      role,
      registeredMobile: member.mobileNumber,
    });

    res.json({
      ok: true,
      institutionName: institution.name,
      institutionType: institution.type,
      ...result,
    });
  } catch (err) {
    sendRouteError(res, err, 'Unable to send OTP.');
  }
});

app.post('/api/auth/otp/verify', async (req, res) => {
  try {
    const rate = checkIpRateLimit(req.ip || '');
    if (!rate.allowed) {
      res.status(429).json({
        error: `Too many verification attempts. Please retry in ${rate.retryAfterSec}s.`,
      });
      return;
    }

    const body = (req.body ?? {}) as {
      institutionId?: string;
      userId?: string;
      role?: string;
      mobileNumber?: string;
      otpCode?: string;
    };

    const { institution, member, role } = validateMemberLoginEligibility(body);
    verifyOtpChallenge({
      institutionId: institution.id,
      userId: member.userId,
      role,
      otpCode: String(body.otpCode || ''),
    });

    const signed = signSessionToken({
      memberId: member.id,
      institutionId: institution.id,
      userId: member.userId,
      role,
      name: member.name,
    });

    const sessionInfo: PortalSessionInfo = {
      authMode: 'otp_institution',
      uid: member.id,
      role,
      institutionId: institution.id,
      institutionName: institution.name,
      institutionType: institution.type,
      userId: member.userId,
      name: member.name,
      assignedSubjects: member.assignedSubjects,
      assignedClasses: member.assignedClasses,
      rollOrDept: member.rollOrDept,
      status: member.status,
    };

    res.json({
      ok: true,
      token: signed.token,
      expiresAt: signed.expiresAt,
      session: sessionInfo,
    });
  } catch (err) {
    sendRouteError(res, err, 'OTP verification failed.');
  }
});

app.get('/api/auth/session', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;

  if (authCtx.type === 'otp') {
    const sessionInfo: PortalSessionInfo = {
      authMode: 'otp_institution',
      uid: authCtx.member.id,
      role: authCtx.member.role,
      institutionId: authCtx.institution.id,
      institutionName: authCtx.institution.name,
      institutionType: authCtx.institution.type,
      userId: authCtx.member.userId,
      name: authCtx.member.name,
      assignedSubjects: authCtx.member.assignedSubjects,
      assignedClasses: authCtx.member.assignedClasses,
      rollOrDept: authCtx.member.rollOrDept,
      status: authCtx.member.status,
    };
    res.json({ session: sessionInfo });
    return;
  }

  const sessionInfo: PortalSessionInfo = {
    authMode: 'firebase_admin',
    uid: authCtx.user.uid,
    role: 'admin',
    name: authCtx.user.name || authCtx.user.email.split('@')[0] || 'Administrator',
    email: authCtx.user.email,
    assignedSubjects: [],
    assignedClasses: [],
    status: 'active',
  };
  res.json({ session: sessionInfo });
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractBearer(req);
  if (token) {
    revokeSessionToken(token);
  }
  res.json({ ok: true });
});

// --- Institution Administrator Management Routes (Google Firebase Admin Only) ---

app.get('/api/admin/institutions', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!requireAdminAuth(authCtx, res)) return;
  const institutions = listInstitutionsForAdmin(authCtx.user.uid, authCtx.isSuperAdmin);
  res.json({
    institutions,
    twilioConfigured: isTwilioConfigured(),
  });
});

app.post('/api/admin/institutions', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!requireAdminAuth(authCtx, res)) return;
  try {
    const body = (req.body ?? {}) as {
      id?: string;
      name?: string;
      type?: InstitutionType;
    };
    const inst = upsertInstitution({
      id: String(body.id || ''),
      name: String(body.name || ''),
      type: body.type === 'College' ? 'College' : 'School',
      adminUid: authCtx.user.uid,
      adminEmail: authCtx.user.email,
      adminName: authCtx.user.name || authCtx.user.email.split('@')[0] || 'Administrator',
      isSuperAdmin: authCtx.isSuperAdmin,
    });
    res.json({ institution: inst });
  } catch (err) {
    sendRouteError(res, err, 'Unable to save institution.');
  }
});

app.get('/api/admin/institutions/:instId/members', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!requireAdminAuth(authCtx, res)) return;
  try {
    const instId = normalizeInstitutionId(req.params.instId);
    assertOwnsInstitutionOrSuper(authCtx, instId);
    res.json({ members: listMembersByInstitution(instId) });
  } catch (err) {
    sendRouteError(res, err, 'Unable to list members.');
  }
});

app.post('/api/admin/institutions/:instId/members', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!requireAdminAuth(authCtx, res)) return;
  try {
    const instId = normalizeInstitutionId(req.params.instId);
    assertOwnsInstitutionOrSuper(authCtx, instId);
    const body = (req.body ?? {}) as {
      userId?: string;
      role?: MemberRole;
      name?: string;
      mobileNumber?: string;
      rollOrDept?: string;
      assignedSubjects?: string[];
      assignedClasses?: string[];
      status?: MemberStatus;
    };
    const result = upsertInstitutionMember(instId, {
      userId: String(body.userId || ''),
      role: body.role === 'teacher' ? 'teacher' : 'student',
      name: String(body.name || ''),
      mobileNumber: String(body.mobileNumber || ''),
      rollOrDept: String(body.rollOrDept || ''),
      assignedSubjects: body.assignedSubjects ?? [],
      assignedClasses: body.assignedClasses ?? [],
      status: body.status === 'deactivated' ? 'deactivated' : 'active',
    });
    res.json(result);
  } catch (err) {
    sendRouteError(res, err, 'Unable to save member.');
  }
});

app.post('/api/admin/institutions/:instId/members/csv', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!requireAdminAuth(authCtx, res)) return;
  try {
    const instId = normalizeInstitutionId(req.params.instId);
    assertOwnsInstitutionOrSuper(authCtx, instId);
    const body = (req.body ?? {}) as { csvText?: string };
    const result = importMembersFromCsv(instId, String(body.csvText || ''));
    res.json(result);
  } catch (err) {
    sendRouteError(res, err, 'CSV import failed.');
  }
});

app.patch('/api/admin/institutions/:instId/members/:memberId', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!requireAdminAuth(authCtx, res)) return;
  try {
    const instId = normalizeInstitutionId(req.params.instId);
    assertOwnsInstitutionOrSuper(authCtx, instId);
    const body = (req.body ?? {}) as {
      name?: string;
      mobileNumber?: string;
      rollOrDept?: string;
      assignedSubjects?: string[];
      assignedClasses?: string[];
      status?: MemberStatus;
    };
    const member = updateMemberDetails(instId, req.params.memberId, body);
    res.json({ member });
  } catch (err) {
    sendRouteError(res, err, 'Unable to update member.');
  }
});

app.delete('/api/admin/institutions/:instId/members/:memberId', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!requireAdminAuth(authCtx, res)) return;
  try {
    const instId = normalizeInstitutionId(req.params.instId);
    assertOwnsInstitutionOrSuper(authCtx, instId);
    removeMember(instId, req.params.memberId);
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err, 'Unable to delete member.');
  }
});

app.get('/api/admin/institutions/:instId/report', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!requireAdminAuth(authCtx, res)) return;
  try {
    const instId = normalizeInstitutionId(req.params.instId);
    assertOwnsInstitutionOrSuper(authCtx, instId);
    res.json({ report: getInstitutionReport(instId) });
  } catch (err) {
    sendRouteError(res, err, 'Unable to compute report.');
  }
});

app.get('/api/admin/sms-outbox', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!requireAdminAuth(authCtx, res)) return;
  const ownedIds = authCtx.isSuperAdmin
    ? undefined
    : listInstitutionsForAdmin(authCtx.user.uid, false).map((i) => i.id);
  const messages =
    ownedIds && ownedIds.length === 0 ? [] : getAdminSmsSandboxOutbox(ownedIds);
  res.json({
    twilioConfigured: isTwilioConfigured(),
    messages,
  });
});

// --- Institution-Scoped Classroom Workspace Routes ---

app.get('/api/workspace/bootstrap', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    const selectedClassId =
      typeof req.query.selectedClassId === 'string' ? req.query.selectedClassId : undefined;
    const data = getWorkspaceBootstrap({
      institutionId: scope.institutionId,
      uid: scope.uid,
      memberUserId: scope.memberUserId,
      role: scope.role,
      enrolledSubjects: scope.enrolledSubjects,
      assignedClasses: scope.assignedClasses,
      selectedClassId,
    });
    res.json(data);
  } catch (err) {
    sendRouteError(res, err, 'Failed to load workspace.');
  }
});

app.post('/api/workspace/classes', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Students cannot create classes.' });
      return;
    }
    const body = (req.body ?? {}) as {
      subject?: string;
      className?: string;
      topic?: string;
      mode?: ClassMode;
      scheduledDate?: string;
      scheduledTime?: string;
      lessonNotes?: string;
    };
    const cls = createInstitutionClass({
      institutionId: scope.institutionId,
      teacherId: scope.uid,
      teacherName: scope.displayName,
      subject: String(body.subject || ''),
      className: String(body.className || ''),
      topic: String(body.topic || ''),
      mode: body.mode === 'physical' ? 'physical' : 'online',
      scheduledDate: String(body.scheduledDate || ''),
      scheduledTime: String(body.scheduledTime || ''),
      lessonNotes: body.lessonNotes,
    });
    broadcastInstitutionRefresh(scope.institutionId);
    res.json({ cls });
  } catch (err) {
    sendRouteError(res, err, 'Unable to create class.');
  }
});

app.patch('/api/workspace/classes/:classId/status', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const { status } = (req.body ?? {}) as { status?: ClassStatus };
    if (!status || !['upcoming', 'live', 'paused', 'ended'].includes(status)) {
      res.status(400).json({ error: 'Invalid class status.' });
      return;
    }
    const cls = updateInstitutionClassStatus({
      institutionId: scope.institutionId,
      classId: req.params.classId,
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
      status,
    });
    broadcastInstitutionRefresh(scope.institutionId);
    res.json({ cls });
  } catch (err) {
    sendRouteError(res, err, 'Unable to update class status.');
  }
});

app.patch('/api/workspace/classes/:classId/notes', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const { lessonNotes } = (req.body ?? {}) as { lessonNotes?: string };
    const cls = updateInstitutionClassNotes({
      institutionId: scope.institutionId,
      classId: req.params.classId,
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
      lessonNotes: String(lessonNotes || ''),
    });
    res.json({ cls });
  } catch (err) {
    sendRouteError(res, err, 'Unable to update notes.');
  }
});

app.post('/api/workspace/classes/:classId/topics', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const { title } = (req.body ?? {}) as { title?: string };
    if (!title?.trim()) {
      res.status(400).json({ error: 'Topic title is required.' });
      return;
    }
    const topic = addInstitutionClassTopic({
      institutionId: scope.institutionId,
      classId: req.params.classId,
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
      title,
    });
    res.json({ topic });
  } catch (err) {
    sendRouteError(res, err, 'Unable to add topic.');
  }
});

app.patch('/api/workspace/classes/:classId/active-topic', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const { topicId } = (req.body ?? {}) as { topicId?: string };
    const cls = setInstitutionActiveTopic({
      institutionId: scope.institutionId,
      classId: req.params.classId,
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
      topicId: String(topicId || ''),
    });
    res.json({ cls });
  } catch (err) {
    sendRouteError(res, err, 'Unable to set active topic.');
  }
});

app.post('/api/workspace/classes/:classId/topics/:topicId/ai', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const body = (req.body ?? {}) as {
      kit?: Parameters<typeof saveInstitutionTopicAi>[0]['kit'];
    };
    if (!body.kit) {
      res.status(400).json({ error: 'AI kit payload is required.' });
      return;
    }
    const topic = saveInstitutionTopicAi({
      institutionId: scope.institutionId,
      classId: req.params.classId,
      topicId: req.params.topicId,
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
      kit: body.kit,
    });
    res.json({ topic });
  } catch (err) {
    sendRouteError(res, err, 'Unable to save AI support.');
  }
});

app.post('/api/workspace/attendance/join', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    const body = (req.body ?? {}) as {
      classId?: string;
      joinCode?: string;
      tabSessionId?: string;
    };
    const attendance = joinInstitutionLiveClass({
      institutionId: scope.institutionId,
      studentId: scope.uid,
      classId: body.classId,
      joinCode: body.joinCode,
      tabSessionId: String(body.tabSessionId || 'tab_default'),
    });
    res.json({ attendance });
  } catch (err) {
    sendRouteError(res, err, 'Unable to join classroom.');
  }
});

app.post('/api/workspace/attendance/leave', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    leaveInstitutionLiveClass(scope.uid);
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err, 'Unable to leave classroom.');
  }
});

app.post('/api/workspace/attendance/heartbeat', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    heartbeatInstitutionAttendance(scope.uid);
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err, 'Heartbeat failed.');
  }
});

app.post('/api/workspace/feedback', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    const body = (req.body ?? {}) as {
      classId?: string;
      topicId?: string;
      kind?: PulseKind;
      phase?: 'initial' | 'after';
    };
    if (!body.classId || !body.topicId || !body.kind) {
      res.status(400).json({ error: 'classId, topicId, and kind are required.' });
      return;
    }
    const record = submitInstitutionFeedback({
      institutionId: scope.institutionId,
      classId: body.classId,
      topicId: body.topicId,
      studentId: scope.uid,
      kind: body.kind,
      phase: body.phase,
    });
    res.json({ record });
  } catch (err) {
    sendRouteError(res, err, 'Unable to record feedback.');
  }
});

app.post('/api/workspace/doubts', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    const body = (req.body ?? {}) as {
      classId?: string;
      topicId?: string;
      text?: string;
    };
    if (!body.classId || !body.topicId || !body.text) {
      res.status(400).json({ error: 'classId, topicId, and text are required.' });
      return;
    }
    const doubt = submitInstitutionDoubt({
      institutionId: scope.institutionId,
      classId: body.classId,
      topicId: body.topicId,
      studentId: scope.uid,
      text: body.text,
    });
    res.json({ doubt });
  } catch (err) {
    sendRouteError(res, err, 'Unable to submit doubt.');
  }
});

app.post('/api/workspace/doubts/:doubtId/upvote', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    const doubt = toggleInstitutionDoubtUpvote({
      institutionId: scope.institutionId,
      doubtId: req.params.doubtId,
      studentId: scope.uid,
    });
    res.json({ doubt });
  } catch (err) {
    sendRouteError(res, err, 'Unable to upvote doubt.');
  }
});

app.patch('/api/workspace/doubts/:doubtId', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const body = (req.body ?? {}) as { addressed?: boolean; aiQuickAnswer?: string };
    const doubt = updateInstitutionDoubtTeacherAction({
      institutionId: scope.institutionId,
      doubtId: req.params.doubtId,
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
      addressed: body.addressed,
      aiQuickAnswer: body.aiQuickAnswer,
    });
    res.json({ doubt });
  } catch (err) {
    sendRouteError(res, err, 'Unable to update doubt.');
  }
});

app.post('/api/workspace/quizzes', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const body = (req.body ?? {}) as {
      classId?: string;
      topicId?: string;
      topicTitle?: string;
      beforeUnderstandingPct?: number;
      beforeTotalVotes?: number;
      questions?: PracticeQuestion[];
    };
    const quiz = launchInstitutionFollowUpQuiz({
      institutionId: scope.institutionId,
      classId: String(body.classId || ''),
      topicId: String(body.topicId || ''),
      topicTitle: String(body.topicTitle || ''),
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
      beforeUnderstandingPct: Number(body.beforeUnderstandingPct || 0),
      beforeTotalVotes: Number(body.beforeTotalVotes || 0),
      questions: body.questions ?? [],
    });
    res.json({ quiz });
  } catch (err) {
    sendRouteError(res, err, 'Unable to launch follow-up quiz.');
  }
});

app.post('/api/workspace/quizzes/:quizId/close', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const body = (req.body ?? {}) as { classId?: string };
    closeInstitutionFollowUpQuiz({
      institutionId: scope.institutionId,
      classId: String(body.classId || ''),
      quizId: req.params.quizId,
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
    });
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err, 'Unable to close quiz.');
  }
});

app.post('/api/workspace/quizzes/:quizId/submit', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    const body = (req.body ?? {}) as {
      classId?: string;
      understandingAfter?: 'clear' | 'still_unsure';
      answers?: number[];
    };
    const progress = submitInstitutionQuizResponse({
      institutionId: scope.institutionId,
      studentId: scope.uid,
      classId: String(body.classId || ''),
      quizId: req.params.quizId,
      understandingAfter: body.understandingAfter === 'still_unsure' ? 'still_unsure' : 'clear',
      answers: Array.isArray(body.answers) ? body.answers : [],
    });
    res.json({ progress });
  } catch (err) {
    sendRouteError(res, err, 'Unable to submit quiz.');
  }
});

app.post('/api/workspace/recordings/init', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const body = (req.body ?? {}) as {
      recordingId?: string;
      classId?: string;
      accessScope?: 'enrolled_subject' | 'restricted_list';
      allowedStudentIds?: string[];
      retentionDays?: number;
      topic?: string;
      recordedDate?: string;
    };
    const recording = createInstitutionRecording({
      institutionId: scope.institutionId,
      recordingId: String(body.recordingId || ''),
      classId: String(body.classId || ''),
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
      accessScope: body.accessScope === 'restricted_list' ? 'restricted_list' : 'enrolled_subject',
      allowedStudentIds: body.allowedStudentIds,
      retentionDays: body.retentionDays,
      topic: body.topic,
      recordedDate: body.recordedDate,
    });
    broadcastInstitutionRefresh(scope.institutionId);
    res.json({ recording });
  } catch (err) {
    sendRouteError(res, err, 'Unable to initialize recording.');
  }
});

app.patch('/api/workspace/recordings/:recordingId', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const body = (req.body ?? {}) as {
      status?: RecordingStatus;
      durationSec?: number;
      fileSizeBytes?: number;
      thumbnailPath?: string;
      failureReason?: string;
      accessScope?: 'enrolled_subject' | 'restricted_list';
      allowedStudentIds?: string[];
      retentionDays?: number;
    };
    if (body.status === 'AVAILABLE') {
      const savedSize = getSavedRecordingMediaSize(req.params.recordingId);
      if (savedSize < 128) {
        res.status(400).json({ error: 'Recording video file has not been saved to storage yet.' });
        return;
      }
    }
    const recording = updateInstitutionRecording({
      institutionId: scope.institutionId,
      recordingId: req.params.recordingId,
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
      ...body,
    });
    broadcastInstitutionRefresh(scope.institutionId);
    res.json({ recording });
  } catch (err) {
    sendRouteError(res, err, 'Unable to update recording.');
  }
});

app.post('/api/workspace/recordings/:recordingId/progress', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    const body = (req.body ?? {}) as {
      lastPositionSec?: number;
      durationSec?: number;
      completed?: boolean;
    };
    const progress = saveInstitutionVideoProgress({
      institutionId: scope.institutionId,
      studentId: scope.uid,
      recordingId: req.params.recordingId,
      lastPositionSec: Number(body.lastPositionSec || 0),
      durationSec: Number(body.durationSec || 0),
      completed: Boolean(body.completed),
    });
    broadcastInstitutionRefresh(scope.institutionId);
    res.json({ progress });
  } catch (err) {
    sendRouteError(res, err, 'Unable to save video progress.');
  }
});

// --- Study Materials & Notes Management ---

app.post('/api/workspace/classes/:classId/materials', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const body = (req.body ?? {}) as {
      title?: string;
      description?: string;
      kind?: 'file' | 'link';
      externalUrl?: string;
      fileName?: string;
      mimeType?: string;
    };
    const material = createClassMaterial({
      institutionId: scope.institutionId,
      classId: req.params.classId,
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
      title: String(body.title || ''),
      description: body.description,
      kind: body.kind === 'link' ? 'link' : 'file',
      externalUrl: body.externalUrl,
      fileName: body.fileName,
      mimeType: body.mimeType,
    });
    broadcastInstitutionRefresh(scope.institutionId);
    res.json({ material });
  } catch (err) {
    sendRouteError(res, err, 'Unable to create study material.');
  }
});

app.delete('/api/workspace/materials/:materialId', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    deleteClassMaterial({
      institutionId: scope.institutionId,
      materialId: req.params.materialId,
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
    });
    broadcastInstitutionRefresh(scope.institutionId);
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err, 'Unable to delete study material.');
  }
});

// --- Post-Class 20-Question Quiz & Teacher Report Routes ---

app.get('/api/workspace/classes/:classId/eligible-students', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const eligibleStudents = getEligibleStudentsForClass(scope.institutionId, req.params.classId);
    res.json({ eligibleStudents });
  } catch (err) {
    sendRouteError(res, err, 'Unable to load eligible students.');
  }
});

app.post('/api/workspace/post-class-quizzes', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const body = (req.body ?? {}) as {
      quizId?: string;
      classId?: string;
      title?: string;
      sourceMode?: 'manual' | 'uploaded' | 'ai_assisted' | 'mixed';
      publish?: boolean;
      allowRetakes?: boolean;
      questions?: PostClassQuizQuestion[];
    };
    const quiz = saveOrPublishPostClassQuiz({
      institutionId: scope.institutionId,
      quizId: body.quizId,
      classId: String(body.classId || ''),
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
      title: body.title,
      sourceMode: body.sourceMode,
      publish: Boolean(body.publish),
      allowRetakes: typeof body.allowRetakes === 'boolean' ? body.allowRetakes : undefined,
      questions: Array.isArray(body.questions) ? body.questions : [],
    });
    broadcastInstitutionRefresh(scope.institutionId);
    res.json({ quiz });
  } catch (err) {
    sendRouteError(res, err, 'Unable to save post-class quiz.');
  }
});

app.patch('/api/workspace/post-class-quizzes/:quizId/settings', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const body = (req.body ?? {}) as { allowRetakes?: boolean };
    const quiz = updatePostClassQuizSettings({
      institutionId: scope.institutionId,
      quizId: req.params.quizId,
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
      allowRetakes: Boolean(body.allowRetakes),
    });
    broadcastInstitutionRefresh(scope.institutionId);
    res.json({ quiz });
  } catch (err) {
    sendRouteError(res, err, 'Unable to update quiz retake policy.');
  }
});

app.delete('/api/workspace/post-class-quizzes/:quizId', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    deletePostClassQuiz({
      institutionId: scope.institutionId,
      quizId: req.params.quizId,
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
    });
    broadcastInstitutionRefresh(scope.institutionId);
    res.json({ ok: true });
  } catch (err) {
    sendRouteError(res, err, 'Unable to delete quiz.');
  }
});

app.get('/api/workspace/post-class-quizzes/:quizId/report', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (scope.role === 'student') {
      res.status(403).json({ error: 'Access denied: Teacher permission required.' });
      return;
    }
    const report = getPostClassQuizReportForTeacher({
      institutionId: scope.institutionId,
      quizId: req.params.quizId,
      callerUid: scope.uid,
      isAdmin: scope.isAdmin,
    });
    res.json({ report });
  } catch (err) {
    sendRouteError(res, err, 'Unable to load quiz performance report.');
  }
});

app.post('/api/workspace/post-class-quizzes/:quizId/submit', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  try {
    const scope = resolveWorkspaceScope(authCtx, req);
    if (authCtx.type === 'otp' && authCtx.member.role !== 'student') {
      res.status(403).json({ error: 'Only students can submit post-class quizzes.' });
      return;
    }
    const body = (req.body ?? {}) as { answers?: number[] };
    const submission = submitPostClassQuizAnswers({
      institutionId: scope.institutionId,
      quizId: req.params.quizId,
      studentId: scope.uid,
      studentUserId: authCtx.type === 'otp' ? authCtx.member.userId : scope.uid,
      studentName: scope.displayName,
      answers: Array.isArray(body.answers) ? body.answers : [],
    });
    broadcastInstitutionRefresh(scope.institutionId);
    res.json({ submission });
  } catch (err) {
    sendRouteError(res, err, 'Unable to submit post-class quiz.');
  }
});

// --- Server-Side Gemini AI Routes (Authenticated for Students, Teachers & Admins) ---

app.post('/api/ai/topic-support', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  if (authCtx.type === 'otp' && authCtx.member.role === 'student') {
    res.status(403).json({ error: 'Access denied: Teacher permission required.' });
    return;
  }

  const { subject, className, topicTitle, confusedPct, needExamplePct, tooFastPct, doubts } =
    req.body as {
      subject?: string;
      className?: string;
      topicTitle?: string;
      confusedPct?: number;
      needExamplePct?: number;
      tooFastPct?: number;
      doubts?: string[];
    };

  if (!topicTitle) {
    res.status(400).json({ error: 'topicTitle is required.' });
    return;
  }

  try {
    const kit = await generateTopicSupportKit({
      subject: String(subject || 'Classroom Lecture').slice(0, 100),
      className: String(className || 'Live Class').slice(0, 140),
      topicTitle: String(topicTitle).slice(0, 200),
      confusedPct: Number(confusedPct || 0),
      needExamplePct: Number(needExamplePct || 0),
      tooFastPct: Number(tooFastPct || 0),
      doubts: Array.isArray(doubts) ? doubts.map((d) => String(d).slice(0, 400)).slice(0, 5) : [],
    });
    res.json({ kit });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI generation failed.' });
  }
});

app.post('/api/ai/doubt-answer', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  if (authCtx.type === 'otp' && authCtx.member.role === 'student') {
    res.status(403).json({ error: 'Access denied: Teacher permission required.' });
    return;
  }

  const { subject, topicTitle, doubtText } = req.body as {
    subject?: string;
    topicTitle?: string;
    doubtText?: string;
  };
  if (!doubtText) {
    res.status(400).json({ error: 'doubtText is required.' });
    return;
  }
  try {
    const answer = await generateDoubtAnswer({
      subject: String(subject || 'Class').slice(0, 100),
      topicTitle: String(topicTitle || 'Topic').slice(0, 200),
      doubtText: String(doubtText).slice(0, 500),
    });
    res.json({ answer });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI answer failed.' });
  }
});

app.post('/api/ai/tutor', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;

  const { subject, topic, question } = req.body as {
    subject?: string;
    topic?: string;
    question?: string;
  };
  if (!question || !question.trim()) {
    res.status(400).json({ error: 'Please enter a question for the AI Tutor.' });
    return;
  }
  try {
    const result = await generateStudentTutorHelp({
      subject: String(subject || 'General').slice(0, 100),
      topic: String(topic || 'Concept Review').slice(0, 200),
      question: String(question).slice(0, 600),
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI Tutor failed.' });
  }
});

app.post('/api/ai/post-class-quiz', async (req, res) => {
  const authCtx = await requirePortalAuth(req, res);
  if (!authCtx) return;
  if (authCtx.type === 'otp' && authCtx.member.role === 'student') {
    res.status(403).json({ error: 'Access denied: Teacher permission required.' });
    return;
  }

  const { subject, className, topics, lessonNotes, doubts } = (req.body ?? {}) as {
    subject?: string;
    className?: string;
    topics?: string[];
    lessonNotes?: string;
    doubts?: string[];
  };

  const cleanTopics = Array.isArray(topics)
    ? topics.map((t) => String(t).trim().slice(0, 200)).filter(Boolean).slice(0, 20)
    : [];
  if (cleanTopics.length === 0) {
    res.status(400).json({ error: 'At least one lesson topic is required to generate quiz questions.' });
    return;
  }

  try {
    const questions = await generatePostClassQuizQuestions({
      subject: String(subject || 'Online Class').slice(0, 100),
      className: String(className || 'Class Session').slice(0, 140),
      topics: cleanTopics,
      lessonNotes: lessonNotes ? String(lessonNotes).slice(0, 3000) : undefined,
      doubts: Array.isArray(doubts) ? doubts.map((d) => String(d).slice(0, 300)).slice(0, 10) : [],
    });
    res.json({ questions });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI quiz generation failed.' });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// Ensure unmatched /api/* endpoints NEVER fall through to Vite/SPA HTML (prevents "Unexpected token <")
app.use('/api', (req, res) => {
  res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
});

// Global Express JSON error middleware (catches malformed JSON, payload limit errors, etc.)
app.use(
  (
    err: unknown,
    req: express.Request,
    res: express.Response,
    next: express.NextFunction,
  ) => {
    if (!req.path.startsWith('/api')) {
      next(err);
      return;
    }
    if (res.headersSent) return;
    const errObj = err as { type?: string; status?: number; statusCode?: number; message?: string };
    if (errObj?.type === 'entity.too.large') {
      res.status(413).json({ error: 'Uploaded file exceeds the maximum allowed size limit.' });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ error: 'Invalid JSON request payload.' });
      return;
    }
    const status =
      typeof errObj?.statusCode === 'number'
        ? errObj.statusCode
        : typeof errObj?.status === 'number'
          ? errObj.status
          : 500;
    res.status(status).json({ error: err instanceof Error ? err.message : 'Internal server error.' });
  },
);

// --- WebSocket Signaling & Workspace Real-Time Sync ---
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

interface RoomPeer {
  ws: WebSocket;
  classId: string;
  institutionId: string;
  uid: string;
  role: 'teacher' | 'student';
  displayName: string;
}

const peers = new Map<WebSocket, RoomPeer>();

function broadcastRoom(classId: string, payload: unknown, excludeWs?: WebSocket): void {
  if (!classId) return;
  const raw = JSON.stringify(payload);
  for (const peer of peers.values()) {
    if (peer.classId === classId && peer.ws !== excludeWs && peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(raw);
    }
  }
}

function broadcastInstitutionRefresh(institutionId: string): void {
  const norm = normalizeInstitutionId(institutionId);
  if (!norm) return;
  const raw = JSON.stringify({ type: 'workspace:refresh', institutionId: norm });
  for (const peer of peers.values()) {
    if (peer.institutionId === norm && peer.ws.readyState === WebSocket.OPEN) {
      peer.ws.send(raw);
    }
  }
}

function getRoomParticipants(classId: string) {
  const out: Array<{ uid: string; role: 'teacher' | 'student'; displayName: string }> = [];
  if (!classId) return out;
  for (const peer of peers.values()) {
    if (peer.classId === classId) {
      out.push({ uid: peer.uid, role: peer.role, displayName: peer.displayName });
    }
  }
  return out;
}

wss.on('connection', (ws, req) => {
  const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
  const classId = (url.searchParams.get('classId') || '').trim();
  const institutionId = normalizeInstitutionId(url.searchParams.get('institutionId') || '');
  const uid = (url.searchParams.get('uid') || '').trim();
  const role = url.searchParams.get('role') === 'teacher' ? 'teacher' : 'student';
  const displayName = (url.searchParams.get('name') || 'Participant').slice(0, 60);

  if ((!classId && !institutionId) || !uid) {
    ws.close();
    return;
  }

  const peer: RoomPeer = { ws, classId, institutionId, uid, role, displayName };
  peers.set(ws, peer);

  if (classId) {
    broadcastRoom(classId, {
      type: 'room:participants',
      participants: getRoomParticipants(classId),
    });
  }

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString()) as {
        type: string;
        targetUid?: string;
        sdp?: unknown;
        candidate?: unknown;
        recordingActive?: boolean;
      };
      if (classId && (msg.type === 'signal:offer' || msg.type === 'signal:answer' || msg.type === 'signal:ice')) {
        for (const other of peers.values()) {
          if (other.classId === classId && other.uid === msg.targetUid && other.ws.readyState === WebSocket.OPEN) {
            other.ws.send(
              JSON.stringify({
                ...msg,
                fromUid: uid,
                fromName: displayName,
                fromRole: role,
              }),
            );
          }
        }
      } else if (classId && msg.type === 'recording:notice' && role === 'teacher') {
        broadcastRoom(
          classId,
          { type: 'recording:notice', recordingActive: Boolean(msg.recordingActive) },
          ws,
        );
      }
    } catch {
      // Ignore malformed signaling packets
    }
  });

  ws.on('close', () => {
    peers.delete(ws);
    if (classId) {
      broadcastRoom(classId, {
        type: 'room:participants',
        participants: getRoomParticipants(classId),
      });
    }
  });
});

async function start(): Promise<void> {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`ClassPulse AI listening on http://0.0.0.0:${PORT}`);
  });
}

start();
