/**
 * SessionCoordinator
 * Central lecture session state machine, multi-lesson course history,
 * multi-course student enrollment, anti-proxy cryptographic token binding,
 * bulk attendance updates, and fail-open default presence evaluator.
 */

const crypto = require('crypto');

// Predefined Multi-Course & Multi-Session Catalog
const PREDEFINED_COURSES = {
  'CS101': {
    courseId: 'CS101',
    courseName: 'CS101 - Intro to Computer Science',
    lecturerName: 'Prof. Alex R.',
    room: 'Auditorium 101',
    schedule: 'Mondays 10:00 - 12:00',
    students: [
      { studentId: '20101', fullName: 'Emily Chen', email: 'emily.c@uni.edu' },
      { studentId: '20102', fullName: 'Liam Johnson', email: 'liam.j@uni.edu' },
      { studentId: '20103', fullName: 'Noa Levi', email: 'noa.l@uni.edu' },
      { studentId: '20104', fullName: 'Daniel Cohen', email: 'daniel.c@uni.edu' },
      { studentId: '20105', fullName: 'Sophia Martinez', email: 'sophia.m@uni.edu' },
      { studentId: '20106', fullName: 'Ethan Davis', email: 'ethan.d@uni.edu' },
      { studentId: '20107', fullName: 'Maya Avraham', email: 'maya.a@uni.edu' },
      { studentId: '20108', fullName: 'Lucas Brown', email: 'lucas.b@uni.edu' },
      { studentId: '20109', fullName: 'Tamar Mizrahi', email: 'tamar.m@uni.edu' },
      { studentId: '20110', fullName: 'Oliver Wilson', email: 'oliver.w@uni.edu' },
      { studentId: '20111', fullName: 'Yoni Green', email: 'yoni.g@uni.edu' },
      { studentId: '20112', fullName: 'Chloe Taylor', email: 'chloe.t@uni.edu' }
    ],
    lessons: [
      {
        lessonId: 'cs101_l1',
        lessonNumber: 1,
        title: 'Course Overview & Python Basics',
        date: '2026-10-19',
        time: '10:00 - 12:00',
        status: 'COMPLETED',
        attendanceSnapshot: { '20101': 'PRESENT', '20102': 'PRESENT', '20103': 'PRESENT', '20104': 'ABSENT', '20105': 'PRESENT', '20106': 'PRESENT', '20107': 'PRESENT', '20108': 'PRESENT', '20109': 'PRESENT', '20110': 'PRESENT', '20111': 'LATE', '20112': 'PRESENT' }
      },
      {
        lessonId: 'cs101_l2',
        lessonNumber: 2,
        title: 'Algorithm Complexity & Big-O',
        date: '2026-10-26',
        time: '10:00 - 12:00',
        status: 'COMPLETED',
        attendanceSnapshot: { '20101': 'PRESENT', '20102': 'PRESENT', '20103': 'LATE', '20104': 'PRESENT', '20105': 'PRESENT', '20106': 'ABSENT', '20107': 'PRESENT', '20108': 'PRESENT', '20109': 'PRESENT', '20110': 'PRESENT', '20111': 'PRESENT', '20112': 'ABSENT' }
      },
      {
        lessonId: 'cs101_l3',
        lessonNumber: 3,
        title: 'Divide and Conquer & MergeSort',
        date: '2026-11-02',
        time: '10:00 - 12:00',
        status: 'COMPLETED',
        attendanceSnapshot: { '20101': 'PRESENT', '20102': 'ABSENT', '20103': 'PRESENT', '20104': 'PRESENT', '20105': 'PRESENT', '20106': 'PRESENT', '20107': 'LATE', '20108': 'PRESENT', '20109': 'PRESENT', '20110': 'ABSENT', '20111': 'PRESENT', '20112': 'PRESENT' }
      },
      {
        lessonId: 'cs101_l4',
        lessonNumber: 4,
        title: 'QuickSort, Heaps & Priority Queues',
        date: '2026-11-09',
        time: '10:00 - 12:00',
        status: 'LIVE_CURRENT'
      }
    ]
  },
  'MATH201': {
    courseId: 'MATH201',
    courseName: 'MATH201 - Linear Algebra',
    lecturerName: 'Dr. Sarah K.',
    room: 'Hall B, Math Building',
    schedule: 'Tuesdays 12:00 - 14:00',
    students: [
      { studentId: '20101', fullName: 'Emily Chen', email: 'emily.c@uni.edu' }, // Enrolled in both CS101 and MATH201!
      { studentId: '30101', fullName: 'Amit Katz', email: 'amit.k@uni.edu' },
      { studentId: '30102', fullName: 'Sarah Miller', email: 'sarah.m@uni.edu' },
      { studentId: '30103', fullName: 'Guy Shapira', email: 'guy.s@uni.edu' },
      { studentId: '30104', fullName: 'Benjamin White', email: 'ben.w@uni.edu' },
      { studentId: '30105', fullName: 'Roni Golan', email: 'roni.g@uni.edu' },
      { studentId: '30106', fullName: 'Mia Harris', email: 'mia.h@uni.edu' },
      { studentId: '30107', fullName: 'Idan Peretz', email: 'idan.p@uni.edu' },
      { studentId: '30108', fullName: 'Emma Clark', email: 'emma.c@uni.edu' }
    ],
    lessons: [
      {
        lessonId: 'math201_l1',
        lessonNumber: 1,
        title: 'Vector Spaces & Subspaces',
        date: '2026-10-20',
        time: '12:00 - 14:00',
        status: 'COMPLETED',
        attendanceSnapshot: { '20101': 'PRESENT', '30101': 'PRESENT', '30102': 'PRESENT', '30103': 'PRESENT', '30104': 'ABSENT', '30105': 'PRESENT', '30106': 'PRESENT', '30107': 'LATE', '30108': 'PRESENT' }
      },
      {
        lessonId: 'math201_l2',
        lessonNumber: 2,
        title: 'Linear Independence & Basis',
        date: '2026-11-09',
        time: '12:00 - 14:00',
        status: 'LIVE_CURRENT'
      }
    ]
  },
  'EE302': {
    courseId: 'EE302',
    courseName: 'EE302 - Digital Signal Processing',
    lecturerName: 'Prof. Michael Ben-Ari',
    room: 'Lab 4, Engineering',
    schedule: 'Wednesdays 14:00 - 17:00',
    students: [
      { studentId: '20102', fullName: 'Liam Johnson', email: 'liam.j@uni.edu' },
      { studentId: '40101', fullName: 'Tal Friedman', email: 'tal.f@uni.edu' },
      { studentId: '40102', fullName: 'James Anderson', email: 'james.a@uni.edu' },
      { studentId: '40103', fullName: 'Dana Mor', email: 'dana.m@uni.edu' },
      { studentId: '40104', fullName: 'Alexander Scott', email: 'alex.s@uni.edu' },
      { studentId: '40105', fullName: 'Omer Bar', email: 'omer.b@uni.edu' },
      { studentId: '40106', fullName: 'Ella Lewis', email: 'ella.l@uni.edu' }
    ],
    lessons: [
      {
        lessonId: 'ee302_l1',
        lessonNumber: 1,
        title: 'Discrete-Time Signals & Systems',
        date: '2026-11-09',
        time: '14:00 - 17:00',
        status: 'LIVE_CURRENT'
      }
    ]
  }
};

