/**
 * EduFlow Student Mobile PWA Controller
 * Features:
 * 1. One-time cryptographic token binding & localStorage persistence ("Remember Me")
 * 2. Rapid 1-click lecture join for returning students
 * 3. NTP server time synchronization for sub-second acoustic alignment
 * 4. Mid-checkpoint cancellation by lecturer handling
 * 5. Remote Zoom hybrid attendance verification
 * 6. 3-second raw Web Audio API capture with zero storage
 */

let socket = null;
let currentPin = null;
let studentInfo = null;
let savedIdentity = null; // { studentId, fullName, token }
let detectedFullName = null;
let autoDismissTimeout = null;
let dspClient = null;
let serverTimeOffset = 0;
let activeCheckpoint = null;
let activePortalCourseId = null;
let activePortalCourseData = null;
let portalCachedQuestions = [];
let portalAttendanceRecord = null;

const STORAGE_KEY = 'eduflow_student_profile';

document.addEventListener('DOMContentLoaded', () => {
  dspClient = new AudioDSPClient({ fftSize: 512 });
  checkPWAInstallationGate();
  loadSavedIdentity();
  initSocket();
  setupEventListeners();

  // Register Service Worker for PWA & background Push Notifications
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').then((reg) => {
      console.log('EduFlow Service Worker registered:', reg.scope);
    }).catch((err) => {
      console.warn('Service Worker registration failed:', err);
    });
  }

  // Pre-fill PIN if in query params (e.g. from QR code)
  const urlParams = new URLSearchParams(window.location.search);
  const pinFromUrl = urlParams.get('pin');
  if (pinFromUrl) {
    const pinInput = document.getElementById('inputPin');
    if (pinInput) pinInput.value = pinFromUrl;
  }

  // Demo presentation mode: Auto-login as Liam (20102) if no student identity is saved
  const isDemo = urlParams.get('demo') === '1' || (window.parent && window.parent !== window);
  if (isDemo && (!savedIdentity || !savedIdentity.studentId)) {
    loginStudentById('20102');
  }
});

/**
 * Loads recognized student profile and cryptographic token from localStorage.
 */
function loadSavedIdentity() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      savedIdentity = JSON.parse(raw);
      if (savedIdentity && savedIdentity.studentId) {
        studentInfo = savedIdentity;
        showStudentHub(savedIdentity);
        fetchStudentEnrolledCourses(savedIdentity.studentId);
        return;
      }
    }
  } catch (e) {
    console.warn('Could not read saved profile:', e);
  }
  showStudentLogin();
}

function showStudentLogin() {
  const loginScreen = document.getElementById('studentLoginScreen');
  const hubScreen = document.getElementById('studentHubScreen');
  const standbyScreen = document.getElementById('studentStandbyScreen');
  const checkpointScreen = document.getElementById('studentCheckpointScreen');
  const portalScreen = document.getElementById('studentCoursePortalScreen');

  if (loginScreen) loginScreen.style.display = 'block';
  if (hubScreen) hubScreen.style.display = 'none';
  if (standbyScreen) standbyScreen.style.display = 'none';
  if (checkpointScreen) checkpointScreen.style.display = 'none';
  if (portalScreen) portalScreen.style.display = 'none';
}

function showStudentHub(identity) {
  const loginScreen = document.getElementById('studentLoginScreen');
  const hubScreen = document.getElementById('studentHubScreen');
  const standbyScreen = document.getElementById('studentStandbyScreen');
  const checkpointScreen = document.getElementById('studentCheckpointScreen');
  const portalScreen = document.getElementById('studentCoursePortalScreen');

  if (loginScreen) loginScreen.style.display = 'none';
  if (hubScreen) hubScreen.style.display = 'block';
  if (standbyScreen) standbyScreen.style.display = 'none';
  if (checkpointScreen) checkpointScreen.style.display = 'none';
  if (portalScreen) portalScreen.style.display = 'none';

  const nameText = document.getElementById('hubStudentName');
  const idText = document.getElementById('hubStudentId');
  if (nameText) nameText.textContent = identity.fullName || `Student ${identity.studentId}`;
  if (idText) idText.textContent = identity.studentId;

  if (identity && identity.studentId) {
    fetchStudentEnrolledCourses(identity.studentId);
  }
}

function clearSavedIdentity() {
  localStorage.removeItem(STORAGE_KEY);
  if (socket && currentPin) {
    socket.emit('leave_session', { pin: currentPin, studentId: studentInfo ? studentInfo.studentId : '' });
  }
  savedIdentity = null;
  studentInfo = null;
  detectedFullName = null;
  currentPin = null;

  const loginInput = document.getElementById('loginStudentId');
  if (loginInput) loginInput.value = '';
  const autoBadge = document.getElementById('autoDetectedNameBadge');
  if (autoBadge) autoBadge.style.display = 'none';

  showStudentLogin();
}

let demoLecturerPin = null;

/**
 * Programmatically logs in as a recognized student by ID.
 * Updates input field, dispatches input events, fetches courses, and auto-joins if session is open.
 */
async function loginStudentById(studentId) {
  if (!studentId) return;

  const loginInput = document.getElementById('loginStudentId');
  if (loginInput) {
    loginInput.value = studentId;
    loginInput.dispatchEvent(new Event('input', { bubbles: true }));
    loginInput.dispatchEvent(new Event('change', { bubbles: true }));
  }

  await fetchStudentEnrolledCourses(studentId);

  const profile = {
    studentId,
    fullName: detectedFullName || `Student ${studentId}`,
    token: (savedIdentity && savedIdentity.token) || ''
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  savedIdentity = profile;
  studentInfo = profile;

  showStudentHub(profile);

  // If in demo mode or lecture PIN is active, auto-join lecture
  const targetPin = currentPin || demoLecturerPin;
  if (targetPin) {
    await joinLectureWithPin(targetPin);
  }
}

/**
 * Fetches all courses student is enrolled in, auto-detects their name, and marks which course has an active live session.
 */
async function fetchStudentEnrolledCourses(studentId) {
  if (!studentId) return;
  try {
    const res = await fetch(`/api/student/${encodeURIComponent(studentId)}/courses`);
    if (!res.ok) return;
    const data = await res.json();

    if (data.fullName) {
      detectedFullName = data.fullName;
      const autoBadge = document.getElementById('autoDetectedNameBadge');
      const autoText = document.getElementById('autoDetectedNameText');
      if (autoBadge && autoText) {
        autoText.textContent = data.fullName;
        autoBadge.style.display = 'block';
      }
      if (studentInfo) {
        studentInfo.fullName = data.fullName;
        const nameText = document.getElementById('hubStudentName');
        if (nameText) nameText.textContent = data.fullName;
      }
    }

    renderStudentCourses(data.courses || []);
  } catch (err) {
    console.warn('Could not fetch student enrolled courses:', err);
  }
}

function renderStudentCourses(courses) {
  const list = document.getElementById('studentCoursesList');
  if (!list) return;

  if (!courses || courses.length === 0) {
    list.innerHTML = `
      <div class="text-subtle" style="font-size: 0.8rem; padding: 1rem; text-align: center; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 8px;">
        No enrolled courses found for this student ID.
      </div>
    `;
    return;
  }

  list.innerHTML = '';

  courses.forEach(course => {
    const card = document.createElement('div');
    card.style.cssText = `
      background: ${course.isLiveNow ? 'var(--accent-emerald-light)' : 'var(--bg-secondary)'};
      border: 1px solid ${course.isLiveNow ? 'var(--accent-emerald)' : 'var(--border-color)'};
      border-radius: 10px;
      padding: 0.75rem 0.85rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.6rem;
      box-shadow: ${course.isLiveNow ? '0 2px 10px rgba(21, 128, 61, 0.12)' : 'none'};
      transition: all 0.2s ease;
      cursor: pointer;
      box-sizing: border-box;
      max-width: 100%;
    `;

    // Clicking anywhere on the course card opens the 24/7 Course Portal
    card.addEventListener('click', () => {
      openStudentCoursePortal(course.courseId, course);
    });

    const left = document.createElement('div');
    left.style.cssText = 'flex: 1; min-width: 0; overflow: hidden;';

    const titleRow = document.createElement('div');
    titleRow.style.fontSize = '0.85rem';
    titleRow.style.fontWeight = '700';
    titleRow.style.display = 'flex';
    titleRow.style.alignItems = 'center';
    titleRow.style.gap = '0.4rem';

    if (course.isLiveNow) {
      titleRow.innerHTML = `
        <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background:var(--accent-emerald); box-shadow:0 0 8px var(--accent-emerald); flex-shrink: 0;"></span>
        <span style="color:var(--accent-emerald); font-weight:800; flex-shrink: 0;">${course.courseId}</span>
        <span style="color: var(--text-main); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${course.courseName}</span>
      `;
    } else {
      titleRow.innerHTML = `
        <span style="color:var(--text-muted); font-weight:700; flex-shrink: 0;">${course.courseId}</span>
        <span class="text-subtle" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${course.courseName}</span>
      `;
    }

    const subRow = document.createElement('div');
    subRow.className = 'text-subtle';
    subRow.style.fontSize = '0.72rem';
    subRow.style.marginTop = '0.2rem';
    subRow.style.overflow = 'hidden';
    subRow.style.textOverflow = 'ellipsis';
    subRow.style.whiteSpace = 'nowrap';

    if (course.isLiveNow) {
      const lessonTitle = course.currentLesson ? `Lesson ${course.currentLesson.lessonNumber}: ${course.currentLesson.title || ''}` : 'Live';
      subRow.textContent = `📍 ${course.room} • ${course.lecturerName} • ${lessonTitle}`;
    } else {
      subRow.textContent = `🕒 ${course.schedule} • Room ${course.room} • ${course.lecturerName}`;
    }

    left.appendChild(titleRow);
    left.appendChild(subRow);
    card.appendChild(left);

    const right = document.createElement('div');
    right.style.cssText = 'display: flex; align-items: center; gap: 0.35rem; flex-shrink: 0;';

    if (course.isLiveNow && course.activePin) {
      const joinBtn = document.createElement('button');
      joinBtn.type = 'button';
      joinBtn.className = 'btn btn-primary';
      joinBtn.style.padding = '0.35rem 0.55rem';
      joinBtn.style.fontSize = '0.74rem';
      joinBtn.style.fontWeight = '700';
      joinBtn.style.whiteSpace = 'nowrap';
      joinBtn.innerHTML = `⚡ Join (${course.activePin})`;
      joinBtn.title = 'Join live attendance check';
      joinBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        joinLectureWithPin(course.activePin);
      });
      right.appendChild(joinBtn);
    }

    const portalBtn = document.createElement('button');
    portalBtn.type = 'button';
    portalBtn.className = course.isLiveNow ? 'btn btn-outline' : 'btn btn-primary';
    portalBtn.style.padding = '0.35rem 0.55rem';
    portalBtn.style.fontSize = '0.74rem';
    portalBtn.style.fontWeight = '700';
    portalBtn.style.whiteSpace = 'nowrap';
    portalBtn.innerHTML = course.isLiveNow ? '📚 Portal ➔' : '📚 Forum & Attendance ➔';
    portalBtn.title = 'Open course forum and personal attendance history';
    portalBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openStudentCoursePortal(course.courseId, course);
    });
    right.appendChild(portalBtn);

    card.appendChild(right);
    list.appendChild(card);
  });
}

function checkPWAInstallationGate() {
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  const isStandalone = window.navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;

  const gateModal = document.getElementById('iosInstallGateModal');
  if (isIOS && !isStandalone && gateModal) {
    gateModal.style.display = 'flex';
  }
}

function initSocket() {
  socket = io();

  socket.on('connect', async () => {
    try {
      const start = Date.now();
      const res = await fetch('/api/time');
      const data = await res.json();
      const roundTrip = Date.now() - start;
      const serverCurrentTime = data.serverTime + (roundTrip / 2);
      serverTimeOffset = serverCurrentTime - Date.now();
    } catch (e) {
      serverTimeOffset = 0;
    }

    if (currentPin && socket && socket.connected) {
      socket.emit('join_session', {
        pin: currentPin,
        role: 'student',
        studentId: studentInfo ? studentInfo.studentId : null
      });
    }

    if (activePortalCourseId && socket && socket.connected) {
      socket.emit('join_course_forum', {
        courseId: activePortalCourseId,
        studentId: studentInfo ? studentInfo.studentId : (savedIdentity ? savedIdentity.studentId : null)
      });
    }

    if (typeof updateOfflineBanner === 'function') updateOfflineBanner();
    if (typeof syncOfflineForumQueue === 'function') syncOfflineForumQueue();
  });

  socket.on('disconnect', () => {
    if (typeof updateOfflineBanner === 'function') updateOfflineBanner();
  });

  socket.on('checkpoint_active', (checkpointData) => {
    onCheckpointTriggered(checkpointData);
  });

  socket.on('checkpoint_closed', ({ stoppedByLecturer }) => {
    onCheckpointClosed(stoppedByLecturer);
  });

  socket.on('settings_updated', (settings) => {
    if (settings.allowHybrid !== undefined) {
      updateHybridVisibility(settings.allowHybrid);
    }
  });

  socket.on('course_updated', (courseData) => {
    if (courseData) {
      if (courseData.courseName) {
        const nameEl = document.getElementById('standbyCourseName');
        if (nameEl) nameEl.textContent = courseData.courseName;
      }
      const detailsEl = document.getElementById('standbyLessonDetails');
      if (detailsEl) {
        detailsEl.textContent = `Lesson ${courseData.lessonNumber || ''}: ${courseData.lessonTitle || ''} • Room ${courseData.room || ''} • ${courseData.lecturerName || ''}`;
      }
      if (studentInfo && studentInfo.studentId) {
        fetchStudentEnrolledCourses(studentInfo.studentId);
      }
      if (typeof loadStudentAssignments === 'function') {
        loadStudentAssignments();
      }
    }
  });

  socket.on('assignments_updated', () => {
    if (typeof loadStudentAssignments === 'function') {
      loadStudentAssignments();
    }
  });

  socket.on('qa_updated', (questions) => {
    renderStudentQA(questions);
    if (activePortalCourseId && Array.isArray(questions)) {
      portalCachedQuestions = questions;
      renderPortalQA(questions);
    }
  });

  socket.on('course_qa_updated', (questions) => {
    if (activePortalCourseId && Array.isArray(questions)) {
      portalCachedQuestions = questions;
      renderPortalQA(questions);
    }
  });

  socket.on('poll_started', (poll) => {
    onStudentPollStarted(poll);
  });

  socket.on('poll_updated', (poll) => {
    onStudentPollUpdated(poll);
  });

  socket.on('poll_closed', (poll) => {
    onStudentPollClosed(poll);
  });
}

