import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User as FirebaseUser } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  BLUEPRINT_LIMITS,
  clampStr,
  generateJoinCode,
  makeSafeId,
} from './validation';
import {
  normalizeClassRecordingStatus,
  normalizeRecordingStatus,
  type AiSupportKit,
  type AnonymousDoubtRecord,
  type ClassAttendanceRecord,
  type ClassMode,
  type ClassRecordingRecord,
  type ClassroomClass,
  type ClassStatus,
  type ClassTopic,
  type Institution,
  type InstitutionMember,
  type LearningProgressRecord,
  type PortalMode,
  type PracticeQuestion,
  type PulseKind,
  type QuizRecord,
  type RecordingStatus,
  type StudentFeedbackRecord,
  type StudentProfile,
  type TeacherProfile,
  type UserProfile,
} from '../../shared/types';

export const TAB_SESSION_ID = (() => {
  const key = 'classpulse_tab_session_id';
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    const created = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    sessionStorage.setItem(key, created);
    return created;
  } catch {
    return `tab_${Math.random().toString(36).slice(2, 10)}`;
  }
})();

export function isAdminEmail(email?: string | null): boolean {
  return email?.toLowerCase() === 'yashaswinihb8@gmail.com';
}

export async function ensureUserAndRoleProfiles(fbUser: FirebaseUser): Promise<{
  userProfile: UserProfile;
  teacherProfile: TeacherProfile | null;
  studentProfile: StudentProfile | null;
}> {
  const uid = fbUser.uid;
  const userRef = doc(db, 'Users', uid);
  const teacherRef = doc(db, 'Teachers', uid);
  const studentRef = doc(db, 'Students', uid);
  const isOwnerAdmin = isAdminEmail(fbUser.email) && fbUser.emailVerified;

  try {
    const userSnap = await getDoc(userRef);
    const displayName = clampStr(fbUser.displayName || fbUser.email?.split('@')[0] || 'User', BLUEPRINT_LIMITS.MAX_NAME_LEN);
    const email = clampStr(fbUser.email || '', 200);

    let userProfile: UserProfile;
    if (!userSnap.exists()) {
      userProfile = {
        uid,
        displayName,
        email,
        role: isOwnerAdmin ? 'admin' : 'student',
        activePortal: isOwnerAdmin ? 'teacher' : 'student',
        ...(fbUser.photoURL ? { photoUrl: clampStr(fbUser.photoURL, 500) } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(userRef, userProfile);
    } else {
      userProfile = userSnap.data() as UserProfile;
    }

    // Public users cannot self-register into verified Student or Teacher directories.
    // Only Super Admin auto-provisions admin/teacher/student profiles; other institutions use Admin registration.
    let studentProfile: StudentProfile | null = null;
    const stuSnap = await getDoc(studentRef);
    if (stuSnap.exists()) {
      studentProfile = stuSnap.data() as StudentProfile;
    } else if (isOwnerAdmin) {
      studentProfile = {
        uid,
        name: displayName,
        rollNumber: '',
        enrolledSubjects: ['Mathematics', 'Physics', 'Chemistry', 'Computer Science'],
        createdAt: serverTimestamp(),
      };
      await setDoc(studentRef, studentProfile);
    }

    let teacherProfile: TeacherProfile | null = null;
    const teachSnap = await getDoc(teacherRef);
    if (teachSnap.exists()) {
      teacherProfile = teachSnap.data() as TeacherProfile;
    } else if (isOwnerAdmin) {
      teacherProfile = {
        uid,
        name: displayName,
        department: 'STEM & Computing',
        bio: 'Lead Instructor',
        verified: true,
        createdAt: serverTimestamp(),
      };
      await setDoc(teacherRef, teacherProfile);
    }

    return { userProfile, teacherProfile, studentProfile };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `Users/${uid}`);
  }
}

export async function syncInstitutionToFirestore(inst: Institution): Promise<void> {
  try {
    const ref = doc(db, 'Institutions', inst.id);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        name: inst.name,
        type: inst.type,
        adminEmail: inst.adminEmail,
        adminName: inst.adminName,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: inst.id,
        name: inst.name,
        type: inst.type,
        adminUid: inst.adminUid,
        adminEmail: inst.adminEmail,
        adminName: inst.adminName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-blocking sync to Cloud Firestore mirror
  }
}

export async function syncInstitutionMemberToFirestore(member: InstitutionMember): Promise<void> {
  try {
    const ref = doc(db, 'Institutions', member.institutionId, 'Members', member.id);
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        userId: member.userId,
        role: member.role,
        name: member.name,
        mobileNumber: member.mobileNumber,
        rollOrDept: member.rollOrDept,
        assignedSubjects: member.assignedSubjects,
        assignedClasses: member.assignedClasses,
        status: member.status,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: member.id,
        institutionId: member.institutionId,
        userId: member.userId,
        role: member.role,
        name: member.name,
        mobileNumber: member.mobileNumber,
        rollOrDept: member.rollOrDept,
        assignedSubjects: member.assignedSubjects,
        assignedClasses: member.assignedClasses,
        status: member.status,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch {
    // Non-blocking sync to Cloud Firestore mirror
  }
}

export async function deleteInstitutionMemberFromFirestore(
  institutionId: string,
  memberId: string,
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'Institutions', institutionId, 'Members', memberId));
  } catch {
    // Non-blocking sync
  }
}

