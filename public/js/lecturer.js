/**
 * EduFlow Lecturer Dashboard Controller
 * Full support for:
 * 1. Historical Lessons Dropdown (Dates, Hours, Past Records) (Point 1)
 * 2. Multi-Course Selection & Master Semester Matrix Export
 * 3. Bulk Attendance Actions (Mark All Present, Mark Unverified Absent, Reset) (Point 3)
 * 4. Granular Inline Status Control (Present, Late, Absent) per student (Point 3)
 * 5. Fail-Open Session Finalization: 100% default presence if 0 checkpoints run (Point 4)
 * 6. Host Microphone Mute Toggle & Mid-Checkpoint Early Stop
 */

let socket = null;
let currentPin = null;
let currentSession = null;
let currentCourseId = 'CS101';
let currentRoster = [];
let activeFilter = 'all'; // 'all' | 'present' | 'late' | 'absent'
let searchQuery = '';
let dspClient = null;
let hostStreamInterval = null;
let checkpointCountdownTimer = null;
let beaconChimeTimeouts = [];
let activeBeaconFreqs = [1850, 2450, 3100];
let visualizerRunning = false;

// Auto Scheduler State
let autoSchedulerIntervalId = null;
let autoSchedulerRemainingSec = 30;
let autoSchedulerIntervalSec = 30;
let isAutoSchedulingActive = false;

document.addEventListener('DOMContentLoaded', async () => {
  dspClient = new AudioDSPClient({ fftSize: 512 });
  initSocket();
  setupEventListeners();

  // Create initial live session with default CS101 course
  await createOrLoadSession('CS101');
});

function initSocket() {
  socket = io();

  socket.on('connect', () => {
    console.log('Connected to EduFlow WebSocket gateway');
    if (currentPin) {
      socket.emit('join_session', { pin: currentPin, role: 'lecturer' });
    }
  });

  socket.on('student_registered', () => {
    refreshSessionData();
  });

  socket.on('roster_updated', (roster) => {
    currentRoster = roster;
    renderRoster();
    updateStatsRibbon();
  });

  socket.on('checkpoint_closed', ({ checkpointIndex, stoppedByLecturer }) => {
    onCheckpointClosed(checkpointIndex, stoppedByLecturer);
  });

  socket.on('beacon_config', ({ freqs }) => {
    if (Array.isArray(freqs) && freqs.length === 3) {
      activeBeaconFreqs = freqs;
    }
  });

  socket.on('settings_updated', (settings) => {
    applySettingsToUI(settings);
  });

  socket.on('course_updated', (courseData) => {
    applyCourseHeader(courseData);
    if (typeof loadLecturerAssignments === 'function') {
      loadLecturerAssignments();
    }
  });

  socket.on('assignments_updated', () => {
    if (typeof loadLecturerAssignments === 'function') {
      loadLecturerAssignments();
    }
  });

  socket.on('qa_updated', (questions) => {
    renderLecturerQA(questions);
  });

  socket.on('poll_started', (poll) => {
    onPollStarted(poll);
  });

  socket.on('poll_updated', (poll) => {
    onPollUpdated(poll);
  });

  socket.on('poll_closed', (poll) => {
    onPollClosed(poll);
  });

  socket.on('pace_updated', (paceData) => {
    renderLecturerPaceGauge(paceData);
  });

  socket.on('lecture_summary_ready', (summary) => {
    renderLectureSummary(summary);
  });
}

function setupEventListeners() {
  setupPollListeners();
  setupLectureSummarizer();
  setupLecturerAssignmentListeners();

  // 1. Checkpoint Trigger Button
  const triggerBtn = document.getElementById('triggerCheckpointBtn');
  if (triggerBtn) {
    triggerBtn.addEventListener('click', triggerCheckpoint);
  }

  // 2. Stop Checkpoint Midway Button
  const stopBtn = document.getElementById('stopCheckpointBtn');
  if (stopBtn) {
    stopBtn.addEventListener('click', stopCheckpointMidway);
  }

  // 3. Finalize / End Lesson Button (Point 4)
  const finalizeBtn = document.getElementById('finalizeLessonBtn');
  if (finalizeBtn) {
    finalizeBtn.addEventListener('click', finalizeLesson);
  }

  // 4. Export Buttons
  const exportBtn = document.getElementById('exportSpreadsheetBtn');
  if (exportBtn) {
    exportBtn.addEventListener('click', exportSingleLessonSpreadsheet);
  }

  const exportMasterBtn = document.getElementById('exportMasterMatrixBtn');
  if (exportMasterBtn) {
    exportMasterBtn.addEventListener('click', exportMasterMatrixSpreadsheet);
  }

  // Q&A Clear Answered Toggle
  const cleanQABtn = document.getElementById('qaClearDismissedBtn');
  if (cleanQABtn) {
    cleanQABtn.addEventListener('click', () => {
      hideAnswered = !hideAnswered;
      cleanQABtn.textContent = hideAnswered ? '👁️ Show All' : '🧹 Clean Answered';
      renderLecturerQA(currentQuestions);
    });
  }

  // Q&A Sort Selector
  const qaSortSelect = document.getElementById('qaSortSelect');
  if (qaSortSelect) {
    qaSortSelect.addEventListener('change', (e) => {
      qaSortMode = e.target.value;
      const indicator = document.getElementById('qaSortIndicatorText');
      if (indicator) {
        indicator.textContent = qaSortMode === 'newest'
          ? 'Sorted by newest questions first ⏱️'
          : 'Ranked dynamically by student upvotes 👍';
      }
      renderLecturerQA(currentQuestions);
    });
  }

  // 5. Microphone is 100% automated upon triggering checkpoints (No manual toggle needed)

  // 6. Settings Panel Toggle
  const settingsBtn = document.getElementById('toggleSettingsBtn');
  const settingsPanel = document.getElementById('sessionSettingsPanel');
  if (settingsBtn && settingsPanel) {
    settingsBtn.addEventListener('click', () => {
      const isHidden = settingsPanel.style.display === 'none' || settingsPanel.style.display === '';
      settingsPanel.style.display = isHidden ? 'block' : 'none';
      if (isHidden) {
        settingsBtn.classList.add('active');
        settingsBtn.style.borderColor = 'var(--accent-cyan)';
      } else {
        settingsBtn.classList.remove('active');
        settingsBtn.style.borderColor = '';
      }
    });
  }

  // 7. Course Dropdown Change
  const courseDropdown = document.getElementById('courseSelectDropdown');
  if (courseDropdown) {
    courseDropdown.addEventListener('change', (e) => {
      const val = e.target.value;
      if (val === 'custom') {
        const fileInput = document.getElementById('customRosterFileInput');
        if (fileInput) fileInput.click();
      } else {
        loadCoursePreset(val);
      }
    });
  }

  // 8. Historical Lesson Dropdown Change (Point 1)
  const lessonDropdown = document.getElementById('lessonSelectDropdown');
  if (lessonDropdown) {
    lessonDropdown.addEventListener('change', (e) => {
      const lessonId = e.target.value;
      loadLessonById(lessonId);
    });
  }

  const returnToLiveBtn = document.getElementById('returnToLiveLessonBtn');
  if (returnToLiveBtn) {
    returnToLiveBtn.addEventListener('click', () => {
      if (lessonDropdown) {
        // First option is always the live one
        lessonDropdown.selectedIndex = 0;
        loadLessonById(lessonDropdown.value);
      }
    });
  }

  // 9. Excel Upload
  const uploadBtn = document.getElementById('uploadExcelBtn');
  const fileInput = document.getElementById('customRosterFileInput');
  if (uploadBtn && fileInput) {
    uploadBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', handleExcelUpload);
  }

  // 10. Point 3: Bulk Attendance Action Buttons
  const bulkPresentBtn = document.getElementById('bulkMarkAllPresentBtn');
  if (bulkPresentBtn) {
    bulkPresentBtn.addEventListener('click', () => handleBulkAttendance('MARK_ALL_PRESENT'));
  }

  const bulkAbsentBtn = document.getElementById('bulkMarkUnverifiedAbsentBtn');
  if (bulkAbsentBtn) {
    bulkAbsentBtn.addEventListener('click', () => handleBulkAttendance('MARK_ALL_ABSENT'));
  }

  const bulkResetBtn = document.getElementById('bulkResetBtn');
  if (bulkResetBtn) {
    bulkResetBtn.addEventListener('click', () => handleBulkAttendance('RESET'));
  }

  // 11. Sample Count Buttons
  const sampleButtons = document.querySelectorAll('.sample-btn');
  sampleButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      const samples = parseInt(btn.getAttribute('data-samples'), 10);
      sampleButtons.forEach(b => {
        b.classList.remove('active', 'btn-primary');
        b.classList.add('btn-outline');
      });
      btn.classList.add('active', 'btn-primary');
      btn.classList.remove('btn-outline');

      updateSessionSettings({ sampleCount: samples });
    });
  });

  // 12. Scheduler Mode Radio Buttons
  const scheduleModeRadios = document.querySelectorAll('input[name="scheduleModeRadio"]');
  scheduleModeRadios.forEach(radio => {
    radio.addEventListener('change', () => {
      const mode = radio.value;
      const optionsBox = document.getElementById('autoSchedulerOptions');
      const timerBox = document.getElementById('autoSchedulerTimerBox');

      if (mode === 'auto_random') {
        if (optionsBox) optionsBox.style.display = 'block';
        if (timerBox) timerBox.style.display = 'block';
        startAutoScheduler();
      } else {
        if (optionsBox) optionsBox.style.display = 'none';
        if (timerBox) timerBox.style.display = 'none';
        stopAutoScheduler();
      }

      updateSessionSettings({ scheduleMode: mode });
    });
  });

  // 13. Interval Buttons
  const intervalButtons = document.querySelectorAll('.interval-btn');
  intervalButtons.forEach(btn => {
    btn.addEventListener('click', () => {
      intervalButtons.forEach(b => b.classList.remove('active', 'btn-primary'));
      btn.classList.add('active', 'btn-primary');
      autoSchedulerIntervalSec = parseInt(btn.getAttribute('data-interval'), 10);
      autoSchedulerRemainingSec = autoSchedulerIntervalSec;
      updateSchedulerCountdownDisplay();
    });
  });

  // 14. Hybrid Attendance
  const hybridCheckbox = document.getElementById('allowHybridCheckbox');
  const zoomPasscodeContainer = document.getElementById('zoomPasscodeContainer');
  const zoomPasscodeInput = document.getElementById('zoomPasscodeInput');
  const hybridIndicator = document.getElementById('hybridStatusIndicator');

  if (hybridCheckbox) {
    hybridCheckbox.addEventListener('change', () => {
      const allowed = hybridCheckbox.checked;
      if (zoomPasscodeContainer) zoomPasscodeContainer.style.display = allowed ? 'block' : 'none';
      if (hybridIndicator) {
        if (allowed) {
          hybridIndicator.innerHTML = `Status: Remote attendance is <strong class="text-emerald">ENABLED</strong> (Passcode: <code>${zoomPasscodeInput ? zoomPasscodeInput.value : 'ZOOM101'}</code>)`;
        } else {
          hybridIndicator.innerHTML = `Status: Remote attendance is <strong class="text-red">DISABLED</strong>`;
        }
      }

      updateSessionSettings({
        allowHybrid: allowed,
        zoomPasscode: zoomPasscodeInput ? zoomPasscodeInput.value.trim() : 'ZOOM101'
      });
    });
  }

  // 14b. Acoustic Verification Engine Mode & Guardrails
  const engineSelect = document.getElementById('verificationEngineSelect');
  if (engineSelect) {
    engineSelect.addEventListener('change', () => {
      updateSessionSettings({ verificationMode: engineSelect.value });
    });
  }

  const speechEnvelopeCheckbox = document.getElementById('enableSpeechEnvelopeCheckbox');
  const speechEnvelopeToggle = document.getElementById('speechEnvelopeToggle');
  if (speechEnvelopeToggle) {
    speechEnvelopeToggle.addEventListener('change', () => {
      if (speechEnvelopeCheckbox) speechEnvelopeCheckbox.checked = speechEnvelopeToggle.checked;
      updateSessionSettings({ enableSpeechEnvelope: speechEnvelopeToggle.checked });
    });
  }
  if (speechEnvelopeCheckbox) {
    speechEnvelopeCheckbox.addEventListener('change', () => {
      if (speechEnvelopeToggle) speechEnvelopeToggle.checked = speechEnvelopeCheckbox.checked;
      updateSessionSettings({ enableSpeechEnvelope: speechEnvelopeCheckbox.checked });
    });
  }

  const baselineCheckbox = document.getElementById('enableRoomBaselineCheckbox');
  const roomBaselineToggle = document.getElementById('roomBaselineToggle');
  if (roomBaselineToggle) {
    roomBaselineToggle.addEventListener('change', () => {
      if (baselineCheckbox) baselineCheckbox.checked = roomBaselineToggle.checked;
      updateSessionSettings({ enableRoomBaseline: roomBaselineToggle.checked });
    });
  }
  if (baselineCheckbox) {
    baselineCheckbox.addEventListener('change', () => {
      if (roomBaselineToggle) roomBaselineToggle.checked = baselineCheckbox.checked;
      updateSessionSettings({ enableRoomBaseline: baselineCheckbox.checked });
    });
  }

  const beaconChimeToggle = document.getElementById('beaconChimeToggle');
  const beaconCheckbox = document.getElementById('enableBeaconCheckbox');
  if (beaconChimeToggle) {
    beaconChimeToggle.addEventListener('change', () => {
      if (beaconCheckbox) beaconCheckbox.checked = beaconChimeToggle.checked;
      updateSessionSettings({ enableBeacon: beaconChimeToggle.checked });
    });
  }
  if (beaconCheckbox) {
    beaconCheckbox.addEventListener('change', () => {
      if (beaconChimeToggle) beaconChimeToggle.checked = beaconCheckbox.checked;
      updateSessionSettings({ enableBeacon: beaconCheckbox.checked });
    });
  }

  const testBeaconBtn = document.getElementById('testBeaconBtn');
  if (testBeaconBtn) {
    testBeaconBtn.addEventListener('click', () => {
      dspClient.playAcousticBeacon([1850, 2450, 3100], 650);
    });
  }

  // 15. Table Filter Tabs
  const filterTabs = document.querySelectorAll('.filter-tab');
  filterTabs.forEach(tab => {
    tab.addEventListener('click', () => {
      filterTabs.forEach(t => t.classList.remove('active'));
      tab.classList.add('active');
      activeFilter = tab.getAttribute('data-filter');
      renderRoster();
    });
  });

  // 16. Search
  const searchInput = document.getElementById('rosterSearchInput');
  if (searchInput) {
    searchInput.addEventListener('input', (e) => {
      searchQuery = e.target.value.toLowerCase().trim();
      renderRoster();
    });
  }
}

