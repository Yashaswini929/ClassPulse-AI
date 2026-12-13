Upgrade my existing ClassPulse AI application with a complete online and physical classroom management system.

IMPORTANT: Preserve all my existing features, including the teacher dashboard, student feedback, QR codes, anonymous doubts, AI explanations, topic-wise reports, CSV export and re-explanation tracking.

1. ONGOING CLASSES

TEACHER DASHBOARD:

- Add Create New Class.
- Allow teachers to enter subject, class name, topic, date and time.
- Add Start Class, Pause Class and End Class buttons.
- Automatically change the class status to LIVE when started.
- Generate a unique classroom joining code and QR code.
- Display the number of connected students.
- Show all upcoming and ongoing classes.
- Allow both physical and online classroom sessions.

STUDENT DASHBOARD:

- Create separate Ongoing Classes and Upcoming Classes sections.
- Display subject, teacher, topic, date and time.
- Show a LIVE NOW indicator.
- Add a Join Class button.
- Allow joining through QR codes or classroom codes.
- Show a friendly message when there are no ongoing classes.

2. ONLINE CLASS RECORDING SYSTEM

- Allow teachers to conduct online classes through an integrated video meeting platform.
- Provide Start Recording and Stop Recording controls when supported by the video provider.
- Save recordings securely after the class ends.
- Show recording processing and availability status.
- Add a Recorded Classes section in the student portal.
- Organize recordings by subject, teacher, topic and date.
- Allow authorized students to watch previous classes.
- Add video playback controls: play, pause, rewind, forward and playback speed.
- Allow students to resume watching from where they stopped.
- Allow teachers to manage and delete recordings.
- Provide access controls so only authorized students can watch.
- Provide appropriate recording consent and notify participants before recording begins.
- Never claim a recording was saved unless the video provider confirms it.
- Do not store large video files directly in Firestore. Use secure video storage and protected playback links.
- Include recording retention and deletion policies.

3. ONE STUDENT – ONE LIVE CLASS RULE

This is a very important requirement.

Implement a strict rule:

ONE STUDENT CAN ATTEND ONLY ONE LIVE SUBJECT CLASS AT A TIME.

Examples:

- If a student joins Mathematics, they cannot join Physics simultaneously.
- If a student tries to join Chemistry while attending Mathematics, show: "You are already attending Mathematics. Please finish or leave your current class before joining another class."
- When the student leaves or finishes Mathematics, release the active-class lock.
- The student can then join Physics or Chemistry.
- Watching previously recorded classes should NOT count as attending a live class.
- Allow students to view other class information, but disable joining while they are already attending another live class.

TECHNICAL IMPLEMENTATION:

- Enforce this rule in Firebase/backend security logic, not only in the frontend.
- Maintain one active live-class attendance record per student account.
- Use atomic database transactions or an equivalent concurrency-safe mechanism to prevent joining two classes at the same time.
- Prevent multiple browser tabs or devices from bypassing this restriction.
- Release the attendance lock safely when a student leaves or a class ends.
- Handle unexpected disconnections and expired sessions.
- Never allow two simultaneous active-class records for one student.

4. STUDENT LEARNING EXPERIENCE

After joining a class, provide:

- Live classroom information.
- Current lesson topic.
- One-tap understanding feedback.
- Anonymous doubt submission.
- AI-powered doubt assistance.
- Short practice quizzes.
- Lesson notes and revision material.
- Access to the class recording after it becomes available.

5. FIREBASE DATABASE

Use Firebase Authentication and Cloud Firestore.

Create appropriate collections for:

- Users
- Teachers
- Students
- Classes
- ClassAttendance
- StudentFeedback
- AnonymousDoubts
- ClassRecordings
- Quizzes
- LearningProgress

Implement proper authentication, role-based access, Firestore security rules and secure storage permissions.

Ensure student privacy and prevent unauthorized access to recordings and classroom information.

6. MOBILE APPLICATION

Make the application mobile-first and responsive.

Create simple navigation:

- Home
- Ongoing Classes
- Recorded Classes
- AI Tutor
- My Progress
- Profile

Use attractive colours, readable fonts, large buttons, simple icons and a student-friendly interface.

Prepare the application for Android deployment.

7. FINAL TESTING

Test the following scenarios:

1. Teacher creates and starts a Mathematics class.
2. Mathematics automatically appears in the student Ongoing Classes section.
3. Student successfully joins Mathematics.
4. Student tries to join Physics simultaneously and gets blocked.
5. Student leaves Mathematics and can now join Physics.
6. Teacher records an online class.
7. Recording is saved and becomes available after processing.
8. Student can watch the previous recording.
9. Students cannot access unauthorized recordings.
10. Existing teacher dashboard features continue working.

Do not use fake classroom data or nonfunctional buttons in the final implementation.

Build this as a complete, secure, working educational platform with separate teacher and student portals.