function setupEventListeners() {
  setupStudentQAListeners();
  setupStudentPollListeners();
  setupStudentPaceListeners();
  setupStudentCoursePortalListeners();
  setupStudentAssignmentReviewListeners();
  // Step 1: Student Login Form
  const loginForm = document.getElementById('studentLoginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const studentIdInput = document.getElementById('loginStudentId');
      const studentId = studentIdInput ? studentIdInput.value.trim() : '';
      if (!studentId) {
        alert('Please enter your Student ID.');
        return;
      }
      await loginStudentById(studentId);
    });
  }

  // Demo Quick Select Chips (Login Screen & Hub Screen)
  const demoChips = document.querySelectorAll('.demo-chip');
  demoChips.forEach(chip => {
    chip.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = chip.getAttribute('data-id');
      if (id) {
        await loginStudentById(id);
      }
    });
  });

  // Switch Student Button
  const switchBtn = document.getElementById('switchStudentBtn');
  if (switchBtn) {
    switchBtn.addEventListener('click', clearSavedIdentity);
  }

  // Real-time lookup as student types ID
  const loginIdInput = document.getElementById('loginStudentId');
  if (loginIdInput) {
    let debounceTimer = null;
    const triggerLookup = () => {
      const val = loginIdInput.value.trim();
      if (val.length >= 3) {
        fetchStudentEnrolledCourses(val);
      }
    };
    loginIdInput.addEventListener('input', () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(triggerLookup, 300);
    });
    loginIdInput.addEventListener('blur', triggerLookup);
  }

  // Step 2: PIN Join Form
  const pinForm = document.getElementById('pinJoinForm');
  if (pinForm) {
    pinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const pinInput = document.getElementById('inputPin');
      const pin = pinInput ? pinInput.value.trim() : '';

      // Prompt for notifications on user click gesture if not already decided
      if ('Notification' in window && Notification.permission === 'default') {
        try {
          Notification.requestPermission().then(() => updateNotificationBannerState());
        } catch (err) { }
      }

      joinLectureWithPin(pin);
    });
  }

  // Push Notifications Enable Button
  const enableNotifBtn = document.getElementById('enablePushNotificationsBtn');
  if (enableNotifBtn) {
    enableNotifBtn.addEventListener('click', async () => {
      if ('Notification' in window) {
        try {
          const res = await Notification.requestPermission();
          updateNotificationBannerState();
          if (res === 'granted') {
            playCheckpointChime();
          }
        } catch (err) {
          console.warn('Could not request notification permission:', err);
        }
      }
    });
  }

  // Standby Screen: Pre-check Microphone Permission
  const testMicBtn = document.getElementById('testMicPermissionBtn');
  const micStatusTitle = document.getElementById('micStatusTitle');
  const micStatusText = document.getElementById('micStatusText');
  const micStatusBanner = document.getElementById('micStatusBanner');

  if (testMicBtn) {
    testMicBtn.addEventListener('click', async () => {
      testMicBtn.disabled = true;
      testMicBtn.textContent = 'Testing...';
      try {
        await dspClient.requestRawMicrophone();
        dspClient.terminateTracks();
        if (micStatusTitle) micStatusTitle.textContent = '🎙️ Microphone Ready ✓';
        if (micStatusText) micStatusText.textContent = 'Microphone verified! Ready for 3-second attendance check.';
        if (micStatusBanner) micStatusBanner.style.borderColor = 'var(--accent-emerald)';
        testMicBtn.textContent = '✓ Verified';
        testMicBtn.style.color = 'var(--accent-emerald)';
        testMicBtn.style.borderColor = 'var(--accent-emerald)';
      } catch (e) {
        console.warn('Mic pre-check failed:', e);
        if (micStatusTitle) micStatusTitle.textContent = '🎙️ Permission Needed ⚠️';
        if (micStatusText) micStatusText.textContent = 'Tap lock icon (🔒) or open in Chrome to allow microphone.';
        if (micStatusBanner) micStatusBanner.style.borderColor = 'var(--accent-red)';
        testMicBtn.disabled = false;
        testMicBtn.textContent = 'Allow Mic';
        testMicBtn.style.color = 'var(--accent-red)';
        testMicBtn.style.borderColor = 'var(--accent-red)';
      }
    });
  }

  // Step 3: Leave Session Button (Requirement 3)
  const leaveBtn = document.getElementById('leaveSessionBtn');
  if (leaveBtn) {
    leaveBtn.addEventListener('click', handleLeaveSession);
  }

  // Sampling verification trigger
  const verifyBtn = document.getElementById('startSamplingBtn');
  if (verifyBtn) {
    verifyBtn.addEventListener('click', startAcousticVerification);
  }

  const gateBypassBtn = document.getElementById('gateBypassBtn');
  if (gateBypassBtn) {
    gateBypassBtn.addEventListener('click', () => {
      document.getElementById('iosInstallGateModal').style.display = 'none';
    });
  }

  const zoomBtn = document.getElementById('verifyZoomBtn');
  if (zoomBtn) {
    zoomBtn.addEventListener('click', handleRemoteZoomVerify);
  }

  const retryBtn = document.getElementById('retrySamplingBtn');
  if (retryBtn) {
    retryBtn.addEventListener('click', () => {
      if (autoDismissTimeout) clearTimeout(autoDismissTimeout);
      document.getElementById('checkpointResultView').style.display = 'none';
      if (!activeCheckpoint) {
        activeCheckpoint = { checkpointIndex: 1, serverTime: Date.now() };
      }
      startAcousticVerification();
    });
  }

  const debugSampleBtn = document.getElementById('debugInstantSampleBtn');
  if (debugSampleBtn) {
    debugSampleBtn.addEventListener('click', () => {
      document.getElementById('studentStandbyScreen').style.display = 'none';
      document.getElementById('studentCheckpointScreen').style.display = 'block';
      if (!activeCheckpoint) {
        activeCheckpoint = { checkpointIndex: 1, serverTime: Date.now() };
      }
      startAcousticVerification();
    });
  }

  const dismissBtn = document.getElementById('dismissResultBtn');
  if (dismissBtn) {
    dismissBtn.addEventListener('click', () => {
      if (autoDismissTimeout) clearTimeout(autoDismissTimeout);
      returnToStandby();
    });
  }

  // Listen to parent frame in demo mode (Point 2: split-screen sync)
  window.addEventListener('message', async (event) => {
    if (!event.data) return;

    if (event.data.type === 'EDUFLOW_LECTURER_SESSION') {
      demoLecturerPin = event.data.pin;

      const pinInput = document.getElementById('inputPin');
      if (pinInput && !pinInput.value) {
        pinInput.value = event.data.pin;
      }

      if (studentInfo && studentInfo.studentId) {
        await fetchStudentEnrolledCourses(studentInfo.studentId);
      }

      // Auto-join lecture if in demo split view
      const urlParams = new URLSearchParams(window.location.search);
      const isDemo = urlParams.get('demo') === '1' || (window.parent && window.parent !== window);
      if (isDemo && event.data.pin) {
        if (!currentPin || currentPin !== event.data.pin) {
          await joinLectureWithPin(event.data.pin);
        }
      }

      if (currentPin && currentPin === event.data.pin) {
        const nameEl = document.getElementById('standbyCourseName');
        if (nameEl && event.data.courseName) nameEl.textContent = event.data.courseName;
        const detailsEl = document.getElementById('standbyLessonDetails');
        if (detailsEl) {
          detailsEl.textContent = `Lesson ${event.data.lessonNumber || ''}: ${event.data.lessonTitle || ''} • Room ${event.data.room || ''} • ${event.data.lecturerName || ''}`;
        }
      }
    } else if (event.data.type === 'EDUFLOW_DEMO_SWITCH_STUDENT') {
      if (event.data.studentId) {
        await loginStudentById(event.data.studentId);
      }
    }
  });
}

/**
 * Connects to a lecture using a specific 4-digit PIN.
 */
async function joinLectureWithPin(pin) {
  const pinError = document.getElementById('pinErrorMessage');
  const pinInput = document.getElementById('inputPin');
  if (pinError) pinError.style.display = 'none';
  if (pinInput) pinInput.style.borderColor = '';

  if (!pin || pin.toString().length < 4) {
    if (pinError) {
      pinError.textContent = '❌ Please enter a valid 4-digit PIN code.';
      pinError.style.display = 'block';
    }
    if (pinInput) {
      pinInput.style.borderColor = 'var(--accent-red)';
      pinInput.focus();
    }
    return;
  }

  const currentStudentId = studentInfo ? studentInfo.studentId : (savedIdentity ? savedIdentity.studentId : '');
  const currentFullName = studentInfo ? studentInfo.fullName : (savedIdentity ? savedIdentity.fullName : '');
  const existingToken = (studentInfo && studentInfo.token) || (savedIdentity && savedIdentity.token) || '';

  if (!currentStudentId) {
    showStudentLogin();
    return;
  }

  try {
    const res = await fetch('/api/session/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pin: pin.toString(),
        studentId: currentStudentId,
        fullName: currentFullName || `Student ${currentStudentId}`,
        token: existingToken,
        deviceFingerprint: `device-${navigator.userAgent.slice(0, 24)}`
      })
    });

    const data = await res.json();
    if (!res.ok || !data.success) {
      if (pinError) {
        pinError.textContent = `❌ ${data.error === 'Invalid PIN' ? 'Invalid or inactive lecture PIN. Please verify the code on the screen and try again.' : (data.error || 'Could not join session.')}`;
        pinError.style.display = 'block';
      }
      if (pinInput) {
        pinInput.style.borderColor = 'var(--accent-red)';
        pinInput.focus();
      }
      return;
    }

    // Successfully connected!
    currentPin = pin.toString();
    studentInfo = data.student;

    const profileToSave = {
      studentId: studentInfo.studentId,
      fullName: studentInfo.fullName,
      token: data.token
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(profileToSave));
    savedIdentity = profileToSave;

    socket.emit('join_session', { pin: currentPin, role: 'student', studentId: currentStudentId });

    // Check if an active poll is currently open in this session
    fetch(`/api/session/${currentPin}/poll?studentId=${currentStudentId}`)
      .then(r => r.json())
      .then(d => {
        if (d.poll && d.poll.isActive) {
          onStudentPollStarted(d.poll);
        }
      }).catch(() => {});

    // Switch to Standby Screen
    document.getElementById('studentHubScreen').style.display = 'none';
    document.getElementById('studentLoginScreen').style.display = 'none';
    const portalScreen = document.getElementById('studentCoursePortalScreen');
    if (portalScreen) portalScreen.style.display = 'none';
    document.getElementById('studentStandbyScreen').style.display = 'block';
    updateNotificationBannerState();

    document.getElementById('standbyStudentName').textContent = studentInfo.fullName;
    document.getElementById('standbyPinDisplay').textContent = currentPin;

    if (data.courseName) {
      document.getElementById('standbyCourseName').textContent = data.courseName;
    }
    if (data.lessonNumber || data.room || data.lessonTitle) {
      const detailsEl = document.getElementById('standbyLessonDetails');
      if (detailsEl) {
        detailsEl.textContent = `Lesson ${data.lessonNumber || 1}: ${data.lessonTitle || ''} • Room ${data.room || 'TBD'}`;
      }
    }

    // Check hybrid permissions
    try {
      const sessionRes = await fetch(`/api/session/${currentPin}`);
      const sessionData = await sessionRes.json();
      updateHybridVisibility(sessionData.allowHybrid);
      if (sessionData.courseName) {
        document.getElementById('standbyCourseName').textContent = sessionData.courseName;
      }
      if (sessionData.lessonNumber || sessionData.room) {
        const detailsEl = document.getElementById('standbyLessonDetails');
        if (detailsEl) {
          detailsEl.textContent = `Lesson ${sessionData.lessonNumber}: ${sessionData.lessonTitle || ''} • Room ${sessionData.room} • ${sessionData.lecturerName || ''}`;
        }
      }
    } catch (err) {}
  } catch (err) {
    console.error('Join error:', err);
    if (pinError) {
      pinError.textContent = '❌ Connection error. Please verify the server is running.';
      pinError.style.display = 'block';
    }
  }
}

/**
 * Leaves current session and returns student to Home / Hub Screen (Requirement 3).
 */
function handleLeaveSession() {
  if (socket && currentPin) {
    socket.emit('leave_session', {
      pin: currentPin,
      studentId: studentInfo ? studentInfo.studentId : ''
    });
  }

  currentPin = null;

  const standbyScreen = document.getElementById('studentStandbyScreen');
  const hubScreen = document.getElementById('studentHubScreen');
  const pinInput = document.getElementById('inputPin');
  const pinError = document.getElementById('pinErrorMessage');

  if (standbyScreen) standbyScreen.style.display = 'none';
  if (hubScreen) hubScreen.style.display = 'block';
  if (pinInput) {
    pinInput.value = '';
    pinInput.style.borderColor = '';
  }
  if (pinError) pinError.style.display = 'none';

  if (studentInfo && studentInfo.studentId) {
    fetchStudentEnrolledCourses(studentInfo.studentId);
  }
}

function updateHybridVisibility(isAllowed) {
  const zoomSection = document.getElementById('remoteZoomSection');
  if (zoomSection) {
    zoomSection.style.display = isAllowed ? 'block' : 'none';
  }
}

async function handleRemoteZoomVerify() {
  const passcodeInput = document.getElementById('studentZoomPasscode');
  const statusBox = document.getElementById('zoomVerificationStatus');
  if (!passcodeInput || !statusBox || !currentPin || !studentInfo) return;

  const zoomPasscode = passcodeInput.value.trim();
  if (!zoomPasscode) {
    statusBox.style.display = 'block';
    statusBox.innerHTML = '<span class="text-red">Please enter the Zoom passcode.</span>';
    return;
  }

  statusBox.style.display = 'block';
  statusBox.innerHTML = '<span class="text-cyan">Verifying remote attendance...</span>';

  try {
    const res = await fetch('/api/attendance/remote-verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pin: currentPin,
        studentId: studentInfo.studentId,
        zoomPasscode
      })
    });

    const data = await res.json();
    if (data.success) {
      statusBox.innerHTML = '<span class="text-emerald font-bold">✅ Verified Remote Attendance via Zoom!</span>';
      passcodeInput.disabled = true;
      document.getElementById('verifyZoomBtn').disabled = true;
    } else {
      statusBox.innerHTML = `<span class="text-red">❌ ${data.error || 'Verification failed'}</span>`;
    }
  } catch (err) {
    statusBox.innerHTML = '<span class="text-red">Connection error during verification.</span>';
  }
}

let checkpointPromptCountdownTimer = null;

