const fs = require('fs');
const path = require('path');
const os = require('os');
const multer = require('multer');

// Auto-load local .env file in Node 20+ environments if present
try {
  const envPath = path.resolve(__dirname, '../.env');
  if (typeof process.loadEnvFile === 'function' && fs.existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
} catch (e) {
  // Silent fallback in production cloud environments
}

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');

const SessionCoordinator = require('./sessionCoordinator');
const RollingBufferManager = require('./rollingBuffer');
const AcousticComparator = require('./acousticComparator');
const QAManager = require('./qaManager');
const PollEngine = require('./pollEngine');
const paceMeter = require('./paceMeter');
const { generateLectureSummary } = require('./videoSummarizer');
const { evaluateSubmission } = require('./assignmentReviewer');
const assignmentManager = require('./assignmentManager');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

// Upload configuration for lecture video summarization
const uploadDir = path.join(os.tmpdir(), 'eduflow_uploads');
if (!fs.existsSync(uploadDir)) {
  try {
    fs.mkdirSync(uploadDir, { recursive: true });
  } catch (e) {
    // Silent fallback
  }
}
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.mp4';
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 350 * 1024 * 1024 } // 350MB limit to support large code repositories
});

// Subsystems
const coordinator = new SessionCoordinator();
const comparator = new AcousticComparator({ cosineThreshold: 0.65, peakOverlapThreshold: 0.60 });
const qaManager = new QAManager();
const pollEngine = new PollEngine();
const activePollTimers = new Map(); // pin -> timerId
const buffers = new Map(); // pin -> RollingBufferManager
const activeCheckpointTimers = new Map(); // pin -> timerId

// Helper to get or create buffer for a PIN
function getBuffer(pin) {
  if (!buffers.has(pin)) {
    buffers.set(pin, new RollingBufferManager(25));
  }
  return buffers.get(pin);
}

// Helpers to broadcast Q&A changes across both live sessions and 24/7 course forums
function broadcastQaUpdate(pin) {
  const allQuestions = qaManager.getQuestions(pin);
  io.to(`session_${pin}`).emit('qa_updated', allQuestions);
  const session = coordinator.getSessionByPin(pin);
  if (session && session.courseId) {
    io.to(`course_${session.courseId}`).emit('course_qa_updated', allQuestions);
    io.to(`course_${session.courseId}`).emit('qa_updated', allQuestions);
  }
}

function broadcastCourseQaUpdate(courseId) {
  const allQuestions = qaManager.getQuestions(courseId);
  io.to(`course_${courseId}`).emit('course_qa_updated', allQuestions);
  io.to(`course_${courseId}`).emit('qa_updated', allQuestions);
  for (const session of coordinator.sessions.values()) {
    if (session.courseId === courseId) {
      io.to(`session_${session.pin}`).emit('qa_updated', allQuestions);
    }
  }
}

// REST API Endpoints

// 1. Course Catalog List
app.get('/api/courses', (req, res) => {
  res.json({ courses: coordinator.getCoursesCatalog() });
});

// 2. Course Historical Lessons
app.get('/api/course/:courseId/lessons', (req, res) => {
  const lessons = coordinator.getCourseLessons(req.params.courseId);
  res.json({ lessons });
});

// 3. Student Enrolled Courses & Live Status (Point 2)
app.get('/api/student/:studentId/courses', (req, res) => {
  const result = coordinator.getStudentEnrolledCourses(req.params.studentId);
  res.json({
    studentId: result.studentId,
    fullName: result.fullName,
    courses: result.courses
  });
});

// 3b. Student Course Personal Attendance History (24/7 Asynchronous access)
app.get('/api/student/:studentId/course/:courseId/attendance', (req, res) => {
  const record = coordinator.getStudentCourseAttendance(req.params.courseId, req.params.studentId);
  if (!record) {
    return res.status(404).json({ error: 'Course or student record not found' });
  }
  res.json({ success: true, record });
});

// 3c. Course Forum Q&A (24/7 Asynchronous access outside of live session)
app.get('/api/course/:courseId/qa', (req, res) => {
  const { courseId } = req.params;
  const questions = qaManager.getQuestions(courseId, {
    includeDismissed: req.query.includeDismissed === 'true',
    currentStudentId: req.query.studentId
  });
  res.json({ success: true, questions });
});