export async function fetchAdminInstitutionsFromFirestore(
  adminUid: string,
  isSuperAdminUser: boolean,
): Promise<Institution[]> {
  try {
    const colRef = collection(db, 'Institutions');
    const q = isSuperAdminUser ? query(colRef) : query(colRef, where('adminUid', '==', adminUid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: String(data.id || d.id),
        name: String(data.name || ''),
        type: data.type === 'College' ? 'College' : 'School',
        adminUid: String(data.adminUid || adminUid),
        adminEmail: String(data.adminEmail || ''),
        adminName: String(data.adminName || ''),
        createdAt: '',
        updatedAt: '',
      };
    });
  } catch {
    return [];
  }
}

export async function fetchInstitutionMembersFromFirestore(
  institutionId: string,
): Promise<InstitutionMember[]> {
  try {
    const snap = await getDocs(collection(db, 'Institutions', institutionId, 'Members'));
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: String(data.id || d.id),
        institutionId: String(data.institutionId || institutionId),
        userId: String(data.userId || ''),
        role: data.role === 'teacher' ? 'teacher' : 'student',
        name: String(data.name || ''),
        mobileNumber: String(data.mobileNumber || ''),
        rollOrDept: String(data.rollOrDept || ''),
        assignedSubjects: Array.isArray(data.assignedSubjects)
          ? data.assignedSubjects.map(String)
          : [],
        assignedClasses: Array.isArray(data.assignedClasses)
          ? data.assignedClasses.map(String)
          : [],
        status: data.status === 'deactivated' ? 'deactivated' : 'active',
        createdAt: '',
        updatedAt: '',
      };
    });
  } catch {
    return [];
  }
}

export async function switchActivePortal(uid: string, portal: PortalMode): Promise<void> {
  try {
    await updateDoc(doc(db, 'Users', uid), {
      activePortal: portal,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `Users/${uid}`);
  }
}

export async function updateStudentProfile(
  uid: string,
  input: { name: string; rollNumber: string; enrolledSubjects: string[] },
): Promise<void> {
  try {
    const cleanSubjects = input.enrolledSubjects
      .map((s) => clampStr(s, BLUEPRINT_LIMITS.MAX_SUBJECT_LEN))
      .filter(Boolean)
      .slice(0, BLUEPRINT_LIMITS.MAX_ENROLLED_SUBJECTS);
    await updateDoc(doc(db, 'Students', uid), {
      name: clampStr(input.name, BLUEPRINT_LIMITS.MAX_NAME_LEN),
      rollNumber: clampStr(input.rollNumber, 40),
      enrolledSubjects: cleanSubjects,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `Students/${uid}`);
  }
}

export async function requestTeacherAccess(
  uid: string,
  input: { name: string; department: string; bio: string },
): Promise<void> {
  try {
    await setDoc(doc(db, 'Teachers', uid), {
      uid,
      name: clampStr(input.name, BLUEPRINT_LIMITS.MAX_NAME_LEN),
      department: clampStr(input.department, BLUEPRINT_LIMITS.MAX_NAME_LEN),
      bio: clampStr(input.bio, 400),
      verified: false,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `Teachers/${uid}`);
  }
}

export async function approveTeacher(teacherUid: string, verified: boolean): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'Teachers', teacherUid), { verified });
    batch.update(doc(db, 'Users', teacherUid), {
      role: verified ? 'teacher' : 'student',
      activePortal: verified ? 'teacher' : 'student',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `Teachers/${teacherUid}`);
  }
}