/**
 * Initializes session on load.
 */
async function createOrLoadSession(courseId = 'CS101') {
  try {
    const speechToggle = document.getElementById('speechEnvelopeToggle');
    const baselineToggle = document.getElementById('roomBaselineToggle');
    const beaconToggle = document.getElementById('beaconChimeToggle');

    const res = await fetch('/api/session/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        courseId,
        sampleCount: 1,
        enableSpeechEnvelope: speechToggle ? speechToggle.checked : true,
        enableRoomBaseline: baselineToggle ? baselineToggle.checked : true,
        enableBeacon: beaconToggle ? beaconToggle.checked : true
      })
    });
    const data = await res.json();
    if (data.session) {
      currentSession = data.session;
      currentPin = data.session.pin;
      currentCourseId = courseId;
      window.currentCourseId = courseId;
      document.getElementById('displayPin').textContent = currentPin;

      socket.emit('join_session', { pin: currentPin, role: 'lecturer' });

      // Generate Join QR
      const qrContainer = document.getElementById('qrCodeContainer');
      if (qrContainer && window.QRCode) {
        qrContainer.innerHTML = '';
        new QRCode(qrContainer, {
          text: `${window.location.origin}/student.html?pin=${currentPin}`,
          width: 130,
          height: 130,
          colorDark: '#1c1917',
          colorLight: '#ffffff'
        });
      }

      applyCourseHeader(currentSession);
      applySettingsToUI(currentSession);
      await loadCourseLessonsDropdown(courseId);
      await refreshSessionData();
      if (typeof loadLecturerAssignments === 'function') {
        await loadLecturerAssignments(courseId);
      }
    }
  } catch (err) {
    console.error('Session initialization error:', err);
  }
}

/**
 * Applies course header information (Point 1: Date, Time, Room, Lesson Title).
 */
function applyCourseHeader(session) {
  if (!session) return;

  const titleEl = document.getElementById('sessionCourseTitle');
  const tagBadge = document.getElementById('lessonTagBadge');
  const dateEl = document.getElementById('displayLessonDate');
  const timeEl = document.getElementById('displayLessonTime');
  const roomEl = document.getElementById('displayLessonRoom');
  const lecturerEl = document.getElementById('displayLecturerName');

  if (titleEl) titleEl.textContent = session.courseName;
  if (dateEl) dateEl.textContent = session.lessonDate || 'Today';
  if (timeEl) timeEl.textContent = session.lessonTime || '10:00 - 12:00';
  if (roomEl) roomEl.textContent = session.room || 'Auditorium 101';
  if (lecturerEl) lecturerEl.textContent = session.lecturerName || 'Lecturer';

  if (tagBadge) {
    if (session.isHistoricalView) {
      tagBadge.textContent = `Lesson ${session.lessonNumber} • Archived`;
      tagBadge.className = 'badge-status badge-pending';
    } else {
      tagBadge.textContent = `Lesson ${session.lessonNumber} • Live`;
      tagBadge.className = 'badge-status badge-present';
    }
  }

  // Show/Hide historical warning banner
  const notice = document.getElementById('historicalLessonNotice');
  if (notice) {
    notice.style.display = session.isHistoricalView ? 'block' : 'none';
  }

  // Broadcast session sync to demo parent if inside iframe (Point 2: split-screen sync)
  if (window.parent && window.parent !== window && session) {
    window.parent.postMessage({
      type: 'EDUFLOW_LECTURER_SESSION',
      pin: session.pin,
      courseId: session.courseId,
      courseName: session.courseName,
      lessonNumber: session.lessonNumber,
      lessonTitle: session.lessonTitle,
      room: session.room,
      lecturerName: session.lecturerName
    }, '*');
  }
}

/**
 * Populates historical lessons dropdown for selected course (Point 1).
 */
async function loadCourseLessonsDropdown(courseId) {
  try {
    const res = await fetch(`/api/course/${courseId}/lessons`);
    const data = await res.json();
    const dropdown = document.getElementById('lessonSelectDropdown');
    if (!dropdown || !data.lessons) return;

    dropdown.innerHTML = '';
    // Reverse order so latest lesson is on top
    const sorted = [...data.lessons].reverse();

    for (const l of sorted) {
      const opt = document.createElement('option');
      opt.value = l.lessonId;
      const isLive = (l.status === 'LIVE_CURRENT');
      opt.textContent = isLive ? 
        `🗓️ Lesson ${l.lessonNumber} (Today ${l.date} • Live)` :
        `📜 Lesson ${l.lessonNumber} (${l.date} • Past Record)`;
      dropdown.appendChild(opt);
    }
  } catch (err) {
    console.error('Failed to load lessons dropdown:', err);
  }
}

/**
 * Loads selected lesson (historical or live).
 */
async function loadLessonById(lessonId) {
  if (!currentPin || !currentSession) return;

  try {
    const res = await fetch(`/api/session/${currentPin}/load-lesson`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        courseId: currentSession.courseId,
        lessonId
      })
    });
    const data = await res.json();
    if (data.session) {
      currentSession = data.session;
      applyCourseHeader(currentSession);
      await refreshSessionData();
    }
  } catch (err) {
    console.error('Failed to load lesson:', err);
  }
}

/**
 * Loads a preset course (CS101, MATH201, EE302).
 */
async function loadCoursePreset(courseId) {
  if (!currentPin) return;

  try {
    const res = await fetch(`/api/session/${currentPin}/load-course`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courseId })
    });
    const data = await res.json();
    if (data.session) {
      currentSession = data.session;
      currentCourseId = courseId;
      window.currentCourseId = courseId;
      applyCourseHeader(currentSession);
      await loadCourseLessonsDropdown(courseId);
      await refreshSessionData();
      if (typeof loadLecturerAssignments === 'function') {
        loadLecturerAssignments(courseId);
      }
    }
  } catch (err) {
    console.error('Failed to load course preset:', err);
  }
}

/**
 * Point 3: Bulk Attendance Action Handler (Mark all present, reset, etc.).
 */
async function handleBulkAttendance(action) {
  if (!currentPin) return;

  const confirmMsg = action === 'MARK_ALL_PRESENT' ? 
    'Are you sure you want to mark ALL enrolled students as PRESENT?' :
    (action === 'RESET' ? 'Reset all students back to default ABSENT?' : 'Mark all unverified as ABSENT?');

  if (!confirm(confirmMsg)) return;

  try {
    const res = await fetch('/api/attendance/bulk-update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pin: currentPin,
        action,
        reason: 'Lecturer bulk action'
      })
    });
    const data = await res.json();
    if (data.success) {
      await refreshSessionData();
    }
  } catch (err) {
    console.error('Bulk update error:', err);
  }
}

/**
 * Point 3: Granular Individual Student Status Update (Present, Late, Absent).
 */
window.updateStudentStatusInline = async function(studentId, newStatus) {
  if (!currentPin) return;

  try {
    const res = await fetch('/api/attendance/update-single', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pin: currentPin,
        studentId,
        status: newStatus,
        reason: `Lecturer manual selection: ${newStatus}`
      })
    });
    const data = await res.json();
    if (data.success) {
      await refreshSessionData();
    }
  } catch (err) {
    console.error('Error updating student status:', err);
  }
};

/**
 * Point 4: Finalize Session / End Lesson.
 * If 0 checkpoints were run, automatically marks everyone as PRESENT by default!
 */
async function finalizeLesson() {
  if (!currentPin) return;

  const isUnsampled = (currentSession.currentCheckpoint === 0);
  const msg = isUnsampled ?
    '⚠️ No acoustic checkpoints were run during this lecture.\n\nIn accordance with university policy, all enrolled students will be granted 100% presence by default (Fail-Open).\n\nProceed to end lecture?' :
    'Finalize and end current lecture session?';

  if (!confirm(msg)) return;

  try {
    const res = await fetch(`/api/session/${currentPin}/finalize`, { method: 'POST' });
    const data = await res.json();
    if (data.success) {
      alert(data.message);
      await refreshSessionData();
    }
  } catch (err) {
    console.error('Finalize error:', err);
  }
}

/**
 * Parses uploaded Excel / CSV file using SheetJS and loads into session.
 */
function handleExcelUpload(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = async (evt) => {
    try {
      const data = evt.target.result;
      const workbook = XLSX.read(data, { type: 'binary' });
      const firstSheetName = workbook.SheetNames[0];
      const sheet = workbook.Sheets[firstSheetName];
      const jsonRows = XLSX.utils.sheet_to_json(sheet);

      if (!jsonRows || jsonRows.length === 0) {
        alert('Uploaded file is empty or could not be parsed.');
        return;
      }

      const customStudents = jsonRows.map((row, idx) => {
        const studentId = row['Student ID'] || row['ID'] || row['Student_ID'] || row['id'] || (50000 + idx).toString();
        const fullName = row['Full Name'] || row['Name'] || row['Student Name'] || `Student ${studentId}`;
        const email = row['Email'] || `${studentId}@uni.edu`;
        return { studentId: studentId.toString(), fullName, email };
      });

      const res = await fetch(`/api/session/${currentPin}/load-course`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customStudents,
          courseName: `Custom: ${file.name.replace(/\.[^/.]+$/, '')}`
        })
      });

      const resData = await res.json();
      if (resData.session) {
        currentSession = resData.session;
        applyCourseHeader(currentSession);
        await refreshSessionData();
        alert(`Successfully imported ${customStudents.length} students from ${file.name}!`);
      }
    } catch (err) {
      console.error('File parsing error:', err);
      alert('Error parsing Excel / CSV file. Please verify format.');
    }
  };

  reader.readAsBinaryString(file);
}

/**
 * Refreshes current roster and attendance statistics from server.
 */
async function refreshSessionData() {
  if (!currentPin) return;
  try {
    const res = await fetch(`/api/session/${currentPin}`);
    const data = await res.json();
    currentRoster = data.roster || [];
    renderRoster();
    updateStatsRibbon();

    // Fetch live pace gauge
    fetch(`/api/session/${currentPin}/pace`)
      .then(r => r.json())
      .then(d => { if (d && d.pace) renderLecturerPaceGauge(d.pace); })
      .catch(() => {});

    // Fetch existing lecture summary if available
    fetch(`/api/session/${currentPin}/lecture-summary`)
      .then(r => r.json())
      .then(d => {
        if (d && d.summary) {
          renderLectureSummary(d.summary);
        }
      })
      .catch(() => {});
  } catch (err) {
    console.error('Data refresh error:', err);
  }
}

/**
 * Updates Top Stats Ribbon and Filter tab counts.
 */
function updateStatsRibbon() {
  const total = currentRoster.length;
  const present = currentRoster.filter(s => s.status === 'PRESENT').length;
  const late = currentRoster.filter(s => s.status === 'LATE').length;
  const absent = currentRoster.filter(s => s.status === 'ABSENT' || s.status === 'MISMATCH').length;
  const rate = total > 0 ? Math.round(((present + (late * 0.5)) / total) * 100) : 0;

  const statEnrolled = document.getElementById('statEnrolled');
  const statPresent = document.getElementById('statPresent');
  const statLate = document.getElementById('statLate');
  const statAbsent = document.getElementById('statAbsent');
  const statRate = document.getElementById('statRate');

  if (statEnrolled) statEnrolled.textContent = total;
  if (statPresent) statPresent.textContent = present;
  if (statLate) statLate.textContent = late;
  if (statAbsent) statAbsent.textContent = absent;
  if (statRate) statRate.textContent = `${rate}%`;

  const countSpan = document.getElementById('rosterCount');
  if (countSpan) countSpan.textContent = total;

  const fAll = document.getElementById('filterAllCount');
  const fPresent = document.getElementById('filterPresentCount');
  const fLate = document.getElementById('filterLateCount');
  const fAbsent = document.getElementById('filterAbsentCount');
  if (fAll) fAll.textContent = total;
  if (fPresent) fPresent.textContent = present;
  if (fLate) fLate.textContent = late;
  if (fAbsent) fAbsent.textContent = absent;
}

/**
 * Renders the roster table with inline status dropdown selector (Point 3).
 */