class SessionCoordinator {
  constructor() {
    this.sessions = new Map(); // pin -> SessionObject
  }

  getCoursesCatalog() {
    return Object.values(PREDEFINED_COURSES).map(c => ({
      courseId: c.courseId,
      courseName: c.courseName,
      lecturerName: c.lecturerName,
      room: c.room,
      schedule: c.schedule,
      studentCount: c.students.length,
      lessonsCount: c.lessons.length,
      currentLesson: c.lessons.find(l => l.status === 'LIVE_CURRENT') || c.lessons[c.lessons.length - 1]
    }));
  }

  /**
   * Retrieves course historical lessons list.
   */
  getCourseLessons(courseId) {
    const course = PREDEFINED_COURSES[courseId];
    if (!course) return [];
    return course.lessons.map(l => ({
      lessonId: l.lessonId,
      lessonNumber: l.lessonNumber,
      title: l.title,
      date: l.date,
      time: l.time,
      status: l.status
    }));
  }

  /**
   * Returns all courses a specific student is enrolled in, marking which has an active live session.
   */
  getStudentEnrolledCourses(studentId) {
    const sid = studentId.toString();
    const enrolled = [];
    let fullName = null;

    for (const course of Object.values(PREDEFINED_COURSES)) {
      const studentMatch = course.students.find(s => s.studentId === sid);
      if (studentMatch) {
        if (!fullName) fullName = studentMatch.fullName;

        // Find the latest active (non-finalized) session for this course
        const sessionsList = Array.from(this.sessions.values());
        const activeSession = sessionsList.reverse().find(sess => sess.courseId === course.courseId && !sess.finalized);

        enrolled.push({
          courseId: course.courseId,
          courseName: activeSession ? activeSession.courseName : course.courseName,
          lecturerName: activeSession ? activeSession.lecturerName : course.lecturerName,
          room: activeSession ? activeSession.room : course.room,
          schedule: course.schedule,
          isLiveNow: Boolean(activeSession),
          activePin: activeSession ? activeSession.pin : null,
          currentLesson: activeSession ? {
            lessonId: activeSession.lessonId,
            lessonNumber: activeSession.lessonNumber,
            title: activeSession.lessonTitle,
            date: activeSession.lessonDate,
            time: activeSession.lessonTime
          } : (course.lessons.find(l => l.status === 'LIVE_CURRENT') || course.lessons[course.lessons.length - 1])
        });
      }
    }

    return { studentId: sid, fullName, courses: enrolled };
  }

