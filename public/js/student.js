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

  if (loginScreen) loginScreen.style.display = 'block';
  if (hubScreen) hubScreen.style.display = 'none';
  if (standbyScreen) standbyScreen.style.display = 'none';
  if (checkpointScreen) checkpointScreen.style.display = 'none';
}

function showStudentHub(identity) {
  const loginScreen = document.getElementById('studentLoginScreen');
  const hubScreen = document.getElementById('studentHubScreen');
  const standbyScreen = document.getElementById('studentStandbyScreen');
  const checkpointScreen = document.getElementById('studentCheckpointScreen');

  if (loginScreen) loginScreen.style.display = 'none';
  if (hubScreen) hubScreen.style.display = 'block';
  if (standbyScreen) standbyScreen.style.display = 'none';
  if (checkpointScreen) checkpointScreen.style.display = 'none';

  const nameText = document.getElementById('hubStudentName');
  const idText = document.getElementById('hubStudentId');
  if (nameText) nameText.textContent = identity.fullName || `Student ${identity.studentId}`;
  if (idText) idText.textContent = identity.studentId;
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
      padding: 0.75rem 0.9rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 0.8rem;
      box-shadow: ${course.isLiveNow ? '0 2px 10px rgba(21, 128, 61, 0.12)' : 'none'};
      transition: all 0.2s ease;
    `;

    const left = document.createElement('div');
    left.style.maxWidth = '68%';

    const titleRow = document.createElement('div');
    titleRow.style.fontSize = '0.85rem';
    titleRow.style.fontWeight = '700';
    titleRow.style.display = 'flex';
    titleRow.style.alignItems = 'center';
    titleRow.style.gap = '0.4rem';

    if (course.isLiveNow) {
      titleRow.innerHTML = `
        <span style="display:inline-block; width:8px; height:8px; border-radius:50%; background:var(--accent-emerald); box-shadow:0 0 8px var(--accent-emerald); flex-shrink: 0;"></span>
        <span style="color:var(--accent-emerald); font-weight:800;">${course.courseId}</span>
        <span style="color: var(--text-main); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${course.courseName}</span>
      `;
    } else {
      titleRow.innerHTML = `
        <span style="color:var(--text-muted);">${course.courseId}</span>
        <span class="text-subtle" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${course.courseName}</span>
      `;
    }

    const subRow = document.createElement('div');
    subRow.className = 'text-subtle';
    subRow.style.fontSize = '0.72rem';
    subRow.style.marginTop = '0.2rem';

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
    if (course.isLiveNow && course.activePin) {
      const joinBtn = document.createElement('button');
      joinBtn.type = 'button';
      joinBtn.className = 'btn btn-primary';
      joinBtn.style.padding = '0.45rem 0.75rem';
      joinBtn.style.fontSize = '0.78rem';
      joinBtn.style.fontWeight = '700';
      joinBtn.style.whiteSpace = 'nowrap';
      joinBtn.innerHTML = `Join (PIN ${course.activePin}) ➔`;
      joinBtn.addEventListener('click', () => {
        joinLectureWithPin(course.activePin);
      });
      right.appendChild(joinBtn);
    } else {
      const badge = document.createElement('span');
      badge.className = 'text-subtle';
      badge.style.fontSize = '0.68rem';
      badge.style.border = '1px solid var(--border-color)';
      badge.style.padding = '0.2rem 0.45rem';
      badge.style.borderRadius = '4px';
      badge.style.whiteSpace = 'nowrap';
      badge.textContent = 'No Live Session';
      right.appendChild(badge);
    }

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
    }
  });
}

function setupEventListeners() {
  // Step 1: Student Login Form
  const loginForm = document.getElementById('studentLoginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const studentIdInput = document.getElementById('loginStudentId');
      const studentId = studentIdInput ? studentIdInput.value.trim() : '';
      if (!studentId) {
        alert('Please enter your Student ID.');
        return;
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
    });
  }

  // Demo Quick Select Chips
  const demoChips = document.querySelectorAll('.demo-chip');
  demoChips.forEach(chip => {
    chip.addEventListener('click', () => {
      const id = chip.getAttribute('data-id');
      const loginInput = document.getElementById('loginStudentId');
      if (loginInput) loginInput.value = id;
      if (loginForm) {
        loginForm.requestSubmit ? loginForm.requestSubmit() : loginForm.dispatchEvent(new Event('submit'));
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
  window.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'EDUFLOW_LECTURER_SESSION') {
      if (studentInfo && studentInfo.studentId) {
        fetchStudentEnrolledCourses(studentInfo.studentId);
      }
      if (currentPin && currentPin === event.data.pin) {
        const nameEl = document.getElementById('standbyCourseName');
        if (nameEl) nameEl.textContent = event.data.courseName;
        const detailsEl = document.getElementById('standbyLessonDetails');
        if (detailsEl) {
          detailsEl.textContent = `Lesson ${event.data.lessonNumber}: ${event.data.lessonTitle || ''} • Room ${event.data.room} • ${event.data.lecturerName}`;
        }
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

    // Switch to Standby Screen
    document.getElementById('studentHubScreen').style.display = 'none';
    document.getElementById('studentLoginScreen').style.display = 'none';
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

function onCheckpointTriggered(checkpointData) {
  activeCheckpoint = checkpointData;

  // Stale Push Protection: If elapsed > 45s, drop it
  const elapsedSec = (Date.now() + serverTimeOffset - checkpointData.serverTime) / 1000;
  if (elapsedSec > 45) {
    console.warn('Dropped stale checkpoint notification');
    return;
  }

  // 1. Play Audible Alert Chime
  playCheckpointChime();

  // 2. Trigger Haptic Vibration
  if (navigator.vibrate) {
    navigator.vibrate([300, 150, 300, 150, 500]);
  }

  // 3. Dispatch System Notification (Lock Screen / Notification Bar)
  dispatchSystemNotification(checkpointData);

  // 4. Switch UI to active checkpoint modal
  document.getElementById('studentStandbyScreen').style.display = 'none';
  document.getElementById('studentCheckpointScreen').style.display = 'block';
  document.getElementById('checkpointPromptView').style.display = 'block';
  document.getElementById('checkpointSamplingView').style.display = 'none';
  document.getElementById('checkpointResultView').style.display = 'none';

  document.getElementById('checkpointNumberTitle').textContent = `Attendance Check #${checkpointData.checkpointIndex}`;
}