function renderRoster() {
  const tbody = document.getElementById('rosterTableBody');
  if (!tbody) return;
  tbody.innerHTML = '';

  let filtered = currentRoster;

  if (activeFilter === 'present') {
    filtered = filtered.filter(s => s.status === 'PRESENT');
  } else if (activeFilter === 'late') {
    filtered = filtered.filter(s => s.status === 'LATE');
  } else if (activeFilter === 'absent') {
    filtered = filtered.filter(s => s.status === 'ABSENT' || s.status === 'MISMATCH');
  }

  if (searchQuery) {
    filtered = filtered.filter(s => 
      s.fullName.toLowerCase().includes(searchQuery) ||
      s.studentId.toLowerCase().includes(searchQuery)
    );
  }

  if (filtered.length === 0) {
    const emptyRow = document.createElement('tr');
    emptyRow.innerHTML = `
      <td colspan="7" style="text-align: center; padding: 2rem;" class="text-subtle">
        No students match the current filter or search criteria.
      </td>
    `;
    tbody.appendChild(emptyRow);
    return;
  }

  const maxSamples = currentSession ? currentSession.sampleCount : 1;

  for (const student of filtered) {
    const row = document.createElement('tr');
    row.id = `row-${student.studentId}`;

    let badgeClass = 'badge-absent';
    if (student.status === 'PRESENT') badgeClass = 'badge-present';
    else if (student.status === 'LATE') badgeClass = 'badge-pending';
    else if (student.status === 'MISMATCH') badgeClass = 'badge-mismatch';

    let modeText = 'Not Connected';
    if (student.mode === 'IN_PERSON_ACOUSTIC') modeText = 'Acoustic Room';
    else if (student.mode === 'REMOTE_ZOOM') modeText = 'Remote Zoom';
    else if (student.mode === 'SESSION_DEFAULT_PRESENT') modeText = 'Default (No Checkpoint)';
    else if (student.mode === 'BULK_OVERRIDE_PRESENT') modeText = 'Bulk Override';
    else if (student.mode === 'MANUAL_OVERRIDE') modeText = student.overrideReason || 'Manual';

    if (student.lastMethod) {
      if (student.lastMethod === 'SPEECH_ENVELOPE') modeText += ' <span class="badge" style="font-size:0.65rem; background:rgba(14,165,233,0.15); color:var(--accent-cyan); padding:0.1rem 0.35rem;" title="Verified by Speech Cadence Correlation">🎙️ Speech</span>';
      else if (student.lastMethod === 'HARMONIC_BEACON_CHORD') modeText += ' <span class="badge" style="font-size:0.65rem; background:rgba(234,179,8,0.15); color:var(--accent-yellow); padding:0.1rem 0.35rem;" title="Verified by Sec 20 Harmonic Beacon Chime">🔔 Beacon 20s</span>';
      else if (student.lastMethod === 'ROOM_SPECTRAL') modeText += ' <span class="badge" style="font-size:0.65rem; background:rgba(168,85,247,0.15); color:#a855f7; padding:0.1rem 0.35rem;" title="Verified by Room Spectral Baseline">🏢 Room FFT</span>';
    }

    let sampleProgressText = '';
    if (!currentSession || currentSession.currentCheckpoint === 0) {
      sampleProgressText = `<span class="text-subtle">0 / ${maxSamples} (Not sampled)</span>`;
    } else if (student.passedCount >= (currentSession.quorumThreshold || 1)) {
      sampleProgressText = `<span class="text-emerald font-bold">✓ ${student.passedCount} / ${maxSamples}</span>`;
    } else {
      sampleProgressText = `<span class="text-pending">${student.passedCount || 0} / ${maxSamples}</span>`;
    }

    row.innerHTML = `
      <td><strong>${student.fullName}</strong></td>
      <td><code class="text-cyan">${student.studentId}</code></td>
      <td>
        <!-- Point 3: Granular Interactive Status Dropdown -->
        <select class="course-select" style="padding: 0.25rem 0.6rem; font-size: 0.8rem; border-radius: 6px;" onchange="updateStudentStatusInline('${student.studentId}', this.value)">
          <option value="PRESENT" ${student.status === 'PRESENT' ? 'selected' : ''}>🟢 Present</option>
          <option value="LATE" ${student.status === 'LATE' ? 'selected' : ''}>🟡 Late</option>
          <option value="ABSENT" ${student.status === 'ABSENT' || student.status === 'MISMATCH' ? 'selected' : ''}>🔴 Absent</option>
        </select>
      </td>
      <td><span class="text-emerald font-bold">${student.averageConfidence > 0 ? student.averageConfidence + '%' : '-'}</span></td>
      <td>${sampleProgressText}</td>
      <td class="text-subtle" style="font-size: 0.8rem;">${modeText}</td>
      <td>
        <button class="btn btn-outline" style="padding: 0.2rem 0.5rem; font-size: 0.75rem;" onclick="openAuditNoteModal('${student.studentId}')">
          ✏️ Note
        </button>
      </td>
    `;

    tbody.appendChild(row);
  }
}

/**
 * Triggers an attendance checkpoint window (25s).
 * Automatically turns on microphone, streams live acoustic slices, and activates anchor.
 */
async function triggerCheckpoint() {
  if (!currentPin) return;

  const triggerBtn = document.getElementById('triggerCheckpointBtn');
  const stopBtn = document.getElementById('stopCheckpointBtn');

  if (triggerBtn) triggerBtn.style.display = 'none';
  if (stopBtn) {
    stopBtn.style.display = 'inline-flex';
    stopBtn.innerHTML = '🛑 Stop Checkpoint Now (25s)';
  }

  const statusBadge = document.getElementById('activeCheckpointBadge');
  if (statusBadge) {
    statusBadge.textContent = 'CHECKPOINT ACTIVE (25s)';
    statusBadge.className = 'badge-status badge-present';
  }

  // Auto-activate microphone for the duration of this checkpoint
  const micBadge = document.getElementById('hostMicStatusBadge');
  try {
    const micGranted = await dspClient.requestRawMicrophone();
    if (micGranted) {
      if (micBadge) {
        micBadge.textContent = '🎤 Mic Active (Streaming Room Harmonics)';
        micBadge.className = 'badge-status badge-present';
      }
      startCanvasVisualizer();
    } else {
      console.warn('Microphone permission not granted or mic unavailable.');
      if (micBadge) {
        micBadge.textContent = '❌ Mic Blocked / Inactive! Allow mic in browser';
        micBadge.className = 'badge-status badge-absent';
      }
      alert('⚠️ Notice: Lecturer microphone is blocked or unavailable in your browser!\nPlease click the lock/settings icon next to the address bar and allow microphone access.');
    }
  } catch (err) {
    console.warn('Error starting mic:', err);
    if (micBadge) {
      micBadge.textContent = '❌ Mic Error';
      micBadge.className = 'badge-status badge-absent';
    }
  }

  await dspClient.initContext();
  dspClient.startAcousticAnchor(120);

  const nextCheckpointIndex = (currentSession.currentCheckpoint || 0) + 1;
  currentSession.currentCheckpoint = nextCheckpointIndex;

  const checkpointDurationSec = 25;

  socket.emit('trigger_checkpoint', {
    pin: currentPin,
    checkpointIndex: nextCheckpointIndex,
    durationSeconds: checkpointDurationSec
  });

  // Schedule a single Harmonic Beacon Chime at 20.0s so it doesn't disrupt the lecture
  beaconChimeTimeouts.forEach(t => clearTimeout(t));
  beaconChimeTimeouts = [];
  const chimeToggle = document.getElementById('beaconChimeToggle');
  const isChimeEnabled = chimeToggle ? chimeToggle.checked : true;
  if (isChimeEnabled) {
    const tId = setTimeout(() => {
      dspClient.playAcousticBeacon(activeBeaconFreqs, 750);
    }, 20000);
    beaconChimeTimeouts.push(tId);
  }

  if (hostStreamInterval) clearInterval(hostStreamInterval);
  hostStreamInterval = setInterval(() => {
    const slice = dspClient.getCurrentSlice();
    const sr = slice.sampleRate || (dspClient.audioCtx ? dspClient.audioCtx.sampleRate : 48000);

    // Compute instantaneous linear energy in 300Hz-2500Hz for speech envelope stream
    let speechEnergy = 0;
    if (dspClient.analyser) {
      const binCount = dspClient.analyser.frequencyBinCount;
      const freqData = new Float32Array(binCount);
      dspClient.analyser.getFloatFrequencyData(freqData);
      const binWidth = sr / (dspClient.analyser.fftSize || 512);
      const minB = Math.max(1, Math.floor(300 / binWidth));
      const maxB = Math.min(binCount - 1, Math.ceil(2500 / binWidth));
      for (let i = minB; i <= maxB; i++) {
        if (freqData[i] > -100) {
          speechEnergy += Math.pow(10, freqData[i] / 20);
        }
      }
    }

    socket.emit('host_audio_slice', {
      pin: currentPin,
      slice: {
        timestamp: Date.now(),
        spectrum: slice.spectrum,
        peaks: slice.peaks,
        sampleRate: sr,
        energy: parseFloat(speechEnergy.toFixed(4)),
        durationMs: 150
      }
    });

    // Update real-time diagnostics display
    const diagPeaksEl = document.getElementById('hostDiagPeaks');
    if (diagPeaksEl && slice.peaks && slice.peaks.length > 0) {
      diagPeaksEl.textContent = slice.peaks.slice(0, 4).map(p => p + 'Hz').join(', ');
    }
    const diagSREl = document.getElementById('hostDiagSampleRate');
    if (diagSREl) {
      diagSREl.textContent = (sr / 1000).toFixed(1) + ' kHz';
    }
  }, 150);

  let remaining = checkpointDurationSec;
  if (checkpointCountdownTimer) clearInterval(checkpointCountdownTimer);
  checkpointCountdownTimer = setInterval(() => {
    remaining--;
    if (remaining > 0) {
      if (stopBtn) stopBtn.innerHTML = `🛑 Stop Checkpoint Now (${remaining}s)`;
    } else {
      clearInterval(checkpointCountdownTimer);
    }
  }, 1000);
}

/**
 * Immediately stops / aborts active checkpoint midway.
 */
async function stopCheckpointMidway() {
  if (!currentPin) return;

  beaconChimeTimeouts.forEach(t => clearTimeout(t));
  beaconChimeTimeouts = [];

  // Immediately release microphone hardware and stop acoustic anchor
  dspClient.stopAcousticAnchor();
  dspClient.stopMicrophone();
  clearCanvasVisualizer();

  const micBadge = document.getElementById('hostMicStatusBadge');
  if (micBadge) {
    micBadge.textContent = '🔒 Mic Off (Auto-activates during checks)';
    micBadge.className = 'badge-status badge-pending';
  }

  try {
    await fetch(`/api/session/${currentPin}/stop-checkpoint`, { method: 'POST' });
    socket.emit('stop_checkpoint', { pin: currentPin });
  } catch (err) {
    console.error('Stop checkpoint error:', err);
  }
}

/**
 * Callback when checkpoint closes or is aborted.
 * Automatically deactivates microphone and releases hardware.
 */
function onCheckpointClosed(checkpointIndex, stoppedByLecturer) {
  if (hostStreamInterval) {
    clearInterval(hostStreamInterval);
    hostStreamInterval = null;
  }
  if (checkpointCountdownTimer) {
    clearInterval(checkpointCountdownTimer);
    checkpointCountdownTimer = null;
  }

  // Auto-deactivate microphone and release hardware
  dspClient.stopAcousticAnchor();
  dspClient.stopMicrophone();
  clearCanvasVisualizer();

  const micBadge = document.getElementById('hostMicStatusBadge');
  if (micBadge) {
    micBadge.textContent = '🔒 Mic Off (Auto-activates during checks)';
    micBadge.className = 'badge-status badge-pending';
  }

  const triggerBtn = document.getElementById('triggerCheckpointBtn');
  const stopBtn = document.getElementById('stopCheckpointBtn');

  if (stopBtn) stopBtn.style.display = 'none';
  if (triggerBtn) {
    triggerBtn.style.display = 'inline-flex';
    triggerBtn.innerHTML = '⏱️ Trigger Attendance Check (25s)';
  }

  const statusBadge = document.getElementById('activeCheckpointBadge');
  if (statusBadge) {
    if (stoppedByLecturer) {
      statusBadge.textContent = `CHECKPOINT ${checkpointIndex} STOPPED BY HOST`;
      statusBadge.className = 'badge-status badge-mismatch';
    } else {
      statusBadge.textContent = `CHECKPOINT ${checkpointIndex} COMPLETED`;
      statusBadge.className = 'badge-status badge-pending';
    }
  }

  refreshSessionData();

  if (isAutoSchedulingActive) {
    const totalSamples = currentSession ? currentSession.sampleCount : 1;
    if (currentSession.currentCheckpoint < totalSamples) {
      autoSchedulerRemainingSec = autoSchedulerIntervalSec;
      updateSchedulerCountdownDisplay();
    } else {
      stopAutoScheduler();
      const progressText = document.getElementById('autoSchedulerProgressText');
      if (progressText) {
        progressText.innerHTML = `🎉 <strong class="text-emerald">All ${totalSamples} scheduled checkpoints completed!</strong>`;
      }
    }
  }
}

/**
 * Updates session settings.
 */