  /**
   * Returns a student's personal attendance history and metrics for a specific course.
   * Allows students to check their personal past records 24/7 outside lecture hours.
   */
  getStudentCourseAttendance(courseId, studentId) {
    const course = PREDEFINED_COURSES[courseId];
    if (!course) return null;
    const sid = studentId.toString();

    const studentMatch = course.students.find(s => s.studentId === sid);
    const fullName = studentMatch ? studentMatch.fullName : `Student ${sid}`;

    const lessonsHistory = [];
    let attendedCount = 0;
    let lateCount = 0;
    let absentCount = 0;
    let completedLessonsCount = 0;

    for (const l of course.lessons) {
      if (l.status === 'COMPLETED' && l.attendanceSnapshot) {
        completedLessonsCount++;
        const status = l.attendanceSnapshot[sid] || 'ABSENT';
        if (status === 'PRESENT') {
          attendedCount++;
        } else if (status === 'LATE') {
          attendedCount++;
          lateCount++;
        } else {
          absentCount++;
        }

        lessonsHistory.push({
          lessonId: l.lessonId,
          lessonNumber: l.lessonNumber,
          title: l.title,
          date: l.date,
          time: l.time,
          status, // 'PRESENT' | 'LATE' | 'ABSENT'
          isCompleted: true
        });
      } else {
        // Current or scheduled lesson
        lessonsHistory.push({
          lessonId: l.lessonId,
          lessonNumber: l.lessonNumber,
          title: l.title,
          date: l.date,
          time: l.time,
          status: l.status === 'LIVE_CURRENT' ? 'LIVE_NOW' : 'SCHEDULED',
          isCompleted: false
        });
      }
    }

    const attendanceRate = completedLessonsCount > 0 
      ? Math.round((attendedCount / completedLessonsCount) * 100) 
      : 100;

    return {
      courseId: course.courseId,
      courseName: course.courseName,
      lecturerName: course.lecturerName,
      room: course.room,
      schedule: course.schedule,
      studentId: sid,
      fullName,
      stats: {
        completedLessons: completedLessonsCount,
        attendedLessons: attendedCount,
        lateLessons: lateCount,
        absentLessons: absentCount,
        attendanceRate
      },
      lessons: lessonsHistory
    };
  }

