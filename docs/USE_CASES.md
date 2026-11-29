# Use Cases & User Journeys
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Standard:** IEEE 1362 Concept of Operations / Agile Action Flows | **Date:** November 2026

---

## 1. System Actors

| Actor | Classification | Role Description |
| :--- | :--- | :--- |
| **Lecturer** | Primary Host | Controls session lifecycle, initiates acoustic checkpoints, moderates Q&A with dual sorting, launches polls, reviews pace feedback, manages assignments, and triggers AI summaries. |
| **In-Person Student** | Primary Client | Enrolled attendee located physically inside the lecture hall; verifies acoustic presence, participates in polls, asks questions, provides pace feedback, and reviews homework drafts. |
| **Remote Student (Hybrid)** | Secondary Client | Student authorized to attend via Zoom/Teams; bypasses acoustic verification using an instructor-issued session passcode. |
| **Hesitant Student** | Client Persona | In-class attendee utilizing anonymous question masking to seek clarification without peer intimidation. |
| **Department Auditor** | Administrative Reviewer | Audits cryptographic attendance logs, quorum calculations, and gradebook spreadsheet exports. |

---

## 2. Interaction Overview & Visual Workspace

![Lecturer Live Session Cockpit](./assets/screenshot_lecturer_cockpit.jpg)

```mermaid
flowchart TD
    A["1. Student Enters Lecture Hall"] --> B["2. Scan QR or Enter 4-Digit PIN"]
    B --> C["3. NTP Handshake & Standby Mode"]
    C --> D{"Active Lecture Event"}
    
    D -->|Push Notification| E["4. Acoustic Checkpoint (3s Sample)"]
    E --> F["5. 3-Tier Verification (Present)"]
    
    D -->|Real-Time Activity| G["6. Interactive Engagement Tabs"]
    G --> H["Ask / Upvote Questions (Dual Sorting, Anon / Public)"]
    G --> I["Answer 30s Micro-Polls & Word Clouds"]
    G --> J["Tap Discreet Pace Feedback"]
    
    D -->|Homework Draft| K["7. Socratic Assignment Review (ZIP / PDF)"]
    
    F --> L["8. Lecture Concludes (Fail-Open or Quorum)"]
    G --> L
    L --> M["9. Post-Session Multimodal AI Summary & Forum"]
```

---

## 3. Step-by-Step Action-Oriented Use Cases

### UC-01: Session Creation & Scheduler Arming
* **Primary Actor:** Lecturer
* **Preconditions:** Lecturer navigates to `lecturer.html` on a host computer connected to the room display.
* **Main Action Flow:**
  1. Lecturer selects course (`CS101`) and lesson from the dropdown menu, or uploads a custom class roster via the "Upload Excel Roster" button.
  2. Lecturer clicks "Start Session".
  3. System initializes a unique room namespace on the WebSocket gateway.
  4. System generates a random 4-digit PIN (e.g., `4996`) and a matching high-resolution QR code.
  5. System arms an automated Poisson-distributed timer for $N$ random checkpoints across the scheduled lecture duration.
  6. Lecturer dashboard displays the active PIN prominently on the projector display.
* **Alternate Flow (Manual Checkpoint):** Lecturer clicks "Verify Presence Now" at any point to trigger an immediate unscheduled checkpoint.

---

### UC-02: Student Join, PWA Gate & NTP Synchronization
* **Primary Actor:** In-Person Student
* **Preconditions:** Lecturer has initiated an active session; student opens `student.html` on a mobile device.
* **Main Action Flow:**
  1. Student scans the classroom QR code or manually inputs their Student ID (`20102`) and the 4-digit PIN (`4996`).
  2. System detects the client operating environment. If iOS Safari is detected in non-standalone mode, the system presents the "Add to Home Screen" gate modal (`display-mode: standalone`).
  3. Student taps "Continue" (or launches the standalone PWA from the home screen).
  4. Client initiates a multi-ping HTTP handshake with the server to compute the bidirectional clock skew (`serverTimeOffset`).
  5. System validates the student ID against the enrolled course roster, issues a JWT device binding token, and transitions the client to Standby Mode.
  6. Student screen confirms "PWA Standby: Active" with a green status indicator.