async function updateSessionSettings(newSettings) {
  if (!currentPin) return;

  try {
    const res = await fetch(`/api/session/${currentPin}/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newSettings)
    });
    const data = await res.json();
    if (data.session) {
      currentSession = { ...currentSession, ...data.session };
      applySettingsToUI(currentSession);
      renderRoster();
    }
  } catch (err) {
    console.error('Settings update error:', err);
  }
}

function applySettingsToUI(settings) {
  if (!settings) return;

  if (settings.sampleCount) {
    const sampleButtons = document.querySelectorAll('.sample-btn');
    sampleButtons.forEach(btn => {
      const val = parseInt(btn.getAttribute('data-samples'), 10);
      if (val === settings.sampleCount) {
        btn.classList.add('active', 'btn-primary');
        btn.classList.remove('btn-outline');
      } else {
        btn.classList.remove('active', 'btn-primary');
        btn.classList.add('btn-outline');
      }
    });

    const quorum = Math.max(1, Math.ceil(settings.sampleCount / 2));
    const quorumNote = document.getElementById('quorumNoteDisplay');
    if (quorumNote) {
      if (settings.sampleCount === 1) {
        quorumNote.textContent = 'Quorum: 1 successful check required for full attendance.';
      } else {
        quorumNote.textContent = `Quorum: At least ${quorum} of ${settings.sampleCount} passes required for full attendance.`;
      }
    }
  }

  if (settings.allowHybrid !== undefined) {
    const hybridCheckbox = document.getElementById('allowHybridCheckbox');
    const zoomPasscodeContainer = document.getElementById('zoomPasscodeContainer');
    const zoomPasscodeInput = document.getElementById('zoomPasscodeInput');
    const hybridIndicator = document.getElementById('hybridStatusIndicator');

    if (hybridCheckbox) hybridCheckbox.checked = settings.allowHybrid;
    if (zoomPasscodeContainer) zoomPasscodeContainer.style.display = settings.allowHybrid ? 'block' : 'none';
    if (zoomPasscodeInput && settings.zoomPasscode) zoomPasscodeInput.value = settings.zoomPasscode;

    if (hybridIndicator) {
      if (settings.allowHybrid) {
        hybridIndicator.innerHTML = `Status: Remote attendance is <strong class="text-emerald">ENABLED</strong> (Passcode: <code>${settings.zoomPasscode || 'ZOOM101'}</code>)`;
      } else {
        hybridIndicator.innerHTML = `Status: Remote attendance is <strong class="text-red">DISABLED</strong>`;
      }
    }
  }

  if (settings.verificationMode !== undefined) {
    const engineSelect = document.getElementById('verificationEngineSelect');
    if (engineSelect) engineSelect.value = settings.verificationMode;
  }
  if (settings.enableSpeechEnvelope !== undefined) {
    const speechCheckbox = document.getElementById('enableSpeechEnvelopeCheckbox');
    if (speechCheckbox) speechCheckbox.checked = Boolean(settings.enableSpeechEnvelope);
    const speechToggle = document.getElementById('speechEnvelopeToggle');
    if (speechToggle) speechToggle.checked = Boolean(settings.enableSpeechEnvelope);
  }
  if (settings.enableRoomBaseline !== undefined) {
    const baselineCheckbox = document.getElementById('enableRoomBaselineCheckbox');
    if (baselineCheckbox) baselineCheckbox.checked = Boolean(settings.enableRoomBaseline);
    const roomBaselineToggle = document.getElementById('roomBaselineToggle');
    if (roomBaselineToggle) roomBaselineToggle.checked = Boolean(settings.enableRoomBaseline);
  }
  if (settings.enableBeacon !== undefined) {
    const beaconChimeToggle = document.getElementById('beaconChimeToggle');
    if (beaconChimeToggle) beaconChimeToggle.checked = Boolean(settings.enableBeacon);
    const beaconCheckbox = document.getElementById('enableBeaconCheckbox');
    if (beaconCheckbox) beaconCheckbox.checked = Boolean(settings.enableBeacon);
  }
}

/**
 * Pre-Scheduled Automated Checkpoint Logic
 */
function startAutoScheduler() {
  stopAutoScheduler();
  isAutoSchedulingActive = true;
  autoSchedulerRemainingSec = autoSchedulerIntervalSec;
  updateSchedulerCountdownDisplay();

  autoSchedulerIntervalId = setInterval(() => {
    autoSchedulerRemainingSec--;
    updateSchedulerCountdownDisplay();

    if (autoSchedulerRemainingSec <= 0) {
      triggerCheckpoint();
      autoSchedulerRemainingSec = autoSchedulerIntervalSec + 25;
    }
  }, 1000);
}

function stopAutoScheduler() {
  if (autoSchedulerIntervalId) {
    clearInterval(autoSchedulerIntervalId);
    autoSchedulerIntervalId = null;
  }
  isAutoSchedulingActive = false;
}

function updateSchedulerCountdownDisplay() {
  const countdownEl = document.getElementById('autoSchedulerCountdown');
  const progressText = document.getElementById('autoSchedulerProgressText');

  if (countdownEl) {
    const minutes = Math.floor(Math.max(0, autoSchedulerRemainingSec) / 60);
    const seconds = Math.max(0, autoSchedulerRemainingSec) % 60;
    countdownEl.textContent = `${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  }

  if (progressText && currentSession) {
    const currentCp = currentSession.currentCheckpoint || 0;
    const totalSamples = currentSession.sampleCount || 3;
    if (currentCp < totalSamples) {
      progressText.textContent = `Next is Checkpoint ${currentCp + 1} of ${totalSamples}`;
    } else {
      progressText.innerHTML = `🎉 <strong class="text-emerald">All ${totalSamples} checkpoints completed</strong>`;
    }
  }
}

function startCanvasVisualizer() {
  const canvas = document.getElementById('hostSpectrumCanvas');
  if (!canvas) return;
  visualizerRunning = true;
  const ctx = canvas.getContext('2d');

  function draw() {
    if (!visualizerRunning) return;
    requestAnimationFrame(draw);

    if (!dspClient || !dspClient.analyser) {
      clearCanvasVisualizer();
      return;
    }

    const slice = dspClient.getCurrentSlice();
    const spectrum = slice.spectrum;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const barWidth = (canvas.width / spectrum.length) * 2;
    let x = 0;

    for (let i = 0; i < spectrum.length; i++) {
      const barHeight = spectrum[i] * canvas.height;
      const gradient = ctx.createLinearGradient(0, canvas.height, 0, 0);
      gradient.addColorStop(0, '#0284c7');
      gradient.addColorStop(1, '#15803d');

      ctx.fillStyle = gradient;
      ctx.fillRect(x, canvas.height - barHeight, barWidth - 1, barHeight);
      x += barWidth;
    }
  }

  draw();
}

function clearCanvasVisualizer() {
  visualizerRunning = false;
  const canvas = document.getElementById('hostSpectrumCanvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.beginPath();
  ctx.moveTo(0, canvas.height - 2);
  ctx.lineTo(canvas.width, canvas.height - 2);
  ctx.stroke();
}

/**
 * Point 1: Exports single lesson spreadsheet (.xlsx).
 */
function exportSingleLessonSpreadsheet() {
  if (!currentPin) return;

  if (window.XLSX) {
    fetch(`/api/session/${currentPin}`)
      .then(res => res.json())
      .then(data => {
        const rows = (data.roster || []).map(s => ({
          'Student ID': s.studentId,
          'Full Name': s.fullName,
          'Attendance Status': s.status,
          'Confidence Score': `${s.averageConfidence || 0}%`,
          'Quorum Ratio': `${s.passedCount || 0}/${data.sampleCount || 3}`,
          'Verification Mode': s.mode || 'NOT_CHECKED_IN',
          'Audit Note': s.overrideReason || '-',
          'Lesson Date': data.lessonDate || 'Today',
          'Lesson Title': data.lessonTitle || `Lesson ${data.lessonNumber}`
        }));

        const ws = XLSX.utils.json_to_sheet(rows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, `Lesson ${data.lessonNumber || 1}`);
        XLSX.writeFile(wb, `${data.courseId || 'Course'}-Lesson-${data.lessonNumber || 1}-Attendance.xlsx`);
      })
      .catch(() => {
        window.location.href = `/api/session/${currentPin}/export`;
      });
  } else {
    window.location.href = `/api/session/${currentPin}/export`;
  }
}

/**
 * Point 1: Exports Full Course Master Matrix across all semester lessons (.xlsx).
 */
function exportMasterMatrixSpreadsheet() {
  if (!currentSession) return;
  window.location.href = `/api/course/${currentSession.courseId}/export-master`;
}

window.openAuditNoteModal = function(studentId) {
  const reason = prompt(`Add audit note for student ${studentId}:`, 'Confirmed present; doctor note approved');
  if (reason) {
    const student = currentRoster.find(s => s.studentId === studentId);
    const status = student ? student.status : 'PRESENT';
    fetch('/api/attendance/update-single', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pin: currentPin,
        studentId,
        status,
        reason
      })
    }).then(() => refreshSessionData());
  }
};

/**
 * Live Q&A Backchannel Module for Lecturer Dashboard
 */
let currentQuestions = [];
let hideAnswered = false;
let qaSortMode = 'upvotes';