  /**
   * Creates a new lecture session.
   * Default sample count set to 1 for lightweight, rapid attendance.
   */
  createSession({
    courseId = 'CS101',
    courseName,
    lecturerName,
    durationMinutes = 90,
    sampleCount = 1,
    lessonNumber = 4,
    enableSpeechEnvelope,
    enableRoomBaseline,
    enableBeacon,
    verificationMode
  } = {}) {
    const pin = Math.floor(1000 + Math.random() * 9000).toString(); // 4-digit PIN
    const sessionId = `SESSION-${pin}-${Date.now().toString(36)}`;
    const count = parseInt(sampleCount, 10) || 1;
    const quorumThreshold = Math.max(1, Math.ceil(count / 2));

    const catalogEntry = PREDEFINED_COURSES[courseId] || PREDEFINED_COURSES['CS101'];
    const currentLesson = catalogEntry.lessons.find(l => l.lessonNumber === lessonNumber) || 
                          catalogEntry.lessons[catalogEntry.lessons.length - 1];

    const session = {
      sessionId,
      pin,
      courseId: courseId || 'CS101',
      courseName: courseName || catalogEntry.courseName,
      lecturerName: lecturerName || catalogEntry.lecturerName,
      room: catalogEntry.room,
      lessonId: currentLesson.lessonId,
      lessonNumber: currentLesson.lessonNumber,
      lessonTitle: currentLesson.title,
      lessonDate: currentLesson.date,
      lessonTime: currentLesson.time,
      isHistoricalView: false,
      durationMinutes,
      sampleCount: parseInt(sampleCount, 10),
      quorumThreshold,
      currentCheckpoint: 0,
      activeCheckpointOpen: false,
      checkpointWindowExpiresAt: null,
      allowHybrid: false,
      zoomPasscode: 'ZOOM101',
      scheduleMode: 'manual', // 'manual' | 'auto_random'
      scheduledTimes: [],
      verificationMode: verificationMode || 'waterfall', // 'waterfall' | 'speech_only' | 'beacon_only' | 'spectral_only'
      enableSpeechEnvelope: enableSpeechEnvelope !== undefined ? Boolean(enableSpeechEnvelope) : true,
      enableRoomBaseline: enableRoomBaseline !== undefined ? Boolean(enableRoomBaseline) : true,
      enableBeacon: enableBeacon !== undefined ? Boolean(enableBeacon) : true,
      createdAt: Date.now(),
      sessionStartTime: Date.now(),
      finalized: false,
      roster: new Map(), // studentId -> StudentRecord
      deviceTokens: new Map() // studentId -> { token, deviceFingerprint, migrationCount }
    };

    // Mark any previous active session for this course as finalized to keep active course state synchronized
    for (const existing of this.sessions.values()) {
      if (existing.courseId === (courseId || 'CS101') && !existing.finalized) {
        existing.finalized = true;
      }
    }

    this.sessions.set(pin, session);

    // Populate initial pre-registered student list (all default to ABSENT)
    this.loadCourseRoster(pin, courseId);

    return session;
  }

  /**
   * Pre-loads an official course roster into the session.
   * All students in the course list initialize with status = 'ABSENT'.
   */
  loadCourseRoster(pin, courseIdOrList) {
    const session = this.getSessionByPin(pin);
    if (!session) return null;

    let studentsToLoad = [];
    if (typeof courseIdOrList === 'string' && PREDEFINED_COURSES[courseIdOrList]) {
      const c = PREDEFINED_COURSES[courseIdOrList];
      session.courseId = c.courseId;
      session.courseName = c.courseName;
      session.lecturerName = c.lecturerName;
      session.room = c.room;
      const currentLesson = c.lessons.find(l => l.status === 'LIVE_CURRENT') || c.lessons[c.lessons.length - 1];
      session.lessonId = currentLesson.lessonId;
      session.lessonNumber = currentLesson.lessonNumber;
      session.lessonTitle = currentLesson.title;
      session.lessonDate = currentLesson.date;
      session.lessonTime = currentLesson.time;
      session.isHistoricalView = false;
      studentsToLoad = c.students;
    } else if (Array.isArray(courseIdOrList)) {
      studentsToLoad = courseIdOrList;
    }

    session.roster.clear();

    for (const s of studentsToLoad) {
      session.roster.set(s.studentId.toString(), {
        studentId: s.studentId.toString(),
        fullName: s.fullName,
        email: s.email || `${s.studentId}@uni.edu`,
        status: 'ABSENT', // Default is ABSENT
        checkpoints: {},
        passedCount: 0,
        averageConfidence: 0,
        mode: 'NOT_CHECKED_IN',
        overrideReason: null,
        registeredAt: null,
        isConnected: false
      });
    }

    return session;
  }

