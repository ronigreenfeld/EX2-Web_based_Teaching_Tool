const test = require('node:test');
const assert = require('node:assert');
const SessionCoordinator = require('../server/sessionCoordinator');

test('SessionCoordinator - Creates session and calculates quorum threshold', () => {
  const coordinator = new SessionCoordinator();
  const session = coordinator.createSession({
    courseName: 'CS101 Algorithms',
    durationMinutes: 90,
    sampleCount: 3
  });

  assert.ok(session.pin.length === 4);
  assert.strictEqual(session.sampleCount, 3);
  assert.strictEqual(session.quorumThreshold, 2); // ceil(3 / 2) = 2
});

test('SessionCoordinator - Evaluates quorum attendance (Restroom tolerance)', () => {
  const coordinator = new SessionCoordinator();
  const session = coordinator.createSession({ sampleCount: 3 });
  const pin = session.pin;

  coordinator.registerStudent(pin, { studentId: 'std_01', fullName: 'Alice' });

  // Sample 1: Pass (In Room)
  coordinator.recordVerification(pin, {
    studentId: 'std_01',
    checkpointIndex: 1,
    isVerified: true,
    confidenceScore: 90
  });

  // Sample 2: Fail / Missed (Restroom break)
  coordinator.recordVerification(pin, {
    studentId: 'std_01',
    checkpointIndex: 2,
    isVerified: false,
    confidenceScore: 25
  });

  // Sample 3: Pass (Returned to room)
  const student = coordinator.recordVerification(pin, {
    studentId: 'std_01',
    checkpointIndex: 3,
    isVerified: true,
    confidenceScore: 88
  });

  // 2 out of 3 passed >= quorumThreshold(2) -> PRESENT
  assert.strictEqual(student.passedCount, 2);
  assert.strictEqual(student.status, 'PRESENT');
  assert.strictEqual(student.averageConfidence, 89); // (90 + 88) / 2
});

test('SessionCoordinator - Detects device migration (Anti-Proxy single session)', () => {
  const coordinator = new SessionCoordinator();
  const session = coordinator.createSession({ sampleCount: 3 });
  const pin = session.pin;

  // Initial registration on Phone
  const reg1 = coordinator.registerStudent(pin, {
    studentId: 'std_02',
    fullName: 'Bob',
    deviceFingerprint: 'iphone-safari-fp'
  });
  assert.strictEqual(reg1.isMigration, false);
  assert.strictEqual(reg1.migrationCount, 0);

  // Subsequent login from Laptop
  const reg2 = coordinator.registerStudent(pin, {
    studentId: 'std_02',
    fullName: 'Bob',
    deviceFingerprint: 'laptop-chrome-fp'
  });
  assert.strictEqual(reg2.isMigration, true);
  assert.strictEqual(reg2.migrationCount, 1);
});

test('SessionCoordinator - Generates valid CSV formatted spreadsheet', () => {
  const coordinator = new SessionCoordinator();
  const session = coordinator.createSession({ sampleCount: 1 });
  const pin = session.pin;

  coordinator.registerStudent(pin, { studentId: 'std_03', fullName: 'Charlie' });
  coordinator.recordVerification(pin, {
    studentId: 'std_03',
    checkpointIndex: 1,
    isVerified: true,
    confidenceScore: 92
  });

  const csv = coordinator.exportCSV(pin);
  assert.ok(csv.includes('Student_ID,Full_Name,Email,Overall_Status'));
  assert.ok(csv.includes('std_03'));
  assert.ok(csv.includes('"Charlie"'));
  assert.ok(csv.includes('PRESENT'));
});

test('SessionCoordinator - Updates session settings dynamically (Sample count, quorum, hybrid mode)', () => {
  const coordinator = new SessionCoordinator();
  const session = coordinator.createSession({ sampleCount: 3 });
  const pin = session.pin;

  assert.strictEqual(session.sampleCount, 3);
  assert.strictEqual(session.quorumThreshold, 2);
  assert.strictEqual(session.allowHybrid, false);
  assert.strictEqual(session.enableSpeechEnvelope, true); // Default true in Waterfall model
  assert.strictEqual(session.enableRoomBaseline, true); // Default true in Waterfall model
  assert.strictEqual(session.enableBeacon, true); // Default true in Waterfall model

  const updated = coordinator.updateSettings(pin, {
    sampleCount: 5,
    allowHybrid: true,
    zoomPasscode: 'CLASS_ZOOM_99',
    scheduleMode: 'auto_random',
    verificationMode: 'spectral_only',
    enableSpeechEnvelope: false,
    enableRoomBaseline: false,
    enableBeacon: false
  });

  assert.strictEqual(updated.sampleCount, 5);
  assert.strictEqual(updated.quorumThreshold, 3); // ceil(5 / 2) = 3
  assert.strictEqual(updated.allowHybrid, true);
  assert.strictEqual(updated.zoomPasscode, 'CLASS_ZOOM_99');
  assert.strictEqual(updated.scheduleMode, 'auto_random');
  assert.strictEqual(updated.verificationMode, 'spectral_only');
  assert.strictEqual(updated.enableSpeechEnvelope, false);
  assert.strictEqual(updated.enableRoomBaseline, false);
  assert.strictEqual(updated.enableBeacon, false);
});