* **Exception Flow (Invalid PIN):** Student inputs an incorrect PIN; system highlights the input field in red, displays an inline error banner, and prompts re-entry.

---

### UC-03: Autonomous Acoustic Presence Verification (3-Tier Waterfall)
* **Primary Actor:** In-Person Student & Lecturer Host
* **Preconditions:** Session is active; automated checkpoint timer fires or lecturer clicks "Verify Presence Now".
* **Main Action Flow:**
  1. Server broadcasts an urgent 25-second active window via RFC 8292 VAPID Web Push and WebSocket event `checkpoint_started`.
  2. Lecturer host opens a 25-second continuous rolling circular buffer capturing 50ms speech energy frames and 50Hz standardized room baseline slices.
  3. Student mobile device vibrates and displays the 25-second countdown modal with button "Verify Presence (3s)".
  4. Student taps "Verify Presence".
  5. Client Web Audio API opens the microphone with `{ echoCancellation: false }` and samples a 3-second audio window.
  6. Client computes 60 frames (50ms each) of 300Hz-2500Hz bandpass energy alongside a 512-bin FFT frequency spectrum.
  7. Client transmits the payload to `POST /api/session/{pin}/verify-acoustic`.
  8. Server extracts the temporally matching 3-second slice from the host rolling buffer using the student's normalized timestamp.
  9. Server executes Stage 1 evaluation: computes Lagged Pearson Cross-Correlation ($r$) across $\pm 8$ frames ($\pm 400\text{ms}$).
  10. If $r \ge 0.60$, server returns HTTP 200 `STAGE_1_VERIFIED`. Student device immediately terminates microphone tracks, displays a clean pass badge ("Verified via Stage 1 (Speech Cadence)"), and automatically returns to Standby Mode after 3 seconds.
  11. If speech was absent, server transitions to Stage 2: extracts stationary room resonances (150Hz-450Hz) and computes Cosine Similarity.
  12. If Cosine Similarity $\ge 60\%$ and mid-high formants are verified, server returns HTTP 200 `STAGE_1_VERIFIED`, client terminates microphone tracks, displays "Verified via Stage 2 (Room Resonance)", and automatically returns to Standby Mode after 3 seconds.
  13. Lecturer dashboard increments the live "Present" metric and marks the student green on the real-time roster.
* **Alternate Flow (Stage 3 Beacon Fallback):** If Stages 1 and 2 are inconclusive, the host automatically plays a 400ms chord (1850Hz, 2450Hz, 3100Hz) at second 20.0 with $1/N$ dynamic gain. The student client captures an 800ms window, validates relative SNR $\ge 5.0\text{dB}$, displays "Verified via Stage 3 (Acoustic Beacon)", and returns to Standby Mode.

| Student Checkpoint Trigger (Mobile PWA) | Clean Verification Result (Stage 1 Pass) |
| :---: | :---: |
| <img src="./assets/screenshot_student_checkpoint.jpg" width="240" alt="Student Checkpoint Prompt"/> | <img src="./assets/screenshot_student_verified.jpg" width="240" alt="Student Verified Screen"/> |

---

### UC-04: Closed-Door Hallway Spoof Rejection
* **Primary Actor:** Absent / Hallway Student
* **Preconditions:** Student attempts verification while standing in an exterior hallway outside the lecture hall door.
* **Main Action Flow:**
  1. Student receives the checkpoint push notification and taps "Verify Presence".
  2. Client records a 3-second audio sample and posts the FFT spectrum to the server.
  3. Server executes Stage 1: speech cadence fails due to hallway acoustic isolation.
  4. Server executes Stage 2: evaluates frequency distribution. The Muffled Door Barrier Gate detects heavy low-frequency bass leakage while formants above $500\text{Hz}$ are severely attenuated.
  5. System flags acoustic obstruction, hard-caps the confidence score at $\le 28\%$, and marks status `ACOUSTIC_MISMATCH`.
  6. Server returns HTTP 200 with status `ACOUSTIC_MISMATCH`. Student screen displays a clean red cross failure card with an active "Retry Verification" button (functional strictly while the 25-second window remains active).
  7. Student status remains `ABSENT` on the lecturer roster.