  /**
   * Loads a historical lesson view so the lecturer can view past attendance or update it.
   */
  loadHistoricalLesson(pin, courseId, lessonId) {
    const session = this.getSessionByPin(pin);
    if (!session) return null;

    const course = PREDEFINED_COURSES[courseId];
    if (!course) return null;

    const lesson = course.lessons.find(l => l.lessonId === lessonId);
    if (!lesson) return null;

    session.courseId = course.courseId;
    session.courseName = course.courseName;
    session.lessonId = lesson.lessonId;
    session.lessonNumber = lesson.lessonNumber;
    session.lessonTitle = lesson.title;
    session.lessonDate = lesson.date;
    session.lessonTime = lesson.time;
    session.isHistoricalView = (lesson.status === 'COMPLETED');

    session.roster.clear();

    for (const s of course.students) {
      const pastStatus = (lesson.attendanceSnapshot && lesson.attendanceSnapshot[s.studentId]) || 'ABSENT';
      session.roster.set(s.studentId.toString(), {
        studentId: s.studentId.toString(),
        fullName: s.fullName,
        email: s.email || `${s.studentId}@uni.edu`,
        status: pastStatus,
        checkpoints: {},
        passedCount: pastStatus === 'PRESENT' ? session.sampleCount : (pastStatus === 'LATE' ? 1 : 0),
        averageConfidence: pastStatus === 'PRESENT' ? 95 : (pastStatus === 'LATE' ? 75 : 0),
        mode: pastStatus === 'PRESENT' ? 'HISTORICAL_ARCHIVE' : 'NOT_CHECKED_IN',
        overrideReason: lesson.status === 'COMPLETED' ? 'Archived from past lesson' : null,
        registeredAt: null,
        isConnected: false
      });
    }

    return session;
  }

  /**
   * Fail-Open Default Solution:
   * If lecture ends and NO checkpoint was triggered during the entire lecture,
   * assume all students were present!
   */
  finalizeSession(pin) {
    const session = this.getSessionByPin(pin);
    if (!session) return null;

    session.finalized = true;

    // Point 4: If no checkpoint was run (currentCheckpoint === 0), mark all as PRESENT by default
    if (session.currentCheckpoint === 0) {
      for (const student of session.roster.values()) {
        student.status = 'PRESENT';
        student.mode = 'SESSION_DEFAULT_PRESENT';
        student.passedCount = session.sampleCount;
        student.averageConfidence = 100;
        student.overrideReason = 'No checkpoint triggered during lesson - 100% presence granted by default';
      }
    }

    // Save attendance snapshot to the course lessons structure
    const course = PREDEFINED_COURSES[session.courseId];
    if (course) {
      const activeLesson = course.lessons.find(l => l.lessonId === session.lessonId) || 
                           course.lessons[course.lessons.length - 1];
      if (activeLesson) {
        activeLesson.status = 'COMPLETED';
        activeLesson.attendanceSnapshot = {};
        for (const [sid, s] of session.roster.entries()) {
          activeLesson.attendanceSnapshot[sid] = s.status;
        }
      }
    }

    return session;
  }