test('SessionCoordinator - Remote/Zoom hybrid attendance validation', () => {
  const coordinator = new SessionCoordinator();
  const session = coordinator.createSession({ sampleCount: 3 });
  const pin = session.pin;

  coordinator.registerStudent(pin, { studentId: 'std_remote_01', fullName: 'David Remote' });

  // 1. Should fail when hybrid attendance is disabled
  const attemptDisabled = coordinator.recordRemoteVerification(pin, {
    studentId: 'std_remote_01',
    zoomPasscode: 'ZOOM101'
  });
  assert.ok(attemptDisabled.error);
  assert.strictEqual(attemptDisabled.error, 'Hybrid attendance is disabled for this session');

  // Enable hybrid mode
  coordinator.updateSettings(pin, { allowHybrid: true, zoomPasscode: 'ZOOM_SECRET' });

  // 2. Should fail with incorrect passcode
  const attemptWrongPass = coordinator.recordRemoteVerification(pin, {
    studentId: 'std_remote_01',
    zoomPasscode: 'WRONG_CODE'
  });
  assert.ok(attemptWrongPass.error);
  assert.strictEqual(attemptWrongPass.error, 'Incorrect Zoom Passcode');

  // 3. Should succeed with correct passcode
  const attemptSuccess = coordinator.recordRemoteVerification(pin, {
    studentId: 'std_remote_01',
    zoomPasscode: 'ZOOM_SECRET'
  });
  assert.strictEqual(attemptSuccess.success, true);
  assert.strictEqual(attemptSuccess.student.status, 'PRESENT');
  assert.strictEqual(attemptSuccess.student.mode, 'REMOTE_ZOOM');
  assert.strictEqual(attemptSuccess.student.passedCount, 3);
  assert.strictEqual(attemptSuccess.student.averageConfidence, 100);
});

test('SessionCoordinator - Preloaded roster initializes with default ABSENT status and flips to PRESENT', () => {
  const coordinator = new SessionCoordinator();
  const session = coordinator.createSession({ courseId: 'CS101', sampleCount: 2 });
  const pin = session.pin;

  // CS101 has 12 pre-registered students
  const roster = coordinator.getRosterArray(pin);
  assert.strictEqual(roster.length, 12);

  // All students default to ABSENT initially
  const initialStats = coordinator.getAttendanceStats(pin);
  assert.strictEqual(initialStats.total, 12);
  assert.strictEqual(initialStats.absent, 12);
  assert.strictEqual(initialStats.present, 0);

  // Student 20101 verifies both checkpoints -> flips to PRESENT
  coordinator.recordVerification(pin, { studentId: '20101', checkpointIndex: 1, isVerified: true, confidenceScore: 95 });
  const verifiedStudent = coordinator.recordVerification(pin, { studentId: '20101', checkpointIndex: 2, isVerified: true, confidenceScore: 92 });

  assert.strictEqual(verifiedStudent.status, 'PRESENT');
  assert.strictEqual(verifiedStudent.passedCount, 2);

  const updatedStats = coordinator.getAttendanceStats(pin);
  assert.strictEqual(updatedStats.present, 1);
  assert.strictEqual(updatedStats.absent, 11);
});

test('SessionCoordinator - Stopping checkpoint midway aborts active window', () => {
  const coordinator = new SessionCoordinator();
  const session = coordinator.createSession({ sampleCount: 3 });
  const pin = session.pin;

  session.activeCheckpointOpen = true;
  session.currentCheckpoint = 1;

  const stopped = coordinator.stopCheckpoint(pin);
  assert.strictEqual(stopped, true);
  assert.strictEqual(session.activeCheckpointOpen, false);
  assert.strictEqual(session.checkpointWindowExpiresAt, null);
});