---

### UC-05: Quorum Attendance Evaluation & Fail-Open Finalization
* **Primary Actor:** In-Person Student & Lecturer
* **Preconditions:** Lecturer runs a lecture session with scheduled checkpoints.
* **Main Action Flow (Quorum Attendance):**
  1. Lecturer schedules 3 random checkpoints ($N = 3$) across a 90-minute lecture.
  2. Student passes Checkpoint 1 during minute 15. Status: 1/1 verified.
  3. Student temporarily leaves the hall to visit the restroom during minute 50.
  4. Checkpoint 2 triggers during minute 52; student does not respond within the 25-second window. Status: 1/2 verified.
  5. Student returns to class and successfully verifies Checkpoint 3 during minute 78. Status: 2/3 verified.
  6. Lecturer clicks "End Lesson".
  7. SessionCoordinator applies the quorum rule: $\text{Verified Count} \ge \lceil N / 2 \rceil$ (2 passes out of 3 meets threshold).
  8. System marks the student's final lesson status as `PRESENT`.
* **Alternate Flow (Fail-Open Zero-Checkpoint Protection):** If a lecturer delivers a lecture and clicks "End Lesson" without having triggered any checkpoints ($N = 0$), the system invokes the institutional Fail-Open policy: all enrolled students are automatically granted 100% presence to protect students from unannounced absence penalties.

---

### UC-06: Anti-Proxy Single-Device Enforcement
* **Primary Actor:** Fraudulent User / Student Friend
* **Preconditions:** Student A is absent from class and shares their login credentials with Student B in the lecture hall.
* **Main Action Flow:**
  1. Student B enters Student A's ID on a second device to simulate their attendance.
  2. Server receives the login request, generates a new JWT device token, and invalidates Student A's previous session token.
  3. Server logs a device migration security audit event for Student A.
  4. If multiple rapid device migrations occur across distinct browser fingerprints, the system locks the account and flags the entry on the lecturer dashboard as `SUSPECTED_PROXY`.
  5. The student must request manual lecturer clearance to re-enable verification.

---

### UC-07: In-Situ Micro-Poll Execution
* **Primary Actor:** Lecturer
* **Preconditions:** Lecturer identifies a concept check moment during the lecture.
* **Main Action Flow:**
  1. Lecturer clicks "New Poll" on the live dashboard.
  2. Lecturer selects "Multiple Choice", types prompt "Worst-case time complexity of QuickSort?", enters 4 options, and clicks "Broadcast Now".
  3. System broadcasts event `poll_active` with a 30-second TTL to all connected student PWAs.
  4. Student mobile devices vibrate and display an overlay modal showing the question and options with an animated 30s countdown.
  5. Student taps option "O(N^2)". Client disables options to prevent double-voting and sends `submit_poll_vote`.
  6. Server PollEngine verifies single-vote token constraint, increments the tally, and streams live aggregated percentages to the lecturer dashboard.
  7. Lecturer screen updates the Chart.js horizontal bar chart in real time.
  8. Countdown reaches 0: voting locks, student screens display the correct answer explanation, and final distributions are logged to session memory.

---

### UC-08: Interactive Word Cloud Icebreaker
* **Primary Actor:** Lecturer & In-Person Students
* **Preconditions:** Lecturer begins a new topic and seeks immediate cohort sentiment.
* **Main Action Flow:**
  1. Lecturer selects "Word Cloud" from the poll launcher, enters prompt "What is the primary challenge in distributed systems?", and clicks "Broadcast".
  2. Student PWAs display a single-word input field (maximum 20 characters).
  3. Students type terms (e.g., "Latency", "Consensus", "Partition") and tap "Submit Word".
  4. Server normalizes strings (case-insensitive trimming) and recalculates term frequencies.
  5. Lecturer display updates an animated SVG word cloud in real time, expanding the font size of popular terms.
  6. Lecturer clicks any inappropriate outlier word directly on the display to suppress it from the live visualization.

---

