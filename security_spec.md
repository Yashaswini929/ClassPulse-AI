# ClassPulse AI Security Specification

## 1. Data Invariants

1. **One Student – One Live Class Lock**: Each student UID may have at most one document in `/ClassAttendance/{studentId}`. While `status == 'active'` and the referenced class in `/Classes/{classId}` is still `'live'` with a recent heartbeat (< 5 minutes), any transaction or direct client write attempting to switch `classId` to a different live class is rejected with `PERMISSION_DENIED`.
2. **Role & Identity Integrity**: Users cannot escalate their own `role` to `'admin'` or modify another user's `/Users/{userId}` document. `uid` / `studentId` / `teacherId` fields must match `request.auth.uid`.
3. **Class Ownership**: Only verified teachers (or admin) can create `/Classes/{classId}`, and only the owning `teacherId` (or admin) can start, pause, end, edit notes, or delete recordings for that class.
4. **Recording Privacy & Access Control**: Students may only read/stream `ClassRecordings` with `status == 'ready'` when authorized (`accessScope == 'enrolled_subject'` matching their `/Students/{uid}.enrolledSubjects`, or `uid in allowedStudentIds`). Large binary video data is never stored in Firestore.
5. **Student Privacy on Anonymous Doubts & Feedback**: `StudentFeedback` and `LearningProgress` list queries are scoped so students only read their own records, while teachers read feedback/progress for classes they teach.
6. **Server Timestamps & Bounded Payloads**: `createdAt`/`updatedAt` timestamps on protected writes use `request.time`, IDs match `^[a-zA-Z0-9_\-]+$`, and all strings/arrays have strict maximum sizes.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Simultaneous Second Class Join**: Student `stu_1` has active `/ClassAttendance/stu_1` for `class_math` (which is `'live'`). Payload updates `classId: 'class_physics', status: 'active'`. -> `PERMISSION_DENIED`.
2. **Attendance Impersonation**: Student `stu_1` tries to write `/ClassAttendance/stu_2` with `studentId: 'stu_2'`. -> `PERMISSION_DENIED`.
3. **Attendance Lock Ghost Field**: Student `stu_1` submits `/ClassAttendance/stu_1` with extra key `bypassLock: true`. -> `PERMISSION_DENIED`.
4. **Role Escalation on User Update**: Student `stu_1` updates `/Users/stu_1` with `{ role: 'admin' }`. -> `PERMISSION_DENIED`.
5. **Unauthorized Class Creation by Student**: Student `stu_1` attempts to create `/Classes/cls_hack` claiming `teacherId: 'stu_1'`. -> `PERMISSION_DENIED`.
6. **Cross-Teacher Class Hijack**: Teacher `teach_2` attempts to update `status: 'ended'` on `/Classes/cls_1` owned by `teach_1`. -> `PERMISSION_DENIED`.
7. **Unauthorized Restricted Recording Read**: Student `stu_outsider` attempts to `get` `/ClassRecordings/rec_restricted` where `accessScope == 'restricted_list'` and `stu_outsider` is not in `allowedStudentIds`. -> `PERMISSION_DENIED`.
8. **Forged Recording Ready Status by Student**: Student `stu_1` tries to create `/ClassRecordings/rec_fake` with `status: 'ready'`. -> `PERMISSION_DENIED`.
9. **Oversized Document ID Poisoning**: Attacker attempts write to `/Classes/` with a 200-char ID containing `/` or `$` characters. -> `PERMISSION_DENIED`.
10. **Other Student's Progress Snooping**: Student `stu_1` attempts to `get` `/LearningProgress/prog_stu_2`. -> `PERMISSION_DENIED`.
11. **Client Timestamp Forgery**: Payload submits `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` server timestamp. -> `PERMISSION_DENIED`.
12. **Blanket User PII Read**: Student `stu_1` attempts to `get` `/Users/stu_2` containing `email`. -> `PERMISSION_DENIED`.