test('SessionCoordinator - Generates cryptographic device token for student on join', () => {
  const coordinator = new SessionCoordinator();
  const session = coordinator.createSession({ sampleCount: 3 });
  const pin = session.pin;

  const reg = coordinator.registerStudent(pin, {
    studentId: '20101',
    fullName: 'Emily Chen',
    deviceFingerprint: 'safari-mobile-token-fp'
  });

  assert.ok(reg.token);
  assert.strictEqual(typeof reg.token, 'string');
  assert.strictEqual(reg.token.length, 32); // 16 bytes hex = 32 chars
});

test('SessionCoordinator - Point 1: Retrieves lesson history and loads historical archive', () => {
  const coordinator = new SessionCoordinator();
  const lessons = coordinator.getCourseLessons('CS101');
  assert.strictEqual(lessons.length, 4);
  assert.strictEqual(lessons[0].title, 'Course Overview & Python Basics');

  const session = coordinator.createSession({ courseId: 'CS101', sampleCount: 3 });
  const pin = session.pin;

  // Load past Lesson 1
  const loaded = coordinator.loadHistoricalLesson(pin, 'CS101', 'cs101_l1');
  assert.strictEqual(loaded.lessonNumber, 1);
  assert.strictEqual(loaded.isHistoricalView, true);

  // Check past snapshot: student 20101 was PRESENT in Lesson 1
  const roster = coordinator.getRosterArray(pin);
  const s20101 = roster.find(s => s.studentId === '20101');
  assert.strictEqual(s20101.status, 'PRESENT');
});

test('SessionCoordinator - Point 2: Multi-course student enrollment lookup', () => {
  const coordinator = new SessionCoordinator();
  const sessionCS = coordinator.createSession({ courseId: 'CS101' });

  // Emily Chen (20101) is enrolled in both CS101 and MATH201
  const result = coordinator.getStudentEnrolledCourses('20101');
  assert.strictEqual(result.fullName, 'Emily Chen');
  assert.strictEqual(result.courses.length, 2);

  const cs = result.courses.find(c => c.courseId === 'CS101');
  assert.strictEqual(cs.isLiveNow, true);
  assert.strictEqual(cs.activePin, sessionCS.pin);

  const math = result.courses.find(c => c.courseId === 'MATH201');
  assert.strictEqual(math.isLiveNow, false);
});

test('SessionCoordinator - Point 3: Bulk actions and granular Late status', () => {
  const coordinator = new SessionCoordinator();
  const session = coordinator.createSession({ courseId: 'CS101', sampleCount: 3 });
  const pin = session.pin;

  // Mark single student as LATE
  coordinator.updateStudentAttendance(pin, { studentId: '20101', status: 'LATE', reason: 'Arrived 20 mins late' });
  const roster = coordinator.getRosterArray(pin);
  const s1 = roster.find(s => s.studentId === '20101');
  assert.strictEqual(s1.status, 'LATE');

  // Bulk action: Mark all as PRESENT
  coordinator.bulkUpdateAttendance(pin, { action: 'MARK_ALL_PRESENT' });
  const allPresentStats = coordinator.getAttendanceStats(pin);
  assert.strictEqual(allPresentStats.present, 12);
  assert.strictEqual(allPresentStats.absent, 0);

  // Bulk action: Reset
  coordinator.bulkUpdateAttendance(pin, { action: 'RESET' });
  const resetStats = coordinator.getAttendanceStats(pin);
  assert.strictEqual(resetStats.absent, 12);
  assert.strictEqual(resetStats.present, 0);
});

test('SessionCoordinator - Point 4: Fail-Open Default when no checkpoint is taken during lesson', () => {
  const coordinator = new SessionCoordinator();
  const session = coordinator.createSession({ courseId: 'CS101', sampleCount: 3 });
  const pin = session.pin;

  // 0 checkpoints were run (currentCheckpoint === 0)
  assert.strictEqual(session.currentCheckpoint, 0);

  // Lesson ends and lecturer finalizes
  const finalized = coordinator.finalizeSession(pin);
  assert.strictEqual(finalized.finalized, true);

  // All 12 students are granted 100% presence by default!
  const stats = coordinator.getAttendanceStats(pin);
  assert.strictEqual(stats.present, 12);
  assert.strictEqual(stats.absent, 0);

  const s1 = coordinator.getRosterArray(pin)[0];
  assert.strictEqual(s1.status, 'PRESENT');
  assert.strictEqual(s1.mode, 'SESSION_DEFAULT_PRESENT');
});

