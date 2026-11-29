# Testing Strategy & Quality Assurance
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Target Phase:** Unified Real-Time Classroom Suite | **Date:** November 2026

---

## 1. Requirement-to-Class Traceability Matrix

| Requirement | Description | Responsible Class(es) | Primary Test Suite | Automated Tests |
| :--- | :--- | :--- | :--- | :---: |
| **FR-01** | Session Setup, Lessons & Quorum | `SessionCoordinator` | `sessionCoordinator.test.js` | 13 |
| **FR-02 / 03** | iOS PWA Gate & Clock Sync | `PWAInstallationGate`, `PushDispatcher` | Integration / Client E2E | Manual / PWA |
| **FR-04 / 05** | Raw Audio & 25s Rolling Buffer | `AudioDSPClient`, `RollingBufferManager` | `rollingBuffer.test.js` | 2 |
| **FR-06** | 3s FFT & Zero Raw Audio Storage | `AudioDSPClient`, `AcousticComparator` | `acousticComparator.test.js` | 12 |
| **FR-07** | 3-Tier Acoustic Waterfall Engine | `AcousticComparator` | `acousticComparator.test.js` | Included above |
| **FR-08** | Restroom Quorum & Fail-Open | `SessionCoordinator` | `sessionCoordinator.test.js` | Included above |
| **FR-09** | Single-Session Device Binding | `SessionCoordinator`, `DeviceBindingService` | `sessionCoordinator.test.js` | Included above |
| **FR-10** | Offline Spreadsheet Export | `SessionCoordinator`, `SpreadsheetExporter` | `sessionCoordinator.test.js` | Included above |
| **FR-11** | Q&A Backchannel, Upvoting & Sort | `QAManager` | `qaManager.test.js` | 4 |
| **FR-12** | In-Situ Micro-Poll & Distribution | `PollEngine` | `pollEngine.test.js` | 3 |
| **FR-13** | Dynamic Word Cloud Engine | `PollEngine` | `pollEngine.test.js` | 1 |
| **FR-14** | Silent Pace Meter (5-Min Decay) | `PaceMeter` | `paceMeter.test.js` | 4 |
| **FR-15** | ML Video & Q&A Lecture Summarizer | `MLVideoSummarizer` | `videoSummarizer.test.js` | 4 |
| **FR-16** | Socratic Assignment Reviewer | `AssignmentManager`, `LLMReviewEngine` | `assignmentManager.test.js`, `assignmentReviewer.test.js` | 13 |
| **Total** | **Comprehensive Regression Suite** | **Entire Core Engine** | **9 Test Suites** | **56 Tests** |

---

## 2. Unit Testing Specifications (56 Passing Automated Tests)

### 2.1 `AcousticComparatorTest` (`acousticComparator.test.js` - 12 Tests)
* **TC-AC-01 (In-Room Match)**: Identical vectors yield Cosine Similarity $\ge 0.95$ and Peak Overlap $\ge 80\%$, confirming verified in-room presence.
* **TC-AC-02 (Hallway / Bedroom Ambient Mismatch)**: Uncorrelated ambient room noise vs. classroom acoustics yields Cosine Similarity $\le 0.40$, returning status `ACOUSTIC_MISMATCH`.
* **TC-AC-03 (Hardware Variance & Frequency Tolerance)**: Compares normalized frequencies within $\pm 120\text{Hz}$ tolerance for multipath room reverberation, verifying physical presence.
* **TC-AC-04 (Cross-Device Sample Rate Alignment)**: Host recording at 48,000Hz (desktop PC) vs. Student recording at 44,100Hz (mobile device). Physical frequency band resampling (150Hz-2200Hz in 50Hz bins) yields Cosine Similarity $\ge 0.75$, successfully verifying presence.
* **TC-AC-05 (Closed Door / Quiet Noise Gate)**: Exterior closed-door audio yields confidence $< 30\%$, returning rejected verdict.
* **TC-AC-06 (Heavy Exterior Door Bass Leakage)**: Attenuated sound with low-frequency rumble ($<450\text{Hz}$) but absent in-room mid-high resonance ($\ge 500\text{Hz}$). The Muffled Door Barrier Gate hard-caps confidence at $\le 28\%$, rejecting the spoof attempt.
* **TC-AC-WF-01 (Scale Invariance)**: 10x amplitude difference due to variable microphone gains; Z-score normalization yields correlation $r \approx 1.0$.
* **TC-AC-WF-02 (Acoustic & Network Lag Tolerance)**: 2 frames shift (100ms) passes with correlation $r \ge 0.60$.
* **TC-AC-WF-03 (Mobile & iOS Buffer Latency)**: 5 frames shift (250ms) passes within the $\text{maxLag}=8$ search window ($\pm 400\text{ms}$).
* **TC-AC-WF-04 (Uncorrelated Noise Rejection)**: Random hallway noise is rejected with correlation $r < 0.30$.
* **TC-AC-WF-05 (Chord Local SNR Detection)**: Harmonic chord peaks with $+9\text{dB}$ SNR pass; flat and muffled signals are rejected.
* **TC-AC-WF-06 (End-to-End Waterfall Transition)**: Early exit on Stage 1 speech cadence match; automatic promotion to Stage 2 and Stage 3 on silence.