function onCheckpointTriggered(checkpointData) {
  activeCheckpoint = checkpointData;

  const ttl = checkpointData.ttlSeconds || 25;
  // Stale Push Protection: If elapsed > ttl + 5s, drop it
  const elapsedSec = (Date.now() + serverTimeOffset - checkpointData.serverTime) / 1000;
  if (elapsedSec > ttl + 5) {
    console.warn('Dropped stale checkpoint notification', { elapsedSec, ttl });
    return;
  }

  // 1. Play Audible Alert Chime
  playCheckpointChime();

  // 2. Trigger Haptic Vibration
  if (navigator.vibrate) {
    try { navigator.vibrate([300, 150, 300, 150, 500]); } catch (e) {}
  }

  // 3. Dispatch System Notification (Lock Screen / Notification Bar)
  dispatchSystemNotification(checkpointData);

  // 4. Switch UI to active checkpoint modal (hide all other views)
  const loginScreen = document.getElementById('studentLoginScreen');
  if (loginScreen) loginScreen.style.display = 'none';
  const hubScreen = document.getElementById('studentHubScreen');
  if (hubScreen) hubScreen.style.display = 'none';
  const standbyScreen = document.getElementById('studentStandbyScreen');
  if (standbyScreen) standbyScreen.style.display = 'none';
  const portalScreen = document.getElementById('studentCoursePortalScreen');
  if (portalScreen) portalScreen.style.display = 'none';

  document.getElementById('studentCheckpointScreen').style.display = 'block';
  document.getElementById('checkpointPromptView').style.display = 'block';
  document.getElementById('checkpointSamplingView').style.display = 'none';
  document.getElementById('checkpointResultView').style.display = 'none';

  document.getElementById('checkpointNumberTitle').textContent = `Attendance Check #${checkpointData.checkpointIndex}`;

  // 5. Start Live 25s Countdown on Student Screen
  let remainingPromptSec = Math.max(1, Math.round(ttl - Math.max(0, elapsedSec)));
  const promptCountdownEl = document.getElementById('checkpointPromptCountdown');
  if (promptCountdownEl) promptCountdownEl.textContent = remainingPromptSec;

  if (checkpointPromptCountdownTimer) clearInterval(checkpointPromptCountdownTimer);
  checkpointPromptCountdownTimer = setInterval(() => {
    remainingPromptSec--;
    if (promptCountdownEl) promptCountdownEl.textContent = Math.max(0, remainingPromptSec);
    if (remainingPromptSec <= 0) {
      clearInterval(checkpointPromptCountdownTimer);
      checkpointPromptCountdownTimer = null;
    }
  }, 1000);
}

/**
 * Dispatches a native browser/OS push notification banner
 */
function dispatchSystemNotification(checkpointData) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  const title = `EduFlow: Active Attendance Check! ⚡`;
  const options = {
    body: `Lecturer started attendance check (#${checkpointData.checkpointIndex}) - Tap to verify presence (25s)!`,
    icon: '/docs/assets/eduflow_ui_mockup.jpg',
    badge: '/docs/assets/eduflow_ui_mockup.jpg',
    vibrate: [300, 150, 300, 150, 500],
    tag: 'eduflow-checkpoint',
    renotify: true,
    requireInteraction: true,
    data: { url: `/student.html?pin=${currentPin || ''}` }
  };

  try {
    if (navigator.serviceWorker && navigator.serviceWorker.ready) {
      navigator.serviceWorker.ready.then(reg => {
        reg.showNotification(title, options);
      }).catch(() => {
        try { new Notification(title, options); } catch (e) { }
      });
    } else {
      new Notification(title, options);
    }
  } catch (err) {
    console.warn('Could not dispatch system notification:', err);
  }
}

/**
 * Plays a pleasant ascending 3-note audio chime using Web Audio API
 */
function playCheckpointChime() {
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    const ctx = (dspClient && dspClient.audioCtx) ? dspClient.audioCtx : new AudioContext();
    if (ctx.state === 'suspended') {
      ctx.resume();
    }
    const now = ctx.currentTime;
    
    // Play a friendly 3-note chord: C5 (523Hz) -> E5 (659Hz) -> G5 (784Hz)
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + (idx * 0.12));
      gain.gain.setValueAtTime(0, now + (idx * 0.12));
      gain.gain.linearRampToValueAtTime(0.35, now + (idx * 0.12) + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + (idx * 0.12) + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + (idx * 0.12));
      osc.stop(now + (idx * 0.12) + 0.36);
    });
  } catch (e) {
    console.warn('Could not play audio chime:', e);
  }
}

/**
 * Updates UI state for the Push Notification banner on the Standby screen
 */
function updateNotificationBannerState() {
  const banner = document.getElementById('pushNotificationBanner');
  const btn = document.getElementById('enablePushNotificationsBtn');
  const statusText = document.getElementById('pushNotificationStatusText');
  const title = document.getElementById('pushNotificationTitle');
  if (!banner) return;

  if (!('Notification' in window)) {
    banner.style.display = 'none';
    return;
  }

  if (Notification.permission === 'granted') {
    banner.style.borderColor = 'rgba(21, 128, 61, 0.4)';
    banner.style.background = 'var(--accent-emerald-light)';
    if (title) title.innerHTML = '🔔 Push Notifications Active ✓';
    if (statusText) statusText.textContent = 'Device will vibrate in pocket when lecturer checks attendance';
    if (btn) {
      btn.textContent = 'Active ✓';
      btn.className = 'btn btn-outline';
      btn.style.borderColor = 'var(--accent-emerald)';
      btn.style.color = 'var(--accent-emerald)';
      btn.disabled = true;
    }
  } else if (Notification.permission === 'denied') {
    banner.style.borderColor = 'rgba(220, 38, 38, 0.4)';
    banner.style.background = 'rgba(220, 38, 38, 0.08)';
    if (title) title.innerHTML = '🔕 Notifications Blocked in Browser';
    if (statusText) statusText.textContent = 'Allow notifications in browser settings to receive pocket alerts';
    if (btn) {
      btn.textContent = 'Blocked 🔒';
      btn.disabled = true;
    }
  } else {
    banner.style.borderColor = 'var(--accent-cyan)';
    banner.style.background = 'var(--bg-secondary)';
    if (title) title.innerHTML = '🔔 Enable Push Notifications (Recommended)';
    if (statusText) statusText.textContent = 'Get vibration and sound alert on lock screen when lecturer checks attendance';
    if (btn) {
      btn.textContent = 'Enable Now';
      btn.className = 'btn btn-cyan';
      btn.disabled = false;
    }
  }
}

function onCheckpointClosed(stoppedByLecturer) {
  if (checkpointPromptCountdownTimer) {
    clearInterval(checkpointPromptCountdownTimer);
    checkpointPromptCountdownTimer = null;
  }
  const activePrompt = document.getElementById('checkpointPromptView');
  const activeSampling = document.getElementById('checkpointSamplingView');

  // If student is actively sampling in-flight, DO NOT disrupt them!
  // Let the verification sample complete and show the result card.
  if (activeSampling && activeSampling.style.display !== 'none') {
    console.log('Checkpoint window reached 25s, but sampling is actively in-flight; letting it complete.');
    return;
  }

  // Only return to standby if the user never initiated sampling
  if (activePrompt && activePrompt.style.display !== 'none') {
    returnToStandby();
  }
}

async function startAcousticVerification() {
  if (!activeCheckpoint) return;

  if (checkpointPromptCountdownTimer) {
    clearInterval(checkpointPromptCountdownTimer);
    checkpointPromptCountdownTimer = null;
  }

  // Switch to 3-second animated countdown
  document.getElementById('checkpointPromptView').style.display = 'none';
  document.getElementById('checkpointSamplingView').style.display = 'block';

  const countdownText = document.getElementById('samplingCountdown');
  countdownText.textContent = '3';

  // Check demo simulation toggle (Simulate Hallway)
  const isSimulatedHallway = document.getElementById('simulateHallwayToggle') ? 
    document.getElementById('simulateHallwayToggle').checked : false;

  try {
    const isBeaconOnly = activeCheckpoint.verificationMode === 'beacon_only';
    let sampleResult = {
      timestampStart: Date.now(),
      timestampStop: Date.now(),
      speechEnvelope: [],
      dominantPeaks: [],
      normalizedSpectrum: [],
      sampleRate: dspClient.audioCtx ? dspClient.audioCtx.sampleRate : 44100
    };

    if (isBeaconOnly) {
      // Ensure mic permission is acquired up front, then skip 3s speech capture
      if (!dspClient.isMicActive) {
        await dspClient.requestRawMicrophone();
      }
    } else {
      // Stage 1: 3-second Speech Envelope & Baseline capture (60 frames @ 50ms)
      sampleResult = await dspClient.captureSpeechEnvelope(3000, (remainingSec) => {
        countdownText.textContent = remainingSec > 0 ? remainingSec.toString() : '1';
      });
    }

    countdownText.textContent = '...';

    const currentStudentId = (studentInfo && studentInfo.studentId) || (savedIdentity && savedIdentity.studentId) || '20102';

    // Send Stage 1 payload to server
    const payload = {
      pin: currentPin,
      studentId: currentStudentId,
      checkpointIndex: activeCheckpoint.checkpointIndex,
      timestampStart: sampleResult.timestampStart,
      timestampStop: sampleResult.timestampStop,
      serverTimeOffset,
      speechEnvelope: sampleResult.speechEnvelope,
      dominantPeaks: sampleResult.dominantPeaks,
      normalizedSpectrum: sampleResult.normalizedSpectrum,
      sampleRate: sampleResult.sampleRate || (dspClient.audioCtx ? dspClient.audioCtx.sampleRate : 44100),
      stage: 1,
      isSimulatedHallway
    };

    const res = await fetch('/api/attendance/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const verifyResult = await res.json();

    // If Stage 1 is verified: close mic tracks immediately and show success!
    if (verifyResult.isVerified) {
      dspClient.terminateTracks();
      showVerificationResult(verifyResult);
      return;
    }

    // If Stage 1 is inconclusive (quiet room), standby for the single Stage 2 Beacon at 20.0s
    if (verifyResult.status === 'AWAIT_STAGE_2') {
      const promptEl = document.getElementById('samplingPromptText');

      // Use server-side delta (expiresAt - serverTime) to eliminate client/server clock skew.
      // Single beacon plays at 20.0s (5000ms before the 25s expiresAt).
      const serverNow = verifyResult.serverTime || (Date.now() + serverTimeOffset);
      const expiresAtMs = verifyResult.expiresAt || activeCheckpoint.expiresAt || (serverNow + 10000);
      const remainingMs = Math.max(0, expiresAtMs - serverNow);
      const msUntilBeacon = Math.max(0, remainingMs - 5000);
      // Start listening 900ms before the 20.0s chime to capture a 2500ms window (19.1s - 21.6s)
      const waitMs = Math.max(0, msUntilBeacon - 900);

      if (waitMs > 0) {
        if (promptEl) {
          promptEl.textContent = 'Waiting for classroom beacon ping (sec 20)...';
        }
        const waitStart = Date.now();
        await new Promise((resolve) => {
          const updateWaitUI = () => {
            const leftMs = Math.max(0, waitMs - (Date.now() - waitStart));
            countdownText.textContent = `${Math.ceil(leftMs / 1000)}s`;
            if (leftMs <= 0) {
              clearInterval(waitTicker);
              resolve();
            }
          };
          const waitTicker = setInterval(updateWaitUI, 250);
          updateWaitUI();
        });
      }

      if (promptEl) {
        promptEl.textContent = 'Listening for beacon chime...';
      }
      countdownText.textContent = '🎙️';

      // Capture 2500ms FFT slice (fftSize = 4096) and select cleanest tonal frame
      const stage2Sample = await dspClient.captureFftDbSlice(2500, 4096);
      dspClient.terminateTracks(); // Terminate mic tracks permanently!

      const res2 = await fetch('/api/attendance/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          stage: 2,
          fftDbArray: stage2Sample.fftDbArray,
          fftSize: 4096,
          sampleRate: stage2Sample.sampleRate
        })
      });

      const finalResult = await res2.json();
      showVerificationResult(finalResult);
      return;
    }

    // Default: failed or rejected (hallway / closed)
    dspClient.terminateTracks();
    showVerificationResult(verifyResult);

  } catch (err) {
    console.error('Verification error:', err);
    dspClient.terminateTracks();
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError' || err.message === 'MICROPHONE_PERMISSION_DENIED' || err.message === 'MICROPHONE_NOT_SUPPORTED') {
      showMicPermissionRequiredUI(err);
    } else {
      alert('Microphone error during acoustic capture: ' + (err.message || 'Please retry.'));
      returnToStandby();
    }
  }
}

function showMicPermissionRequiredUI(err) {
  document.getElementById('checkpointSamplingView').style.display = 'none';
  document.getElementById('checkpointResultView').style.display = 'block';

  const card = document.getElementById('resultCardContent');
  const retryContainer = document.getElementById('retryActionContainer');
  const retryBtn = document.getElementById('retrySamplingBtn');

  // Check if opened inside social media in-app browser
  const ua = navigator.userAgent || '';
  const isSocialInApp = /FBAN|FBAV|Instagram|WhatsApp|Line|Snapchat/i.test(ua);

  card.className = 'result-card danger';
  card.innerHTML = `
    <div style="font-size: 3rem; margin-bottom: 0.5rem;">🎙️❌</div>
    <h2 class="text-red" style="font-size: 1.4rem; margin-bottom: 0.3rem;">Microphone Permission Blocked</h2>
    <p style="font-size: 0.95rem; font-weight: 700; color: var(--text-main); margin-bottom: 0.8rem;">
      Microphone access is required to verify classroom acoustics
    </p>

    <div style="background: var(--bg-secondary); border: 1.5px dashed var(--accent-red); border-radius: 10px; padding: 0.9rem; text-align: left; font-size: 0.82rem; line-height: 1.5; color: var(--text-muted); margin-bottom: 1rem;">
      ${isSocialInApp ? `
        <div style="background: rgba(239, 68, 68, 0.12); border-left: 3px solid var(--accent-red); padding: 0.45rem 0.6rem; border-radius: 4px; margin-bottom: 0.6rem; color: var(--text-main); font-weight: 600;">
          ⚠️ <strong>In-App Browser Detected:</strong> You opened this link inside an app (WhatsApp / Social). In-app browsers block microphone permissions!
        </div>
        <p style="margin: 0 0 0.5rem 0;"><strong>Step 1:</strong> Tap the top-right menu (<strong>⋮</strong> or share icon) and select <strong>"Open in Chrome" / "Open in Browser"</strong>.</p>
      ` : `
        <p style="margin: 0 0 0.5rem 0;"><strong>1. Tap the Lock (🔒) Icon:</strong> In your browser address bar next to the URL, tap the lock or site settings icon.</p>
        <p style="margin: 0 0 0.5rem 0;"><strong>2. Allow Microphone:</strong> Set <strong>Microphone</strong> from <em>Blocked</em> to <strong>Allow</strong>.</p>
      `}
      <p style="margin: 0;"><strong>3. Click below</strong> to trigger permission prompt and sample.</p>
    </div>
  `;

  if (retryContainer) {
    retryContainer.style.display = 'block';
    if (retryBtn) {
      retryBtn.textContent = '🎙️ Allow Microphone & Retry';
      retryBtn.className = 'btn btn-primary';
      retryBtn.style.background = 'var(--accent-emerald)';
    }
  }
}