// --- Class Management ---

export async function createClassSession(input: {
  teacherId: string;
  teacherName: string;
  subject: string;
  className: string;
  topic: string;
  mode: ClassMode;
  scheduledDate: string;
  scheduledTime: string;
  lessonNotes?: string;
}): Promise<ClassroomClass> {
  const classId = makeSafeId('cls');
  const topicId = makeSafeId('top');
  const joinCode = generateJoinCode();

  const classDoc: ClassroomClass = {
    id: classId,
    teacherId: input.teacherId,
    teacherName: clampStr(input.teacherName, BLUEPRINT_LIMITS.MAX_NAME_LEN),
    subject: clampStr(input.subject, BLUEPRINT_LIMITS.MAX_SUBJECT_LEN),
    className: clampStr(input.className, BLUEPRINT_LIMITS.MAX_CLASS_NAME_LEN),
    topic: clampStr(input.topic, BLUEPRINT_LIMITS.MAX_TOPIC_LEN),
    activeTopicId: topicId,
    mode: input.mode,
    status: 'upcoming',
    scheduledDate: clampStr(input.scheduledDate, 20),
    scheduledTime: clampStr(input.scheduledTime, 20),
    joinCode,
    connectedCount: 0,
    recordingStatus: 'IDLE',
    lessonNotes: clampStr(input.lessonNotes || '', BLUEPRINT_LIMITS.MAX_NOTES_LEN),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const topicDoc: ClassTopic = {
    id: topicId,
    classId,
    teacherId: input.teacherId,
    title: clampStr(input.topic, BLUEPRINT_LIMITS.MAX_TOPIC_LEN),
    order: 1,
    status: 'active',
    createdAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'Classes', classId), classDoc);
    batch.set(doc(db, 'Classes', classId, 'Topics', topicId), topicDoc);
    await batch.commit();
    return classDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `Classes/${classId}`);
  }
}

export async function updateClassStatus(
  classId: string,
  status: ClassStatus,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'Classes', classId), {
      status,
      ...(status === 'ended' ? { connectedCount: 0 } : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `Classes/${classId}`);
  }
}

export async function updateClassNotes(classId: string, lessonNotes: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'Classes', classId), {
      lessonNotes: clampStr(lessonNotes, BLUEPRINT_LIMITS.MAX_NOTES_LEN),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `Classes/${classId}`);
  }
}

export async function addClassTopic(input: {
  classId: string;
  teacherId: string;
  title: string;
  order: number;
}): Promise<ClassTopic> {
  const topicId = makeSafeId('top');
  const cleanTitle = clampStr(input.title, BLUEPRINT_LIMITS.MAX_TOPIC_LEN);
  const topicDoc: ClassTopic = {
    id: topicId,
    classId: input.classId,
    teacherId: input.teacherId,
    title: cleanTitle,
    order: input.order,
    status: 'active',
    createdAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'Classes', input.classId, 'Topics', topicId), topicDoc);
    batch.update(doc(db, 'Classes', input.classId), {
      activeTopicId: topicId,
      topic: cleanTitle,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return topicDoc;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `Classes/${input.classId}/Topics/${topicId}`);
  }
}

export async function setActiveClassTopic(
  classId: string,
  topicId: string,
  topicTitle: string,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'Classes', classId), {
      activeTopicId: topicId,
      topic: clampStr(topicTitle, BLUEPRINT_LIMITS.MAX_TOPIC_LEN),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `Classes/${classId}`);
  }
}