### 2.2 `AssignmentManagerTest` (`assignmentManager.test.js` - 5 Tests)
* **TC-AM-01 (Default Seed Assignments)**: Seeds initial assignments for CS101 upon instantiation.
* **TC-AM-02 (Hidden Rubric Isolation)**: `getAssignments` includes the hidden instructor rubric only when requested with `includeRubric = true` (lecturer role), stripping it for student requests.
* **TC-AM-03 (Assignment Lifecycle)**: `createAssignment` and `deleteAssignment` verify proper assignment addition and deletion.
* **TC-AM-04 (Rubric File Metadata Protection)**: Strips rubric file URLs and names from student queries while preserving them for lecturers.
* **TC-AM-05 (Invalid Deletion)**: `deleteAssignment` returns false gracefully when queried with a non-existent identifier.

### 2.3 `AssignmentReviewerTest` (`assignmentReviewer.test.js` - 8 Tests)
* **TC-AR-01 (Directory Blacklisting)**: `isBlacklistedPath` filters `.git`, `node_modules`, `venv`, `build`, and sensitive paths.
* **TC-AR-02 (File Whitelisting)**: `isWhitelistedTextFile` accepts valid source code (`.py`, `.java`, `.cpp`, `.js`, `.md`) and rejects binary executables.
* **TC-AR-03 (JSON String Extraction)**: `extractJsonString` strips markdown fences and extracts valid JSON substring payloads.
* **TC-AR-04 (In-Memory ZIP Parsing)**: `processZipSubmission` extracts text content from in-memory buffers while skipping blacklisted folders.
* **TC-AR-05 (ZIP Draft Evaluation)**: `evaluateSubmission` processes repository archives against assignment specifications and hidden rubrics, returning Socratic feedback.
* **TC-AR-06 (PDF Proof Processing)**: `evaluateSubmission` uploads PDF files via the Gemini File API and purges them immediately upon evaluation completion.
* **TC-AR-07 (Score Clamping)**: `evaluateSubmission` clamps the integer `readiness_score` between 1 and 10.
* **TC-AR-08 (Unsupported Formats)**: Rejects unsupported file extensions (.exe, .mp4) with descriptive error messages.

### 2.4 `PaceMeterTest` (`paceMeter.test.js` - 4 Tests)
* **TC-PM-01 (Anonymous Pace Ingestion)**: Ingests pace feedback anonymously without recording student identifiers.
* **TC-PM-02 (5-Minute Rolling Decay Window)**: Events registered at $t=0$ remain active at $t=2\text{min}$; at $t=6\text{min}$ with no subsequent inputs, metrics decay exponentially to $0\%$ (neutral baseline).
* **TC-PM-03 (Input Validation & Neutral Recommendation)**: Rejects invalid sentiment strings and returns a neutral recommendation when votes are balanced.
* **TC-PM-04 (Single-Vote Override)**: Multiple votes from the same student token within the decay window overwrite previous inputs, preventing spam.