### UC-09: Live Anonymous Q&A Backchannel, Upvoting & Dynamic Sorting
* **Primary Actor:** Hesitant Student, Peers & Lecturer
* **Preconditions:** Student encounters a point of confusion during complex derivation.
* **Main Action Flow:**
  1. Student opens the "Live Q&A" tab on their PWA.
  2. Student types "Why does Dijkstra fail on negative cycles?", checks the "Ask Anonymously" toggle, and clicks "Post Question".
  3. System masks the student identity to "Anonymous Student", assigns a unique question ID, and broadcasts event `question_posted`.
  4. Question appears instantly on all student feeds and the lecturer's moderation queue.
  5. Multiple classmates review the query and tap the "Upvote" button.
  6. Server registers upvotes, enforces a single upvote per token, and dynamically recalculates question ranks.
  7. Lecturer selects between two sorting modes on the cockpit:
     - **Sort by Upvotes:** Questions rank dynamically by peer upvotes; the top difficulty surfaces first.
     - **Sort by Newest:** Questions sort chronologically by submission time, ensuring freshly posed questions appear immediately.
  8. Lecturer addresses the question verbally, clicks "Mark Answered" on the dashboard, and the status updates across all student devices.
  9. Lecturer can also click "Pin" to anchor a critical announcement or "Dismiss" to remove off-topic submissions.

---

### UC-10: Silent Lecture Pace Feedback
* **Primary Actor:** In-Person Student
* **Preconditions:** Lecturer is progressing through slides too rapidly.
* **Main Action Flow:**
  1. Student taps the "Too Fast" button on the persistent PWA pace widget.
  2. Client dispatches `submit_pace_feedback` with sentiment `too_fast`.
  3. System registers the sentiment anonymously without notifying adjacent peers.
  4. Server PaceMeterController incorporates the vote into a 5-minute rolling exponential decay window.
  5. Lecturer dashboard discreetly updates the Pace Gauge needle into the amber "Too Fast" zone and recommends "Slow Down Pace".
  6. Lecturer adjusts teaching cadence; as the 5-minute decay window elapses without new negative taps, the gauge smoothly returns to "Good Pace".

---

### UC-11: Post-Session Multimodal AI Video & Q&A Summarizer
* **Primary Actor:** Lecturer
* **Preconditions:** Lecture concludes; lecturer has an MP4 or MP3 recording of the session (3-5 minutes).
* **Main Action Flow:**
  1. Lecturer navigates to the "Post-Lecture AI" tab on the dashboard.
  2. Lecturer drags and drops the recorded lecture video file into the upload zone and clicks "Generate AI Summary".
  3. Server extracts the session Q&A interaction log, computes question timestamps relative to `sessionStartTime`, and constructs a structured multimodal prompt.
  4. Server uploads the media file to the Google Gemini File API with explicit MIME type headers and dispatches `generateContent` via `gemini-3.5-flash-lite`.
  5. Gemini model processes audio/video alongside question timeline context and returns structured JSON conforming to the 5-part schema.
  6. Server parses the JSON, validates schema integrity, and deletes temporary upload files from cloud storage.
  7. Lecturer dashboard renders five clean interactive cards:
     - **Student Announcement Email (TL;DR):** Ready for 1-click clipboard copying.
     - **Smart Chapters:** Timestamped topic list with direct playback references.
     - **Confusion Hotspots:** Highlights specific video timestamps where student question volume spiked.
     - **Action Items:** Recommended code examples and follow-ups for the next session.
     - **Extracted Glossary:** Key technical terminology introduced during class.

![Post-Lecture AI Video Summarizer](./assets/screenshot_ai_summarizer.jpg)

---

### UC-12: Gradebook Spreadsheet Export
* **Primary Actor:** Lecturer
* **Preconditions:** Lecture is finalized.
* **Main Action Flow:**
  1. Lecturer clicks "Export Excel Roster" on the top navigation bar.
  2. SheetJS library compiles session data from client memory: enrolled student list, attendance status (Present, Late, Absent, Zoom), acoustic confidence scores, checkpoint timestamps, quiz scores, and Q&A participation count.
  3. Client generates a formatted workbook (`CS101_Lesson_4_Attendance.xlsx`) and initiates a local browser download.
  4. Operation completes 100% client-side without external cloud dependency.