  /**
   * Bulk Attendance Action (Point 3)
   * Allows lecturer to:
   * - 'MARK_ALL_PRESENT': Mark all enrolled students as PRESENT
   * - 'MARK_ALL_ABSENT': Mark unverified students as ABSENT
   * - 'RESET': Reset all students to default ABSENT
   */
  bulkUpdateAttendance(pin, { action, reason }) {
    const session = this.getSessionByPin(pin);
    if (!session) return false;

    for (const student of session.roster.values()) {
      if (action === 'MARK_ALL_PRESENT') {
        student.status = 'PRESENT';
        student.mode = 'BULK_OVERRIDE_PRESENT';
        student.passedCount = session.sampleCount;
        student.averageConfidence = 100;
        student.overrideReason = reason || 'Lecturer bulk marked all present';
      } else if (action === 'MARK_ALL_ABSENT') {
        if (student.status !== 'PRESENT') {
          student.status = 'ABSENT';
          student.mode = 'BULK_OVERRIDE_ABSENT';
          student.overrideReason = reason || 'Lecturer marked unverified as absent';
        }
      } else if (action === 'RESET') {
        student.status = 'ABSENT';
        student.mode = 'NOT_CHECKED_IN';
        student.passedCount = 0;
        student.averageConfidence = 0;
        student.checkpoints = {};
        student.overrideReason = null;
      }
    }

    return true;
  }

  /**
   * Granular individual student attendance update (Present, Late, Absent).
   */
  updateStudentAttendance(pin, { studentId, status, reason }) {
    const session = this.getSessionByPin(pin);
    if (!session) return false;

    const student = session.roster.get(studentId.toString());
    if (!student) return false;

    student.status = status; // 'PRESENT' | 'LATE' | 'ABSENT'
    student.mode = 'MANUAL_OVERRIDE';
    student.overrideReason = reason || `Lecturer manually set to ${status}`;

    if (status === 'PRESENT') {
      student.passedCount = session.sampleCount;
      student.averageConfidence = Math.max(student.averageConfidence, 90);
    } else if (status === 'LATE') {
      student.passedCount = Math.max(1, Math.floor(session.sampleCount / 2));
      student.averageConfidence = 75;
    } else if (status === 'ABSENT') {
      student.passedCount = 0;
      student.averageConfidence = 0;
    }

    return student;
  }

  /**
   * Aborts an active checkpoint window immediately (lecturer stop button).
   */
  stopCheckpoint(pin) {
    const session = this.getSessionByPin(pin);
    if (!session) return false;

    session.activeCheckpointOpen = false;
    session.checkpointWindowExpiresAt = null;
    return true;
  }

  updateSettings(pin, settings = {}) {
    const session = this.getSessionByPin(pin);
    if (!session) return null;

    if (settings.sampleCount !== undefined) {
      session.sampleCount = parseInt(settings.sampleCount, 10);
      session.quorumThreshold = Math.ceil(session.sampleCount / 2);
    }
    if (settings.allowHybrid !== undefined) {
      session.allowHybrid = Boolean(settings.allowHybrid);
    }
    if (settings.zoomPasscode !== undefined) {
      session.zoomPasscode = settings.zoomPasscode;
    }
    if (settings.scheduleMode !== undefined) {
      session.scheduleMode = settings.scheduleMode;
    }
    if (settings.scheduledTimes !== undefined) {
      session.scheduledTimes = settings.scheduledTimes;
    }
    if (settings.verificationMode !== undefined) {
      session.verificationMode = settings.verificationMode;
    }
    if (settings.enableSpeechEnvelope !== undefined) {
      session.enableSpeechEnvelope = Boolean(settings.enableSpeechEnvelope);
    }
    if (settings.enableRoomBaseline !== undefined) {
      session.enableRoomBaseline = Boolean(settings.enableRoomBaseline);
    }
    if (settings.enableBeacon !== undefined) {
      session.enableBeacon = Boolean(settings.enableBeacon);
    }

    return session;
  }

  getSessionByPin(pin) {
    if (!pin) return null;
    return this.sessions.get(pin.toString());
  }

  getSessionById(sessionId) {
    for (const session of this.sessions.values()) {
      if (session.sessionId === sessionId) return session;
    }
    return null;
  }