function showVerificationResult(result) {
  document.getElementById('checkpointSamplingView').style.display = 'none';
  document.getElementById('checkpointResultView').style.display = 'block';

  const card = document.getElementById('resultCardContent');
  const retryContainer = document.getElementById('retryActionContainer');
  const retryBtn = document.getElementById('retrySamplingBtn');

  if (autoDismissTimeout) {
    clearTimeout(autoDismissTimeout);
    autoDismissTimeout = null;
  }

  const diagSR = document.getElementById('studentDiagSR');
  if (diagSR && dspClient && dspClient.audioCtx) {
    diagSR.textContent = (dspClient.audioCtx.sampleRate / 1000).toFixed(1) + ' kHz';
  }
  const diagScore = document.getElementById('studentDiagScore');
  if (diagScore) {
    diagScore.textContent = `${result.confidenceScore}% (${result.status})`;
    diagScore.className = result.isVerified ? 'text-emerald' : 'text-red';
  }

  const methodLabel = result.method === 'HARMONIC_BEACON_CHORD' ? 'Option 3: 🔔 Harmonic Beacon Chime' :
                      (result.method === 'SPEECH_ENVELOPE' ? 'Option 1: 🎙️ Speech Cadence Rhythm' :
                      (result.method === 'ROOM_SPECTRAL' ? 'Option 2: 🏢 Room Spectral Baseline' : (result.methodLabel || 'Acoustic Signature Match')));

  const debugDetails = result.debugDetails || {};
  let metricDetail = '';
  if (result.method === 'SPEECH_ENVELOPE') {
    metricDetail = `Pearson Correlation r = ${(result.correlation !== undefined ? (result.correlation * 100).toFixed(1) + '%' : (debugDetails.pearsonR !== undefined ? (debugDetails.pearsonR * 100).toFixed(1) + '%' : 'N/A'))} (Threshold ≥ 60%)`;
  } else if (result.method === 'HARMONIC_BEACON_CHORD') {
    const tonesCount = debugDetails.detectedCount !== undefined ? debugDetails.detectedCount : 0;
    const minSnr = debugDetails.minSnrDb !== undefined ? debugDetails.minSnrDb : 5.0;
    const minPeak = debugDetails.minPeakDb !== undefined ? debugDetails.minPeakDb : -70.0;
    metricDetail = `Beacon Tones Detected: ${tonesCount}/3 (In-Room Power ≥ ${minPeak}dB & SNR ≥ ${minSnr}dB)`;
    if (Array.isArray(debugDetails.snrDetails) && debugDetails.snrDetails.length > 0) {
      const breakdown = debugDetails.snrDetails.map(d => {
        let note = '';
        if (!d.detected) {
          if (!d.isPowerOk && !d.isSnrOk) note = ' (Weak Power & SNR)';
          else if (!d.isPowerOk) note = ` (Weak Peak < ${minPeak}dB)`;
          else if (!d.isSnrOk) note = ` (Low SNR < ${minSnr}dB)`;
        }
        return `• ${d.freq}Hz: SNR ${d.snrDb}dB (Peak: ${d.peakDb}dB, Floor: ${d.localNoiseFloorDb}dB) ${d.detected ? '✓' : '✗'}${note}`;
      }).join('<br>');
      metricDetail += `<div style="margin-top:0.35rem; padding:0.35rem; background:rgba(0,0,0,0.15); border-radius:4px; font-size:0.68rem; line-height:1.4;">${breakdown}</div>`;
      if (debugDetails.powerSpreadOk === false) {
        metricDetail += `<div style="margin-top:0.25rem; font-size:0.68rem; color:var(--accent-red);">⚠️ Tone balance spread: ${debugDetails.powerSpreadDb}dB (max 25dB)</div>`;
      }
    }
  } else if (result.method === 'ROOM_SPECTRAL') {
    const cosVal = result.cosineSimilarity !== undefined ? result.cosineSimilarity : (debugDetails.cosineSimilarity !== undefined ? debugDetails.cosineSimilarity : null);
    const peakVal = result.peakOverlapRatio !== undefined ? result.peakOverlapRatio : (debugDetails.peakOverlapRatio !== undefined ? debugDetails.peakOverlapRatio : null);
    const cosText = cosVal !== null ? (cosVal * 100).toFixed(1) + '%' : 'N/A';
    const peakText = peakVal !== null ? (peakVal * 100).toFixed(1) + '%' : 'N/A';
    metricDetail = `Cosine Sim: ${cosText} (Target ≥ 50%) | Peak Overlap: ${peakText} (Target ≥ 40%)<br>Combined Match Score: ${result.confidenceScore}% (Threshold ≥ 60%)`;
  } else {
    metricDetail = result.reason || 'Verification evaluated';
  }

  const baselineStateText = debugDetails.enableRoomBaseline !== undefined ? 
    (debugDetails.enableRoomBaseline ? '🏢 Layer 2 Active (Fallback ON)' : '🚫 Layer 2 Disabled (Bypassed)') : 
    'Standard Pipeline';

  const diagSnippet = `
    <div style="margin-top: 1rem; padding: 0.75rem 0.9rem; background: var(--bg-secondary); border: 1.5px dashed var(--accent-cyan); border-radius: 8px; text-align: left; font-size: 0.78rem;">
      <div style="font-weight: 800; color: var(--accent-cyan); display: flex; justify-content: space-between; align-items: center; margin-bottom: 0.4rem;">
        <span>🔬 [DEBUG INSPECTION] Verification Breakdown:</span>
        <span class="badge" style="font-size: 0.65rem; background: var(--accent-cyan-light); color: var(--accent-cyan);">${result.stage ? 'Stage ' + result.stage : 'Direct'}</span>
      </div>
      <div style="margin-bottom: 0.25rem;">
        <span class="text-subtle">Verified via Option:</span>
        <strong style="color: var(--text-main);">${methodLabel}</strong>
      </div>
      <div style="margin-bottom: 0.25rem;">
        <span class="text-subtle">Engine Metric:</span>
        <code style="font-family: var(--font-mono); color: ${result.isVerified ? 'var(--accent-emerald)' : 'var(--accent-red)'}; font-weight: 700;">${metricDetail}</code>
      </div>
      <div style="margin-bottom: 0.25rem;">
        <span class="text-subtle">Room Baseline Config:</span>
        <span style="font-size: 0.75rem; color: var(--text-muted); font-weight: 600;">${baselineStateText}</span>
      </div>
      <div style="font-size: 0.72rem; color: var(--text-subtle); margin-top: 0.4rem; border-top: 1px dotted var(--border-color); padding-top: 0.3rem;">
        ℹ️ Note: This debug breakdown is visible for algorithm evaluation and testing.
      </div>
    </div>
  `;

  if (result.isVerified) {
    card.className = 'result-card success';
    card.innerHTML = `
      <div style="font-size: 3rem; margin-bottom: 0.5rem;">✅</div>
      <h2 class="text-emerald" style="font-size: 1.5rem; margin-bottom: 0.3rem;">Verified in Classroom</h2>
      <p style="font-size: 1.1rem; font-weight: 700; color: var(--text-main);">${result.confidenceScore}% Confidence Score</p>
      <p class="text-muted" style="font-size: 0.85rem; margin-top: 0.5rem;">${result.reason || 'Room acoustic harmonics verified against lecturer host.'}</p>
      ${diagSnippet}
    `;
    // Debug Mode: Keep retry button visible on success to allow repeated testing
    if (retryContainer) {
      retryContainer.style.display = 'block';
      if (retryBtn) retryBtn.textContent = '🔄 Sample Again (Debug Mode)';
    }
  } else {
    card.className = 'result-card danger';
    card.innerHTML = `
      <div style="font-size: 3rem; margin-bottom: 0.5rem;">❌</div>
      <h2 class="text-red" style="font-size: 1.5rem; margin-bottom: 0.3rem;">Acoustic Mismatch</h2>
      <p style="font-size: 1.1rem; font-weight: 700; color: var(--text-main);">${result.confidenceScore}% Match (Rejected)</p>
      <p class="text-muted" style="font-size: 0.85rem; margin-top: 0.5rem;">${result.reason || 'Room acoustic spectrum does not match classroom.'}</p>
      ${diagSnippet}
    `;
    if (retryContainer) {
      retryContainer.style.display = 'block';
      if (retryBtn) retryBtn.textContent = '🔄 Sample Again (Debug Mode)';
    }
  }
}

function returnToStandby() {
  if (autoDismissTimeout) {
    clearTimeout(autoDismissTimeout);
    autoDismissTimeout = null;
  }
  if (checkpointPromptCountdownTimer) {
    clearInterval(checkpointPromptCountdownTimer);
    checkpointPromptCountdownTimer = null;
  }
  document.getElementById('studentCheckpointScreen').style.display = 'none';
  if (currentPin) {
    document.getElementById('studentStandbyScreen').style.display = 'block';
  } else if (studentInfo && studentInfo.studentId) {
    document.getElementById('studentHubScreen').style.display = 'block';
  } else {
    document.getElementById('studentLoginScreen').style.display = 'block';
  }
  activeCheckpoint = null;
}

/**
 * Q&A Backchannel & Course Forum Module for Student PWA
 * Full Offline Capabilities:
 * - Local caching of questions and replies in localStorage
 * - Offline queue for questions, replies, and likes
 * - Optimistic UI updates while offline
 * - Seamless automatic background synchronization upon reconnection
 */
let localCachedQuestions = [];

function getOfflineQueue() {
  try {
    return JSON.parse(localStorage.getItem('eduflow_qa_offline_queue') || '[]');
  } catch (e) {
    return [];
  }
}

function saveOfflineQueue(queue) {
  try {
    localStorage.setItem('eduflow_qa_offline_queue', JSON.stringify(queue));
  } catch (e) {}
}

function getCachedQuestions(pin) {
  if (!pin) return [];
  try {
    return JSON.parse(localStorage.getItem(`eduflow_cached_forum_${pin}`) || '[]');
  } catch (e) {
    return [];
  }
}

function saveCachedQuestions(pin, questions) {
  if (!pin || !questions) return;
  try {
    localStorage.setItem(`eduflow_cached_forum_${pin}`, JSON.stringify(questions));
  } catch (e) {}
}

function updateOfflineBanner() {
  const banner = document.getElementById('qaOfflineStatusBanner');
  if (!banner) return;
  const isOnline = navigator.onLine && socket && socket.connected;
  banner.style.display = isOnline ? 'none' : 'block';
}