---

### UC-13: Offline Classroom Operation (Store & Forward)
* **Primary Actor:** In-Person Student & Lecturer
* **Preconditions:** Lecture hall experiences complete cellular and Wi-Fi network disconnection.
* **Main Action Flow:**
  1. Lecturer verbally announces a manual checkpoint window.
  2. Students keep their standalone PWA open in the foreground.
  3. Client PWA detects offline state, activates the 3-second acoustic FFT sampler locally, and stores the cryptographic acoustic vector in browser `IndexedDB`.
  4. Students submit questions and pace taps, which the OfflineSyncManager queues in local storage.
  5. Upon leaving the lecture hall and regaining network connectivity, the Service Worker detects connection restoration and dispatches queued payloads to the server.
  6. Lecturer roster retroactively synchronizes all verified timestamps.

---

### UC-14: Remote Zoom / Hybrid Participation
* **Primary Actor:** Remote Student
* **Preconditions:** Lecturer enables "Hybrid Mode" in session settings and configures a secret passcode (`ZOOM101`).
* **Main Action Flow:**
  1. Remote student opens `student.html` from home.
  2. In the attendance tab, the student expands "Attending Remotely via Zoom?".
  3. Student enters the passcode `ZOOM101` and clicks "Verify".
  4. Server validates the passcode against session configuration.
  5. Student is marked `Present (Zoom)` on the lecturer dashboard, distinguishing remote participants from physically verified in-room attendees.

---

### UC-15: Manual Instructor Override
* **Primary Actor:** Lecturer
* **Preconditions:** An in-room student's phone battery died during lecture, preventing automated verification.
* **Main Action Flow:**
  1. Student approaches the lecturer at the end of class.
  2. Lecturer navigates to the "Attendance Roster" view on the dashboard.
  3. Lecturer locates the student's entry (currently marked `Absent`), clicks the status dropdown, and selects "Manual: Present".
  4. System prompts the lecturer for an audit reason (e.g., "Device battery failure confirmed").
  5. Status updates to `Present (Manual Override)` in both the active UI and exported Excel gradebook.

---

### UC-16: Post-Lecture Asynchronous Forum Access
* **Primary Actor:** In-Person Student
* **Preconditions:** Session has ended; lecture Q&A thread has been archived to SQLite database.
* **Main Action Flow:**
  1. Student opens `student.html` from home and selects their enrolled course (`CS101`).
  2. Student taps "Forum & Attendance".
  3. System renders the 24/7 Course Portal displaying historical attendance statistics and past lecture Q&A threads.
  4. Student browses resolved questions, reviews instructor answers, and submits a follow-up query for the upcoming recitation.

---

### UC-17: Pre-Submission Socratic Assignment Draft Review
* **Primary Actor:** In-Person Student & Lecturer
* **Preconditions:** Lecturer has published a course assignment with a specification document and hidden grading rubric.
* **Main Action Flow:**
  1. **Student selects assignment:** In the mobile PWA, student navigates to the "Homework" tab. Assignments load automatically for the student's enrolled course. Student clicks an assignment to inspect due dates, description, and direct "Open" / "Download" specification links.
  2. **Uploads draft (ZIP / PDF):** Student taps the upload dropzone and selects their pre-submission draft (a single `.pdf` derivation document or a repository `.zip` archive, supported up to 350 MB).
  3. **System processes draft in memory (~15 seconds):** Client transmits the file to `POST /api/assignment/:id/review`. The backend in-memory extractor parses the archive, applies directory blacklists (`.git`, `node_modules`, `venv`), extracts code text within memory budgets (or uploads PDF via Gemini File API), and queries Google Gemini against the instructor's hidden rubric.
  4. **Student receives Socratic checklist:** The mobile interface renders a formative evaluation dashboard featuring an integer `readiness_score` (1-10), a checklist of missing deliverables, common pitfall warnings, and Socratic guiding questions. The AI strictly guides student reasoning without providing solutions or writing corrected code.