/**
 * Dispatches a native browser/OS push notification banner
 */
function dispatchSystemNotification(checkpointData) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  const title = `EduFlow: בדיקת נוכחות פעילה! ⚡`;
  const options = {
    body: `המרצה פתח בדיקת נוכחות (#${checkpointData.checkpointIndex}) - היכנס לדגימת נוכחות (45 שניות)!`,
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
    if (title) title.innerHTML = '🔔 התראות פוש פעילות ✓';
    if (statusText) statusText.textContent = 'הטלפון ירטוט ויצלצל בכיס כשהמרצה בודק נוכחות';
    if (btn) {
      btn.textContent = 'פעיל ✓';
      btn.className = 'btn btn-outline';
      btn.style.borderColor = 'var(--accent-emerald)';
      btn.style.color = 'var(--accent-emerald)';
      btn.disabled = true;
    }
  } else if (Notification.permission === 'denied') {
    banner.style.borderColor = 'rgba(220, 38, 38, 0.4)';
    banner.style.background = 'rgba(220, 38, 38, 0.08)';
    if (title) title.innerHTML = '🔕 התראות חסומות בדפדפן';
    if (statusText) statusText.textContent = 'אפשר התראות בהגדרות הדפדפן כדי שהטלפון יתריע בכיס';
    if (btn) {
      btn.textContent = 'חסום 🔒';
      btn.disabled = true;
    }
  } else {
    banner.style.borderColor = 'var(--accent-cyan)';
    banner.style.background = 'var(--bg-secondary)';
    if (title) title.innerHTML = '🔔 הפעל התראות פוש (מומלץ)';
    if (statusText) statusText.textContent = 'קבל רטט וצלצול במסך הנעילה כשהמרצה בודק נוכחות';
    if (btn) {
      btn.textContent = 'הפעל עכשיו';
      btn.className = 'btn btn-cyan';
      btn.disabled = false;
    }
  }
}