  /**
   * Records remote/Zoom attendance if hybrid mode is active.
   */
  recordRemoteVerification(pin, { studentId, zoomPasscode }) {
    const session = this.getSessionByPin(pin);
    if (!session) return { error: 'Invalid PIN' };
    if (!session.allowHybrid) return { error: 'Hybrid attendance is disabled for this session' };

    if (session.zoomPasscode && zoomPasscode !== session.zoomPasscode) {
      return { error: 'Incorrect Zoom Passcode' };
    }

    let student = session.roster.get(studentId);
    if (!student) {
      student = {
        studentId,
        fullName: `Remote Student ${studentId}`,
        email: `${studentId}@uni.edu`,
        checkpoints: {},
        registeredAt: Date.now()
      };
      session.roster.set(studentId, student);
    }

    student.status = 'PRESENT';
    student.mode = 'REMOTE_ZOOM';
    student.passedCount = session.sampleCount;
    student.averageConfidence = 100;
    student.overrideReason = 'Verified via Zoom Remote Session';
    student.registeredAt = student.registeredAt || Date.now();
    student.isConnected = true;

    return { success: true, student };
  }

  /**
   * Registers or authenticates a student into the session.
   * Generates or validates a cryptographic anti-proxy token.
   */
  registerStudent(pin, { studentId, fullName, email, deviceFingerprint, token }) {
    const session = this.getSessionByPin(pin);
    if (!session) return { error: 'Invalid PIN' };

    const sid = studentId.toString();
    let student = session.roster.get(sid);

    // Auto-resolve student name from preloaded catalog if not explicitly passed
    let resolvedName = fullName;
    let resolvedEmail = email;
    if (!resolvedName) {
      for (const c of Object.values(PREDEFINED_COURSES)) {
        const found = c.students.find(st => st.studentId === sid);
        if (found) {
          resolvedName = found.fullName;
          resolvedEmail = resolvedEmail || found.email;
          break;
        }
      }
    }

    if (!student) {
      student = {
        studentId: sid,
        fullName: resolvedName || `Student ${sid}`,
        email: resolvedEmail || `${sid}@uni.edu`,
        status: 'ABSENT',
        checkpoints: {},
        passedCount: 0,
        averageConfidence: 0,
        mode: 'IN_PERSON_ACOUSTIC',
        overrideReason: null,
        registeredAt: Date.now(),
        isConnected: true
      };
      session.roster.set(sid, student);
    } else {
      if (resolvedName && (!student.fullName || student.fullName.startsWith('Student '))) {
        student.fullName = resolvedName;
      }
      student.registeredAt = student.registeredAt || Date.now();
      student.isConnected = true;
      if (student.mode === 'NOT_CHECKED_IN') {
        student.mode = 'IN_PERSON_ACOUSTIC';
      }
    }

    // Cryptographic Anti-Proxy Device Token
    let deviceRecord = session.deviceTokens.get(sid);
    let isMigration = false;

    if (!deviceRecord) {
      const newToken = token || crypto.randomBytes(16).toString('hex');
      deviceRecord = {
        token: newToken,
        fingerprint: deviceFingerprint || 'default-browser',
        migrationCount: 0,
        boundAt: Date.now()
      };
      session.deviceTokens.set(sid, deviceRecord);
    } else if (deviceFingerprint && deviceRecord.fingerprint !== deviceFingerprint) {
      deviceRecord.migrationCount += 1;
      deviceRecord.fingerprint = deviceFingerprint;
      deviceRecord.token = crypto.randomBytes(16).toString('hex');
      isMigration = true;
    }

    return {
      session,
      student,
      token: deviceRecord.token,
      isMigration,
      migrationCount: deviceRecord.migrationCount
    };
  }