export async function saveTopicAiSupport(
  classId: string,
  topicId: string,
  kit: AiSupportKit,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'Classes', classId, 'Topics', topicId), {
      aiSummary: clampStr(kit.summary, 1000),
      aiExplanation: clampStr(kit.intuitiveExplanation, 2500),
      aiExample: clampStr(kit.practicalExample, 2500),
      aiTeachingTip: clampStr(kit.teachingTip, 600),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `Classes/${classId}/Topics/${topicId}`);
  }
}

export async function findClassByJoinCode(joinCode: string): Promise<ClassroomClass | null> {
  const normalized = joinCode.trim().toUpperCase();
  if (!normalized) return null;
  try {
    const q = query(
      collection(db, 'Classes'),
      where('joinCode', '==', normalized),
      limit(1),
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;
    return snap.docs[0].data() as ClassroomClass;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'Classes');
  }
}

// --- ONE STUDENT - ONE LIVE CLASS RULE (Atomic Transaction + Security Rule) ---

export async function joinLiveClass(
  studentUid: string,
  classId: string,
): Promise<ClassAttendanceRecord> {
  const attendanceRef = doc(db, 'ClassAttendance', studentUid);
  const targetClassRef = doc(db, 'Classes', classId);

  const result = await runTransaction(db, async (tx) => {
    const classSnap = await tx.get(targetClassRef);
    if (!classSnap.exists()) {
      throw new Error('This classroom session no longer exists.');
    }
    const targetClass = classSnap.data() as ClassroomClass;
    if (targetClass.status !== 'live') {
      throw new Error(
        targetClass.status === 'upcoming'
          ? `${targetClass.subject} has not started yet. Wait for your teacher to start the class.`
          : `${targetClass.subject} is currently ${targetClass.status}.`,
      );
    }

    const attSnap = await tx.get(attendanceRef);
    if (attSnap.exists()) {
      const existingAtt = attSnap.data() as ClassAttendanceRecord;
      if (existingAtt.status === 'active' && existingAtt.classId !== classId) {
        const prevClassSnap = await tx.get(doc(db, 'Classes', existingAtt.classId));
        const prevClass = prevClassSnap.exists()
          ? (prevClassSnap.data() as ClassroomClass)
          : null;

        const heartbeatTs = existingAtt.lastHeartbeatAt as Timestamp | undefined;
        const heartbeatAgeMs = heartbeatTs
          ? Date.now() - heartbeatTs.toMillis()
          : 0;
        const isLockFresh = heartbeatAgeMs < 5 * 60 * 1000;

        if (prevClass && prevClass.status === 'live' && isLockFresh) {
          throw new Error(
            `You are already attending ${existingAtt.subject}. Please finish or leave your current class before joining another class.`,
          );
        }
      }

      if (existingAtt.status === 'active' && existingAtt.classId === classId) {
        // Same class reconnect/refresh: update heartbeat & tabSessionId without double counting
        const updatedRecord: ClassAttendanceRecord = {
          ...existingAtt,
          tabSessionId: TAB_SESSION_ID,
          lastHeartbeatAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        tx.update(attendanceRef, {
          tabSessionId: TAB_SESSION_ID,
          lastHeartbeatAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return updatedRecord;
      }

      // Previous lock was left, ended, paused, or expired -> acquire new lock atomically
      const newRecord: ClassAttendanceRecord = {
        studentId: studentUid,
        classId: targetClass.id,
        subject: targetClass.subject,
        className: targetClass.className,
        status: 'active',
        tabSessionId: TAB_SESSION_ID,
        joinedAt: serverTimestamp(),
        lastHeartbeatAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      tx.update(attendanceRef, newRecord);
      tx.update(targetClassRef, {
        connectedCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      return newRecord;
    }

    // First time attending any class
    const freshRecord: ClassAttendanceRecord = {
      studentId: studentUid,
      classId: targetClass.id,
      subject: targetClass.subject,
      className: targetClass.className,
      status: 'active',
      tabSessionId: TAB_SESSION_ID,
      joinedAt: serverTimestamp(),
      lastHeartbeatAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    tx.set(attendanceRef, freshRecord);
    tx.update(targetClassRef, {
      connectedCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    return freshRecord;
  });

  return result;
}

export async function leaveLiveClass(studentUid: string): Promise<void> {
  const attendanceRef = doc(db, 'ClassAttendance', studentUid);

  try {
    await runTransaction(db, async (tx) => {
      const attSnap = await tx.get(attendanceRef);
      if (!attSnap.exists()) return;
      const att = attSnap.data() as ClassAttendanceRecord;
      if (att.status !== 'active') return;

      const classRef = doc(db, 'Classes', att.classId);
      const classSnap = await tx.get(classRef);

      tx.update(attendanceRef, {
        status: 'left',
        lastHeartbeatAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (classSnap.exists()) {
        const cls = classSnap.data() as ClassroomClass;
        if ((cls.connectedCount ?? 0) > 0) {
          tx.update(classRef, {
            connectedCount: increment(-1),
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `ClassAttendance/${studentUid}`);
  }
}

export async function heartbeatLiveAttendance(
  studentUid: string,
  attendance: ClassAttendanceRecord,
): Promise<void> {
  if (attendance.status !== 'active') return;
  try {
    await updateDoc(doc(db, 'ClassAttendance', studentUid), {
      classId: attendance.classId,
      subject: attendance.subject,
      className: attendance.className,
      status: 'active',
      tabSessionId: TAB_SESSION_ID,
      joinedAt: attendance.joinedAt,
      lastHeartbeatAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ignore transient heartbeat errors (e.g. class ended concurrently)
  }
}

// --- Feedback, Anonymous Doubts, Quizzes & Learning Progress ---

export async function submitStudentFeedback(input: {
  classId: string;
  topicId: string;
  studentId: string;
  kind: PulseKind;
  phase?: 'initial' | 'after';
}): Promise<void> {
  const phase = input.phase ?? 'initial';
  const feedbackId = `${input.classId}_${input.topicId}_${input.studentId}_${phase}`.slice(0, 150);
  try {
    await setDoc(doc(db, 'StudentFeedback', feedbackId), {
      id: feedbackId,
      classId: input.classId,
      topicId: input.topicId,
      studentId: input.studentId,
      kind: input.kind,
      phase,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `StudentFeedback/${feedbackId}`);
  }
}

export async function submitAnonymousDoubt(input: {
  classId: string;
  topicId: string;
  studentId: string;
  text: string;
}): Promise<void> {
  const doubtId = makeSafeId('dbt');
  try {
    await setDoc(doc(db, 'AnonymousDoubts', doubtId), {
      id: doubtId,
      classId: input.classId,
      topicId: input.topicId,
      studentId: input.studentId,
      text: clampStr(input.text, BLUEPRINT_LIMITS.MAX_DOUBT_LEN),
      upvoteCount: 1,
      addressed: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `AnonymousDoubts/${doubtId}`);
  }
}

export async function toggleDoubtUpvote(doubtId: string, studentId: string): Promise<void> {
  const doubtRef = doc(db, 'AnonymousDoubts', doubtId);
  const upvoteRef = doc(db, 'AnonymousDoubts', doubtId, 'Upvotes', studentId);

  try {
    const upvoteSnap = await getDoc(upvoteRef);
    const batch = writeBatch(db);
    if (upvoteSnap.exists()) {
      batch.delete(upvoteRef);
      batch.update(doubtRef, {
        upvoteCount: increment(-1),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(upvoteRef, {
        studentId,
        createdAt: serverTimestamp(),
      });
      batch.update(doubtRef, {
        upvoteCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `AnonymousDoubts/${doubtId}`);
  }
}

export async function updateDoubtTeacherAction(
  doubtId: string,
  updates: { addressed?: boolean; aiQuickAnswer?: string },
): Promise<void> {
  try {
    await updateDoc(doc(db, 'AnonymousDoubts', doubtId), {
      ...(typeof updates.addressed === 'boolean' ? { addressed: updates.addressed } : {}),
      ...(updates.aiQuickAnswer !== undefined
        ? { aiQuickAnswer: clampStr(updates.aiQuickAnswer, 1500) }
        : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `AnonymousDoubts/${doubtId}`);
  }
}

export async function launchFollowUpQuiz(input: {
  classId: string;
  topicId: string;
  topicTitle: string;
  teacherId: string;
  beforeUnderstandingPct: number;
  beforeTotalVotes: number;
  questions: PracticeQuestion[];
}): Promise<string> {
  const quizId = makeSafeId('quiz');
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'Quizzes', quizId), {
      id: quizId,
      classId: input.classId,
      topicId: input.topicId,
      topicTitle: clampStr(input.topicTitle, BLUEPRINT_LIMITS.MAX_TOPIC_LEN),
      teacherId: input.teacherId,
      status: 'live',
      beforeUnderstandingPct: Math.max(0, Math.min(100, Math.round(input.beforeUnderstandingPct))),
      beforeTotalVotes: Math.max(0, input.beforeTotalVotes),
      questions: input.questions.slice(0, 5),
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'Classes', input.classId), {
      activeQuizId: quizId,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'Classes', input.classId, 'Topics', input.topicId), {
      status: 're_explained',
    });
    await batch.commit();
    return quizId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `Quizzes/${quizId}`);
  }
}

export async function closeFollowUpQuiz(classId: string, quizId: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'Quizzes', quizId), {
      status: 'closed',
      closedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'Classes', classId), {
      activeQuizId: '',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `Quizzes/${quizId}`);
  }
}

export async function submitQuizResponse(input: {
  studentId: string;
  classId: string;
  subject: string;
  topicId: string;
  quiz: QuizRecord;
  understandingAfter: 'clear' | 'still_unsure';
  answers: number[];
}): Promise<void> {
  let score = 0;
  input.quiz.questions.forEach((q, idx) => {
    if (input.answers[idx] === q.correctIndex) score++;
  });

  const progressId = `${input.studentId}_quiz_${input.quiz.id}`.slice(0, 150);
  const afterFeedbackId = `${input.classId}_${input.topicId}_${input.studentId}_after`.slice(0, 150);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'LearningProgress', progressId), {
      id: progressId,
      studentId: input.studentId,
      classId: input.classId,
      subject: clampStr(input.subject, BLUEPRINT_LIMITS.MAX_SUBJECT_LEN),
      kind: 'quiz_submission',
      quizId: input.quiz.id,
      understandingAfter: input.understandingAfter,
      score,
      totalQuestions: input.quiz.questions.length,
      answers: input.answers.slice(0, 10),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'StudentFeedback', afterFeedbackId), {
      id: afterFeedbackId,
      classId: input.classId,
      topicId: input.topicId,
      studentId: input.studentId,
      kind: input.understandingAfter === 'clear' ? 'understanding' : 'confused',
      phase: 'after',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `LearningProgress/${progressId}`);
  }
}

// --- Class Recordings & Video Resume ---

export async function createRecordingRecord(input: {
  recordingId: string;
  classDoc: ClassroomClass;
  accessScope: 'enrolled_subject' | 'restricted_list';
  allowedStudentIds?: string[];
  retentionDays?: number;
}): Promise<void> {
  const retentionDays = Math.min(365, Math.max(1, input.retentionDays ?? 90));
  const expiresAt = Timestamp.fromMillis(Date.now() + retentionDays * 86_400_000);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'ClassRecordings', input.recordingId), {
      id: input.recordingId,
      ...(input.classDoc.institutionId ? { institutionId: input.classDoc.institutionId } : {}),
      classId: input.classDoc.id,
      teacherId: input.classDoc.teacherId,
      teacherName: input.classDoc.teacherName,
      subject: input.classDoc.subject,
      className: input.classDoc.className,
      topic: input.classDoc.topic,
      recordedDate: input.classDoc.scheduledDate,
      status: 'RECORDING',
      accessScope: input.accessScope,
      allowedStudentIds: (input.allowedStudentIds ?? []).slice(0, BLUEPRINT_LIMITS.MAX_ALLOWED_STUDENTS),
      storagePath: `/api/recordings/${input.recordingId}/stream`,
      durationSec: 0,
      fileSizeBytes: 0,
      consentConfirmed: true,
      retentionDays,
      expiresAt,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'Classes', input.classDoc.id), {
      recordingStatus: 'RECORDING',
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `ClassRecordings/${input.recordingId}`);
  }
}

export async function updateRecordingStatus(
  recordingId: string,
  classId: string,
  updates: {
    status: RecordingStatus;
    durationSec?: number;
    fileSizeBytes?: number;
    thumbnailPath?: string;
    failureReason?: string;
    accessScope?: 'enrolled_subject' | 'restricted_list';
    allowedStudentIds?: string[];
    retentionDays?: number;
  },
): Promise<void> {
  try {
    const batch = writeBatch(db);
    const recPayload: Record<string, unknown> = {
      status: normalizeClassRecordingStatus(updates.status),
      updatedAt: serverTimestamp(),
    };
    if (typeof updates.durationSec === 'number') recPayload.durationSec = Math.max(0, Math.round(updates.durationSec));
    if (typeof updates.fileSizeBytes === 'number') recPayload.fileSizeBytes = Math.max(0, Math.round(updates.fileSizeBytes));
    if (updates.thumbnailPath) recPayload.thumbnailPath = clampStr(updates.thumbnailPath, 300);
    if (updates.failureReason !== undefined) recPayload.failureReason = clampStr(updates.failureReason, 400);
    if (updates.accessScope) recPayload.accessScope = updates.accessScope;
    if (updates.allowedStudentIds) {
      recPayload.allowedStudentIds = updates.allowedStudentIds.slice(0, BLUEPRINT_LIMITS.MAX_ALLOWED_STUDENTS);
    }
    if (typeof updates.retentionDays === 'number') {
      const days = Math.min(365, Math.max(1, updates.retentionDays));
      recPayload.retentionDays = days;
      recPayload.expiresAt = Timestamp.fromMillis(Date.now() + days * 86_400_000);
    }
    batch.update(doc(db, 'ClassRecordings', recordingId), recPayload);

    const clsSnap = await getDoc(doc(db, 'Classes', classId));
    if (clsSnap.exists() && (clsSnap.data() as ClassroomClass).status !== 'ended') {
      batch.update(doc(db, 'Classes', classId), {
        recordingStatus: normalizeRecordingStatus(updates.status),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `ClassRecordings/${recordingId}`);
  }
}

export async function deleteRecordingRecord(recordingId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'ClassRecordings', recordingId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `ClassRecordings/${recordingId}`);
  }
}

export async function saveVideoResumePosition(input: {
  studentId: string;
  recording: ClassRecordingRecord;
  lastPositionSec: number;
  durationSec: number;
  completed: boolean;
}): Promise<void> {
  const progressId = `${input.studentId}_rec_${input.recording.id}`.slice(0, 150);
  try {
    await setDoc(doc(db, 'LearningProgress', progressId), {
      id: progressId,
      studentId: input.studentId,
      classId: input.recording.classId,
      subject: input.recording.subject,
      kind: 'video_resume',
      recordingId: input.recording.id,
      lastPositionSec: Math.max(0, Number(input.lastPositionSec.toFixed(1))),
      durationSec: Math.max(0, Number(input.durationSec.toFixed(1))),
      completed: input.completed,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `LearningProgress/${progressId}`);
  }
}

// --- Real-Time Subscriptions ---

export function subscribeClasses(
  onData: (classes: ClassroomClass[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'Classes'),
    orderBy('createdAt', 'desc'),
    limit(50),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as ClassroomClass));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'Classes'),
  );
}

export function subscribeClassTopics(
  classId: string,
  onData: (topics: ClassTopic[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'Classes', classId, 'Topics'),
    orderBy('order', 'asc'),
    limit(50),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as ClassTopic));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `Classes/${classId}/Topics`),
  );
}

export function subscribeClassFeedback(
  classId: string,
  onData: (feedback: StudentFeedbackRecord[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'StudentFeedback'),
    where('classId', '==', classId),
    limit(200),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as StudentFeedbackRecord));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'StudentFeedback'),
  );
}

export function subscribeClassDoubts(
  classId: string,
  onData: (doubts: AnonymousDoubtRecord[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'AnonymousDoubts'),
    where('classId', '==', classId),
    limit(100),
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) => d.data() as AnonymousDoubtRecord);
      list.sort((a, b) => b.upvoteCount - a.upvoteCount);
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'AnonymousDoubts'),
  );
}

export function subscribeClassQuizzes(
  classId: string,
  onData: (quizzes: QuizRecord[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'Quizzes'),
    where('classId', '==', classId),
    limit(25),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as QuizRecord));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'Quizzes'),
  );
}

export function subscribeStudentAttendance(
  studentUid: string,
  onData: (att: ClassAttendanceRecord | null) => void,
): Unsubscribe {
  return onSnapshot(
    doc(db, 'ClassAttendance', studentUid),
    (snap) => {
      onData(snap.exists() ? (snap.data() as ClassAttendanceRecord) : null);
    },
    (err) => handleFirestoreError(err, OperationType.GET, `ClassAttendance/${studentUid}`),
  );
}

export function subscribeStudentClassFeedback(
  classId: string,
  studentUid: string,
  onData: (feedback: StudentFeedbackRecord[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'StudentFeedback'),
    where('classId', '==', classId),
    where('studentId', '==', studentUid),
    limit(50),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as StudentFeedbackRecord));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'StudentFeedback'),
  );
}