function renderLecturerQA(questions) {
  currentQuestions = questions || [];
  const countEl = document.getElementById('lecturerQACount');
  const container = document.getElementById('lecturerQAList');
  if (!container) return;

  if (countEl) countEl.textContent = currentQuestions.length;

  let displayList = hideAnswered 
    ? currentQuestions.filter(q => !q.isAnswered)
    : [...currentQuestions];

  // Apply sorting: Pinned always stays on top, then sort by selected mode
  displayList.sort((a, b) => {
    if (a.isPinned !== b.isPinned) {
      return a.isPinned ? -1 : 1;
    }
    if (qaSortMode === 'newest') {
      return (b.createdAt || 0) - (a.createdAt || 0);
    } else {
      if ((b.upvotes || 0) !== (a.upvotes || 0)) {
        return (b.upvotes || 0) - (a.upvotes || 0);
      }
      return (b.createdAt || 0) - (a.createdAt || 0);
    }
  });

  if (!displayList || displayList.length === 0) {
    container.innerHTML = `
      <div class="text-muted" style="text-align: center; padding: 1.8rem; font-size: 0.9rem;">
        No student questions submitted yet. Active questions with upvotes will appear here in real time.
      </div>
    `;
    return;
  }

  container.innerHTML = displayList.map(q => {
    const replies = q.replies || [];
    return `
      <div class="glass-card" style="padding: 0.9rem 1.1rem; border-color: ${q.isPinned ? 'var(--accent-cyan)' : (q.isAnswered ? 'rgba(21, 128, 61, 0.4)' : 'var(--border-color)')}; background: ${q.isPinned ? 'var(--accent-cyan-light)' : (q.isAnswered ? 'var(--accent-emerald-light)' : 'var(--bg-secondary)')}; display: flex; flex-direction: column; gap: 0.6rem;">
        
        <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; flex-wrap: wrap;">
          <!-- Left: Upvotes & Content -->
          <div style="display: flex; align-items: flex-start; gap: 0.9rem; flex: 1; min-width: 250px;">
            <!-- Big Like Badge -->
            <div style="background: var(--bg-primary); border: 2px solid ${q.upvotes > 0 ? 'var(--accent-emerald)' : 'var(--border-color)'}; border-radius: 8px; padding: 0.4rem 0.6rem; text-align: center; min-width: 52px;">
              <div style="font-size: 0.95rem; line-height: 1.1;">👍</div>
              <div style="font-size: 1.15rem; font-weight: 800; color: var(--text-main); line-height: 1.2;">${q.upvotes}</div>
              <div style="font-size: 0.65rem; color: var(--text-subtle);">likes</div>
            </div>

            <!-- Text & Meta -->
            <div style="flex: 1;">
              <div style="display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.3rem; flex-wrap: wrap;">
                ${q.isPinned ? '<span class="badge-status badge-present" style="font-size: 0.68rem; padding: 0.15rem 0.45rem;">📌 Pinned</span>' : ''}
                ${q.isAnswered ? '<span class="badge-status badge-present" style="font-size: 0.68rem; padding: 0.15rem 0.45rem; background: var(--accent-emerald-light); color: var(--accent-emerald);">✓ Answered</span>' : ''}
                <span style="font-size: 0.78rem; font-weight: 600; color: var(--text-muted);">${q.isAnonymous ? '🔒 Anonymous Student' : '👤 ' + escapeHtml(q.authorName)}</span>
                <span class="text-subtle" style="font-size: 0.72rem;">• ${timeAgo(q.createdAt)}</span>
              </div>
              
              <div style="font-size: 0.95rem; font-weight: 600; color: var(--text-main); line-height: 1.4;">
                ${escapeHtml(q.text)}
              </div>
            </div>
          </div>

          <!-- Right: Moderation Action Buttons -->
          <div style="display: flex; gap: 0.4rem; align-items: center;">
            <button class="btn btn-outline qa-mod-btn" data-action="pin" data-qid="${q.id}" style="padding: 0.35rem 0.65rem; font-size: 0.75rem; border-color: var(--accent-cyan); color: var(--accent-cyan);" title="${q.isPinned ? 'Unpin' : 'Pin to top'}">
              ${q.isPinned ? '📌 Unpin' : '📌 Pin'}
            </button>
            <button class="btn btn-outline qa-mod-btn" data-action="answer" data-qid="${q.id}" style="padding: 0.35rem 0.65rem; font-size: 0.75rem; border-color: var(--accent-emerald); color: var(--accent-emerald);" title="${q.isAnswered ? 'Mark Unanswered' : 'Mark Answered'}">
              ${q.isAnswered ? '↩ Unmark' : '✓ Answered'}
            </button>
            <button class="btn btn-outline qa-mod-btn" data-action="dismiss" data-qid="${q.id}" style="padding: 0.35rem 0.55rem; font-size: 0.75rem; border-color: rgba(220, 38, 38, 0.4); color: var(--accent-red);" title="Dismiss/Hide">
              ✕
            </button>
          </div>
        </div>

        <!-- Threaded Replies Section for Lecturer -->
        <div style="border-top: 1px solid var(--border-color); padding-top: 0.5rem; margin-top: 0.2rem;">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <button type="button" class="btn btn-outline lec-toggle-replies-btn" data-qid="${q.id}" style="padding: 0.2rem 0.55rem; font-size: 0.72rem; border-radius: 6px; cursor: pointer;">
              💬 ${replies.length} replies ▾
            </button>
            <span class="text-subtle" style="font-size: 0.7rem;">Course Forum Thread</span>
          </div>

          <div id="lecRepliesThread_${q.id}" style="display: none; margin-top: 0.5rem;">
            <div style="display: flex; flex-direction: column; gap: 0.35rem; margin-bottom: 0.5rem;">
              ${replies.length === 0 ? '<span class="text-subtle" style="font-size: 0.75rem;">No replies yet for this question.</span>' : ''}
              ${replies.map(r => `
                <div style="background: var(--bg-primary); padding: 0.35rem 0.6rem; border-radius: 6px; border: 1px solid var(--border-color); font-size: 0.8rem;">
                  <div style="display: flex; justify-content: space-between; font-size: 0.68rem; color: var(--text-muted); margin-bottom: 0.15rem;">
                    <span>${r.isAnonymous ? '🔒 Anonymous' : '👤 ' + escapeHtml(r.authorName)}</span>
                    <span>${timeAgo(r.createdAt)}</span>
                  </div>
                  <div style="color: var(--text-main); font-weight: 500;">${escapeHtml(r.text)}</div>
                </div>
              `).join('')}
            </div>

            <!-- Inline Lecturer Reply Box -->
            <div style="display: flex; gap: 0.35rem; align-items: center;">
              <input type="text" class="form-input lec-reply-input" data-qid="${q.id}" placeholder="Reply as lecturer..." style="flex: 1; padding: 0.3rem 0.6rem; font-size: 0.8rem;">
              <button type="button" class="btn btn-primary lec-submit-reply-btn" data-qid="${q.id}" style="padding: 0.3rem 0.7rem; font-size: 0.78rem; font-weight: 700; white-space: nowrap;">
                Reply as Lecturer ➔
              </button>
            </div>
          </div>
        </div>

      </div>
    `;
  }).join('');

  // Attach reply toggle handlers
  container.querySelectorAll('.lec-toggle-replies-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const qid = btn.dataset.qid;
      const threadEl = document.getElementById(`lecRepliesThread_${qid}`);
      if (threadEl) {
        const isClosed = threadEl.style.display === 'none';
        threadEl.style.display = isClosed ? 'block' : 'none';
        btn.textContent = isClosed ? '💬 Close replies ▴' : `💬 ${(displayList.find(q=>q.id===qid)?.replies||[]).length} replies ▾`;
      }
    });
  });

  // Attach lecturer reply submit handlers
  container.querySelectorAll('.lec-submit-reply-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const qid = btn.dataset.qid;
      const card = btn.closest('.glass-card');
      const input = card ? card.querySelector(`.lec-reply-input[data-qid="${qid}"]`) : null;
      const text = input ? input.value.trim() : '';
      if (!text) {
        if (input) input.focus();
        return;
      }

      const payload = {
        pin: currentPin,
        questionId: qid,
        studentId: 'lecturer',
        authorName: currentSession ? currentSession.lecturerName || 'Lecturer' : 'Lecturer',
        text,
        isAnonymous: false
      };

      if (socket && socket.connected) {
        socket.emit('qa_add_reply', payload);
      } else {
        fetch(`/api/session/${currentPin}/qa/${qid}/reply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }).catch(err => console.error(err));
      }

      if (input) input.value = '';
    });
  });

  // Attach event handlers
  container.querySelectorAll('.qa-mod-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const questionId = btn.dataset.qid;
      const action = btn.dataset.action;
      if (!questionId || !action || !currentPin) return;

      if (socket && socket.connected) {
        socket.emit('qa_moderate', { pin: currentPin, questionId, action });
      } else {
        fetch(`/api/session/${currentPin}/qa/${questionId}/moderate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action })
        }).catch(err => console.error(err));
      }
    });
  });
}

function timeAgo(ms) {
  if (!ms) return 'just now';
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 15) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return `${Math.floor(diffMin / 60)}h ago`;
}

function escapeHtml(text) {
  if (!text) return '';
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

/**
 * In-Situ Micro-Polls & Word Cloud Engine for Lecturer Dashboard
 */
let activePoll = null;
let pollChartInstance = null;
let pollCountdownInterval = null;
let selectedPollType = 'multiple_choice';

// Preloaded Question Bank defaults for live lecture
const DEFAULT_QUESTION_BANK = [
  {
    id: 'bank-q1',
    questionText: 'What is the average-case complexity of Quicksort?',
    type: 'multiple_choice',
    options: ['O(N log N)', 'O(N^2)', 'O(N)', 'O(log N)'],
    correctAnswer: 'O(N log N)',
    ttlSeconds: 30
  },
  {
    id: 'bank-q2',
    questionText: 'Is quicksort a stable sorting algorithm in its standard in-place form?',
    type: 'boolean',
    options: ['True', 'False'],
    correctAnswer: 'False',
    ttlSeconds: 30
  },
  {
    id: 'bank-q3',
    questionText: 'In one word, what was the most important concept in today\'s lecture?',
    type: 'word_cloud',
    options: [],
    correctAnswer: null,
    ttlSeconds: 45
  }
];

let questionBank = [];
let launchedQuestions = [];

function initQuestionBank() {
  try {
    const saved = localStorage.getItem('eduflow_question_bank');
    if (saved) {
      questionBank = JSON.parse(saved);
    } else {
      questionBank = [...DEFAULT_QUESTION_BANK];
      saveQuestionBankToStorage();
    }

    const savedLaunched = localStorage.getItem('eduflow_launched_questions');
    if (savedLaunched) {
      launchedQuestions = JSON.parse(savedLaunched);
    } else {
      launchedQuestions = [];
    }
  } catch (e) {
    questionBank = [...DEFAULT_QUESTION_BANK];
    launchedQuestions = [];
  }
  renderQuestionBankList();
  renderLaunchedQuestionsList();
}

function saveQuestionBankToStorage() {
  try {
    localStorage.setItem('eduflow_question_bank', JSON.stringify(questionBank));
  } catch (e) {}
}

function saveLaunchedQuestionsToStorage() {
  try {
    localStorage.setItem('eduflow_launched_questions', JSON.stringify(launchedQuestions));
  } catch (e) {}
}

function renderQuestionBankList() {
  const countEl = document.getElementById('questionBankCount');
  if (countEl) countEl.textContent = String(questionBank.length);

  const container = document.getElementById('questionBankList');
  if (!container) return;

  if (questionBank.length === 0) {
    container.innerHTML = `
      <div class="text-muted" style="text-align: center; padding: 1.5rem; font-size: 0.85rem;">
        No unlaunched questions in bank. Click "➕ Create New Question" to draft, or restore from Launched History below!
      </div>
    `;
    return;
  }

  container.innerHTML = questionBank.map(q => {
    let typeBadge = '';
    let previewDetails = '';

    if (q.type === 'word_cloud') {
      typeBadge = '<span class="badge" style="background: rgba(14, 165, 233, 0.15); color: var(--accent-cyan); font-size: 0.72rem; padding: 0.15rem 0.45rem;">☁️ Word Cloud</span>';
      previewDetails = '<span class="text-subtle" style="font-size: 0.78rem;">Live open-ended keyword cloud</span>';
    } else if (q.type === 'boolean') {
      typeBadge = '<span class="badge" style="background: rgba(234, 179, 8, 0.15); color: var(--accent-yellow); font-size: 0.72rem; padding: 0.15rem 0.45rem;">⚖️ True/False</span>';
      previewDetails = `<span class="text-subtle" style="font-size: 0.78rem;">Options: True, False ${q.correctAnswer ? `• Correct: <strong class="text-emerald">${escapeHtml(q.correctAnswer)}</strong>` : ''}</span>`;
    } else {
      typeBadge = '<span class="badge" style="background: rgba(21, 128, 61, 0.15); color: var(--accent-emerald); font-size: 0.72rem; padding: 0.15rem 0.45rem;">📊 Multi-Choice</span>';
      const opts = (q.options || []).join(' | ');
      previewDetails = `<span class="text-subtle" style="font-size: 0.78rem;">Options: ${escapeHtml(opts)} ${q.correctAnswer ? `• Correct: <strong class="text-emerald">${escapeHtml(q.correctAnswer)}</strong>` : ''}</span>`;
    }

    return `
      <div style="background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: var(--radius-sm); padding: 0.75rem 1rem; display: flex; justify-content: space-between; align-items: center; gap: 0.8rem; transition: border-color 0.15s ease;">
        <div style="flex: 1; min-width: 0;">
          <div style="display: flex; align-items: center; gap: 0.4rem; margin-bottom: 0.25rem;">
            ${typeBadge}
            <span class="badge" style="background: var(--bg-primary); border: 1px solid var(--border-color); font-size: 0.7rem; font-family: var(--font-mono); color: var(--accent-red);">⏱️ ${q.ttlSeconds || 30}s</span>
          </div>
          <div style="font-size: 0.92rem; font-weight: 700; color: var(--text-main); margin-bottom: 0.2rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            ${escapeHtml(q.questionText)}
          </div>
          <div>${previewDetails}</div>
        </div>

        <div style="display: flex; gap: 0.45rem; align-items: center;">
          <button type="button" class="btn btn-primary bank-launch-btn" data-qid="${q.id}" style="padding: 0.45rem 0.85rem; font-size: 0.82rem; font-weight: 700; background: var(--accent-cyan); border-color: var(--accent-cyan); white-space: nowrap;" title="Broadcast this poll immediately to the class">
            🚀 Broadcast Now
          </button>
          <button type="button" class="btn btn-outline bank-delete-btn" data-qid="${q.id}" style="padding: 0.4rem 0.6rem; font-size: 0.8rem; color: var(--accent-red); border-color: rgba(220, 38, 38, 0.25);" title="Delete from bank">
            🗑️
          </button>
        </div>
      </div>
    `;
  }).join('');

  // Wire up launch buttons
  container.querySelectorAll('.bank-launch-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const qid = btn.dataset.qid;
      const question = questionBank.find(item => item.id === qid);
      if (question) {
        broadcastPoll(question);
      }
    });
  });

  // Wire up delete buttons
  container.querySelectorAll('.bank-delete-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const qid = btn.dataset.qid;
      questionBank = questionBank.filter(item => item.id !== qid);
      saveQuestionBankToStorage();
      renderQuestionBankList();
    });
  });
}

function renderLaunchedQuestionsList() {
  const countEl = document.getElementById('launchedQuestionsCount');
  if (countEl) countEl.textContent = String(launchedQuestions.length);

  const container = document.getElementById('launchedQuestionsList');
  if (!container) return;

  if (launchedQuestions.length === 0) {
    container.innerHTML = `
      <div class="text-muted" style="text-align: center; padding: 1.2rem; font-size: 0.85rem;">
        No questions launched yet during this session.
      </div>
    `;
    return;
  }

  container.innerHTML = launchedQuestions.map(q => {
    let typeBadge = '';
    if (q.type === 'word_cloud') {
      typeBadge = '<span class="badge" style="background: rgba(14, 165, 233, 0.15); color: var(--accent-cyan); font-size: 0.72rem; padding: 0.15rem 0.45rem;">☁️ Word Cloud</span>';
    } else if (q.type === 'boolean') {
      typeBadge = '<span class="badge" style="background: rgba(234, 179, 8, 0.15); color: var(--accent-yellow); font-size: 0.72rem; padding: 0.15rem 0.45rem;">⚖️ True/False</span>';
    } else {
      typeBadge = '<span class="badge" style="background: rgba(21, 128, 61, 0.15); color: var(--accent-emerald); font-size: 0.72rem; padding: 0.15rem 0.45rem;">📊 Multi-Choice</span>';
    }

    const timeStr = q.launchedAt ? new Date(q.launchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Live';

    return `
      <div style="background: var(--bg-secondary); border: 1px solid rgba(21, 128, 61, 0.3); border-radius: var(--radius-sm); padding: 0.75rem 1rem; display: flex; justify-content: space-between; align-items: center; gap: 0.8rem; transition: border-color 0.15s ease;">
        <div style="flex: 1; min-width: 0;">
          <div style="display: flex; align-items: center; gap: 0.4rem; margin-bottom: 0.25rem;">
            ${typeBadge}
            <span class="badge" style="background: var(--accent-emerald-light); color: var(--accent-emerald); font-size: 0.7rem; font-weight: 700;">✓ Launched at ${timeStr}</span>
            <span class="badge" style="background: var(--bg-primary); border: 1px solid var(--border-color); font-size: 0.7rem; font-family: var(--font-mono);">⏱️ ${q.ttlSeconds || 30}s</span>
          </div>
          <div style="font-size: 0.92rem; font-weight: 700; color: var(--text-main); margin-bottom: 0.2rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
            ${escapeHtml(q.questionText)}
          </div>
        </div>

        <div style="display: flex; gap: 0.4rem; align-items: center;">
          <button type="button" class="btn btn-outline launched-relaunch-btn" data-qid="${q.id}" style="padding: 0.4rem 0.75rem; font-size: 0.8rem; font-weight: 700; border-color: var(--accent-cyan); color: var(--accent-cyan);" title="Broadcast this poll again">
            🔄 Re-Launch
          </button>
          <button type="button" class="btn btn-outline launched-restore-btn" data-qid="${q.id}" style="padding: 0.4rem 0.75rem; font-size: 0.8rem; font-weight: 600;" title="Move back to Prepared Bank">
            ↩️ Return to Bank
          </button>
          <button type="button" class="btn btn-outline launched-delete-btn" data-qid="${q.id}" style="padding: 0.4rem 0.55rem; font-size: 0.8rem; color: var(--accent-red); border-color: rgba(220, 38, 38, 0.25);" title="Delete from launched history">
            🗑️
          </button>
        </div>
      </div>
    `;
  }).join('');

  // Wire up Re-launch buttons
  container.querySelectorAll('.launched-relaunch-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const qid = btn.dataset.qid;
      const question = launchedQuestions.find(item => item.id === qid);
      if (question) {
        broadcastPoll(question);
      }
    });
  });

  // Wire up Return to Bank buttons
  container.querySelectorAll('.launched-restore-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const qid = btn.dataset.qid;
      const question = launchedQuestions.find(item => item.id === qid);
      if (question) {
        launchedQuestions = launchedQuestions.filter(item => item.id !== qid);
        questionBank.unshift(question);
        saveQuestionBankToStorage();
        saveLaunchedQuestionsToStorage();
        renderQuestionBankList();
        renderLaunchedQuestionsList();
      }
    });
  });

  // Wire up delete buttons
  container.querySelectorAll('.launched-delete-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const qid = btn.dataset.qid;
      launchedQuestions = launchedQuestions.filter(item => item.id !== qid);
      saveLaunchedQuestionsToStorage();
      renderLaunchedQuestionsList();
    });
  });
}