function onCheckpointClosed(stoppedByLecturer) {
  const activePrompt = document.getElementById('checkpointPromptView');
  const activeSampling = document.getElementById('checkpointSamplingView');

  if ((activePrompt && activePrompt.style.display !== 'none') || 
      (activeSampling && activeSampling.style.display !== 'none')) {
    if (stoppedByLecturer) {
      alert('Attendance check was closed early by the lecturer.');
    } else {
      alert('Attendance check window has closed (45s window expired).');
    }
    returnToStandby();
  }
}

async function startAcousticVerification() {
  if (!activeCheckpoint) return;

  // Switch to 3-second animated countdown
  document.getElementById('checkpointPromptView').style.display = 'none';
  document.getElementById('checkpointSamplingView').style.display = 'block';

  const countdownText = document.getElementById('samplingCountdown');
  countdownText.textContent = '3';

  // Check demo simulation toggle (Simulate Hallway)
  const isSimulatedHallway = document.getElementById('simulateHallwayToggle') ? 
    document.getElementById('simulateHallwayToggle').checked : false;

  try {
    // 3-second raw audio capture via Web Audio API
    const sampleResult = await dspClient.captureSample(3000, (remainingSec) => {
      countdownText.textContent = remainingSec > 0 ? remainingSec.toString() : '1';
    });

    countdownText.textContent = '...';

    // Send payload to server
    const payload = {
      pin: currentPin,
      studentId: studentInfo.studentId,
      checkpointIndex: activeCheckpoint.checkpointIndex,
      timestampStart: sampleResult.timestampStart,
      timestampStop: sampleResult.timestampStop,
      serverTimeOffset,
      dominantPeaks: sampleResult.dominantPeaks,
      normalizedSpectrum: sampleResult.normalizedSpectrum,
      sampleRate: sampleResult.sampleRate || (dspClient.audioCtx ? dspClient.audioCtx.sampleRate : 44100),
      isSimulatedHallway
    };

    const res = await fetch('/api/attendance/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const verifyResult = await res.json();
    showVerificationResult(verifyResult);

  } catch (err) {
    console.error('Verification error:', err);
    alert('Microphone error during acoustic capture. Please retry.');
    returnToStandby();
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

  const diagSnippet = `
    <div style="margin-top: 0.8rem; padding: 0.5rem; background: rgba(0,0,0,0.2); border-radius: 6px; font-size: 0.72rem; font-family: var(--font-mono); text-align: left; color: var(--text-subtle);">
      <div>🔬 <strong>Classroom Acoustic Diagnostics:</strong></div>
      <div>Score: Cosine ${(result.cosineSimilarity !== undefined ? (result.cosineSimilarity * 100).toFixed(1) : 0)}% | Overlap ${(result.peakOverlapRatio !== undefined ? (result.peakOverlapRatio * 100).toFixed(0) : 0)}%</div>
      <div>Sample Rate: Student ${(result.studentSampleRate || 44100) / 1000}kHz / Host ${(result.hostSampleRate || 48000) / 1000}kHz</div>
    </div>
  `;

  if (result.isVerified) {
    card.className = 'result-card success';
    card.innerHTML = `
      <div style="font-size: 3rem; margin-bottom: 0.5rem;">✅</div>
      <h2 class="text-emerald" style="font-size: 1.5rem; margin-bottom: 0.3rem;">Verified in Classroom</h2>
      <p style="font-size: 1.1rem; font-weight: 700; color: var(--text-main);">${result.confidenceScore}% Confidence Score</p>
      <p class="text-muted" style="font-size: 0.85rem; margin-top: 0.5rem;">Room acoustic harmonics verified against lecturer host.</p>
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
  document.getElementById('studentCheckpointScreen').style.display = 'none';
  document.getElementById('studentStandbyScreen').style.display = 'block';
  activeCheckpoint = null;
}