async function syncOfflineForumQueue() {
  if (!currentPin) return;
  const queue = getOfflineQueue();
  if (queue.length === 0) return;

  console.log(`[OfflineSync] Syncing ${queue.length} offline forum actions...`);
  const remaining = [];

  for (const item of queue) {
    try {
      if (item.type === 'post_question') {
        if (socket && socket.connected) {
          socket.emit('qa_submit_question', item.payload);
        } else {
          await fetch(`/api/session/${item.payload.pin}/qa`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item.payload)
          });
        }
      } else if (item.type === 'add_reply') {
        if (socket && socket.connected) {
          socket.emit('qa_add_reply', item.payload);
        } else {
          await fetch(`/api/session/${item.payload.pin}/qa/${item.payload.questionId}/reply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item.payload)
          });
        }
      } else if (item.type === 'toggle_like') {
        if (socket && socket.connected) {
          socket.emit('qa_toggle_upvote', item.payload);
        } else {
          await fetch(`/api/session/${item.payload.pin}/qa/${item.payload.questionId}/upvote`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item.payload)
          });
        }
      }
    } catch (err) {
      console.warn('[OfflineSync] Failed to sync item, retrying later:', item, err);
      remaining.push(item);
    }
  }

  saveOfflineQueue(remaining);

  // Re-fetch latest canonical Q&A state from server
  fetch(`/api/session/${currentPin}/qa?studentId=${studentInfo ? studentInfo.studentId : ''}`)
    .then(r => r.json())
    .then(data => {
      if (data && data.questions) {
        renderStudentQA(data.questions);
      }
    })
    .catch(() => {});
}

function setupStudentQAListeners() {
  const tabAttendanceBtn = document.getElementById('studentTabAttendanceBtn');
  const tabQABtn = document.getElementById('studentTabQABtn');
  const attendanceContent = document.getElementById('studentAttendanceTabContent');
  const qaContent = document.getElementById('studentQATabContent');

  // Network state listeners
  window.addEventListener('online', () => {
    updateOfflineBanner();
    syncOfflineForumQueue();
  });
  window.addEventListener('offline', updateOfflineBanner);

  if (tabAttendanceBtn && tabQABtn && attendanceContent && qaContent) {
    tabAttendanceBtn.addEventListener('click', () => {
      tabAttendanceBtn.className = 'btn btn-primary';
      tabAttendanceBtn.style.flex = '1';
      tabQABtn.className = 'btn btn-outline';
      tabQABtn.style.flex = '1';
      attendanceContent.style.display = 'block';
      qaContent.style.display = 'none';
    });

    tabQABtn.addEventListener('click', () => {
      tabQABtn.className = 'btn btn-primary';
      tabQABtn.style.flex = '1';
      tabAttendanceBtn.className = 'btn btn-outline';
      tabAttendanceBtn.style.flex = '1';
      attendanceContent.style.display = 'none';
      qaContent.style.display = 'block';
      updateOfflineBanner();

      // Load cached forum if offline
      if (currentPin) {
        const cached = getCachedQuestions(currentPin);
        if (cached && cached.length > 0) {
          renderStudentQA(cached);
        }

        if (navigator.onLine) {
          fetch(`/api/session/${currentPin}/qa?studentId=${studentInfo ? studentInfo.studentId : ''}`)
            .then(r => r.json())
            .then(data => { if (data && data.questions) renderStudentQA(data.questions); })
            .catch(() => {});
        }
      }
    });
  }

  const qaSubmitBtn = document.getElementById('qaSubmitBtn');
  const qaInput = document.getElementById('qaQuestionInput');
  const qaAnonCheckbox = document.getElementById('qaAnonymousCheckbox');

  if (qaSubmitBtn && qaInput) {
    qaSubmitBtn.addEventListener('click', () => {
      const text = qaInput.value.trim();
      if (!text) {
        qaInput.focus();
        return;
      }
      if (!currentPin) {
        alert('Not connected to an active lecture session.');
        return;
      }

      const isAnonymous = qaAnonCheckbox ? qaAnonCheckbox.checked : false;
      const payload = {
        pin: currentPin,
        studentId: studentInfo ? studentInfo.studentId : 'guest',
        authorName: studentInfo ? studentInfo.fullName : 'Student',
        text,
        isAnonymous
      };

      const isOnline = navigator.onLine && socket && socket.connected;

      if (!isOnline) {
        // Enqueue offline action
        const queue = getOfflineQueue();
        const tempId = `temp_q_${Date.now()}`;
        queue.push({
          type: 'post_question',
          payload,
          tempId,
          timestamp: Date.now()
        });
        saveOfflineQueue(queue);

        // Optimistic UI insert
        const optimisticQ = {
          id: tempId,
          pin: currentPin,
          authorName: isAnonymous ? 'Anonymous' : payload.authorName,
          isAnonymous,
          text,
          upvotes: 0,
          voters: [],
          replies: [],
          isPinned: false,
          isAnswered: false,
          createdAt: Date.now(),
          isOfflinePending: true
        };
        localCachedQuestions.unshift(optimisticQ);
        saveCachedQuestions(currentPin, localCachedQuestions);
        renderStudentQA(localCachedQuestions);
      } else {
        if (socket && socket.connected) {
          socket.emit('qa_submit_question', payload);
        } else {
          fetch(`/api/session/${currentPin}/qa`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          }).catch(err => console.error(err));
        }
      }

      qaInput.value = '';
    });
  }
}

function renderStudentQA(questions) {
  localCachedQuestions = questions || [];
  if (currentPin) {
    saveCachedQuestions(currentPin, localCachedQuestions);
  }

  const container = document.getElementById('qaQuestionsList');
  const badge = document.getElementById('studentQACountBadge');
  const feedCount = document.getElementById('qaFeedCount');

  if (!container) return;

  const count = localCachedQuestions.length;
  if (badge) badge.textContent = count;
  if (feedCount) feedCount.textContent = count;

  if (count === 0) {
    container.innerHTML = `
      <div class="text-muted" style="text-align: center; padding: 1.5rem; font-size: 0.85rem;">
        No questions asked yet. Be the first to ask! 🚀
      </div>
    `;
    return;
  }

  const myId = studentInfo ? String(studentInfo.studentId) : '';

  container.innerHTML = localCachedQuestions.map(q => {
    const hasVoted = q.hasUpvoted || (q.voters && q.voters.includes(myId));
    const isPinned = q.isPinned;
    const isAnswered = q.isAnswered;
    const replies = q.replies || [];

    return `
      <div class="qa-item-card" style="background: var(--bg-secondary); border: 1px solid ${isPinned ? 'var(--accent-cyan)' : 'var(--border-color)'}; border-radius: 10px; padding: 0.9rem; position: relative;">
        ${isPinned ? '<div style="font-size: 0.72rem; color: var(--accent-cyan); font-weight: 700; margin-bottom: 0.3rem;">📌 PINNED BY LECTURER</div>' : ''}
        ${isAnswered ? '<div style="font-size: 0.72rem; color: var(--accent-emerald); font-weight: 700; margin-bottom: 0.3rem;">✓ ANSWERED IN CLASS</div>' : ''}
        
        <div style="font-size: 0.92rem; color: var(--text-main); font-weight: 600; line-height: 1.4; margin-bottom: 0.6rem;">
          ${escapeHtml(q.text)}
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.4rem;">
          <div style="font-size: 0.75rem; color: var(--text-muted); display: flex; align-items: center; gap: 0.35rem; flex-wrap: wrap;">
            <span>${q.isAnonymous ? '🔒 Anonymous' : '👤 ' + escapeHtml(q.authorName)}</span>
            <span>•</span>
            <span class="text-subtle">${timeAgo(q.createdAt)}</span>
            ${q.isOfflinePending ? '<span class="badge" style="background: rgba(234, 179, 8, 0.2); color: var(--accent-yellow); font-size: 0.68rem; font-weight: 700;">⏳ Pending Sync (Offline)</span>' : ''}
          </div>

          <div style="display: flex; gap: 0.4rem; align-items: center;">
            <button type="button" class="btn btn-outline qa-toggle-replies-btn" data-qid="${q.id}" style="padding: 0.25rem 0.55rem; font-size: 0.75rem; border-radius: 6px; cursor: pointer;">
              💬 ${replies.length} replies ▾
            </button>
            <button class="qa-upvote-btn btn ${hasVoted ? 'btn-primary' : 'btn-outline'}" 
                    data-qid="${q.id}" 
                    title="${hasVoted ? 'Unlike this question' : 'Like this question'}"
                    style="padding: 0.28rem 0.65rem; font-size: 0.82rem; font-weight: 700; border-radius: 8px; display: flex; align-items: center; gap: 0.35rem; cursor: pointer; transition: transform 0.15s ease;">
              <span>👍</span>
              <span>${q.upvotes}</span>
            </button>
          </div>
        </div>

        <!-- Collapsible Threaded Replies Container -->
        <div id="qaRepliesThread_${q.id}" style="display: none; border-top: 1px solid var(--border-color); margin-top: 0.75rem; padding-top: 0.65rem;">
          <!-- List of replies -->
          <div class="qa-replies-list" style="display: flex; flex-direction: column; gap: 0.45rem; margin-bottom: 0.65rem;">
            ${replies.length === 0 ? '<span class="text-subtle" style="font-size: 0.78rem;">No replies yet. Be the first to reply!</span>' : ''}
            ${replies.map(r => `
              <div style="background: var(--bg-primary); padding: 0.45rem 0.65rem; border-radius: 6px; border: 1px solid var(--border-color); font-size: 0.82rem;">
                <div style="display: flex; justify-content: space-between; font-size: 0.7rem; color: var(--text-muted); margin-bottom: 0.2rem;">
                  <span>${r.isAnonymous ? '🔒 Anonymous' : '👤 ' + escapeHtml(r.authorName)}</span>
                  <span>${timeAgo(r.createdAt)}</span>
                </div>
                <div style="color: var(--text-main); font-weight: 500;">${escapeHtml(r.text)}</div>
              </div>
            `).join('')}
          </div>

          <!-- Inline Reply Input Form -->
          <div style="display: flex; gap: 0.35rem; align-items: center;">
            <input type="text" class="form-input qa-reply-input" data-qid="${q.id}" placeholder="Write a reply..." style="flex: 1; padding: 0.35rem 0.6rem; font-size: 0.8rem;">
            <label style="display: flex; align-items: center; gap: 0.25rem; font-size: 0.72rem; cursor: pointer; white-space: nowrap;">
              <input type="checkbox" class="qa-reply-anon-check" data-qid="${q.id}">
              <span>🔒 Anonymous</span>
            </label>
            <button type="button" class="btn btn-primary qa-submit-reply-btn" data-qid="${q.id}" style="padding: 0.35rem 0.65rem; font-size: 0.78rem; font-weight: 700; white-space: nowrap;">
              Reply ➔
            </button>
          </div>
        </div>

      </div>
    `;
  }).join('');

  // Attach reply toggle handlers
  container.querySelectorAll('.qa-toggle-replies-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const qid = btn.dataset.qid;
      const threadEl = document.getElementById(`qaRepliesThread_${qid}`);
      if (threadEl) {
        const isClosed = threadEl.style.display === 'none';
        threadEl.style.display = isClosed ? 'block' : 'none';
        btn.textContent = isClosed ? `💬 Close replies ▴` : `💬 ${(questions.find(q=>q.id===qid)?.replies||[]).length} replies ▾`;
      }
    });
  });

  // Attach reply submit handlers
  container.querySelectorAll('.qa-submit-reply-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const qid = btn.dataset.qid;
      const card = btn.closest('.qa-item-card');
      const input = card ? card.querySelector(`.qa-reply-input[data-qid="${qid}"]`) : null;
      const anonCheck = card ? card.querySelector(`.qa-reply-anon-check[data-qid="${qid}"]`) : null;

      const text = input ? input.value.trim() : '';
      if (!text) {
        if (input) input.focus();
        return;
      }

      const isAnonymous = anonCheck ? anonCheck.checked : false;
      const payload = {
        pin: currentPin,
        questionId: qid,
        studentId: studentInfo ? studentInfo.studentId : 'guest',
        authorName: studentInfo ? studentInfo.fullName : 'Student',
        text,
        isAnonymous
      };

      const isOnline = navigator.onLine && socket && socket.connected;

      if (!isOnline) {
        // Enqueue offline reply
        const queue = getOfflineQueue();
        const tempId = `temp_rep_${Date.now()}`;
        queue.push({
          type: 'add_reply',
          payload,
          tempId,
          timestamp: Date.now()
        });
        saveOfflineQueue(queue);

        // Optimistically insert reply into local question
        const targetQ = localCachedQuestions.find(q => q.id === qid);
        if (targetQ) {
          if (!targetQ.replies) targetQ.replies = [];
          targetQ.replies.push({
            id: tempId,
            questionId: qid,
            authorName: isAnonymous ? 'Anonymous' : payload.authorName,
            isAnonymous,
            text,
            createdAt: Date.now(),
            isOfflinePending: true
          });
          saveCachedQuestions(currentPin, localCachedQuestions);
          renderStudentQA(localCachedQuestions);
          // Re-open thread
          const threadEl = document.getElementById(`qaRepliesThread_${qid}`);
          if (threadEl) threadEl.style.display = 'block';
        }
      } else {
        if (socket && socket.connected) {
          socket.emit('qa_add_reply', payload);
        } else {
          fetch(`/api/session/${currentPin}/qa/${qid}/reply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          }).catch(err => console.error(err));
        }
      }

      if (input) input.value = '';
    });
  });

  // Attach upvote click handlers with offline optimistic support
  container.querySelectorAll('.qa-upvote-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const questionId = btn.dataset.qid;
      if (!questionId || !currentPin) return;

      const payload = {
        pin: currentPin,
        questionId,
        studentId: studentInfo ? studentInfo.studentId : 'guest'
      };

      const isOnline = navigator.onLine && socket && socket.connected;

      if (!isOnline) {
        // Enqueue offline like
        const queue = getOfflineQueue();
        queue.push({
          type: 'toggle_like',
          payload,
          timestamp: Date.now()
        });
        saveOfflineQueue(queue);

        // Optimistically toggle upvote
        const targetQ = localCachedQuestions.find(q => q.id === questionId);
        if (targetQ) {
          targetQ.hasUpvoted = !targetQ.hasUpvoted;
          targetQ.upvotes = targetQ.hasUpvoted ? targetQ.upvotes + 1 : Math.max(0, targetQ.upvotes - 1);
          saveCachedQuestions(currentPin, localCachedQuestions);
          renderStudentQA(localCachedQuestions);
        }
      } else {
        if (socket && socket.connected) {
          socket.emit('qa_toggle_upvote', payload);
        } else {
          fetch(`/api/session/${currentPin}/qa/${questionId}/upvote`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          }).catch(err => console.error(err));
        }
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
 * In-Situ Micro-Poll & Word Cloud Module for Student PWA
 */
let studentActivePoll = null;
let studentPollCountdownInterval = null;
let studentPollMyVote = null;

function setupStudentPollListeners() {
  const closeBtn = document.getElementById('closeStudentPollModalBtn');
  const dismissBtn = document.getElementById('dismissStudentPollModalBtn');
  const wordSubmitBtn = document.getElementById('studentPollWordSubmitBtn');
  const wordInput = document.getElementById('studentPollWordInput');

  const hideModal = () => {
    const modal = document.getElementById('studentPollModal');
    if (modal) modal.style.display = 'none';
  };

  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      hideModal();
      if (studentPollCountdownInterval) {
        clearInterval(studentPollCountdownInterval);
        studentPollCountdownInterval = null;
      }
    });
  }

  if (dismissBtn) {
    dismissBtn.addEventListener('click', hideModal);
  }

  if (wordSubmitBtn && wordInput) {
    wordSubmitBtn.addEventListener('click', () => {
      const word = wordInput.value.trim();
      if (!word) {
        wordInput.focus();
        return;
      }
      submitStudentPollVote(word);
      wordInput.disabled = true;
      wordSubmitBtn.disabled = true;
      const lockedBanner = document.getElementById('studentPollLockedBanner');
      if (lockedBanner) {
        lockedBanner.style.display = 'block';
        lockedBanner.textContent = `✓ Word "${word}" submitted! Watching live cloud...`;
      }
    });

    wordInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        wordSubmitBtn.click();
      }
    });
  }
}

function onStudentPollStarted(poll) {
  studentActivePoll = poll;
  studentPollMyVote = null;

  // Haptic alert & Web Audio chime
  if (navigator.vibrate) {
    try { navigator.vibrate([150, 100, 150]); } catch (e) {}
  }
  if (typeof playCheckpointChime === 'function') {
    try { playCheckpointChime(); } catch (e) {}
  }

  const modal = document.getElementById('studentPollModal');
  if (!modal) return;

  modal.style.display = 'flex';
  document.getElementById('studentPollQuestionText').textContent = poll.questionText;

  const typeBadge = document.getElementById('studentPollTypeBadge');
  if (typeBadge) {
    typeBadge.textContent = poll.type === 'word_cloud' ? '☁️ Live Word Cloud' : '📊 In-Situ Poll';
  }

  const lockedBanner = document.getElementById('studentPollLockedBanner');
  if (lockedBanner) lockedBanner.style.display = 'none';

  const resultBanner = document.getElementById('studentPollResultBanner');
  if (resultBanner) resultBanner.style.display = 'none';

  const optContainer = document.getElementById('studentPollOptionsContainer');
  const wordContainer = document.getElementById('studentPollWordInputContainer');
  const wordInput = document.getElementById('studentPollWordInput');
  const wordSubmitBtn = document.getElementById('studentPollWordSubmitBtn');

  if (poll.type === 'word_cloud') {
    if (optContainer) optContainer.style.display = 'none';
    if (wordContainer) wordContainer.style.display = 'block';
    if (wordInput) {
      wordInput.value = '';
      wordInput.disabled = false;
      wordInput.focus();
    }
    if (wordSubmitBtn) wordSubmitBtn.disabled = false;
  } else {
    if (wordContainer) wordContainer.style.display = 'none';
    if (optContainer) {
      optContainer.style.display = 'flex';
      const letters = ['A', 'B', 'C', 'D', 'E'];
      optContainer.innerHTML = poll.options.map((opt, idx) => {
        const letter = letters[idx] || (idx + 1);
        return `
          <button type="button" class="btn btn-outline student-poll-btn" data-opt="${escapeHtml(opt)}" style="width: 100%; padding: 0.85rem 1rem; font-size: 0.95rem; font-weight: 600; text-align: left; border-radius: 10px; display: flex; align-items: center; justify-content: space-between; cursor: pointer; transition: all 0.2s ease; border: 1.5px solid var(--border-color); background: var(--bg-secondary); color: var(--text-main);">
            <span><strong style="color: var(--accent-cyan); margin-right: 0.5rem;">${letter}.</strong> <span class="student-poll-opt-label">${escapeHtml(opt)}</span></span>
            <span class="student-poll-opt-tag" style="font-size: 0.8rem; opacity: 0.65;">Select ➔</span>
          </button>
        `;
      }).join('');

      optContainer.querySelectorAll('.student-poll-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          // If poll already closed, do nothing
          if (studentActivePoll && studentActivePoll.isActive === false) return;

          const opt = btn.dataset.opt;
          submitStudentPollVote(opt);

          // Mark selected answer with neutral blue border, keep all options clickable to allow switching before time runs out!
          optContainer.querySelectorAll('.student-poll-btn').forEach(b => {
            const isSelected = b.dataset.opt === opt;
            const tag = b.querySelector('.student-poll-opt-tag');
            if (isSelected) {
              b.style.border = '2px solid var(--accent-cyan)';
              b.style.background = 'var(--accent-cyan-light)';
              b.style.color = 'var(--text-main)';
              b.style.fontWeight = '800';
              b.style.opacity = '1';
              if (tag) tag.innerHTML = '✓ Selected (can change)';
            } else {
              b.style.border = '1.5px solid var(--border-color)';
              b.style.background = 'var(--bg-secondary)';
              b.style.color = 'var(--text-main)';
              b.style.fontWeight = '600';
              b.style.opacity = '1';
              if (tag) tag.innerHTML = 'Select ➔';
            }
          });

          if (lockedBanner) {
            lockedBanner.style.display = 'block';
            lockedBanner.style.background = 'var(--accent-cyan-light)';
            lockedBanner.style.borderColor = 'var(--accent-cyan)';
            lockedBanner.style.color = 'var(--accent-cyan)';
            lockedBanner.innerHTML = `✓ Choice recorded: <strong>"${escapeHtml(opt)}"</strong> <span style="font-size: 0.78rem; opacity: 0.85;">(You can change your choice until time expires)</span>`;
          }
        });
      });
    }
  }

  // Start countdown ticker
  if (studentPollCountdownInterval) clearInterval(studentPollCountdownInterval);
  const countdownEl = document.getElementById('studentPollCountdown');

  studentPollCountdownInterval = setInterval(() => {
    const remainingMs = poll.expiresAt - Date.now();
    const remainingSec = Math.max(0, Math.ceil(remainingMs / 1000));
    if (countdownEl) {
      countdownEl.textContent = `⏱️ ${remainingSec}s`;
    }
    if (remainingSec <= 0) {
      clearInterval(studentPollCountdownInterval);
      studentPollCountdownInterval = null;
    }
  }, 1000);
}