export function subscribeAuthorizedRecordings(
  uid: string,
  portal: PortalMode,
  enrolledSubjects: string[],
  onData: (recordings: ClassRecordingRecord[]) => void,
): Unsubscribe {
  if (portal === 'teacher') {
    const q = query(
      collection(db, 'ClassRecordings'),
      where('teacherId', '==', uid),
      limit(50),
    );
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as ClassRecordingRecord);
        list.sort((a, b) => b.recordedDate.localeCompare(a.recordedDate));
        onData(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'ClassRecordings'),
    );
  }

  // Student mode: combine restricted-list recordings and per-subject enrolled recordings
  // using pure single-field / equality queries (no composite index required).
  const buckets = new Map<string, ClassRecordingRecord[]>();
  const unsubs: Unsubscribe[] = [];

  const emitMerged = () => {
    const byId = new Map<string, ClassRecordingRecord>();
    const nowMs = Date.now();
    for (const items of buckets.values()) {
      for (const rec of items) {
        const normalized = normalizeClassRecordingStatus(rec.status);
        if (normalized !== 'AVAILABLE') continue;
        const exp = rec.expiresAt as Timestamp | undefined;
        if (exp && typeof exp.toMillis === 'function' && exp.toMillis() < nowMs) continue;
        byId.set(rec.id, { ...rec, status: normalized });
      }
    }
    const merged = Array.from(byId.values()).sort((a, b) =>
      b.recordedDate.localeCompare(a.recordedDate),
    );
    onData(merged);
  };

  const restrictedQ = query(
    collection(db, 'ClassRecordings'),
    where('allowedStudentIds', 'array-contains', uid),
    limit(25),
  );
  unsubs.push(
    onSnapshot(
      restrictedQ,
      (snap) => {
        buckets.set('__restricted__', snap.docs.map((d) => d.data() as ClassRecordingRecord));
        emitMerged();
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'ClassRecordings'),
    ),
  );

  for (const subj of enrolledSubjects.slice(0, 10)) {
    const subjQ = query(
      collection(db, 'ClassRecordings'),
      where('accessScope', '==', 'enrolled_subject'),
      where('subject', '==', subj),
      limit(25),
    );
    unsubs.push(
      onSnapshot(
        subjQ,
        (snap) => {
          buckets.set(subj, snap.docs.map((d) => d.data() as ClassRecordingRecord));
          emitMerged();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'ClassRecordings'),
      ),
    );
  }

  return () => {
    unsubs.forEach((u) => u());
  };
}

export function subscribeAllTeachersForAdmin(
  onData: (teachers: TeacherProfile[]) => void,
): Unsubscribe {
  const q = query(collection(db, 'Teachers'), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as TeacherProfile));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'Teachers'),
  );
}

export function subscribeStudentProgress(
  studentUid: string,
  onData: (records: LearningProgressRecord[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'LearningProgress'),
    where('studentId', '==', studentUid),
    limit(100),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as LearningProgressRecord));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'LearningProgress'),
  );
}

export function subscribeClassProgressForTeacher(
  classId: string,
  onData: (records: LearningProgressRecord[]) => void,
): Unsubscribe {
  const q = query(
    collection(db, 'LearningProgress'),
    where('classId', '==', classId),
    limit(200),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(snap.docs.map((d) => d.data() as LearningProgressRecord));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, 'LearningProgress'),
  );
}