function broadcastPoll(pollConfig) {
  if (!currentPin) {
    alert('Please create or load an active lecture session first.');
    return;
  }

  const payload = {
    pin: currentPin,
    questionText: pollConfig.questionText,
    type: pollConfig.type,
    options: pollConfig.options || [],
    ttlSeconds: pollConfig.ttlSeconds || 30,
    correctAnswer: pollConfig.correctAnswer || null
  };

  // Move from Prepared Question Bank to Launched Questions History
  const questionId = pollConfig.id || `launched_${Date.now()}`;
  questionBank = questionBank.filter(q => q.id !== pollConfig.id && q.questionText !== pollConfig.questionText);

  // Add to launched questions if not already there, or update timestamp
  const existingLaunched = launchedQuestions.find(q => q.id === questionId || q.questionText === pollConfig.questionText);
  if (existingLaunched) {
    existingLaunched.launchedAt = Date.now();
  } else {
    launchedQuestions.unshift({
      id: questionId,
      ...pollConfig,
      launchedAt: Date.now()
    });
  }

  saveQuestionBankToStorage();
  saveLaunchedQuestionsToStorage();
  renderQuestionBankList();
  renderLaunchedQuestionsList();

  if (socket && socket.connected) {
    socket.emit('poll_create', payload);
  } else {
    fetch(`/api/session/${currentPin}/poll`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(err => console.error(err));
  }
}

function setupPollListeners() {
  const openModalBtn = document.getElementById('openPollModalBtn');
  const modal = document.getElementById('pollLauncherModal');
  const closeModalBtn = document.getElementById('closePollModalBtn');
  const form = document.getElementById('pollLauncherForm');
  const stopBtn = document.getElementById('stopPollEarlyBtn');
  const dismissBtn = document.getElementById('dismissPollCardBtn');
  const saveToBankBtn = document.getElementById('savePollToBankBtn');
  const bankCreateNewBtn = document.getElementById('bankCreateNewBtn');
  const toggleBankListBtn = document.getElementById('toggleBankListBtn');
  const questionBankList = document.getElementById('questionBankList');

  // Initialize Question Bank
  initQuestionBank();

  if (openModalBtn && modal) {
    openModalBtn.addEventListener('click', () => {
      modal.style.display = 'flex';
    });
  }

  if (bankCreateNewBtn && modal) {
    bankCreateNewBtn.addEventListener('click', () => {
      modal.style.display = 'flex';
    });
  }

  if (closeModalBtn && modal) {
    closeModalBtn.addEventListener('click', () => {
      modal.style.display = 'none';
    });
  }

  if (toggleBankListBtn && questionBankList) {
    toggleBankListBtn.addEventListener('click', () => {
      const isCollapsed = questionBankList.style.display === 'none';
      questionBankList.style.display = isCollapsed ? 'flex' : 'none';
      toggleBankListBtn.textContent = isCollapsed ? 'Collapse ▴' : 'Expand ▾';
    });
  }

  // Launched Questions Controls
  const toggleLaunchedListBtn = document.getElementById('toggleLaunchedListBtn');
  const launchedQuestionsList = document.getElementById('launchedQuestionsList');
  if (toggleLaunchedListBtn && launchedQuestionsList) {
    toggleLaunchedListBtn.addEventListener('click', () => {
      const isCollapsed = launchedQuestionsList.style.display === 'none';
      launchedQuestionsList.style.display = isCollapsed ? 'flex' : 'none';
      toggleLaunchedListBtn.textContent = isCollapsed ? 'Collapse ▴' : 'Expand ▾';
    });
  }

  const clearLaunchedBtn = document.getElementById('clearLaunchedHistoryBtn');
  if (clearLaunchedBtn) {
    clearLaunchedBtn.addEventListener('click', () => {
      if (launchedQuestions.length === 0) return;
      if (confirm('Clear all launched questions history for this session?')) {
        launchedQuestions = [];
        saveLaunchedQuestionsToStorage();
        renderLaunchedQuestionsList();
      }
    });
  }

  // Poll type tabs
  const typeBtns = document.querySelectorAll('.poll-type-btn');
  const optionsConfig = document.getElementById('pollOptionsConfigContainer');
  const correctConfig = document.getElementById('pollCorrectAnswerContainer');
  const qInput = document.getElementById('pollQuestionInput');

  typeBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      typeBtns.forEach(b => b.className = 'btn btn-outline poll-type-btn');
      btn.className = 'btn btn-primary poll-type-btn active';
      selectedPollType = btn.dataset.type;

      if (selectedPollType === 'word_cloud') {
        if (optionsConfig) optionsConfig.style.display = 'none';
        if (correctConfig) correctConfig.style.display = 'none';
        if (qInput) qInput.value = 'In one word, describe today’s lecture topic (Word Cloud):';
      } else if (selectedPollType === 'boolean') {
        if (optionsConfig) optionsConfig.style.display = 'none';
        if (correctConfig) {
          correctConfig.style.display = 'block';
          const sel = document.getElementById('pollCorrectAnswerSelect');
          if (sel) {
            sel.innerHTML = `
              <option value="">None (Survey)</option>
              <option value="True">True</option>
              <option value="False">False</option>
            `;
          }
        }
        if (qInput) qInput.value = 'Is quicksort an in-place sorting algorithm?';
      } else {
        if (optionsConfig) optionsConfig.style.display = 'block';
        if (correctConfig) {
          correctConfig.style.display = 'block';
          updateCorrectAnswerSelectFromInputs();
        }
        if (qInput) qInput.value = 'What is the average-case complexity of Quicksort?';
      }
    });
  });

  // Watch option inputs to update correct answer dropdown dynamically
  const optionInputs = document.querySelectorAll('.poll-option-input');
  optionInputs.forEach(input => {
    input.addEventListener('input', updateCorrectAnswerSelectFromInputs);
  });

  function updateCorrectAnswerSelectFromInputs() {
    const sel = document.getElementById('pollCorrectAnswerSelect');
    if (!sel) return;
    const currentVal = sel.value;
    const inputs = Array.from(document.querySelectorAll('.poll-option-input'))
      .map(i => i.value.trim())
      .filter(v => v.length > 0);

    let html = '<option value="">None (Unscored Survey)</option>';
    inputs.forEach((opt, idx) => {
      html += `<option value="${escapeHtml(opt)}">Option ${idx + 1} (${escapeHtml(opt)})</option>`;
    });
    sel.innerHTML = html;
    if (inputs.includes(currentVal)) {
      sel.value = currentVal;
    }
  }

  function getPollFormPayload() {
    const questionText = qInput ? qInput.value.trim() : '';
    if (!questionText) return null;

    let options = [];
    if (selectedPollType === 'multiple_choice') {
      options = Array.from(document.querySelectorAll('.poll-option-input'))
        .map(i => i.value.trim())
        .filter(v => v.length > 0);
    } else if (selectedPollType === 'boolean') {
      options = ['True', 'False'];
    }

    const correctSel = document.getElementById('pollCorrectAnswerSelect');
    const correctAnswer = correctSel && correctConfig && correctConfig.style.display !== 'none'
      ? correctSel.value || null
      : null;

    const ttlSelect = document.getElementById('pollTTLSelect');
    const ttlSeconds = ttlSelect ? parseInt(ttlSelect.value, 10) || 30 : 30;

    return {
      questionText,
      type: selectedPollType,
      options,
      correctAnswer,
      ttlSeconds
    };
  }

  // Save to Question Bank button
  if (saveToBankBtn) {
    saveToBankBtn.addEventListener('click', () => {
      const payload = getPollFormPayload();
      if (!payload) {
        alert('Please enter a question prompt.');
        if (qInput) qInput.focus();
        return;
      }

      const newQ = {
        id: 'bank-' + Date.now(),
        ...payload
      };

      questionBank.unshift(newQ);
      saveQuestionBankToStorage();
      renderQuestionBankList();

      if (modal) modal.style.display = 'none';
    });
  }

  // Form submission: Broadcast Now
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const payload = getPollFormPayload();
      if (!payload) return;

      broadcastPoll(payload);
      if (modal) modal.style.display = 'none';
    });
  }

  if (stopBtn) {
    stopBtn.addEventListener('click', () => {
      if (!currentPin) return;
      if (socket && socket.connected) {
        socket.emit('poll_close', { pin: currentPin });
      } else {
        fetch(`/api/session/${currentPin}/poll/close`, { method: 'POST' }).catch(() => {});
      }
    });
  }

  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => {
      const card = document.getElementById('activePollCard');
      if (card) card.style.display = 'none';
    });
  }
}

function onPollStarted(poll) {
  activePoll = poll;
  const card = document.getElementById('activePollCard');
  if (!card) return;

  card.style.display = 'block';
  document.getElementById('activePollQuestionTitle').textContent = poll.questionText;
  document.getElementById('activePollVotesDisplay').textContent = '0';
  document.getElementById('dismissPollCardBtn').style.display = 'none';
  document.getElementById('stopPollEarlyBtn').style.display = 'inline-block';
  document.getElementById('pollCorrectAnswerBanner').style.display = 'none';

  const statusPulse = document.getElementById('activePollStatusPulse');
  if (statusPulse) {
    statusPulse.textContent = '● Accepting Votes';
    statusPulse.style.color = 'var(--accent-cyan)';
    statusPulse.style.background = 'var(--accent-cyan-light)';
  }

  const typeBadge = document.getElementById('activePollTypeBadge');
  if (typeBadge) {
    typeBadge.textContent = poll.type === 'word_cloud' ? '☁️ Live Word Cloud' : '📊 In-Situ Micro-Poll';
  }

  const chartWrapper = document.getElementById('pollChartWrapper');
  const wcWrapper = document.getElementById('pollWordCloudWrapper');

  if (poll.type === 'word_cloud') {
    if (chartWrapper) chartWrapper.style.display = 'none';
    if (wcWrapper) wcWrapper.style.display = 'block';
    renderWordCloudPills(poll.words || []);
  } else {
    if (chartWrapper) chartWrapper.style.display = 'block';
    if (wcWrapper) wcWrapper.style.display = 'none';
    initPollChart(poll);
  }

  // Start countdown ticker
  if (pollCountdownInterval) clearInterval(pollCountdownInterval);
  const timerDisplay = document.getElementById('activePollTimerDisplay');

  pollCountdownInterval = setInterval(() => {
    const remainingMs = poll.expiresAt - Date.now();
    const remainingSec = Math.max(0, Math.ceil(remainingMs / 1000));
    if (timerDisplay) {
      timerDisplay.textContent = `00:${String(remainingSec).padStart(2, '0')}`;
    }
    if (remainingSec <= 0) {
      clearInterval(pollCountdownInterval);
      pollCountdownInterval = null;
    }
  }, 1000);
}

function onPollUpdated(poll) {
  activePoll = poll;
  const votesDisplay = document.getElementById('activePollVotesDisplay');
  if (votesDisplay) {
    votesDisplay.textContent = String(poll.totalVotes || 0);
  }

  if (poll.type === 'word_cloud') {
    renderWordCloudPills(poll.words || []);
  } else if (pollChartInstance) {
    updatePollChartData(poll);
  }
}