### 2.5 `PollEngineTest` (`pollEngine.test.js` - 4 Tests)
* **TC-PE-01 (Single-Vote Protection)**: Student submits an option; subsequent vote attempts within the same poll session are rejected with `ALREADY_VOTED`.
* **TC-PE-02 (30-Second Countdown Timeout)**: Poll launched with 30s TTL accepts votes during $[0, 30\text{s}]$ and rejects submissions at $t=31\text{s}$ with `POLL_CLOSED`.
* **TC-PE-03 (Real-Time Aggregate Distribution)**: Ingests student votes across multiple options and calculates percentage distribution conforming to $\sum \% = 100\%$.
* **TC-WC-01 (String Normalization & Word Frequency)**: Ingests raw inputs `["Cloud", "cloud", " CLOUD "]`, trims whitespace, filters punctuation, and tallies frequency.

### 2.6 `QAManagerTest` (`qaManager.test.js` - 4 Tests)
* **TC-QA-01 (Submission & Anonymous Masking)**: Student submits a question with `isAnonymous = true`; author ID is masked as `"Anonymous Student"`.
* **TC-QA-02 (Upvote Deduplication & Dynamic Re-sorting)**: Student upvotes a question (count increments); student taps again (toggled off); questions reorder dynamically.
* **TC-QA-03 (Lecturer Moderation Controls)**: Lecturer pins question (anchored to top), marks answered, or dismisses question (omitted from student feeds). Demo questions start unpinned by default.
* **TC-QA-04 (Threaded Question Replies & Anonymity)**: Threaded replies inherit proper author masking and persist in session memory.

### 2.7 `RollingBufferTest` (`rollingBuffer.test.js` - 2 Tests)
* **TC-RB-01 (Circular Buffer Capacity)**: Ingests sequential audio slices into the circular buffer, evicting oldest slices beyond the 25-second window (FIFO).
* **TC-RB-02 (Time-Slice Extraction)**: Accurately extracts and composites matching audio slices for specific student timestamp windows.

### 2.8 `SessionCoordinatorTest` (`sessionCoordinator.test.js` - 13 Tests)
* **TC-SC-01 (Session Creation & Quorum Threshold)**: Initializes session and calculates quorum threshold ($\ge \lceil N / 2 \rceil$).
* **TC-SC-02 (Quorum Restroom Tolerance)**: Evaluates student passing 2 of 3 checkpoints as present.
* **TC-SC-03 (Device Migration Detection)**: Detects secondary device login and flags suspected proxy.
* **TC-SC-04 (CSV Spreadsheet Generation)**: Generates valid RFC 4180 CSV spreadsheet.
* **TC-SC-05 (Dynamic Settings Update)**: Updates sample count, quorum rule, and hybrid mode during active session.
* **TC-SC-06 (Remote Zoom Hybrid Validation)**: Remote students enter valid passcode and are marked `Present (Zoom)`.
* **TC-SC-07 (Roster Initialization)**: Preloaded roster initializes with default `ABSENT` status and flips to `PRESENT` upon verification.
* **TC-SC-08 (Mid-Checkpoint Early Stop)**: Stopping checkpoint midway aborts the active window cleanly.
* **TC-SC-09 (Cryptographic Device Token)**: Generates unique JWT device token on student join.
* **TC-SC-10 (Lesson History Playback)**: Retrieves lesson history and loads historical archive records.
* **TC-SC-11 (Multi-Course Enrollment)**: Verifies student enrollment lookup across multiple courses.
* **TC-SC-12 (Bulk Roster Actions)**: Executes bulk attendance actions (Mark All Present, Mark Unverified Absent).
* **TC-SC-13 (Fail-Open Zero-Checkpoint Protection)**: Awards 100% presence when a session concludes with zero checkpoints executed.

