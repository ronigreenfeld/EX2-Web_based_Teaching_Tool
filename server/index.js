const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');

const SessionCoordinator = require('./sessionCoordinator');
const RollingBufferManager = require('./rollingBuffer');
const AcousticComparator = require('./acousticComparator');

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
const buffers = new Map(); // pin -> RollingBufferManager
const activeCheckpointTimers = new Map(); // pin -> timerId

// Helper to get or create buffer for a PIN
function getBuffer(pin) {
  if (!buffers.has(pin)) {
    buffers.set(pin, new RollingBufferManager(45));
  }
  return buffers.get(pin);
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

// WebSocket Real-time Gateway
io.on('connection', (socket) => {
  socket.on('join_session', ({ pin, role, studentId }) => {
    socket.join(`session_${pin}`);
    if (role === 'lecturer') {
      const buffer = getBuffer(pin);
      buffer.start();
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