  /**
   * Records a verification result for a student at a given checkpoint.
   */
  recordVerification(pin, { studentId, checkpointIndex, isVerified, confidenceScore, timestamp, method }) {
    const session = this.getSessionByPin(pin);
    if (!session) return null;

    const sid = studentId.toString();
    const student = session.roster.get(sid);
    if (!student) return null;

    student.checkpoints[checkpointIndex] = {
      passed: isVerified,
      confidence: confidenceScore,
      timestamp: timestamp || Date.now(),
      method: method || 'ACOUSTIC'
    };
    if (isVerified && method) {
      student.lastMethod = method;
    }

    // Re-evaluate quorum
    let passed = 0;
    let totalConfidence = 0;
    let evaluatedCount = 0;

    for (const cp of Object.values(student.checkpoints)) {
      evaluatedCount++;
      if (cp.passed) {
        passed++;
        totalConfidence += cp.confidence;
      }
    }

    student.passedCount = passed;
    student.averageConfidence = passed > 0 ? Math.round(totalConfidence / passed) : 0;
    student.isConnected = true;

    if (student.passedCount >= session.quorumThreshold) {
      student.status = 'PRESENT';
    } else if (evaluatedCount >= session.sampleCount && student.passedCount < session.quorumThreshold) {
      student.status = student.passedCount > 0 ? 'LATE' : 'ABSENT';
    } else {
      student.status = student.passedCount > 0 ? 'PARTIAL' : 'ABSENT';
    }

    return student;
  }

  manualOverride(pin, { studentId, status, reason }) {
    return this.updateStudentAttendance(pin, { studentId, status, reason });
  }

  /**
   * Attendance statistics summary.
   */
  getAttendanceStats(pin) {
    const session = this.getSessionByPin(pin);
    if (!session) return { total: 0, present: 0, late: 0, absent: 0, percentage: 0 };

    const roster = Array.from(session.roster.values());
    const total = roster.length;
    const present = roster.filter(s => s.status === 'PRESENT').length;
    const late = roster.filter(s => s.status === 'LATE').length;
    const absent = roster.filter(s => s.status === 'ABSENT' || s.status === 'MISMATCH').length;
    const percentage = total > 0 ? Math.round(((present + (late * 0.5)) / total) * 100) : 0;

    return { total, present, late, absent, percentage };
  }

  /**
   * Generates a CSV formatted string of the current roster.
   */
  exportCSV(pin) {
    const session = this.getSessionByPin(pin);
    if (!session) return '';

    const headers = ['Student_ID', 'Full_Name', 'Email', 'Overall_Status', 'Quorum_Ratio', 'Confidence_Score', 'Attendance_Mode', 'Audit_Notes', 'Last_Seen'];
    const rows = [headers.join(',')];

    for (const s of session.roster.values()) {
      const quorumRatio = `"${s.passedCount}/${session.sampleCount} Passed"`;
      const confidence = `"${s.averageConfidence}%"`;
      const dateStr = s.registeredAt ? `"${new Date(s.registeredAt).toISOString()}"` : '"Not Connected"';
      const row = [
        s.studentId,
        `"${s.fullName}"`,
        s.email,
        s.status,
        quorumRatio,
        confidence,
        s.mode,
        `"${s.overrideReason || '-'}"`,
        dateStr
      ];
      rows.push(row.join(','));
    }

    return rows.join('\n');
  }

  /**
   * Generates a Master Course Attendance Grid (Students in rows, all lessons in columns).
   */
  exportMasterCourseCSV(courseId) {
    const course = PREDEFINED_COURSES[courseId];
    if (!course) return '';

    const lessonHeaders = course.lessons.map(l => `"Lesson ${l.lessonNumber} (${l.date})"`);
    const headers = ['Student_ID', 'Full_Name', 'Email', ...lessonHeaders, 'Attendance_Rate'];
    const rows = [headers.join(',')];

    for (const s of course.students) {
      let presentLessons = 0;
      const lessonStatuses = [];

      for (const l of course.lessons) {
        let st = (l.attendanceSnapshot && l.attendanceSnapshot[s.studentId]) || 'ABSENT';
        if (st === 'PRESENT') presentLessons += 1;
        else if (st === 'LATE') presentLessons += 0.5;
        lessonStatuses.push(`"${st}"`);
      }

      const rate = `${Math.round((presentLessons / course.lessons.length) * 100)}%`;
      const row = [
        s.studentId,
        `"${s.fullName}"`,
        s.email,
        ...lessonStatuses,
        `"${rate}"`
      ];
      rows.push(row.join(','));
    }

    return rows.join('\n');
  }

  getRosterArray(pin) {
    const session = this.getSessionByPin(pin);
    if (!session) return [];
    return Array.from(session.roster.values());
  }
}

module.exports = SessionCoordinator;
