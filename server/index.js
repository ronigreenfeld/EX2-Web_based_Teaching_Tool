const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');

const SessionCoordinator = require('./sessionCoordinator');
const RollingBufferManager = require('./rollingBuffer');
const AcousticComparator = require('./acousticComparator');
const QAManager = require('./qaManager');
const PollEngine = require('./pollEngine');
const paceMeter = require('./paceMeter');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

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
    buffers.set(pin, new RollingBufferManager(45));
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
  const { courseId, courseName, lecturerName, durationMinutes, sampleCount, lessonNumber } = req.body;
  const session = coordinator.createSession({
    courseId: courseId || 'CS101',
    courseName,
    lecturerName,
    durationMinutes: durationMinutes || 90,
    sampleCount: sampleCount !== undefined ? sampleCount : 1,
    lessonNumber: lessonNumber || 4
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
  const updated = coordinator.updateSettings(req.params.pin, req.body);
  if (!updated) return res.status(404).json({ error: 'Session not found' });

  io.to(`session_${pin}`).emit('settings_updated', {
    sampleCount: updated.sampleCount,
    quorumThreshold: updated.quorumThreshold,
    allowHybrid: updated.allowHybrid,
    zoomPasscode: updated.zoomPasscode,
    scheduleMode: updated.scheduleMode,
    scheduledTimes: updated.scheduledTimes
  });

  res.json({ success: true, session: updated, stats: coordinator.getAttendanceStats(req.params.pin) });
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

// 16. Student Acoustic Verification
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
    sampleRate = 44100,
    isSimulatedHallway = false
  } = req.body;

  const session = coordinator.getSessionByPin(pin);
  if (!session) return res.status(404).json({ error: 'Session not found' });

  // Guard: Checkpoint must be actively open
  if (!session.activeCheckpointOpen) {
    const closedResult = {
      isVerified: false,
      cosineSimilarity: 0.0,
      peakOverlapRatio: 0.0,
      confidenceScore: 0,
      status: 'CHECKPOINT_CLOSED',
      reason: 'No active attendance check window on lecturer host'
    };
    return res.json(closedResult);
  }

  if (isSimulatedHallway) {
    const mismatchResult = {
      isVerified: false,
      cosineSimilarity: 0.28,
      peakOverlapRatio: 0.20,
      confidenceScore: 24,
      status: 'ACOUSTIC_MISMATCH',
      reason: 'Acoustic signature mismatch (Outside classroom door)'
    };
    coordinator.recordVerification(pin, {
      studentId,
      checkpointIndex,
      isVerified: false,
      confidenceScore: 24,
      timestamp: Date.now()
    });
    io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
    return res.json(mismatchResult);
  }

  const buffer = getBuffer(pin);
  const normalizedStart = (timestampStart || Date.now() - 3000) + serverTimeOffset;
  const normalizedStop = (timestampStop || Date.now()) + serverTimeOffset;
  const hostSlice = buffer.extractMatchingSlice(normalizedStart, normalizedStop);

  // Guard: Host must be actively recording / streaming acoustic slices
  if (!hostSlice || !hostSlice.normalizedSpectrum || hostSlice.normalizedSpectrum.length === 0) {
    const noHostResult = {
      isVerified: false,
      cosineSimilarity: 0.0,
      peakOverlapRatio: 0.0,
      confidenceScore: 0,
      status: 'ACOUSTIC_MISMATCH',
      reason: 'Lecturer microphone is inactive / host not streaming room audio'
    };
    coordinator.recordVerification(pin, {
      studentId,
      checkpointIndex,
      isVerified: false,
      confidenceScore: 0,
      timestamp: Date.now()
    });
    io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));
    return res.json(noHostResult);
  }

  const studentSlice = { dominantPeaks, normalizedSpectrum, sampleRate };
  const comparison = comparator.compare(studentSlice, hostSlice);

  const updatedStudent = coordinator.recordVerification(pin, {
    studentId,
    checkpointIndex,
    isVerified: comparison.isVerified,
    confidenceScore: comparison.confidenceScore,
    timestamp: Date.now()
  });

  io.to(`session_${pin}`).emit('roster_updated', coordinator.getRosterArray(pin));

  res.json({
    ...comparison,
    student: updatedStudent
  });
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
      peaks: slice.peaks
    });
  });

  socket.on('trigger_checkpoint', ({ pin, checkpointIndex, durationSeconds = 45 }) => {
    const session = coordinator.getSessionByPin(pin);
    if (!session) return;

    session.currentCheckpoint = checkpointIndex;
    session.activeCheckpointOpen = true;
    session.checkpointWindowExpiresAt = Date.now() + (durationSeconds * 1000);

    const buffer = getBuffer(pin);
    buffer.start();

    io.to(`session_${pin}`).emit('checkpoint_active', {
      checkpointIndex,
      ttlSeconds: durationSeconds,
      expiresAt: session.checkpointWindowExpiresAt,
      serverTime: Date.now(),
      acousticAnchorActive: true
    });

    if (activeCheckpointTimers.has(pin)) {
      clearTimeout(activeCheckpointTimers.get(pin));
    }

    const timerId = setTimeout(() => {
      session.activeCheckpointOpen = false;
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