function submitStudentPollVote(answer) {
  studentPollMyVote = answer;
  const payload = {
    pin: currentPin,
    studentId: studentInfo ? studentInfo.studentId : 'guest',
    answer
  };

  if (socket && socket.connected) {
    socket.emit('poll_vote', payload);
  } else {
    fetch(`/api/session/${currentPin}/poll/vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).catch(err => console.error(err));
  }
}

function onStudentPollUpdated(poll) {
  studentActivePoll = poll;
}

function onStudentPollClosed(poll) {
  studentActivePoll = poll;
  if (studentActivePoll) studentActivePoll.isActive = false;

  if (studentPollCountdownInterval) {
    clearInterval(studentPollCountdownInterval);
    studentPollCountdownInterval = null;
  }

  const countdownEl = document.getElementById('studentPollCountdown');
  if (countdownEl) countdownEl.textContent = '⏱️ Closed';

  const lockedBanner = document.getElementById('studentPollLockedBanner');
  if (lockedBanner) lockedBanner.style.display = 'none';

  // Disable any open inputs
  const wordInput = document.getElementById('studentPollWordInput');
  const wordSubmitBtn = document.getElementById('studentPollWordSubmitBtn');
  if (wordInput) wordInput.disabled = true;
  if (wordSubmitBtn) wordSubmitBtn.disabled = true;

  const optContainer = document.getElementById('studentPollOptionsContainer');
  if (optContainer) {
    const hasCorrectAnswer = Boolean(poll.correctAnswer);

    optContainer.querySelectorAll('.student-poll-btn').forEach(b => {
      b.disabled = true;
      b.style.cursor = 'default';
      const opt = b.dataset.opt;
      const isSelectedByStudent = (studentPollMyVote === opt);
      const isCorrectOption = (poll.correctAnswer === opt);
      const tag = b.querySelector('.student-poll-opt-tag');

      if (hasCorrectAnswer) {
        if (isSelectedByStudent && isCorrectOption) {
          // Student answered and is CORRECT! -> Color Green
          b.style.border = '2.5px solid var(--accent-emerald)';
          b.style.background = 'var(--accent-emerald-light)';
          b.style.color = 'var(--accent-emerald)';
          b.style.fontWeight = '800';
          b.style.opacity = '1';
          if (tag) tag.innerHTML = '🎉 Correct!';
        } else if (isSelectedByStudent && !isCorrectOption) {
          // Student answered and is WRONG! -> Color Red
          b.style.border = '2.5px solid var(--accent-red)';
          b.style.background = 'var(--accent-red-light)';
          b.style.color = 'var(--accent-red)';
          b.style.fontWeight = '800';
          b.style.opacity = '1';
          if (tag) tag.innerHTML = '❌ Incorrect';
        } else if (!isSelectedByStudent && isCorrectOption) {
          // Official correct answer that student did not pick -> Highlight Green outline
          b.style.border = '2px solid var(--accent-emerald)';
          b.style.background = 'rgba(21, 128, 61, 0.12)';
          b.style.color = 'var(--accent-emerald)';
          b.style.fontWeight = '700';
          b.style.opacity = '1';
          if (tag) tag.innerHTML = '✓ Official Answer';
        } else {
          // Other wrong unselected options
          b.style.opacity = '0.35';
          b.style.border = '1px solid var(--border-color)';
          b.style.background = 'transparent';
          if (tag) tag.innerHTML = '';
        }
      } else {
        // No official correct answer (General poll/survey) -> Keep student choice neutral blue
        if (isSelectedByStudent) {
          b.style.border = '2px solid var(--accent-cyan)';
          b.style.background = 'var(--accent-cyan-light)';
          b.style.fontWeight = '800';
          b.style.opacity = '1';
          if (tag) tag.innerHTML = '✓ Your Choice';
        } else {
          b.style.opacity = '0.5';
          if (tag) tag.innerHTML = '';
        }
      }
    });
  }

  const resultBanner = document.getElementById('studentPollResultBanner');
  const resultText = document.getElementById('studentPollResultText');
  if (resultBanner && resultText) {
    resultBanner.style.display = 'block';
    if (poll.correctAnswer) {
      if (studentPollMyVote === poll.correctAnswer) {
        resultText.innerHTML = `
          <div style="font-size: 1.05rem; font-weight: 800; color: var(--accent-emerald); margin-bottom: 0.25rem;">
            🎉 Excellent, you got it right!
          </div>
          <div style="font-size: 0.85rem; color: var(--text-main);">
            Official answer: <strong class="text-emerald">${escapeHtml(poll.correctAnswer)}</strong>
          </div>
        `;
      } else if (studentPollMyVote) {
        resultText.innerHTML = `
          <div style="font-size: 1.05rem; font-weight: 800; color: var(--accent-red); margin-bottom: 0.25rem;">
            ❌ Incorrect Answer
          </div>
          <div style="font-size: 0.85rem; color: var(--text-main);">
            You selected: <strong class="text-red">${escapeHtml(studentPollMyVote)}</strong> • Official answer: <strong class="text-emerald">${escapeHtml(poll.correctAnswer)}</strong>
          </div>
        `;
      } else {
        resultText.innerHTML = `
          <div style="font-size: 0.9rem; color: var(--text-muted); margin-bottom: 0.25rem;">
            Time expired (No answer submitted)
          </div>
          <div style="font-size: 0.85rem; color: var(--text-main);">
            Official answer: <strong class="text-emerald">${escapeHtml(poll.correctAnswer)}</strong>
          </div>
        `;
      }
    } else {
      resultText.innerHTML = `
        <div style="font-size: 0.95rem; font-weight: 700; color: var(--text-main);">
          Poll concluded! Total classroom votes collected: <strong class="text-cyan">${poll.totalVotes || 0}</strong>
        </div>
      `;
    }
  }
}

/**
 * Module 3: Silent Comprehension & Pace Feedback for Student (FR-14)
 * Supports:
 * - Single active selection (only 1 active status at a time)
 * - Mid-lesson status change (updates previous vote on server)
 * - 5-minute background rolling decay (happens silently in the background with zero visible clock)
 */
let studentActivePaceSentiment = null;
let studentPaceExpiresAt = null;
let studentPaceResetTimer = null;

const PACE_LABELS = {
  too_fast: '⚡ Too Fast',
  good_pace: '👍 Great Pace',
  confused: '🤔 Confused'
};

function setupStudentPaceListeners() {
  const paceBtns = document.querySelectorAll('.student-pace-btn');
  const toast = document.getElementById('studentPaceFeedbackToast');

  // Restore saved active pace vote from sessionStorage if valid
  try {
    const saved = sessionStorage.getItem('eduflow_student_pace');
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed.sentiment && parsed.expiresAt > Date.now()) {
        activatePaceSelection(parsed.sentiment, parsed.expiresAt);
      } else {
        sessionStorage.removeItem('eduflow_student_pace');
      }
    }
  } catch (e) {}

  paceBtns.forEach(btn => {
    btn.addEventListener('click', () => {
      const sentiment = btn.dataset.sentiment;
      if (!currentPin) {
        alert('Please join an active lecture session first.');
        return;
      }

      // Visual tap animation
      btn.style.transform = 'scale(0.92)';
      setTimeout(() => { btn.style.transform = ''; }, 150);

      // Determine voter identity (student ID or device token)
      const voterId = studentInfo ? studentInfo.studentId : (savedIdentity ? savedIdentity.studentId : 'anon_student');

      // 5-minute expiration timestamp
      const expiresAt = Date.now() + 5 * 60 * 1000;
      activatePaceSelection(sentiment, expiresAt);

      // Submit feedback over WebSocket or fallback to REST
      const payload = { pin: currentPin, voterId, sentiment };
      if (socket && socket.connected) {
        socket.emit('pace_feedback', payload);
      } else {
        fetch(`/api/session/${currentPin}/pace`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }).catch(err => console.error(err));
      }

      // Show temporary toast
      if (toast) {
        toast.style.display = 'block';
        toast.style.color = 'var(--accent-emerald)';
        toast.textContent = `✓ Feedback updated: ${PACE_LABELS[sentiment] || sentiment} (Anonymous)`;
        setTimeout(() => { if (toast) toast.style.display = 'none'; }, 2500);
      }
    });
  });

  function activatePaceSelection(sentiment, expiresAt) {
    studentActivePaceSentiment = sentiment;
    studentPaceExpiresAt = expiresAt;

    // Save to sessionStorage
    try {
      sessionStorage.setItem('eduflow_student_pace', JSON.stringify({ sentiment, expiresAt }));
    } catch (e) {}

    // Update button states (Single active highlight)
    paceBtns.forEach(b => {
      if (b.dataset.sentiment === sentiment) {
        b.className = 'btn btn-primary student-pace-btn active';
        b.style.borderColor = 'var(--accent-cyan)';
        b.style.background = 'var(--accent-cyan)';
        b.style.color = '#ffffff';
        b.style.fontWeight = '800';
      } else {
        b.className = 'btn btn-outline student-pace-btn';
        b.style.borderColor = 'var(--border-color)';
        b.style.background = 'transparent';
        b.style.color = 'var(--text-main)';
        b.style.fontWeight = '600';
      }
    });

    // Run 5-minute background timer without any visible ticking clock
    if (studentPaceResetTimer) clearTimeout(studentPaceResetTimer);
    const delayMs = Math.max(0, expiresAt - Date.now());
    studentPaceResetTimer = setTimeout(() => {
      resetPaceSelection();
    }, delayMs);
  }

  function resetPaceSelection() {
    studentActivePaceSentiment = null;
    studentPaceExpiresAt = null;
    if (studentPaceResetTimer) {
      clearTimeout(studentPaceResetTimer);
      studentPaceResetTimer = null;
    }
    try { sessionStorage.removeItem('eduflow_student_pace'); } catch (e) {}

    // Reset button states back to neutral
    paceBtns.forEach(b => {
      b.className = 'btn btn-outline student-pace-btn';
      b.style.borderColor = 'var(--border-color)';
      b.style.background = 'transparent';
      b.style.color = 'var(--text-main)';
      b.style.fontWeight = '600';
    });
  }
}

/**
 * Module 4: 24/7 Asynchronous Course Portal & Forum (FR-11)
 * Accessible anytime outside of lecture hours without requiring an active lecture PIN:
 * - Persistent Course Forum (Q&A discussions, replies, upvotes)
 * - Individual Personal Attendance History & Metrics
 */

function openStudentCoursePortal(courseId, courseData) {
  if (!courseId) return;

  activePortalCourseId = courseId;
  activePortalCourseData = courseData || null;

  const loginScreen = document.getElementById('studentLoginScreen');
  const hubScreen = document.getElementById('studentHubScreen');
  const standbyScreen = document.getElementById('studentStandbyScreen');
  const checkpointScreen = document.getElementById('studentCheckpointScreen');
  const portalScreen = document.getElementById('studentCoursePortalScreen');

  if (loginScreen) loginScreen.style.display = 'none';
  if (hubScreen) hubScreen.style.display = 'none';
  if (standbyScreen) standbyScreen.style.display = 'none';
  if (checkpointScreen) checkpointScreen.style.display = 'none';
  if (portalScreen) portalScreen.style.display = 'block';

  // Set course header information
  const courseTitleEl = document.getElementById('portalCourseName');
  const courseDetailsEl = document.getElementById('portalCourseDetails');
  const liveBanner = document.getElementById('portalLiveSessionBanner');
  const livePinLabel = document.getElementById('portalLivePinLabel');
  const joinLiveBtn = document.getElementById('portalJoinLiveBtn');

  if (courseData) {
    if (courseTitleEl) courseTitleEl.textContent = `${courseData.courseId} - ${courseData.courseName || ''}`;
    if (courseDetailsEl) {
      courseDetailsEl.textContent = `${courseData.lecturerName || ''} • Room ${courseData.room || 'TBD'} • ${courseData.schedule || ''}`;
    }

    if (courseData.isLiveNow && courseData.activePin) {
      if (liveBanner) liveBanner.style.display = 'flex';
      if (livePinLabel) livePinLabel.textContent = `(PIN: ${courseData.activePin})`;
      if (joinLiveBtn) {
        joinLiveBtn.onclick = () => {
          joinLectureWithPin(courseData.activePin);
        };
      }
    } else {
      if (liveBanner) liveBanner.style.display = 'none';
    }
  } else {
    if (courseTitleEl) courseTitleEl.textContent = courseId;
    if (liveBanner) liveBanner.style.display = 'none';
  }

  // Set student identity display
  const sid = studentInfo ? studentInfo.studentId : (savedIdentity ? savedIdentity.studentId : '');
  const sname = studentInfo ? studentInfo.fullName : (savedIdentity ? savedIdentity.fullName : `Student ${sid}`);

  const nameEl = document.getElementById('portalStudentName');
  const idEl = document.getElementById('portalStudentId');
  if (nameEl) nameEl.textContent = sname;
  if (idEl) idEl.textContent = sid || '-----';

  // Reset to Forum tab by default
  switchPortalTab('forum');

  // Load 24/7 Course Forum threads
  fetchCourseForumQA(courseId, sid);

  // Load Student's Personal Attendance History
  if (sid) {
    fetchStudentCourseAttendance(courseId, sid);
  }

  // Join course forum socket room for live updates
  if (socket && socket.connected) {
    socket.emit('join_course_forum', { courseId, studentId: sid });
  }
}

function switchPortalTab(tabName) {
  const forumTabBtn = document.getElementById('portalTabForumBtn');
  const attTabBtn = document.getElementById('portalTabAttendanceBtn');
  const forumContent = document.getElementById('portalForumTabContent');
  const attContent = document.getElementById('portalAttendanceTabContent');

  if (tabName === 'attendance') {
    if (forumTabBtn) forumTabBtn.className = 'btn btn-outline';
    if (attTabBtn) attTabBtn.className = 'btn btn-primary';
    if (forumContent) forumContent.style.display = 'none';
    if (attContent) attContent.style.display = 'block';
  } else {
    // Forum Tab (Default)
    if (forumTabBtn) forumTabBtn.className = 'btn btn-primary';
    if (attTabBtn) attTabBtn.className = 'btn btn-outline';
    if (forumContent) forumContent.style.display = 'block';
    if (attContent) attContent.style.display = 'none';
  }
}

async function fetchStudentCourseAttendance(courseId, studentId) {
  if (!courseId || !studentId) return;
  try {
    const res = await fetch(`/api/student/${encodeURIComponent(studentId)}/course/${encodeURIComponent(courseId)}/attendance`);
    if (!res.ok) return;
    const data = await res.json();
    if (data.success && data.record) {
      portalAttendanceRecord = data.record;
      renderPortalAttendance(data.record);
    }
  } catch (err) {
    console.warn('Could not fetch student course attendance:', err);
  }
}

function renderPortalAttendance(record) {
  const stats = record.stats || {};
  const rateEl = document.getElementById('portalAttendanceRate');
  const attendedEl = document.getElementById('portalAttendedCount');
  const lateEl = document.getElementById('portalLateCount');
  const absentEl = document.getElementById('portalAbsentCount');
  const completedEl = document.getElementById('portalCompletedLessonsCount');
  const lessonsListEl = document.getElementById('portalLessonsList');

  const rate = stats.attendanceRate !== undefined ? stats.attendanceRate : 100;
  if (rateEl) {
    rateEl.textContent = `${rate}%`;
    rateEl.style.color = rate >= 80 ? 'var(--accent-emerald)' : (rate >= 60 ? 'var(--accent-yellow)' : 'var(--accent-red)');
  }
  if (attendedEl) attendedEl.textContent = stats.attendedLessons || 0;
  if (lateEl) lateEl.textContent = stats.lateLessons || 0;
  if (absentEl) absentEl.textContent = stats.absentLessons || 0;
  if (completedEl) completedEl.textContent = stats.completedLessons || 0;

  if (!lessonsListEl) return;
  if (!record.lessons || record.lessons.length === 0) {
    lessonsListEl.innerHTML = `<div class="text-muted" style="text-align: center; padding: 1.5rem; font-size: 0.85rem; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 8px;">No lessons recorded for this course.</div>`;
    return;
  }

  lessonsListEl.innerHTML = record.lessons.map(l => {
    let badgeHtml = '';
    if (l.status === 'PRESENT') {
      badgeHtml = `<span class="badge-status badge-present" style="font-size: 0.72rem; padding: 0.25rem 0.55rem; font-weight: 700;">✓ Present</span>`;
    } else if (l.status === 'LATE') {
      badgeHtml = `<span class="badge-status badge-late" style="font-size: 0.72rem; padding: 0.25rem 0.55rem; font-weight: 700;">⏰ Late</span>`;
    } else if (l.status === 'ABSENT') {
      badgeHtml = `<span class="badge-status badge-absent" style="font-size: 0.72rem; padding: 0.25rem 0.55rem; font-weight: 700;">❌ Absent</span>`;
    } else if (l.status === 'LIVE_NOW') {
      badgeHtml = `<span class="badge-status" style="background: var(--accent-emerald-light); border: 1px solid var(--accent-emerald); color: var(--accent-emerald); font-size: 0.72rem; padding: 0.25rem 0.55rem; font-weight: 800;">⚡ Live Lecture Now</span>`;
    } else {
      badgeHtml = `<span class="badge-status" style="border: 1px solid var(--border-color); color: var(--text-subtle); font-size: 0.72rem; padding: 0.25rem 0.55rem;">📅 Scheduled</span>`;
    }

    return `
      <div style="background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 10px; padding: 0.8rem 0.95rem; display: flex; justify-content: space-between; align-items: center; gap: 0.6rem;">
        <div>
          <div style="font-size: 0.88rem; font-weight: 700; color: var(--text-main);">
            Lesson ${l.lessonNumber}: ${escapeHtml(l.title || '')}
          </div>
          <div class="text-subtle" style="font-size: 0.73rem; margin-top: 0.2rem;">
            📅 ${l.date || ''} • 🕒 ${l.time || ''}
          </div>
        </div>
        <div>
          ${badgeHtml}
        </div>
      </div>
    `;
  }).join('');
}

async function fetchCourseForumQA(courseId, studentId) {
  if (!courseId) return;
  try {
    const sid = studentId || (studentInfo ? studentInfo.studentId : (savedIdentity ? savedIdentity.studentId : ''));
    const res = await fetch(`/api/course/${encodeURIComponent(courseId)}/qa?studentId=${encodeURIComponent(sid)}`);
    if (!res.ok) return;
    const data = await res.json();
    if (data.success && Array.isArray(data.questions)) {
      portalCachedQuestions = data.questions;
      renderPortalQA(data.questions);
    }
  } catch (err) {
    console.warn('Could not fetch course forum Q&A:', err);
  }
}

function renderPortalQA(questions) {
  const listEl = document.getElementById('portalQuestionsList');
  const countEl = document.getElementById('portalForumCount');
  const badgeEl = document.getElementById('portalForumBadge');

  if (countEl) countEl.textContent = questions.length;
  if (badgeEl) badgeEl.textContent = questions.length;
  if (!listEl) return;

  if (!questions || questions.length === 0) {
    listEl.innerHTML = `
      <div class="text-muted" style="text-align: center; padding: 1.5rem; font-size: 0.85rem; background: var(--bg-secondary); border: 1px solid var(--border-color); border-radius: 10px;">
        No questions in forum yet. Be the first to ask! 🚀
      </div>
    `;
    return;
  }

  const sid = studentInfo ? String(studentInfo.studentId) : (savedIdentity ? String(savedIdentity.studentId) : '');

  listEl.innerHTML = questions.map(q => {
    const hasVoted = q.hasUpvoted || (q.voters && q.voters.includes(sid));
    const isPinned = q.isPinned;
    const isAnswered = q.isAnswered;
    const replies = q.replies || [];

    return `
      <div class="portal-qa-item" style="background: var(--bg-secondary); border: 1px solid ${isPinned ? 'var(--accent-cyan)' : 'var(--border-color)'}; border-radius: 10px; padding: 0.9rem; position: relative;">
        ${isPinned ? '<div style="font-size: 0.72rem; color: var(--accent-cyan); font-weight: 700; margin-bottom: 0.3rem;">📌 PINNED BY LECTURER</div>' : ''}
        ${isAnswered ? '<div style="font-size: 0.72rem; color: var(--accent-emerald); font-weight: 700; margin-bottom: 0.3rem;">✓ ANSWERED BY COURSE STAFF</div>' : ''}

        <div style="font-size: 0.92rem; color: var(--text-main); font-weight: 600; line-height: 1.4; margin-bottom: 0.6rem;">
          ${escapeHtml(q.text)}
        </div>

        <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.4rem;">
          <div style="font-size: 0.75rem; color: var(--text-muted); display: flex; align-items: center; gap: 0.35rem; flex-wrap: wrap;">
            <span>${q.isAnonymous ? '🔒 Anonymous' : '👤 ' + escapeHtml(q.authorName)}</span>
            <span>•</span>
            <span class="text-subtle">${timeAgo(q.createdAt)}</span>
          </div>

          <div style="display: flex; gap: 0.4rem; align-items: center;">
            <button type="button" class="btn btn-outline portal-toggle-replies-btn" data-qid="${q.id}" style="padding: 0.25rem 0.55rem; font-size: 0.75rem; border-radius: 6px; cursor: pointer;">
              💬 ${replies.length} replies ▾
            </button>
            <button class="portal-upvote-btn btn ${hasVoted ? 'btn-primary' : 'btn-outline'}" 
                    data-qid="${q.id}" 
                    title="${hasVoted ? 'Unlike' : 'Like'}"
                    style="padding: 0.28rem 0.65rem; font-size: 0.82rem; font-weight: 700; border-radius: 8px; display: flex; align-items: center; gap: 0.35rem; cursor: pointer; transition: transform 0.15s ease;">
              <span>👍</span>
              <span>${q.upvotes}</span>
            </button>
          </div>
        </div>

        <!-- Threaded Replies Container -->
        <div id="portalRepliesThread_${q.id}" style="display: none; border-top: 1px solid var(--border-color); margin-top: 0.75rem; padding-top: 0.65rem;">
          <div class="portal-replies-list" style="display: flex; flex-direction: column; gap: 0.45rem; margin-bottom: 0.65rem;">
            ${replies.length === 0 ? '<span class="text-subtle" style="font-size: 0.78rem;">No replies yet. Be the first to reply!</span>' : ''}
            ${replies.map(r => `
              <div style="background: var(--bg-primary); padding: 0.45rem 0.65rem; border-radius: 6px; border: 1px solid var(--border-color); font-size: 0.82rem;">
                <div style="display: flex; justify-content: space-between; font-size: 0.7rem; color: var(--text-muted); margin-bottom: 0.2rem;">
                  <span>${r.isAnonymous ? '🔒 Anonymous' : '👤 ' + escapeHtml(r.authorName)}</span>
                  <span>${timeAgo(r.createdAt)}</span>
                </div>
                <div style="color: var(--text-main); font-weight: 500;">${escapeHtml(r.text)}</div>
              </div>
            `).join('')}
          </div>

          <!-- Inline Reply Box -->
          <div style="display: flex; gap: 0.35rem; align-items: center;">
            <input type="text" class="form-input portal-reply-input" data-qid="${q.id}" placeholder="Write a reply to this question..." style="flex: 1; padding: 0.35rem 0.6rem; font-size: 0.8rem;">
            <label style="display: flex; align-items: center; gap: 0.25rem; font-size: 0.72rem; cursor: pointer; white-space: nowrap;">
              <input type="checkbox" class="portal-reply-anon-check" data-qid="${q.id}">
              <span>🔒 Anonymous</span>
            </label>
            <button type="button" class="btn btn-primary portal-submit-reply-btn" data-qid="${q.id}" style="padding: 0.35rem 0.65rem; font-size: 0.78rem; font-weight: 700; white-space: nowrap;">
              Reply ➔
            </button>
          </div>
        </div>

      </div>
    `;
  }).join('');

  // Attach reply toggle click handlers
  listEl.querySelectorAll('.portal-toggle-replies-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const qid = btn.dataset.qid;
      const threadEl = document.getElementById(`portalRepliesThread_${qid}`);
      if (threadEl) {
        const isClosed = threadEl.style.display === 'none';
        threadEl.style.display = isClosed ? 'block' : 'none';
        btn.textContent = isClosed ? `💬 Close replies ▴` : `💬 ${(questions.find(q=>q.id===qid)?.replies||[]).length} replies ▾`;
      }
    });
  });

  // Attach upvote click handlers
  listEl.querySelectorAll('.portal-upvote-btn').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const qid = btn.dataset.qid;
      if (!qid || !activePortalCourseId) return;
      const sid = studentInfo ? studentInfo.studentId : (savedIdentity ? savedIdentity.studentId : 'guest');

      btn.style.transform = 'scale(0.9)';
      setTimeout(() => { btn.style.transform = ''; }, 150);

      if (socket && socket.connected) {
        socket.emit('course_qa_toggle_upvote', { courseId: activePortalCourseId, questionId: qid, studentId: sid });
      } else {
        await fetch(`/api/course/${encodeURIComponent(activePortalCourseId)}/qa/${encodeURIComponent(qid)}/upvote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ studentId: sid })
        });
        fetchCourseForumQA(activePortalCourseId, sid);
      }
    });
  });

  // Attach reply submit handlers
  listEl.querySelectorAll('.portal-submit-reply-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const qid = btn.dataset.qid;
      const card = btn.closest('.portal-qa-item');
      const input = card ? card.querySelector(`.portal-reply-input[data-qid="${qid}"]`) : null;
      const anonCheck = card ? card.querySelector(`.portal-reply-anon-check[data-qid="${qid}"]`) : null;
      const text = input ? input.value.trim() : '';
      if (!text) {
        if (input) input.focus();
        return;
      }

      const sid = studentInfo ? studentInfo.studentId : (savedIdentity ? savedIdentity.studentId : 'guest');
      const authorName = studentInfo ? studentInfo.fullName : (savedIdentity ? savedIdentity.fullName : 'Student');
      const isAnonymous = anonCheck ? anonCheck.checked : false;

      const payload = {
        courseId: activePortalCourseId,
        questionId: qid,
        studentId: sid,
        authorName,
        text,
        isAnonymous
      };

      if (socket && socket.connected) {
        socket.emit('course_qa_add_reply', payload);
      } else {
        await fetch(`/api/course/${encodeURIComponent(activePortalCourseId)}/qa/${encodeURIComponent(qid)}/reply`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        });
        fetchCourseForumQA(activePortalCourseId, sid);
      }

      if (input) input.value = '';
    });
  });
}

