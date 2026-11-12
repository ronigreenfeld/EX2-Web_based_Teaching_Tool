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
let currentRoster = [];
let activeFilter = 'all'; // 'all' | 'present' | 'late' | 'absent'
let searchQuery = '';
let dspClient = null;
let hostStreamInterval = null;
let checkpointCountdownTimer = null;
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

  socket.on('settings_updated', (settings) => {
    applySettingsToUI(settings);
  });

  socket.on('course_updated', (courseData) => {
    applyCourseHeader(courseData);
  });
}

function setupEventListeners() {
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
    const res = await fetch('/api/session/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        courseId,
        sampleCount: 1
      })
    });
    const data = await res.json();
    if (data.session) {
      currentSession = data.session;
      currentPin = data.session.pin;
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
      applyCourseHeader(currentSession);
      await loadCourseLessonsDropdown(courseId);
      await refreshSessionData();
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
          <option value="PRESENT" ${student.status === 'PRESENT' ? 'selected' : ''}>🟢 Present (נוכח)</option>
          <option value="LATE" ${student.status === 'LATE' ? 'selected' : ''}>🟡 Late (מאחר)</option>
          <option value="ABSENT" ${student.status === 'ABSENT' || student.status === 'MISMATCH' ? 'selected' : ''}>🔴 Absent (נעדר)</option>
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
 * Triggers an attendance checkpoint window (45s).
 * Automatically turns on microphone, streams live acoustic slices, and activates anchor.
 */
async function triggerCheckpoint() {
  if (!currentPin) return;

  const triggerBtn = document.getElementById('triggerCheckpointBtn');
  const stopBtn = document.getElementById('stopCheckpointBtn');

  if (triggerBtn) triggerBtn.style.display = 'none';
  if (stopBtn) {
    stopBtn.style.display = 'inline-flex';
    stopBtn.innerHTML = '🛑 Stop Checkpoint Now (45s)';
  }

  const statusBadge = document.getElementById('activeCheckpointBadge');
  if (statusBadge) {
    statusBadge.textContent = 'CHECKPOINT ACTIVE (45s)';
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
      alert('⚠️ שים לב: המיקרופון של המרצה חסום או אינו זמין בדפדפן!\nיש ללחוץ על סמל המנעול/הגדרות ליד כתובת האתר ולאשר גישה למיקרופון.');
    }
  } catch (err) {
    console.warn('Error starting mic:', err);
    if (micBadge) {
      micBadge.textContent = '❌ Mic Error';
      micBadge.className = 'badge-status badge-absent';
    }
  }

  dspClient.startAcousticAnchor(120);

  const nextCheckpointIndex = (currentSession.currentCheckpoint || 0) + 1;
  currentSession.currentCheckpoint = nextCheckpointIndex;

  socket.emit('trigger_checkpoint', {
    pin: currentPin,
    checkpointIndex: nextCheckpointIndex,
    durationSeconds: 45
  });

  if (hostStreamInterval) clearInterval(hostStreamInterval);
  hostStreamInterval = setInterval(() => {
    const slice = dspClient.getCurrentSlice();
    const sr = slice.sampleRate || (dspClient.audioCtx ? dspClient.audioCtx.sampleRate : 48000);
    socket.emit('host_audio_slice', {
      pin: currentPin,
      slice: {
        timestamp: Date.now(),
        spectrum: slice.spectrum,
        peaks: slice.peaks,
        sampleRate: sr,
        durationMs: 300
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
  }, 300);

  let remaining = 45;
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
    triggerBtn.innerHTML = '⏱️ Trigger Attendance Check (45s)';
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
      autoSchedulerRemainingSec = autoSchedulerIntervalSec + 45;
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