app.post('/api/course/:courseId/qa', (req, res) => {
  try {
    const { courseId } = req.params;
    const { studentId, authorName, text, isAnonymous } = req.body;
    const question = qaManager.addQuestion({ courseId, studentId, authorName, text, isAnonymous });
    broadcastCourseQaUpdate(courseId);
    res.json({ success: true, question });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/course/:courseId/qa/:questionId/reply', (req, res) => {
  try {
    const { courseId, questionId } = req.params;
    const { studentId, authorName, text, isAnonymous } = req.body;
    const updatedQuestion = qaManager.addReply({ courseId, questionId, studentId, authorName, text, isAnonymous });
    broadcastCourseQaUpdate(courseId);
    res.json({ success: true, question: updatedQuestion });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/course/:courseId/qa/:questionId/upvote', (req, res) => {
  try {
    const { courseId, questionId } = req.params;
    const { studentId } = req.body;
    const result = qaManager.toggleUpvote({ courseId, questionId, voterId: studentId });
    broadcastCourseQaUpdate(courseId);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 4. NTP Time Sync
app.get('/api/time', (req, res) => {
  res.json({ serverTime: Date.now() });
});

// 5. Create Session
app.post('/api/session/create', (req, res) => {
  const {
    courseId,
    courseName,
    lecturerName,
    durationMinutes,
    sampleCount,
    lessonNumber,
    enableSpeechEnvelope,
    enableRoomBaseline,
    enableBeacon,
    verificationMode
  } = req.body;

  const session = coordinator.createSession({
    courseId: courseId || 'CS101',
    courseName,
    lecturerName,
    durationMinutes: durationMinutes || 90,
    sampleCount: sampleCount !== undefined ? sampleCount : 1,
    lessonNumber: lessonNumber || 4,
    enableSpeechEnvelope,
    enableRoomBaseline,
    enableBeacon,
    verificationMode
  });
  qaManager.bindPinToCourse(session.pin, session.courseId);
  getBuffer(session.pin);
  res.json({
    success: true,
    session,
    stats: coordinator.getAttendanceStats(session.pin)
  });
});

// 6. Get Session Info
app.get('/api/session/:pin', (req, res) => {
  const session = coordinator.getSessionByPin(req.params.pin);
  if (!session) return res.status(404).json({ error: 'Session not found' });
  res.json({
    pin: session.pin,
    courseId: session.courseId,
    courseName: session.courseName,
    lecturerName: session.lecturerName,
    room: session.room,
    lessonId: session.lessonId,
    lessonNumber: session.lessonNumber,
    lessonTitle: session.lessonTitle,
    lessonDate: session.lessonDate,
    lessonTime: session.lessonTime,
    isHistoricalView: session.isHistoricalView,
    sampleCount: session.sampleCount,
    quorumThreshold: session.quorumThreshold,
    currentCheckpoint: session.currentCheckpoint,
    activeCheckpointOpen: session.activeCheckpointOpen,
    allowHybrid: session.allowHybrid,
    zoomPasscode: session.zoomPasscode,
    scheduleMode: session.scheduleMode,
    scheduledTimes: session.scheduledTimes,
    finalized: session.finalized,
    stats: coordinator.getAttendanceStats(session.pin),
    roster: coordinator.getRosterArray(session.pin)
  });
});

// 7. Load/Switch Course or Upload Custom Roster
app.post('/api/session/:pin/load-course', (req, res) => {
  const { pin } = req.params;
  const { courseId, customStudents } = req.body;
  const updated = coordinator.loadCourseRoster(pin, customStudents || courseId);
  if (!updated) return res.status(404).json({ error: 'Session not found' });
  qaManager.bindPinToCourse(pin, updated.courseId);

  io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
  io.to(`session_${pin}`).emit('course_updated', {
    courseId: updated.courseId,
    courseName: updated.courseName,
    lecturerName: updated.lecturerName,
    room: updated.room,
    lessonNumber: updated.lessonNumber,
    lessonTitle: updated.lessonTitle,
    lessonDate: updated.lessonDate,
    lessonTime: updated.lessonTime
  });

  res.json({
    success: true,
    session: updated,
    stats: coordinator.getAttendanceStats(pin)
  });
});

// 8. Load Historical Lesson (Point 1)
app.post('/api/session/:pin/load-lesson', (req, res) => {
  const { pin } = req.params;
  const { courseId, lessonId } = req.body;
  const updated = coordinator.loadHistoricalLesson(pin, courseId, lessonId);
  if (!updated) return res.status(404).json({ error: 'Lesson not found' });

  io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
  io.to(`session_${pin}`).emit('course_updated', {
    courseId: updated.courseId,
    courseName: updated.courseName,
    lecturerName: updated.lecturerName,
    room: updated.room,
    lessonNumber: updated.lessonNumber,
    lessonTitle: updated.lessonTitle,
    lessonDate: updated.lessonDate,
    lessonTime: updated.lessonTime,
    isHistoricalView: updated.isHistoricalView
  });

  res.json({
    success: true,
    session: updated,
    stats: coordinator.getAttendanceStats(pin)
  });
});

// 9. Bulk Attendance Actions (Point 3)
app.post('/api/attendance/bulk-update', (req, res) => {
  const { pin, action, reason } = req.body;
  const success = coordinator.bulkUpdateAttendance(pin, { action, reason });
  if (!success) return res.status(400).json({ error: 'Failed to update attendance' });

  io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
  res.json({
    success: true,
    stats: coordinator.getAttendanceStats(pin)
  });
});

// 10. Update Single Student Status (Present, Late, Absent)
app.post('/api/attendance/update-single', (req, res) => {
  const { pin, studentId, status, reason } = req.body;
  const updated = coordinator.updateStudentAttendance(pin, { studentId, status, reason });
  if (!updated) return res.status(404).json({ error: 'Student not found' });

  io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
  res.json({ success: true, student: updated, stats: coordinator.getAttendanceStats(pin) });
});

// 11. Finalize Session / End Lesson (Point 4: Fail-open if 0 checkpoints)
app.post('/api/session/:pin/finalize', (req, res) => {
  const { pin } = req.params;
  const finalized = coordinator.finalizeSession(pin);
  if (!finalized) return res.status(404).json({ error: 'Session not found' });

  io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
  res.json({
    success: true,
    message: finalized.currentCheckpoint === 0 ?
      'Lesson finalized without checkpoints - All students granted full presence by default!' :
      'Lesson finalized successfully.',
    stats: coordinator.getAttendanceStats(pin)
  });
});

// 12. Stop / Abort Active Checkpoint Midway
app.post('/api/session/:pin/stop-checkpoint', (req, res) => {
  const { pin } = req.params;
  const session = coordinator.getSessionByPin(pin);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  if (activeCheckpointTimers.has(pin)) {
    clearTimeout(activeCheckpointTimers.get(pin));
    activeCheckpointTimers.delete(pin);
  }

  coordinator.stopCheckpoint(pin);

  io.to(`session_${pin}`).emit('checkpoint_closed', {
    checkpointIndex: session.currentCheckpoint,
    stoppedByLecturer: true
  });

  res.json({ success: true, message: 'Checkpoint stopped by lecturer' });
});

// 13. Update Session Settings
app.post('/api/session/:pin/settings', (req, res) => {
  const pin = req.params.pin;
  const updated = coordinator.updateSettings(pin, req.body);
  if (!updated) return res.status(404).json({ error: 'Session not found' });

  io.to(`session_${pin}`).emit('settings_updated', {
    sampleCount: updated.sampleCount,
    quorumThreshold: updated.quorumThreshold,
    allowHybrid: updated.allowHybrid,
    zoomPasscode: updated.zoomPasscode,
    scheduleMode: updated.scheduleMode,
    scheduledTimes: updated.scheduledTimes,
    verificationMode: updated.verificationMode,
    enableSpeechEnvelope: updated.enableSpeechEnvelope,
    enableRoomBaseline: updated.enableRoomBaseline,
    enableBeacon: updated.enableBeacon
  });

  res.json({ success: true, session: updated, stats: coordinator.getAttendanceStats(pin) });
});

// 14. Student Remote (Zoom) Attendance Verification
app.post('/api/attendance/remote-verify', (req, res) => {
  const { pin, studentId, zoomPasscode } = req.body;
  const result = coordinator.recordRemoteVerification(pin, { studentId, zoomPasscode });
  if (result.error) return res.status(400).json(result);

  io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
  res.json(result);
});

// 15. Student Join / Authenticate with Anti-Proxy Token
app.post('/api/session/join', (req, res) => {
  const { pin, studentId, fullName, email, deviceFingerprint, token } = req.body;
  const result = coordinator.registerStudent(pin, { studentId, fullName, email, deviceFingerprint, token });
  if (result.error) return res.status(400).json(result);

  io.to(`session_${pin}`).emit('student_registered', result.student);
  io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));

  res.json({
    success: true,
    student: result.student,
    token: result.token,
    isMigration: result.isMigration,
    courseName: result.session.courseName,
    lessonNumber: result.session.lessonNumber,
    lessonTitle: result.session.lessonTitle,
    room: result.session.room
  });
});

// 16. Student Acoustic Verification (Waterfall: Stage 1 Speech Envelope & Stage 2 Beacon Chord)
app.post('/api/attendance/verify', (req, res) => {
  const {
    pin,
    studentId,
    checkpointIndex,
    timestampStart,
    timestampStop,
    serverTimeOffset = 0,
    dominantPeaks = [],
    normalizedSpectrum = [],
    speechEnvelope = null,
    stage = 1,
    fftDbArray = null,
    fftSize = 4096,
    sampleRate = 44100,
    isSimulatedHallway = false
  } = req.body;

  const session = coordinator.getSessionByPin(pin);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  // Guard: Checkpoint must be actively open, or within a 6-second grace period for in-flight Stage 2 submissions
  const now = Date.now();
  const isWithinGracePeriod = session.checkpointClosedAt && (now - session.checkpointClosedAt <= 6000);
  if (!session.activeCheckpointOpen && !isWithinGracePeriod) {
    const closedResult = {
      isVerified: false,
      confidenceScore: 0,
      status: 'CHECKPOINT_CLOSED',
      reason: 'No active attendance check window on lecturer host'
    };
    return res.json(closedResult);
  }

  // Simulated Hallway: Remote spoof attempt outside closed door
  if (isSimulatedHallway) {
    const mismatchResult = {
      isVerified: false,
      cosineSimilarity: 0.22,
      peakOverlapRatio: 0.15,
      correlation: 0.18,
      confidenceScore: 20,
      stage: stage || 1,
      status: 'ACOUSTIC_MISMATCH',
      reason: 'Acoustic signature mismatch (Outside classroom door / muffled wall)'
    };
    coordinator.recordVerification(pin, {
      studentId,
      checkpointIndex,
      isVerified: false,
      confidenceScore: 20,
      timestamp: Date.now()
    });
    io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
    return res.json(mismatchResult);
  }

  const verificationMode = session.verificationMode || 'waterfall';
  const enableSpeechEnvelope = session.enableSpeechEnvelope !== undefined ? Boolean(session.enableSpeechEnvelope) : true;
  const enableRoomBaseline = session.enableRoomBaseline !== undefined ? Boolean(session.enableRoomBaseline) : true;
  const enableBeacon = session.enableBeacon !== undefined ? Boolean(session.enableBeacon) : true;

  // Isolated Test Mode: BEACON ONLY - If in stage 1, immediately instruct client to wait for Stage 2
  if (verificationMode === 'beacon_only' && stage !== 2 && (!fftDbArray || fftDbArray.length === 0)) {
    return res.json({
      isVerified: false,
      stage: 1,
      status: 'AWAIT_STAGE_2',
      reason: 'Mode: Harmonic Beacon Only. Standby for Stage 2 beacon chime at second 20',
      serverTime: Date.now(),
      expiresAt: session.checkpointWindowExpiresAt,
      method: 'HARMONIC_BEACON_CHORD',
      debugDetails: { verificationMode }
    });
  }

  // Stage 2 Beacon Chord Verification (Explicit stage 2 or fftDbArray provided)
  if (stage === 2 || (fftDbArray && Array.isArray(fftDbArray) && fftDbArray.length > 0)) {
    const targetFreqs = (session.activeBeaconFreqs && session.activeBeaconFreqs.length === 3) ?
      session.activeBeaconFreqs :
      [1850, 2450, 3100];
    const minSnrDb = 5.5;
    const minPeakDb = -82.0;

    const chordResult = comparator.detectChordPeaks(
      fftDbArray,
      sampleRate || 48000,
      fftSize || 4096,
      targetFreqs,
      minSnrDb,
      minPeakDb
    );

    const isVerified = chordResult.isVerified;
    const confidenceScore = isVerified ?
      95 :
      Math.min(55, Math.round((chordResult.detectedCount / targetFreqs.length) * 50) + 10);
    const stage2Result = {
      isVerified,
      stage: 2,
      method: 'HARMONIC_BEACON_CHORD',
      methodLabel: 'Layer 3: Harmonic Beacon Chime (Stage 2)',
      confidenceScore,
      chordResult,
      status: isVerified ? 'STAGE_2_VERIFIED' : 'ACOUSTIC_MISMATCH',
      reason: isVerified ?
        `Harmonic beacon chord verified (${chordResult.detectedCount}/3 in-room tones above ${minPeakDb}dB power gate)` :
        (!chordResult.powerSpreadOk ?
          `Beacon tones unbalanced: spread ${chordResult.powerSpreadDb}dB exceeds 25dB limit (${chordResult.detectedCount}/3 tones)` :
          `Beacon chord not detected in classroom audio (${chordResult.detectedCount}/3 in-room tones)`),
      debugDetails: {
        verificationMode,
        detectedCount: chordResult.detectedCount,
        targetCount: targetFreqs.length,
        snrDetails: chordResult.snrDetails,
        minSnrDb,
        minPeakDb,
        powerSpreadOk: chordResult.powerSpreadOk,
        powerSpreadDb: chordResult.powerSpreadDb
      }
    };

    const updatedStudent = coordinator.recordVerification(pin, {
      studentId,
      checkpointIndex,
      isVerified,
      confidenceScore,
      timestamp: Date.now(),
      method: 'HARMONIC_BEACON_CHORD'
    });
    io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));

    return res.json({
      ...stage2Result,
      student: updatedStudent
    });
  }

  // Stage 1: Speech Envelope / Room Baseline Correlation
  const buffer = getBuffer(pin);
  const normalizedStart = (timestampStart || Date.now() - 3000) + serverTimeOffset;
  const normalizedStop = (timestampStop || Date.now()) + serverTimeOffset;
  const hostSlice = buffer.extractMatchingSlice(normalizedStart, normalizedStop);

  // If host is inactive / not streaming
  if (!hostSlice) {
    const noHostResult = {
      isVerified: false,
      stage: 1,
      confidenceScore: 0,
      status: 'ACOUSTIC_MISMATCH',
      method: 'NONE',
      reason: 'Lecturer microphone is inactive / host not streaming room audio',
      debugDetails: { verificationMode }
    };
    coordinator.recordVerification(pin, {
      studentId,
      checkpointIndex,
      isVerified: false,
      confidenceScore: 0,
      timestamp: Date.now(),
      method: 'NONE'
    });
    io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
    return res.json(noHostResult);
  }

  // Check Speech Envelope correlation if enabled and not in spectral_only or beacon_only modes
  let speechR = -1;
  let hasValidEnvelopes = false;
  if (enableSpeechEnvelope && verificationMode !== 'spectral_only' && verificationMode !== 'beacon_only' &&
    Array.isArray(speechEnvelope) && speechEnvelope.length >= 10 &&
    Array.isArray(hostSlice.speechEnvelope) && hostSlice.speechEnvelope.length >= 10) {
    hasValidEnvelopes = true;
    speechR = comparator.correlateSpeechEnvelopes(speechEnvelope, hostSlice.speechEnvelope, 8);

    if (speechR >= 0.60) {
      // Stage 1 Success! Immediate Green & Mic release
      const confidenceScore = Math.min(98, Math.round(speechR * 100));
      const updatedStudent = coordinator.recordVerification(pin, {
        studentId,
        checkpointIndex,
        isVerified: true,
        confidenceScore,
        timestamp: Date.now(),
        method: 'SPEECH_ENVELOPE'
      });
      io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));

      return res.json({
        isVerified: true,
        stage: 1,
        method: 'SPEECH_ENVELOPE',
        methodLabel: 'Layer 1: Speech Cadence Rhythm (Stage 1)',
        correlation: speechR,
        confidenceScore,
        status: 'STAGE_1_VERIFIED',
        reason: `Speech cadence rhythm correlation (${(speechR * 100).toFixed(1)}%) confirmed in-room`,
        debugDetails: {
          verificationMode,
          pearsonR: parseFloat(speechR.toFixed(4)),
          threshold: 0.60,
          latencyToleranceFrames: 8,
          latencyToleranceMs: 400
        },
        student: updatedStudent
      });
    }
  }

  // If in 'speech_only' mode and speech correlation failed, reject immediately!
  if (verificationMode === 'speech_only') {
    const speechFailScore = speechR >= 0 ? Math.round(speechR * 100) : 15;
    const failResult = {
      isVerified: false,
      stage: 1,
      method: 'SPEECH_ENVELOPE',
      methodLabel: 'Speech Cadence Rhythm (Isolated Mode)',
      correlation: speechR >= 0 ? speechR : 0,
      confidenceScore: speechFailScore,
      status: 'ACOUSTIC_MISMATCH',
      reason: `Speech cadence rhythm (${(Math.max(0, speechR) * 100).toFixed(1)}%) below in-room threshold (60%)`,
      debugDetails: {
        verificationMode,
        pearsonR: parseFloat(Math.max(0, speechR).toFixed(4)),
        threshold: 0.60,
        latencyToleranceFrames: 8,
        latencyToleranceMs: 400
      }
    };
    coordinator.recordVerification(pin, {
      studentId,
      checkpointIndex,
      isVerified: false,
      confidenceScore: speechFailScore,
      timestamp: Date.now(),
      method: 'SPEECH_ENVELOPE'
    });
    io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
    return res.json(failResult);
  }

  // Evaluate Traditional spectral comparison
  const studentSlice = { dominantPeaks, normalizedSpectrum, sampleRate };
  const comparison = comparator.compare(studentSlice, hostSlice);

  if (verificationMode === 'spectral_only' || enableRoomBaseline) {
    if (comparison.isVerified) {
      const updatedStudent = coordinator.recordVerification(pin, {
        studentId,
        checkpointIndex,
        isVerified: true,
        confidenceScore: comparison.confidenceScore,
        timestamp: Date.now(),
        method: 'ROOM_SPECTRAL'
      });
      io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
      return res.json({
        ...comparison,
        stage: 1,
        method: 'ROOM_SPECTRAL',
        methodLabel: 'Option 2: 🏢 Room Spectral Baseline',
        debugDetails: {
          verificationMode,
          enableSpeechEnvelope,
          enableRoomBaseline,
          enableBeacon,
          layer: 'Option 2 (Room Spectral Baseline)',
          cosineSimilarity: comparison.cosineSimilarity,
          peakOverlapRatio: comparison.peakOverlapRatio,
          confidenceScore: comparison.confidenceScore
        },
        student: updatedStudent
      });
    }

    // If Option 2 did NOT pass:
    // If Beacon is DISABLED (enableBeacon === false) OR if in spectral_only mode:
    // IMMEDIATELY return failure for Option 2! DO NOT wait for Stage 2 beacon!
    if (!enableBeacon || verificationMode === 'spectral_only') {
      const failScore = comparison.confidenceScore || 20;
      coordinator.recordVerification(pin, {
        studentId,
        checkpointIndex,
        isVerified: false,
        confidenceScore: failScore,
        timestamp: Date.now(),
        method: 'ROOM_SPECTRAL'
      });
      io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
      return res.json({
        isVerified: false,
        stage: 1,
        status: 'ACOUSTIC_MISMATCH',
        method: 'ROOM_SPECTRAL',
        methodLabel: 'Option 2: 🏢 Room Spectral Baseline',
        confidenceScore: failScore,
        cosineSimilarity: comparison.cosineSimilarity,
        peakOverlapRatio: comparison.peakOverlapRatio,
        reason: comparison.reason || `Room baseline match (${failScore}%) below classroom threshold (60%)`,
        debugDetails: {
          verificationMode,
          enableSpeechEnvelope,
          enableRoomBaseline,
          enableBeacon,
          layer: 'Option 2 (Room Spectral Baseline)',
          cosineSimilarity: comparison.cosineSimilarity,
          peakOverlapRatio: comparison.peakOverlapRatio,
          confidenceScore: failScore
        }
      });
    }
  }

  // In default waterfall mode, ONLY if beacon is enabled and window is still open:
  const timeRemainingMs = (session.checkpointWindowExpiresAt || 0) - Date.now();
  if (enableBeacon && verificationMode === 'waterfall' && timeRemainingMs > 1500) {
    return res.json({
      isVerified: false,
      stage: 1,
      status: 'AWAIT_STAGE_2',
      correlation: speechR >= 0 ? speechR : 0,
      confidenceScore: speechR >= 0 ? Math.round(speechR * 100) : 25,
      method: 'AWAIT_STAGE_2',
      reason: 'Speech rhythm and room baseline inconclusive; standby for Stage 2 beacon chime at second 20',
      serverTime: Date.now(),
      expiresAt: session.checkpointWindowExpiresAt,
      debugDetails: {
        verificationMode,
        enableSpeechEnvelope,
        enableRoomBaseline,
        enableBeacon,
        pearsonR: speechR >= 0 ? parseFloat(speechR.toFixed(4)) : null,
        cosineSimilarity: comparison.cosineSimilarity
      }
    });
  }

  // Default Fallback: Failed / Inconclusive
  // If Layer 2 (Room Baseline) is enabled, use its score; if disabled, use speech correlation score or baseline 20%
  const finalFailScore = speechR >= 0 ? Math.round(speechR * 100) : (enableRoomBaseline ? (comparison.confidenceScore || 20) : 20);
  coordinator.recordVerification(pin, {
    studentId,
    checkpointIndex,
    isVerified: false,
    confidenceScore: finalFailScore,
    timestamp: Date.now(),
    method: 'ACOUSTIC_MISMATCH'
  });
  io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));

  return res.json({
    isVerified: false,
    stage: 1,
    status: 'ACOUSTIC_MISMATCH',
    method: 'NONE',
    confidenceScore: finalFailScore,
    reason: enableRoomBaseline ? comparison.reason : `Acoustic cadence mismatch (Speech rhythm correlation ${speechR >= 0 ? (speechR * 100).toFixed(1) + '%' : 'N/A'} below threshold, room baseline disabled)`,
    debugDetails: {
      verificationMode,
      enableRoomBaseline,
      pearsonR: speechR >= 0 ? parseFloat(speechR.toFixed(4)) : null,
      cosineSimilarity: comparison.cosineSimilarity,
      confidenceScore: finalFailScore
    }
  });
});