function onPollClosed(poll) {
  activePoll = poll;
  if (pollCountdownInterval) {
    clearInterval(pollCountdownInterval);
    pollCountdownInterval = null;
  }

  const timerDisplay = document.getElementById('activePollTimerDisplay');
  if (timerDisplay) timerDisplay.textContent = '00:00 (Closed)';

  const statusPulse = document.getElementById('activePollStatusPulse');
  if (statusPulse) {
    statusPulse.textContent = '🔒 Poll Closed';
    statusPulse.style.color = 'var(--text-muted)';
    statusPulse.style.background = 'var(--bg-secondary)';
  }

  document.getElementById('stopPollEarlyBtn').style.display = 'none';
  document.getElementById('dismissPollCardBtn').style.display = 'inline-block';

  // Highlight correct answer if specified
  if (poll.correctAnswer) {
    const banner = document.getElementById('pollCorrectAnswerBanner');
    const textEl = document.getElementById('pollCorrectAnswerText');
    if (banner && textEl) {
      banner.style.display = 'block';
      textEl.textContent = poll.correctAnswer;
    }
    if (pollChartInstance && poll.type !== 'word_cloud') {
      highlightCorrectAnswerInChart(poll.correctAnswer);
    }
  }

  onPollUpdated(poll);
}

function initPollChart(poll) {
  const canvas = document.getElementById('pollChartCanvas');
  if (!canvas || !window.Chart) return;

  if (pollChartInstance) {
    pollChartInstance.destroy();
    pollChartInstance = null;
  }

  const labels = poll.options || [];
  const counts = labels.map(opt => (poll.distribution && poll.distribution[opt]) ? poll.distribution[opt].count : 0);

  const colors = [
    'rgba(2, 132, 199, 0.85)',
    'rgba(14, 165, 233, 0.85)',
    'rgba(56, 189, 248, 0.85)',
    'rgba(125, 211, 252, 0.85)',
    'rgba(20, 184, 166, 0.85)'
  ];

  pollChartInstance = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Votes',
        data: counts,
        backgroundColor: colors.slice(0, labels.length),
        borderColor: colors.slice(0, labels.length).map(c => c.replace('0.85', '1.0')),
        borderWidth: 1,
        borderRadius: 8
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: function(ctx) {
              const total = activePoll ? (activePoll.totalVotes || 0) : 0;
              const pct = total > 0 ? Math.round((ctx.raw / total) * 100) : 0;
              return ` ${ctx.raw} votes (${pct}%)`;
            }
          }
        }
      },
      scales: {
        y: {
          beginAtZero: true,
          ticks: { stepSize: 1, precision: 0, font: { family: 'var(--font-mono)' } },
          grid: { color: 'rgba(0,0,0,0.06)' }
        },
        x: {
          grid: { display: false },
          ticks: { font: { weight: '600' } }
        }
      },
      animation: {
        duration: 400
      }
    }
  });
}

function updatePollChartData(poll) {
  if (!pollChartInstance) return;
  const labels = poll.options || [];
  const counts = labels.map(opt => (poll.distribution && poll.distribution[opt]) ? poll.distribution[opt].count : 0);
  pollChartInstance.data.labels = labels;
  pollChartInstance.data.datasets[0].data = counts;
  pollChartInstance.update();
}

function highlightCorrectAnswerInChart(correctAnswer) {
  if (!pollChartInstance) return;
  const labels = pollChartInstance.data.labels;
  const bgColors = labels.map(lbl => {
    return lbl === correctAnswer ? 'rgba(21, 128, 61, 0.9)' : 'rgba(168, 162, 158, 0.4)';
  });
  pollChartInstance.data.datasets[0].backgroundColor = bgColors;
  pollChartInstance.update();
}

function renderWordCloudPills(words) {
  const container = document.getElementById('pollWordCloudPills');
  if (!container) return;

  if (!words || words.length === 0) {
    container.innerHTML = `<span class="text-muted" style="font-size: 0.9rem;">Waiting for student words...</span>`;
    return;
  }

  const maxCount = Math.max(...words.map(w => w.count), 1);

  container.innerHTML = words.map(w => {
    const scale = 0.85 + (w.count / maxCount) * 1.35;
    const isTop = w.count === maxCount;
    return `
      <span style="font-size: ${scale.toFixed(2)}rem; font-weight: ${isTop ? '800' : '600'}; color: ${isTop ? 'var(--accent-cyan)' : 'var(--text-main)'}; background: ${isTop ? 'var(--accent-cyan-light)' : 'var(--bg-secondary)'}; border: 1px solid ${isTop ? 'var(--accent-cyan)' : 'var(--border-color)'}; border-radius: 999px; padding: 0.35rem 0.9rem; display: inline-flex; align-items: center; gap: 0.4rem; transition: all 0.3s ease;">
        <span>${escapeHtml(w.text)}</span>
        <span style="font-size: 0.7em; opacity: 0.7; font-family: var(--font-mono);">(${w.count})</span>
      </span>
    `;
  }).join('');
}

/**
 * Module 3: Silent Comprehension & Pace Gauge for Lecturer Dashboard (FR-14)
 */
function renderLecturerPaceGauge(paceData) {
  if (!paceData) return;

  const totalCountEl = document.getElementById('paceTotalCount');
  if (totalCountEl) totalCountEl.textContent = String(paceData.totalResponses || 0);

  const barGood = document.getElementById('paceBarGood');
  const barFast = document.getElementById('paceBarFast');
  const barConfused = document.getElementById('paceBarConfused');

  const pctGood = document.getElementById('pacePctGood');
  const pctFast = document.getElementById('pacePctFast');
  const pctConfused = document.getElementById('pacePctConfused');

  const countGood = document.getElementById('paceCountGood');
  const countFast = document.getElementById('paceCountFast');
  const countConfused = document.getElementById('paceCountConfused');

  const badge = document.getElementById('paceRecommendedBadge');

  const sentiment = paceData.sentiment || { goodPaceRatio: 1, tooFastRatio: 0, confusedRatio: 0 };
  const counts = paceData.counts || { goodPace: 0, tooFast: 0, confused: 0 };
  const total = paceData.totalResponses || 0;

  if (total === 0) {
    if (barGood) barGood.style.width = '100%';
    if (barFast) barFast.style.width = '0%';
    if (barConfused) barConfused.style.width = '0%';

    if (pctGood) pctGood.textContent = '100%';
    if (pctFast) pctFast.textContent = '0%';
    if (pctConfused) pctConfused.textContent = '0%';

    if (countGood) countGood.textContent = '0';
    if (countFast) countFast.textContent = '0';
    if (countConfused) countConfused.textContent = '0';

    if (badge) {
      badge.textContent = '● Baseline (Waiting for input)';
      badge.style.color = 'var(--text-muted)';
      badge.style.background = 'var(--bg-secondary)';
      badge.style.borderColor = 'var(--border-color)';
    }
    return;
  }

  const pGood = Math.round((sentiment.goodPaceRatio || 0) * 100);
  const pFast = Math.round((sentiment.tooFastRatio || 0) * 100);
  const pConfused = Math.round((sentiment.confusedRatio || 0) * 100);

  if (barGood) barGood.style.width = `${pGood}%`;
  if (barFast) barFast.style.width = `${pFast}%`;
  if (barConfused) barConfused.style.width = `${pConfused}%`;

  if (pctGood) pctGood.textContent = `${pGood}%`;
  if (pctFast) pctFast.textContent = `${pFast}%`;
  if (pctConfused) pctConfused.textContent = `${pConfused}%`;

  if (countGood) countGood.textContent = String(counts.goodPace || 0);
  if (countFast) countFast.textContent = String(counts.tooFast || 0);
  if (countConfused) countConfused.textContent = String(counts.confused || 0);

  if (badge) {
    switch (paceData.recommendedAction) {
      case 'SLOW_DOWN_EXPLAIN':
        badge.textContent = '⚠️ Explain Again (High Confusion)';
        badge.style.color = 'var(--accent-red)';
        badge.style.background = 'var(--accent-red-light)';
        badge.style.borderColor = 'rgba(220, 38, 38, 0.3)';
        break;
      case 'SLOW_DOWN':
        badge.textContent = '⏳ Slow Down (Pace Too Fast)';
        badge.style.color = 'var(--accent-yellow)';
        badge.style.background = 'rgba(234, 179, 8, 0.15)';
        badge.style.borderColor = 'rgba(234, 179, 8, 0.3)';
        break;
      case 'MAINTAIN_PACE':
        badge.textContent = '✓ Pace Is Great';
        badge.style.color = 'var(--accent-emerald)';
        badge.style.background = 'var(--accent-emerald-light)';
        badge.style.borderColor = 'rgba(21, 128, 61, 0.3)';
        break;
      default:
        badge.textContent = '⚖️ Balanced Pace';
        badge.style.color = 'var(--accent-cyan)';
        badge.style.background = 'var(--accent-cyan-light)';
        badge.style.borderColor = 'rgba(2, 132, 199, 0.3)';
        break;
    }
  }
}

/**
 * Module 4: ML Lecture Video & Q&A Summarizer (FR-15 - Gemini 1.5 Flash)
 */