async function submitPortalQuestion() {
  const input = document.getElementById('portalQuestionInput');
  const anonCheck = document.getElementById('portalAnonCheckbox');
  if (!input || !activePortalCourseId) return;

  const text = input.value.trim();
  if (!text) {
    input.focus();
    return;
  }

  const sid = studentInfo ? studentInfo.studentId : (savedIdentity ? savedIdentity.studentId : 'guest');
  const authorName = studentInfo ? studentInfo.fullName : (savedIdentity ? savedIdentity.fullName : 'Student');
  const isAnonymous = anonCheck ? anonCheck.checked : false;

  const payload = {
    courseId: activePortalCourseId,
    studentId: sid,
    authorName,
    text,
    isAnonymous
  };

  if (socket && socket.connected) {
    socket.emit('course_qa_submit', payload);
  } else {
    await fetch(`/api/course/${encodeURIComponent(activePortalCourseId)}/qa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    fetchCourseForumQA(activePortalCourseId, sid);
  }

  input.value = '';
}

function setupStudentCoursePortalListeners() {
  const backBtn = document.getElementById('portalBackBtn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      showStudentHub(studentInfo || savedIdentity || {});
    });
  }

  const forumTabBtn = document.getElementById('portalTabForumBtn');
  const attTabBtn = document.getElementById('portalTabAttendanceBtn');
  if (forumTabBtn) forumTabBtn.addEventListener('click', () => switchPortalTab('forum'));
  if (attTabBtn) attTabBtn.addEventListener('click', () => switchPortalTab('attendance'));

  const submitBtn = document.getElementById('portalSubmitQuestionBtn');
  if (submitBtn) {
    submitBtn.addEventListener('click', submitPortalQuestion);
  }

  const questionInput = document.getElementById('portalQuestionInput');
  if (questionInput) {
    questionInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        submitPortalQuestion();
      }
    });
  }
}

// ==========================================================================
// 8. Pre-Submission Assignment Review Engine Listeners (FR-16)
// ==========================================================================

let selectedAssignmentFile = null;
let studentAssignments = [];
let activeStudentAssignmentId = null;

async function loadStudentAssignments() {
  const emptyState = document.getElementById('homeworkEmptyState');
  const activeContainer = document.getElementById('homeworkActiveContainer');
  const listView = document.getElementById('homeworkListView');
  const detailView = document.getElementById('homeworkDetailView');
  const listContainer = document.getElementById('studentAssignmentsListContainer');
  const countBadge = document.getElementById('homeworkCountBadge');

  const courseId = (studentInfo && studentInfo.enrolledCourses && studentInfo.enrolledCourses[0]) ? studentInfo.enrolledCourses[0].courseId : 'CS101';

  try {
    const res = await fetch(`/api/assignments?courseId=${encodeURIComponent(courseId)}`);
    const data = await res.json();
    studentAssignments = (data && Array.isArray(data.assignments)) ? data.assignments : [];

    if (studentAssignments.length === 0) {
      if (emptyState) emptyState.style.display = 'block';
      if (activeContainer) activeContainer.style.display = 'none';
      return;
    }

    if (emptyState) emptyState.style.display = 'none';
    if (activeContainer) activeContainer.style.display = 'block';
    if (countBadge) countBadge.textContent = studentAssignments.length;

    // Render the compact assignment cards in list view
    if (listContainer) {
      listContainer.innerHTML = studentAssignments.map(asg => {
        const formattedDate = asg.dueDate ? asg.dueDate.replace('T', ' ') : 'Open Submission';
        const isCode = asg.title.toLowerCase().includes('algorithm') || asg.title.toLowerCase().includes('code') || asg.title.toLowerCase().includes('proj');
        const iconClass = isCode ? 'fa-solid fa-code' : 'fa-solid fa-file-lines';
        const borderColor = isCode ? '#0d9488' : '#0284c7';
        const iconBg = isCode ? '#ccfbf1' : '#e0f2fe';
        const iconColor = isCode ? '#0d9488' : '#0284c7';

        return `
          <div class="student-card asg-compact-card" onclick="openStudentAssignmentDetails('${escapeHtml(asg.id)}')" style="cursor: pointer; padding: 10px 12px; margin-bottom: 0; display: flex; align-items: center; justify-content: space-between; border-left: 4px solid ${borderColor}; transition: transform 0.15s ease, box-shadow 0.15s ease;">
            <div style="display: flex; align-items: center; gap: 10px; overflow: hidden; padding-right: 8px;">
              <div style="width: 32px; height: 32px; border-radius: 8px; background: ${iconBg}; color: ${iconColor}; display: flex; align-items: center; justify-content: center; font-size: 0.9rem; flex-shrink: 0;">
                <i class="${iconClass}"></i>
              </div>
              <div style="overflow: hidden;">
                <h4 style="margin: 0; font-size: 0.88rem; font-weight: 700; color: #1e293b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
                  ${escapeHtml(asg.title)}
                </h4>
                <span style="font-size: 0.72rem; color: #64748b;">
                  <i class="fa-regular fa-clock" style="margin-right: 3px;"></i>Due: ${escapeHtml(formattedDate)}
                </span>
              </div>
            </div>
            <span style="font-size: 0.74rem; font-weight: 700; color: #0d9488; background: rgba(13, 148, 136, 0.1); padding: 4px 10px; border-radius: 999px; white-space: nowrap; flex-shrink: 0;">
              Open &rarr;
            </span>
          </div>
        `;
      }).join('');
    }

    // If student is currently viewing an assignment that still exists, refresh its contents
    if (activeStudentAssignmentId && studentAssignments.some(a => a.id === activeStudentAssignmentId)) {
      const currentAsg = studentAssignments.find(a => a.id === activeStudentAssignmentId);
      renderSelectedAssignmentDetails(currentAsg);
      if (listView) listView.style.display = 'none';
      if (detailView) detailView.style.display = 'block';
    } else {
      // By default, show compact list view
      activeStudentAssignmentId = null;
      if (listView) listView.style.display = 'block';
      if (detailView) detailView.style.display = 'none';
    }

  } catch (err) {
    console.warn('[StudentAssignments] Failed to load assignments:', err.message);
  }
}

function openStudentAssignmentDetails(asgId) {
  const asg = studentAssignments.find(a => a.id === asgId);
  if (!asg) return;

  activeStudentAssignmentId = asgId;

  const listView = document.getElementById('homeworkListView');
  const detailView = document.getElementById('homeworkDetailView');
  const fileInput = document.getElementById('assignmentFileInput');
  const selectedBar = document.getElementById('assignmentSelectedFileBar');
  const uploadCard = document.getElementById('assignmentUploadCard');
  const resultsCard = document.getElementById('assignmentReviewResults');
  const loadingContainer = document.getElementById('assignmentReviewLoading');

  // Reset draft file and previous evaluation results
  selectedAssignmentFile = null;
  if (fileInput) fileInput.value = '';
  if (selectedBar) selectedBar.style.display = 'none';
  if (loadingContainer) loadingContainer.style.display = 'none';
  if (resultsCard) resultsCard.style.display = 'none';
  if (uploadCard) uploadCard.style.display = 'block';

  renderSelectedAssignmentDetails(asg);

  if (listView) listView.style.display = 'none';
  if (detailView) detailView.style.display = 'block';
}

function closeStudentAssignmentDetails() {
  activeStudentAssignmentId = null;
  const listView = document.getElementById('homeworkListView');
  const detailView = document.getElementById('homeworkDetailView');

  if (detailView) detailView.style.display = 'none';
  if (listView) listView.style.display = 'block';
}

function renderSelectedAssignmentDetails(asg) {
  if (!asg) return;

  const titleEl = document.getElementById('asgDisplayTitle');
  const badgeEl = document.getElementById('asgDisplayCourseBadge');
  const dueDateEl = document.getElementById('asgDisplayDueDate');
  const descEl = document.getElementById('asgDisplayDescription');
  const specCard = document.getElementById('asgSpecCard');
  const specFileName = document.getElementById('asgSpecFileName');
  const specFileSize = document.getElementById('asgSpecFileSize');
  const specOpenBtn = document.getElementById('asgSpecOpenBtn');
  const specDownloadBtn = document.getElementById('asgSpecDownloadBtn');

  if (titleEl) titleEl.textContent = asg.title;
  if (badgeEl) badgeEl.textContent = asg.courseId || 'CS101';
  if (dueDateEl) {
    const formatted = asg.dueDate ? asg.dueDate.replace('T', ' ') : 'Open Submission';
    dueDateEl.textContent = `Due: ${formatted}`;
  }

  // If a specification file is available, display the file card with Open & Download actions
  if (asg.fileUrl) {
    if (specCard) specCard.style.display = 'block';
    if (specFileName) specFileName.textContent = asg.fileName || 'Assignment_Spec.pdf';
    if (specFileSize) specFileSize.textContent = asg.fileSize || (asg.fileName && asg.fileName.endsWith('.zip') ? 'ZIP Archive' : 'PDF Document');
    if (specOpenBtn) specOpenBtn.href = asg.fileUrl;
    if (specDownloadBtn) {
      const downloadUrl = asg.fileUrl.startsWith('/api/')
        ? asg.fileUrl + (asg.fileUrl.includes('?') ? '&' : '?') + 'download=1'
        : asg.fileUrl;
      specDownloadBtn.href = downloadUrl;
      specDownloadBtn.setAttribute('download', asg.fileName || 'assignment_spec.pdf');
    }
    if (descEl) descEl.style.display = 'none';
  } else {
    // If no file was uploaded, fallback to displaying description text
    if (specCard) specCard.style.display = 'none';
    if (descEl) {
      descEl.textContent = asg.description || 'Review the assignment instructions and submit your draft for evaluation.';
      descEl.style.display = 'block';
    }
  }
}

function setupStudentAssignmentReviewListeners() {
  const fileInput = document.getElementById('assignmentFileInput');
  const dropZone = document.getElementById('assignmentDropZone');
  const selectedBar = document.getElementById('assignmentSelectedFileBar');
  const selectedName = document.getElementById('assignmentSelectedFileName');
  const selectedSize = document.getElementById('assignmentSelectedFileSize');
  const clearBtn = document.getElementById('assignmentClearFileBtn');
  const submitBtn = document.getElementById('submitAssignmentReviewBtn');
  const loadingContainer = document.getElementById('assignmentReviewLoading');
  const uploadCard = document.getElementById('assignmentUploadCard');
  const resultsCard = document.getElementById('assignmentReviewResults');
  const reviewAgainBtn = document.getElementById('assignmentReviewAgainBtn');
  const backBtn = document.getElementById('backToAssignmentsListBtn');

  if (backBtn) {
    backBtn.addEventListener('click', closeStudentAssignmentDetails);
  }

  function updateSelectedFileDisplay(file) {
    selectedAssignmentFile = file;
    if (file) {
      if (selectedName) selectedName.textContent = file.name;
      if (selectedSize) {
        const kb = Math.round(file.size / 1024);
        selectedSize.textContent = kb > 1024 ? `(${Math.round(kb / 1024 * 10) / 10} MB)` : `(${kb} KB)`;
      }
      if (selectedBar) selectedBar.style.display = 'flex';
    } else {
      if (fileInput) fileInput.value = '';
      if (selectedBar) selectedBar.style.display = 'none';
    }
  }

  if (dropZone && fileInput) {
    dropZone.addEventListener('click', () => fileInput.click());

    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.style.borderColor = '#0d9488';
      dropZone.style.background = '#f0fdfa';
    });

    dropZone.addEventListener('dragleave', (e) => {
      e.preventDefault();
      dropZone.style.borderColor = '#cbd5e1';
      dropZone.style.background = '#f8fafc';
    });

    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.style.borderColor = '#cbd5e1';
      dropZone.style.background = '#f8fafc';
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const file = e.dataTransfer.files[0];
        validateAndSetFile(file);
      }
    });

    fileInput.addEventListener('change', () => {
      if (fileInput.files && fileInput.files.length > 0) {
        validateAndSetFile(fileInput.files[0]);
      }
    });
  }

  function validateAndSetFile(file) {
    if (!file) return;
    const ext = file.name.split('.').pop().toLowerCase();
    if (ext !== 'pdf' && ext !== 'zip') {
      alert('Please upload a valid .pdf document or .zip archive.');
      updateSelectedFileDisplay(null);
      return;
    }
    if (file.size > 350 * 1024 * 1024) {
      alert('File exceeds the 350 MB limit. Please select a smaller archive or PDF.');
      updateSelectedFileDisplay(null);
      return;
    }
    updateSelectedFileDisplay(file);
  }

  if (clearBtn) {
    clearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      updateSelectedFileDisplay(null);
    });
  }

  if (submitBtn) {
    submitBtn.addEventListener('click', async () => {
      if (!selectedAssignmentFile) {
        alert('Please select a PDF report or repository ZIP file first.');
        return;
      }

      if (uploadCard) uploadCard.style.display = 'none';
      if (resultsCard) resultsCard.style.display = 'none';
      if (loadingContainer) loadingContainer.style.display = 'block';

      const formData = new FormData();
      formData.append('submissionFile', selectedAssignmentFile);
      if (activeStudentAssignmentId) {
        formData.append('assignmentId', activeStudentAssignmentId);
      }

      try {
        const endpoint = activeStudentAssignmentId
          ? `/api/assignment/${encodeURIComponent(activeStudentAssignmentId)}/review`
          : '/api/assignment/review';

        const res = await fetch(endpoint, {
          method: 'POST',
          body: formData
        });

        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Review evaluation failed');
        }

        renderAssignmentReviewResults(data.review);
      } catch (err) {
        alert('Evaluation error: ' + (err.message || 'Server could not evaluate draft'));
        if (loadingContainer) loadingContainer.style.display = 'none';
        if (uploadCard) uploadCard.style.display = 'block';
      }
    });
  }

  if (reviewAgainBtn) {
    reviewAgainBtn.addEventListener('click', () => {
      updateSelectedFileDisplay(null);
      if (resultsCard) resultsCard.style.display = 'none';
      if (uploadCard) uploadCard.style.display = 'block';
    });
  }

  // Load initial assignments
  loadStudentAssignments();
}

function renderAssignmentReviewResults(review) {
  const loadingContainer = document.getElementById('assignmentReviewLoading');
  const resultsCard = document.getElementById('assignmentReviewResults');
  if (loadingContainer) loadingContainer.style.display = 'none';
  if (!resultsCard) return;

  const score = Math.max(1, Math.min(10, Number(review.readiness_score) || 5));
  const scoreValEl = document.getElementById('assignmentReadinessScoreVal');
  const readinessBadge = document.getElementById('assignmentReadinessBadge');
  const readinessBar = document.getElementById('assignmentReadinessBar');

  if (scoreValEl) scoreValEl.textContent = score;

  if (readinessBar) {
    readinessBar.style.width = `${score * 10}%`;
    if (score >= 8) {
      readinessBar.style.background = '#10b981';
      if (readinessBadge) {
        readinessBadge.style.background = '#dcfce7';
        readinessBadge.style.color = '#15803d';
        readinessBadge.style.borderColor = '#86efac';
      }
    } else if (score >= 5) {
      readinessBar.style.background = '#0284c7';
      if (readinessBadge) {
        readinessBadge.style.background = '#e0f2fe';
        readinessBadge.style.color = '#0369a1';
        readinessBadge.style.borderColor = '#bae6fd';
      }
    } else {
      readinessBar.style.background = '#ef4444';
      if (readinessBadge) {
        readinessBadge.style.background = '#fee2e2';
        readinessBadge.style.color = '#991b1b';
        readinessBadge.style.borderColor = '#fca5a5';
      }
    }
  }

  // Missing Requirements
  const missingList = document.getElementById('assignmentMissingList');
  if (missingList) {
    missingList.innerHTML = '';
    const items = Array.isArray(review.missing_requirements) ? review.missing_requirements : [];
    if (items.length === 0) {
      const li = document.createElement('li');
      li.textContent = 'All mandatory requirements detected in draft.';
      li.style.color = '#15803d';
      missingList.appendChild(li);
    } else {
      items.forEach(req => {
        const li = document.createElement('li');
        li.textContent = req;
        missingList.appendChild(li);
      });
    }
  }

  // Common Pitfalls
  const pitfallsList = document.getElementById('assignmentPitfallsList');
  if (pitfallsList) {
    pitfallsList.innerHTML = '';
    const items = Array.isArray(review.common_pitfalls_found) ? review.common_pitfalls_found : [];
    if (items.length === 0) {
      const li = document.createElement('li');
      li.textContent = 'No obvious algorithmic pitfalls or antipatterns found.';
      li.style.color = '#15803d';
      pitfallsList.appendChild(li);
    } else {
      items.forEach(p => {
        const li = document.createElement('li');
        li.textContent = p;
        pitfallsList.appendChild(li);
      });
    }
  }

  // Socratic Hints
  const hintsList = document.getElementById('assignmentHintsList');
  if (hintsList) {
    hintsList.innerHTML = '';
    const items = Array.isArray(review.socratic_hints) ? review.socratic_hints : [];
    if (items.length === 0) {
      const li = document.createElement('li');
      li.textContent = 'Keep testing with diverse edge cases to verify algorithmic invariants.';
      hintsList.appendChild(li);
    } else {
      items.forEach(h => {
        const li = document.createElement('li');
        li.textContent = h;
        hintsList.appendChild(li);
      });
    }
  }

  resultsCard.style.display = 'block';
}