// Explicit Stage 2 Beacon Verification Endpoint
app.post('/api/attendance/verify-stage2', (req, res) => {
  req.body.stage = 2;
  return app._router.handle(req, res);
});

// 17. CSV Export for Single Lesson
app.get('/api/session/:pin/export', (req, res) => {
  const csv = coordinator.exportCSV(req.params.pin);
  res.header('Content-Type', 'text/csv');
  res.attachment(`attendance-${req.params.pin}.csv`);
  res.send(csv);
});

// 18. Master Course Attendance Matrix CSV Export
app.get('/api/course/:courseId/export-master', (req, res) => {
  const csv = coordinator.exportMasterCourseCSV(req.params.courseId);
  res.header('Content-Type', 'text/csv');
  res.attachment(`course-matrix-${req.params.courseId}.csv`);
  res.send(csv);
});

// 19. Q&A Backchannel REST Endpoints
app.get('/api/session/:pin/qa', (req, res) => {
  const pin = req.params.pin;
  const questions = qaManager.getQuestions(pin, {
    includeDismissed: req.query.includeDismissed === 'true',
    currentStudentId: req.query.studentId
  });
  res.json({ questions });
});

app.post('/api/session/:pin/qa', (req, res) => {
  try {
    const pin = req.params.pin;
    const { studentId, authorName, text, isAnonymous } = req.body;
    const question = qaManager.addQuestion({ pin, studentId, authorName, text, isAnonymous });
    broadcastQaUpdate(pin);
    res.json({ success: true, question });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/session/:pin/qa/:questionId/upvote', (req, res) => {
  try {
    const { pin, questionId } = req.params;
    const { studentId } = req.body;
    const result = qaManager.toggleUpvote({ pin, questionId, voterId: studentId });
    broadcastQaUpdate(pin);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/session/:pin/qa/:questionId/moderate', (req, res) => {
  try {
    const { pin, questionId } = req.params;
    const { action } = req.body;
    const result = qaManager.moderateQuestion({ pin, questionId, action });
    broadcastQaUpdate(pin);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/session/:pin/qa/:questionId/reply', (req, res) => {
  try {
    const { pin, questionId } = req.params;
    const { studentId, authorName, text, isAnonymous } = req.body;
    const updatedQuestion = qaManager.addReply({ pin, questionId, studentId, authorName, text, isAnonymous });
    broadcastQaUpdate(pin);
    res.json({ success: true, question: updatedQuestion });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 20. In-Situ Micro-Polls & Quizzes REST Endpoints
app.get('/api/session/:pin/poll', (req, res) => {
  const state = pollEngine.getPollState(req.params.pin, req.query.studentId);
  res.json({ poll: state });
});

app.post('/api/session/:pin/poll', (req, res) => {
  try {
    const { pin } = req.params;
    const { questionText, type, options, ttlSeconds, correctAnswer } = req.body;
    const pollState = pollEngine.createPoll({ pin, questionText, type, options, ttlSeconds: ttlSeconds || 30, correctAnswer });

    if (activePollTimers.has(pin)) {
      clearTimeout(activePollTimers.get(pin));
    }
    const timerId = setTimeout(() => {
      const finalState = pollEngine.closePoll(pin);
      io.to(`session_${pin}`).emit('poll_closed', finalState);
      activePollTimers.delete(pin);
    }, (ttlSeconds || 30) * 1000);
    activePollTimers.set(pin, timerId);

    io.to(`session_${pin}`).emit('poll_started', pollState);
    res.json({ success: true, poll: pollState });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/session/:pin/poll/vote', (req, res) => {
  try {
    const { pin } = req.params;
    const { studentId, answer } = req.body;
    const result = pollEngine.submitVote({ pin, voterId: studentId, answer });
    io.to(`session_${pin}`).emit('poll_updated', result.pollState);
    res.json({ success: true, ...result });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/session/:pin/poll/close', (req, res) => {
  const { pin } = req.params;
  if (activePollTimers.has(pin)) {
    clearTimeout(activePollTimers.get(pin));
    activePollTimers.delete(pin);
  }
  const finalState = pollEngine.closePoll(pin);
  io.to(`session_${pin}`).emit('poll_closed', finalState);
  res.json({ success: true, poll: finalState });
});

// 21. Silent Comprehension & Pace Meter REST Endpoints (FR-14)
app.get('/api/session/:pin/pace', (req, res) => {
  const summary = paceMeter.getPaceSummary(req.params.pin);
  res.json({ success: true, pace: summary });
});

app.post('/api/session/:pin/pace', (req, res) => {
  try {
    const { pin } = req.params;
    const { sentiment, voterId } = req.body;
    const summary = paceMeter.recordFeedback({ pin, voterId, sentiment });
    io.to(`session_${pin}`).emit('pace_updated', summary);
    res.json({ success: true, pace: summary });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 22. Post-Session ML Video Summarizer REST Endpoints
app.post('/api/session/:pin/summarize-lecture', upload.single('mediaFile'), async (req, res) => {
  const pin = req.params.pin;
  const session = coordinator.getSessionByPin(pin);
  if (!session) {
    if (req.file && req.file.path && fs.existsSync(req.file.path)) {
      try { fs.unlinkSync(req.file.path); } catch (e) {}
    }
    return res.status(404).json({ error: 'Session not found' });
  }

  if (!req.file) {
    return res.status(400).json({ error: 'No media file provided' });
  }

  const filePath = req.file.path;
  let mimeType = req.file.mimetype || 'video/mp4';
  if (!mimeType || mimeType === 'application/octet-stream') {
    const ext = path.extname(req.file.originalname || '').toLowerCase();
    if (ext === '.mp4') mimeType = 'video/mp4';
    else if (ext === '.webm') mimeType = 'video/webm';
    else if (ext === '.mp3') mimeType = 'audio/mp3';
    else if (ext === '.wav') mimeType = 'audio/wav';
    else if (ext === '.mov') mimeType = 'video/quicktime';
  }

  try {
    const questions = qaManager.getQuestions(pin, { includeDismissed: true });
    const sessionStartTime = session.sessionStartTime || (Date.now() - 3600000);

    const summary = await generateLectureSummary(filePath, mimeType, questions, sessionStartTime);
    session.lectureSummary = summary;
    io.to(`session_${pin}`).emit('lecture_summary_ready', summary);

    res.json({ success: true, summary });
  } catch (err) {
    console.error(`[MLVideoSummarizer] Error summarizing lecture for pin ${pin}:`, err);
    res.status(500).json({ error: err.message || 'Failed to generate lecture summary' });
  } finally {
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch (cleanupErr) {
        console.warn('[MLVideoSummarizer] Failed to delete local temp file:', cleanupErr.message);
      }
    }
  }
});

app.get('/api/session/:pin/lecture-summary', (req, res) => {
  const pin = req.params.pin;
  const session = coordinator.getSessionByPin(pin);
  if (!session) {
    return res.status(404).json({ error: 'Session not found' });
  }
  res.json({ summary: session.lectureSummary || null });
});

app.get('/api/models', async (req, res) => {
  try {
    const { getGenAIClient } = require('./videoSummarizer');
    const ai = getGenAIClient();
    const pager = await ai.models.list();
    const list = (pager && Array.isArray(pager.page)) ? pager.page : [];
    const models = list.map(m => ({
      name: m.name,
      displayName: m.displayName,
      supportedGenerationMethods: m.supportedGenerationMethods
    }));
    res.json({ success: true, count: models.length, models });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// 23. Course Assignment Lifecycle & Pre-Submission Review Engine (FR-16)
app.get('/api/assignments', (req, res) => {
  const courseId = req.query.courseId || null;
  const isLecturer = req.query.role === 'lecturer';
  const assignments = assignmentManager.getAssignments(courseId, isLecturer);
  res.json({ success: true, count: assignments.length, assignments });
});

app.get('/api/assignment/info', (req, res) => {
  // Legacy compatibility endpoint: returns first active assignment
  const assignments = assignmentManager.getAssignments('CS101', false);
  const first = assignments.length > 0 ? assignments[0] : null;
  res.json({ success: true, assignment: first });
});

app.get('/api/assignment/:id', (req, res) => {
  const isLecturer = req.query.role === 'lecturer';
  const assignment = assignmentManager.getAssignmentById(req.params.id, isLecturer);
  if (!assignment) {
    return res.status(404).json({ error: 'Assignment not found' });
  }
  res.json({ success: true, assignment });
});

app.get('/api/assignment/file/:filename', (req, res) => {
  const filename = path.basename(req.params.filename);
  const publicPath = path.join(__dirname, '../public/uploads/assignments', filename);
  const tmpPath = path.join(uploadDir, filename);
  const targetPath = fs.existsSync(publicPath) ? publicPath : (fs.existsSync(tmpPath) ? tmpPath : null);

  if (!targetPath) {
    return res.status(404).json({ error: 'Assignment file not found' });
  }

  if (req.query.download === '1' || req.query.download === 'true') {
    res.download(targetPath, filename);
  } else {
    res.sendFile(targetPath);
  }
});

app.post('/api/assignment', upload.fields([
  { name: 'assignmentFile', maxCount: 1 },
  { name: 'rubricFile', maxCount: 1 }
]), (req, res) => {
  try {
    const { title, courseId, dueDate, description } = req.body;
    let rubric = String(req.body.rubric || '').trim();
    let fileName = null;
    let fileUrl = null;
    let filePath = null;
    let rubricFileName = null;
    let rubricFileUrl = null;
    let rubricFilePath = null;

    if (req.files && req.files['assignmentFile'] && req.files['assignmentFile'].length > 0) {
      const asgFile = req.files['assignmentFile'][0];
      fileName = asgFile.originalname;
      filePath = asgFile.path;
      fileUrl = `/api/assignment/file/${path.basename(asgFile.path)}`;
    }

    if (req.files && req.files['rubricFile'] && req.files['rubricFile'].length > 0) {
      const rFile = req.files['rubricFile'][0];
      rubricFileName = rFile.originalname;
      rubricFilePath = rFile.path;
      rubricFileUrl = `/api/assignment/file/${path.basename(rFile.path)}`;

      // If text-based rubric file (.txt, .md, .markdown, .json), read into rubric prompt
      const rExt = path.extname(rFile.originalname).toLowerCase();
      if (['.txt', '.md', '.markdown', '.json', '.csv'].includes(rExt)) {
        try {
          const content = fs.readFileSync(rFile.path, 'utf8');
          rubric = rubric ? `${rubric}\n\n[Attached Rubric File (${rFile.originalname})]:\n${content}` : content;
        } catch (readErr) {
          console.warn('[AssignmentManager] Failed to read text rubric file:', readErr.message);
        }
      }
    }

    const assignment = assignmentManager.createAssignment({
      title,
      courseId: courseId || 'CS101',
      dueDate,
      description: description || '',
      fileName,
      fileUrl,
      filePath,
      rubric,
      rubricFileName,
      rubricFileUrl,
      rubricFilePath
    });

    io.emit('assignments_updated', { courseId: assignment.courseId });
    res.json({ success: true, assignment });
  } catch (err) {
    console.error('[AssignmentManager] Error creating assignment:', err);
    res.status(400).json({ error: err.message || 'Failed to create assignment' });
  }
});

app.delete('/api/assignment/:id', (req, res) => {
  const id = req.params.id;
  const assignment = assignmentManager.getAssignmentById(id, true);
  if (!assignment) {
    return res.status(404).json({ error: 'Assignment not found' });
  }
  const courseId = assignment.courseId;
  assignmentManager.deleteAssignment(id);
  io.emit('assignments_updated', { courseId });
  res.json({ success: true, message: 'Assignment deleted successfully' });
});

async function handleAssignmentReviewSubmission(req, res, targetAssignmentId) {
  if (!req.file) {
    return res.status(400).json({ error: 'No submission file uploaded. Please upload a .pdf or .zip file.' });
  }

  const filePath = req.file.path;
  const originalName = req.file.originalname || '';
  const ext = path.extname(originalName).toLowerCase().replace(/^\./, '');

  if (ext !== 'pdf' && ext !== 'zip') {
    if (fs.existsSync(filePath)) {
      try { fs.unlinkSync(filePath); } catch (e) {}
    }
    return res.status(400).json({ error: `Unsupported file format '.${ext}'. Only .pdf and .zip archives are supported.` });
  }

  try {
    let assignment = null;
    if (targetAssignmentId) {
      assignment = assignmentManager.getAssignmentById(targetAssignmentId, true);
    }
    if (!assignment) {
      const activeAssignments = assignmentManager.getAssignments('CS101', true);
      assignment = activeAssignments.length > 0 ? activeAssignments[0] : null;
    }

    const assignmentText = req.body.assignmentText || (assignment ? assignment.description : 'University programming assignment');
    const hiddenRubric = (assignment ? assignment.rubric : '') || req.body.hiddenRubric || '';

    const review = await evaluateSubmission(filePath, ext, assignmentText, hiddenRubric);
    res.json({ success: true, review });
  } catch (err) {
    console.error('[LLMReviewEngine] Error evaluating assignment submission:', err);
    res.status(500).json({ error: err.message || 'Failed to evaluate assignment submission' });
  } finally {
    if (fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch (cleanupErr) {
        console.warn('[LLMReviewEngine] Failed to delete local temp file:', cleanupErr.message);
      }
    }
  }
}

app.post('/api/assignment/review', upload.single('submissionFile'), async (req, res) => {
  const assignmentId = req.body.assignmentId || null;
  await handleAssignmentReviewSubmission(req, res, assignmentId);
});

app.post('/api/assignment/:id/review', upload.single('submissionFile'), async (req, res) => {
  await handleAssignmentReviewSubmission(req, res, req.params.id);
});

// WebSocket Real-time Gateway
io.on('connection', (socket) => {
  socket.on('join_session', ({ pin, role, studentId }) => {
    socket.join(`session_${pin}`);
    if (role === 'lecturer') {
      const buffer = getBuffer(pin);
      buffer.start();
      // Deliver initial pace gauge state to lecturer
      socket.emit('pace_updated', paceMeter.getPaceSummary(pin));
    }
    // Deliver initial Q&A state to joined client
    socket.emit('qa_updated', qaManager.getQuestions(pin, { currentStudentId: studentId }));

    // Deliver active poll state if open
    const activePoll = pollEngine.getPollState(pin, studentId);
    if (activePoll && activePoll.isActive) {
      socket.emit('poll_started', activePoll);
    }
  });

  socket.on('poll_create', ({ pin, questionText, type, options, ttlSeconds = 30, correctAnswer }) => {
    try {
      const pollState = pollEngine.createPoll({ pin, questionText, type, options, ttlSeconds, correctAnswer });
      if (activePollTimers.has(pin)) {
        clearTimeout(activePollTimers.get(pin));
      }
      const timerId = setTimeout(() => {
        const finalState = pollEngine.closePoll(pin);
        io.to(`session_${pin}`).emit('poll_closed', finalState);
        activePollTimers.delete(pin);
      }, ttlSeconds * 1000);
      activePollTimers.set(pin, timerId);

      io.to(`session_${pin}`).emit('poll_started', pollState);
    } catch (err) {
      socket.emit('poll_error', { message: err.message });
    }
  });

  socket.on('poll_vote', ({ pin, studentId, answer }) => {
    try {
      const result = pollEngine.submitVote({ pin, voterId: studentId, answer });
      io.to(`session_${pin}`).emit('poll_updated', result.pollState);
    } catch (err) {
      socket.emit('poll_error', { message: err.message });
    }
  });

  socket.on('poll_close', ({ pin }) => {
    if (activePollTimers.has(pin)) {
      clearTimeout(activePollTimers.get(pin));
      activePollTimers.delete(pin);
    }
    const finalState = pollEngine.closePoll(pin);
    io.to(`session_${pin}`).emit('poll_closed', finalState);
  });

  socket.on('qa_submit_question', ({ pin, studentId, authorName, text, isAnonymous }) => {
    try {
      qaManager.addQuestion({ pin, studentId, authorName, text, isAnonymous });
      broadcastQaUpdate(pin);
    } catch (err) {
      socket.emit('qa_error', { message: err.message });
    }
  });

  socket.on('qa_add_reply', ({ pin, questionId, studentId, authorName, text, isAnonymous }) => {
    try {
      qaManager.addReply({ pin, questionId, studentId, authorName, text, isAnonymous });
      broadcastQaUpdate(pin);
    } catch (err) {
      socket.emit('qa_error', { message: err.message });
    }
  });

  socket.on('qa_toggle_upvote', ({ pin, questionId, studentId }) => {
    try {
      qaManager.toggleUpvote({ pin, questionId, voterId: studentId });
      broadcastQaUpdate(pin);
    } catch (err) {
      socket.emit('qa_error', { message: err.message });
    }
  });

  socket.on('qa_moderate', ({ pin, questionId, action }) => {
    try {
      qaManager.moderateQuestion({ pin, questionId, action });
      broadcastQaUpdate(pin);
    } catch (err) {
      socket.emit('qa_error', { message: err.message });
    }
  });

  // Course Forum Asynchronous Sockets (24/7 Access outside of lecture hours)
  socket.on('join_course_forum', ({ courseId, studentId }) => {
    if (!courseId) return;
    socket.join(`course_${courseId}`);
    const questions = qaManager.getQuestions(courseId, { currentStudentId: studentId });
    socket.emit('course_qa_updated', questions);
    socket.emit('qa_updated', questions);
  });

  socket.on('course_qa_submit', ({ courseId, studentId, authorName, text, isAnonymous }) => {
    try {
      qaManager.addQuestion({ courseId, studentId, authorName, text, isAnonymous });
      broadcastCourseQaUpdate(courseId);
    } catch (err) {
      socket.emit('qa_error', { message: err.message });
    }
  });

  socket.on('course_qa_add_reply', ({ courseId, questionId, studentId, authorName, text, isAnonymous }) => {
    try {
      qaManager.addReply({ courseId, questionId, studentId, authorName, text, isAnonymous });
      broadcastCourseQaUpdate(courseId);
    } catch (err) {
      socket.emit('qa_error', { message: err.message });
    }
  });

  socket.on('course_qa_toggle_upvote', ({ courseId, questionId, studentId }) => {
    try {
      qaManager.toggleUpvote({ courseId, questionId, voterId: studentId });
      broadcastCourseQaUpdate(courseId);
    } catch (err) {
      socket.emit('qa_error', { message: err.message });
    }
  });

  socket.on('pace_feedback', ({ pin, voterId, sentiment }) => {
    try {
      const summary = paceMeter.recordFeedback({ pin, voterId, sentiment });
      io.to(`session_${pin}`).emit('pace_updated', summary);
    } catch (err) {
      socket.emit('pace_error', { message: err.message });
    }
  });

  socket.on('leave_session', ({ pin, studentId }) => {
    if (pin) {
      socket.leave(`session_${pin}`);
      const session = coordinator.getSessionByPin(pin);
      if (session && studentId) {
        const student = session.roster.get(studentId.toString());
        if (student) {
          student.isConnected = false;
          io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
        }
      }
    }
  });

  socket.on('host_audio_slice', ({ pin, slice }) => {
    const buffer = getBuffer(pin);
    buffer.ingest({
      timestamp: slice.timestamp || Date.now(),
      spectrum: slice.spectrum,
      peaks: slice.peaks,
      speechFrames: slice.speechFrames,
      speechEnvelope: slice.speechEnvelope,
      energy: slice.energy
    });
  });

  socket.on('trigger_checkpoint', ({ pin, checkpointIndex, durationSeconds = 25 }) => {
    const session = coordinator.getSessionByPin(pin);
    if (!session) return;

    // Pick 3 unique non-harmonic frequencies for this checkpoint to prevent pre-recorded replay
    const beaconFreqBank = [1650, 1950, 2250, 2550, 2850, 3150, 3450, 3800, 4150, 4500, 4850, 5200];
    const shuffled = [...beaconFreqBank].sort(() => Math.random() - 0.5);
    const activeBeaconFreqs = shuffled.slice(0, 3).sort((a, b) => a - b);

    session.currentCheckpoint = checkpointIndex;
    session.activeCheckpointOpen = true;
    session.activeBeaconFreqs = activeBeaconFreqs;
    session.checkpointWindowExpiresAt = Date.now() + (durationSeconds * 1000);

    const buffer = getBuffer(pin);
    buffer.start();

    // Send secret chord frequencies only to the lecturer socket that triggered the checkpoint
    socket.emit('beacon_config', {
      checkpointIndex,
      freqs: activeBeaconFreqs
    });

    io.to(`session_${pin}`).emit('checkpoint_active', {
      checkpointIndex,
      ttlSeconds: durationSeconds,
      expiresAt: session.checkpointWindowExpiresAt,
      serverTime: Date.now(),
      verificationMode: session.verificationMode || 'waterfall',
      acousticAnchorActive: true
    });

    if (activeCheckpointTimers.has(pin)) {
      clearTimeout(activeCheckpointTimers.get(pin));
    }

    const timerId = setTimeout(() => {
      session.activeCheckpointOpen = false;
      session.checkpointClosedAt = Date.now();
      const buffer = buffers.get(pin);
      if (buffer) buffer.stop();
      activeCheckpointTimers.delete(pin);
      io.to(`session_${pin}`).emit('checkpoint_closed', { checkpointIndex });
    }, durationSeconds * 1000);

    activeCheckpointTimers.set(pin, timerId);
  });

  socket.on('stop_checkpoint', ({ pin }) => {
    const session = coordinator.getSessionByPin(pin);
    if (!session) return;

    session.activeCheckpointOpen = false;
    const buffer = buffers.get(pin);
    if (buffer) buffer.stop();

    if (activeCheckpointTimers.has(pin)) {
      clearTimeout(activeCheckpointTimers.get(pin));
      activeCheckpointTimers.delete(pin);
    }

    coordinator.stopCheckpoint(pin);

    io.to(`session_${pin}`).emit('checkpoint_closed', {
      checkpointIndex: session.currentCheckpoint,
      stoppedByLecturer: true
    });
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`EduFlow Web Server listening on port ${PORT} (0.0.0.0)`);
  console.log(`Lecturer Dashboard: http://localhost:${PORT}/lecturer.html`);
  console.log(`Student Mobile PWA: http://localhost:${PORT}/student.html`);
  console.log(`Interactive Demo Portal: http://localhost:${PORT}/`);
});