### 2.9 `VideoSummarizerTest` (`videoSummarizer.test.js` - 4 Tests)
* **TC-VS-01 (Relative Timestamp Formatting)**: `formatRelativeTime` converts millisecond offsets to MM:SS strings, clamping negative values to 00:00.
* **TC-VS-02 (Question Timeline Injection)**: `prepareQuestionsForPrompt` formats student questions with relative timestamps and author masking.
* **TC-VS-03 (Gemini Multimodal 5-Part Generation)**: Queries Gemini API, parses 5-part JSON schema (`tl_dr`, `smart_chapters`, `confusion_hotspots`, `action_items`, `extracted_glossary`), and cleans up remote upload files.
* **TC-VS-04 (Missing API Key Handling)**: Throws descriptive error when `GEMINI_API_KEY` is absent and no mock client is provided.

---

## 3. Acoustic Test Vectors (CI/CD Verification)

| Vector ID | Acoustic Environment | Target Match vs. Auditorium | Expected Verdict |
| :---: | :--- | :---: | :---: |
| **`V_AUD_01`** | Baseline Auditorium (50Hz AC hum, room reverb) | $\text{Sim} = 1.00$ | **VERIFIED (Pass)** |
| **`V_AUD_02`** | Auditorium + Student Whispering (+3dB noise) | $\text{Sim} = 0.84, \text{POR} = 80\%$ | **VERIFIED (Pass)** |
| **`V_REMOTE_01`** | Remote bedroom / quiet environment | $\text{Sim} = 0.25, \text{POR} = 10\%$ | **REJECTED (Mismatch)** |
| **`V_MUFFLED_01`** | Muffled non-room audio (Lacks in-room mid-high resonance) | $\text{Sim} \le 0.28, \text{POR} \le 15\%$ | **REJECTED (Mismatch)** |
| **`V_CAFE_01`** | Cafeteria (Dishes, chatter, espresso machine) | $\text{Sim} = 0.24, \text{POR} = 0\%$ | **REJECTED (Mismatch)** |
| **`V_VOIP_01`** | WhatsApp voice call relaying room sound | $\text{Sim} = 0.39, \text{POR} = 20\%$ | **REJECTED (Mismatch)** |

---

## 4. Live 10-Minute Classroom Demo Script

```mermaid
sequenceDiagram
    autonumber
    actor Lec as Lecturer
    actor Eval1 as Evaluator #1 (Inside Room)
    actor Eval2 as Evaluator #2 (Remote / Spoof Simulation)

    Note over Lec: Min 0-2: Launch Unified Session
    Lec->>Lec: Create session on projector (PIN: 4821, 1 sample, 25s window)
    
    Note over Eval1,Eval2: Min 2-4: Student Onboarding & Icebreaker
    Eval1->>Eval1: Open PWA -> Enter PIN -> Standby
    Eval2->>Eval2: Open PWA -> Enter PIN -> Standby (Remote)
    Lec->>Eval1: Launch Word Cloud: "Describe Concurrency"
    Eval1->>Lec: Submit "Threads" -> Word cloud animates on projector

    Note over Lec: Min 4-6: Acoustic Checkpoint
    Lec->>Lec: Trigger Checkpoint -> Host 25s Rolling Buffer starts
    Eval1->>Eval1: Phone vibrates -> Tap "Verify Presence" (Inside Class)
    Eval2->>Eval2: Phone vibrates -> Tap "Verify Presence" (Remote / Hallway)
    Eval1-->>Eval1: GREEN BADGE: "Verified via Stage 1 (Speech Cadence)"
    Eval2-->>Eval2: RED BADGE: "Acoustic Mismatch: Physical Presence Not Verified"

    Note over Lec,Eval1: Min 6-8: In-Situ Poll & Anonymous Q&A
    Lec->>Eval1: Launch 30s Micro-Poll ("What is time complexity?")
    Eval1->>Lec: Select "O(N log N)" -> Real-time Chart.js bar graph updates
    Eval1->>Lec: Post Anonymous Q&A: "Can we re-explain quicksort pivot?"
    Eval1->>Lec: Peers upvote question -> Lecturer toggles Sort by Upvotes or Sort by Newest

    Note over Lec: Min 8-10: Silent Pace Check & Live Export
    Eval1->>Lec: Tap "Good Pace" -> Lecturer checks discreet decay gauge
    Lec->>Lec: Click "End Lesson" -> Quorum or Fail-Open applied
    Lec->>Lec: Click "Export Excel Roster" -> Complete attendance workbook downloaded
```