function setupLectureSummarizer() {
  const fileInput = document.getElementById('lectureVideoInput');
  const summarizeBtn = document.getElementById('summarizeLectureBtn');
  const loadingState = document.getElementById('summarizerLoadingState');
  const errorBox = document.getElementById('summarizerErrorBox');
  const resultsContainer = document.getElementById('summarizerResultsContainer');

  if (!summarizeBtn || !fileInput) return;

  summarizeBtn.addEventListener('click', async () => {
    if (!currentPin) {
      alert('Please select or create an active session first.');
      return;
    }

    const file = fileInput.files && fileInput.files[0];
    if (!file) {
      alert('Please select a video (MP4) or audio (MP3/WAV) lecture recording first.');
      return;
    }

    if (errorBox) {
      errorBox.style.display = 'none';
      errorBox.textContent = '';
    }
    if (loadingState) loadingState.style.display = 'block';
    if (resultsContainer) resultsContainer.style.display = 'none';
    summarizeBtn.disabled = true;

    const formData = new FormData();
    formData.append('mediaFile', file);

    try {
      const res = await fetch(`/api/session/${currentPin}/summarize-lecture`, {
        method: 'POST',
        body: formData
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to generate lecture summary');
      }

      renderLectureSummary(data.summary);
    } catch (err) {
      console.error('[MLVideoSummarizer] Upload error:', err);
      if (errorBox) {
        errorBox.textContent = `Error: ${err.message}`;
        errorBox.style.display = 'block';
      }
    } finally {
      if (loadingState) loadingState.style.display = 'none';
      summarizeBtn.disabled = false;
    }
  });
}

/**
 * Renders the generated lecture summary into the lecturer UI adhering to the 5-field schema:
 * - tl_dr (Student Announcement Email)
 * - smart_chapters
 * - confusion_hotspots
 * - action_items
 * - extracted_glossary
 */
function renderLectureSummary(summary) {
  const resultsContainer = document.getElementById('summarizerResultsContainer');
  const tlDrEl = document.getElementById('summarizerTlDr') || document.getElementById('summarizerExecSummary');
  const copyBtn = document.getElementById('summarizerCopyEmailBtn');
  const smartChaptersEl = document.getElementById('summarizerSmartChapters') || document.getElementById('summarizerChaptersList');
  const confusionEl = document.getElementById('summarizerConfusionHotspots') || document.getElementById('summarizerInsightsList');
  const actionItemsEl = document.getElementById('summarizerActionItems');
  const glossaryEl = document.getElementById('summarizerGlossary');

  if (!resultsContainer || !summary) return;

  // 1. TL;DR (Student Announcement Email)
  const announcementText = summary.tl_dr || summary.executiveSummary || 'No summary generated.';
  if (tlDrEl) {
    tlDrEl.textContent = `"${announcementText}"`;
  }

  if (copyBtn) {
    copyBtn.onclick = async () => {
      try {
        await navigator.clipboard.writeText(announcementText);
        const originalText = copyBtn.textContent;
        copyBtn.textContent = '✅ Copied!';
        setTimeout(() => { copyBtn.textContent = originalText; }, 2000);
      } catch (e) {
        alert('Copied summary to clipboard!');
      }
    };
  }

  // 2. Smart Chapters
  if (smartChaptersEl) {
    const chapters = Array.isArray(summary.smart_chapters) && summary.smart_chapters.length > 0
      ? summary.smart_chapters
      : (Array.isArray(summary.chapters) ? summary.chapters.map(c => ({ timestamp: c.timestamp, topic: c.title || c.topic })) : []);

    if (chapters.length === 0) {
      smartChaptersEl.innerHTML = '<div class="text-subtle" style="font-size: 0.8rem;">No chapters generated.</div>';
    } else {
      smartChaptersEl.innerHTML = chapters.map(ch => `
        <div style="display: flex; align-items: center; gap: 0.6rem; padding: 0.45rem 0.65rem; background: var(--bg-primary); border-radius: var(--radius-sm); border: 1px solid var(--border-color);">
          <span style="background: rgba(2, 132, 199, 0.2); color: var(--accent-cyan); padding: 0.15rem 0.45rem; border-radius: 4px; font-size: 0.75rem; font-family: var(--font-mono); font-weight: 700;">
            ${escapeHtml(ch.timestamp || '00:00')}
          </span>
          <span style="font-size: 0.85rem; font-weight: 500; color: var(--text-main);">
            ${escapeHtml(ch.topic || 'Untitled Topic')}
          </span>
        </div>
      `).join('');
    }
  }

  // 3. Confusion Hotspots
  if (confusionEl) {
    const hotspots = Array.isArray(summary.confusion_hotspots) && summary.confusion_hotspots.length > 0
      ? summary.confusion_hotspots
      : (Array.isArray(summary.unansweredQuestions) ? summary.unansweredQuestions.map(u => ({ time_range: 'During lecture', issue: u.insight || u.issue })) : []);

    if (hotspots.length === 0) {
      confusionEl.innerHTML = '<div class="text-subtle" style="font-size: 0.8rem; color: var(--accent-emerald);">No notable student confusion hotspots detected!</div>';
    } else {
      confusionEl.innerHTML = hotspots.map(spot => `
        <div style="padding: 0.55rem 0.75rem; background: var(--bg-primary); border-radius: var(--radius-sm); border-left: 3px solid var(--accent-red); font-size: 0.82rem;">
          <div style="font-weight: 600; color: #f87171; margin-bottom: 0.25rem; display: flex; align-items: center; gap: 0.4rem;">
            <span>⏱️ ${escapeHtml(spot.time_range || 'During lecture')}</span>
          </div>
          <div style="color: var(--text-muted); line-height: 1.45;">
            ${escapeHtml(spot.issue || '')}
          </div>
        </div>
      `).join('');
    }
  }

  // 4. Action Items
  if (actionItemsEl) {
    const actions = Array.isArray(summary.action_items) ? summary.action_items : [];
    if (actions.length === 0) {
      actionItemsEl.innerHTML = '<div class="text-subtle" style="font-size: 0.8rem; color: var(--text-muted);">No pending action items identified.</div>';
    } else {
      actionItemsEl.innerHTML = actions.map(act => `
        <div style="display: flex; align-items: flex-start; gap: 0.55rem; padding: 0.4rem 0.6rem; background: var(--bg-primary); border-radius: var(--radius-sm); border: 1px solid var(--border-color); font-size: 0.82rem;">
          <span style="color: var(--accent-yellow); margin-top: 0.1rem;">•</span>
          <span style="color: var(--text-main); line-height: 1.4;">${escapeHtml(act)}</span>
        </div>
      `).join('');
    }
  }

  // 5. Extracted Glossary
  if (glossaryEl) {
    const terms = Array.isArray(summary.extracted_glossary) ? summary.extracted_glossary : [];
    if (terms.length === 0) {
      glossaryEl.innerHTML = '<div class="text-subtle" style="font-size: 0.8rem; color: var(--text-muted);">No key terms extracted.</div>';
    } else {
      glossaryEl.innerHTML = terms.map(term => `
        <span style="display: inline-block; padding: 0.25rem 0.6rem; background: rgba(16, 185, 129, 0.15); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.3); border-radius: 9999px; font-size: 0.78rem; font-weight: 500;">
          📖 ${escapeHtml(term)}
        </span>
      `).join('');
    }
  }

  resultsContainer.style.display = 'flex';
}

// ==========================================================================
// Course Assignments & Socratic Rubric Studio (FR-16)
// ==========================================================================

function setupLecturerAssignmentListeners() {
  const toggleBtn = document.getElementById('toggleCreateAssignmentBtn');
  const closeBtn = document.getElementById('closeCreateAssignmentBtn');
  const cancelBtn = document.getElementById('cancelAsgFormBtn');
  const formCard = document.getElementById('createAssignmentCard');
  const form = document.getElementById('createAssignmentForm');

  if (toggleBtn && formCard) {
    toggleBtn.addEventListener('click', () => {
      const isVisible = formCard.style.display !== 'none';
      formCard.style.display = isVisible ? 'none' : 'block';
      if (!isVisible) {
        const dueDateInput = document.getElementById('asgFormDueDate');
        if (dueDateInput && !dueDateInput.value) {
          const future = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
          dueDateInput.value = future.toISOString().slice(0, 16);
        }
        document.getElementById('asgFormTitle')?.focus();
      }
    });
  }

  function hideForm() {
    if (formCard) formCard.style.display = 'none';
    if (form) form.reset();
  }

  if (closeBtn) closeBtn.addEventListener('click', hideForm);
  if (cancelBtn) cancelBtn.addEventListener('click', hideForm);

  if (form) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();

      const titleInput = document.getElementById('asgFormTitle');
      const dueDateInput = document.getElementById('asgFormDueDate');
      const descInput = document.getElementById('asgFormDescription');
      const rubricInput = document.getElementById('asgFormRubric');
      const rubricFileInput = document.getElementById('asgFormRubricFile');
      const fileInput = document.getElementById('asgFormFile');
      const submitBtn = document.getElementById('submitAsgFormBtn');

      const title = titleInput ? titleInput.value.trim() : '';
      if (!title) {
        alert('Please enter an assignment title.');
        return;
      }

      const dueDate = dueDateInput ? dueDateInput.value : '';
      if (!dueDate) {
        alert('Please specify an assignment due date and time.');
        return;
      }

      if (!fileInput || !fileInput.files || fileInput.files.length === 0) {
        alert('Please upload an assignment specification file (PDF, ZIP, or Doc).');
        return;
      }

      const description = descInput ? descInput.value.trim() : '';
      const rubric = rubricInput ? rubricInput.value.trim() : '';

      const formData = new FormData();
      formData.append('title', title);
      formData.append('courseId', currentCourseId || 'CS101');
      formData.append('dueDate', dueDate);
      formData.append('description', description);
      formData.append('rubric', rubric);
      formData.append('assignmentFile', fileInput.files[0]);

      if (rubricFileInput && rubricFileInput.files && rubricFileInput.files.length > 0) {
        formData.append('rubricFile', rubricFileInput.files[0]);
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> Publishing...';
      }

      try {
        const res = await fetch('/api/assignment', {
          method: 'POST',
          body: formData
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Failed to publish assignment');
        }

        hideForm();
        loadLecturerAssignments();
      } catch (err) {
        alert('Error publishing assignment: ' + err.message);
      } finally {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.innerHTML = '<i class="fa-solid fa-cloud-arrow-up"></i> Publish Assignment';
        }
      }
    });
  }

  loadLecturerAssignments();
}

async function loadLecturerAssignments(targetCourseId) {
  const container = document.getElementById('lecturerAssignmentsContainer');
  if (!container) return;

  const countBadge = document.getElementById('lecturerAsgCountBadge');
  const courseDropdown = document.getElementById('courseSelectDropdown');
  const courseId = targetCourseId || currentCourseId || (courseDropdown ? courseDropdown.value : '') || 'CS101';
  currentCourseId = courseId;
  window.currentCourseId = courseId;

  try {
    const res = await fetch(`/api/assignments?courseId=${encodeURIComponent(courseId)}&role=lecturer`);
    const data = await res.json();
    const assignments = (data && Array.isArray(data.assignments)) ? data.assignments : [];

    if (countBadge) {
      countBadge.textContent = assignments.length;
    }

    if (assignments.length === 0) {
      container.innerHTML = `
        <div class="lecturer-card" style="text-align: center; padding: 36px 18px; color: #64748b;">
          <i class="fa-solid fa-folder-open" style="font-size: 2.5rem; color: #cbd5e1; margin-bottom: 10px; display: block;"></i>
          <h4 style="margin: 0 0 6px 0; font-size: 1rem; color: #475569;">No Assignments Published</h4>
          <p style="margin: 0; font-size: 0.82rem; color: #94a3b8;">
            No assignments exist for ${escapeHtml(courseId)}. Click "+ New Assignment" above to publish one.
          </p>
        </div>
      `;
      return;
    }

    container.innerHTML = assignments.map(asg => {
      const formattedDate = asg.dueDate ? asg.dueDate.replace('T', ' ') : 'Open Submission';
      const fileBadge = asg.fileUrl ? `
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 14px; margin: 8px 0; display: flex; align-items: center; justify-content: space-between; gap: 10px;">
          <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
            <div style="width: 36px; height: 36px; border-radius: 8px; background: #fee2e2; display: flex; align-items: center; justify-content: center; flex-shrink: 0;">
              <i class="fa-solid fa-file-pdf" style="color: #dc2626; font-size: 1.15rem;"></i>
            </div>
            <div style="min-width: 0;">
              <div style="font-size: 0.84rem; font-weight: 700; color: #1e293b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                ${escapeHtml(asg.fileName || 'Assignment_Spec.pdf')}
              </div>
              <div style="font-size: 0.72rem; color: #64748b; font-weight: 500;">
                ${escapeHtml(asg.fileSize || 'PDF Document')} &bull; Course Specification
              </div>
            </div>
          </div>
          <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
            <a href="${escapeHtml(asg.fileUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn-outline" style="padding: 5px 12px; font-size: 0.76rem; font-weight: 700; text-decoration: none; display: inline-flex; align-items: center; gap: 5px; color: #0284c7; border-color: #0284c7;" title="Open document in browser tab">
              <i class="fa-solid fa-arrow-up-right-from-square"></i> Open
            </a>
            <a href="${escapeHtml(asg.fileUrl.startsWith('/api/') ? asg.fileUrl + (asg.fileUrl.includes('?') ? '&' : '?') + 'download=1' : asg.fileUrl)}" download="${escapeHtml(asg.fileName || 'assignment_spec.pdf')}" class="btn btn-outline" style="padding: 5px 12px; font-size: 0.76rem; font-weight: 700; text-decoration: none; display: inline-flex; align-items: center; gap: 5px; color: #0d9488; border-color: #0d9488;" title="Download assignment document">
              <i class="fa-solid fa-download"></i> Download
            </a>
          </div>
        </div>
      ` : '';

      const rubricFileLink = asg.rubricFileUrl ? `
        <div style="margin-top: 6px;">
          <a href="${escapeHtml(asg.rubricFileUrl)}" target="_blank" rel="noopener noreferrer" style="display: inline-flex; align-items: center; gap: 5px; font-size: 0.76rem; color: #0284c7; text-decoration: none; font-weight: 600;">
            <i class="fa-solid fa-file-contract"></i> Attached Rubric Document: ${escapeHtml(asg.rubricFileName || 'rubric_file')}
          </a>
        </div>
      ` : '';

      const rubricContent = (asg.rubric || asg.rubricFileUrl) ? `
        <details style="margin-top: 10px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 6px 10px; font-size: 0.78rem;">
          <summary style="font-weight: 700; color: #0284c7; cursor: pointer; display: flex; align-items: center; gap: 6px;">
            <i class="fa-solid fa-lock" style="font-size: 0.75rem;"></i>
            <span>Hidden Socratic Rubric (Not visible to students)</span>
          </summary>
          ${rubricFileLink}
          ${asg.rubric ? `<pre style="margin: 8px 0 0 0; white-space: pre-wrap; font-family: inherit; color: #334155; line-height: 1.45; font-size: 0.76rem;">${escapeHtml(asg.rubric)}</pre>` : ''}
        </details>
      ` : `
        <div style="margin-top: 8px; font-size: 0.75rem; color: #94a3b8; font-style: italic;">
          No custom rubric defined. Evaluated based on assignment text.
        </div>
      `;

      return `
        <div class="lecturer-card" style="margin-bottom: 14px; border-left: 4px solid #0284c7; position: relative;">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; margin-bottom: 8px;">
            <div>
              <span class="badge-status" style="font-size: 0.7rem; background: #e0f2fe; color: #0284c7; padding: 2px 8px; border-radius: 4px; font-weight: 700;">
                ${escapeHtml(asg.courseId || 'CS101')}
              </span>
              <h4 style="margin: 4px 0 0 0; font-size: 1.05rem; font-weight: 700; color: #1e293b;">
                ${escapeHtml(asg.title)}
              </h4>
            </div>

            <div style="display: flex; align-items: center; gap: 8px;">
              <span style="font-size: 0.75rem; color: #15803d; font-weight: 700; background: #f0fdf4; padding: 3px 8px; border-radius: 4px; border: 1px solid rgba(21, 128, 61, 0.2);">
                <i class="fa-solid fa-circle-check" style="margin-right: 4px;"></i>Active
              </span>
              <span style="font-size: 0.75rem; color: #64748b; font-weight: 600; background: #f1f5f9; padding: 3px 8px; border-radius: 4px; border: 1px solid #e2e8f0;">
                <i class="fa-regular fa-clock" style="margin-right: 4px;"></i>Due: ${escapeHtml(formattedDate)}
              </span>
              <button type="button" class="btn btn-outline" onclick="deleteLecturerAssignment('${escapeHtml(asg.id)}')" style="border-color: #ef4444; color: #ef4444; padding: 0.3rem 0.65rem; font-size: 0.76rem; font-weight: 700;" title="Delete assignment (removes from student screen immediately)">
                <i class="fa-solid fa-trash-can"></i> Delete
              </button>
            </div>
          </div>

          ${fileBadge}
          ${rubricContent}
        </div>
      `;
    }).join('');

  } catch (err) {
    console.warn('[LecturerAssignments] Failed to load assignments:', err.message);
  }
}

// Make loadLecturerAssignments globally available for view switching
window.loadLecturerAssignments = loadLecturerAssignments;
window.currentCourseId = currentCourseId;

async function deleteLecturerAssignment(id) {
  if (!confirm('Are you sure you want to delete this assignment? It will be removed immediately from both the lecturer cockpit and all student screens.')) {
    return;
  }

  try {
    const res = await fetch(`/api/assignment/${encodeURIComponent(id)}`, {
      method: 'DELETE'
    });
    const data = await res.json();
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Failed to delete assignment');
    }
    loadLecturerAssignments();
  } catch (err) {
    alert('Error deleting assignment: ' + err.message);
  }
}
