# Testing Strategy & Quality Assurance
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Target Phase:** EduFlow Unified Classroom Platform (Phase 1: Verification & Phase 2: Live Engagement) | **Date:** November 2026

---

## 1. Requirement-to-Class Traceability Matrix

| Requirement | Description | Responsible Class(es) | Primary Test Suite |
| :--- | :--- | :--- | :--- |
| **FR-01** | Session Setup & Scheduler | `SessionCoordinator` | `SessionCoordinatorTest` |
| **FR-02** | iOS PWA Gate & Standby | `PWAInstallationGate`, `OfflineSyncManager` | `PWAInstallationGateTest` |
| **FR-03** | Web Push Notification | `PushDispatcher` | `PushDispatcherTest` |
| **FR-04 / 05** | Raw Audio & Rolling Buffer | `AudioDSPClient`, `RollingBufferManager` | `RollingBufferManagerTest` |
| **FR-06** | 3s FFT & Zero Audio Storage | `AudioDSPClient`, `AcousticSlice` | `AudioDSPClientTest` |
| **FR-07** | Spectral Matching ($\ge 65\%$) | `AcousticComparator` | `AcousticComparatorTest` |
| **FR-08** | Restroom Quorum Rule | `SessionCoordinator` | `QuorumEvaluationTest` |
| **FR-09** | Single-Session Device Binding | `DeviceBindingService` | `DeviceBindingServiceTest` |
| **FR-10** | Offline Spreadsheet Export | `SpreadsheetExporter` | `SpreadsheetExporterTest` |
| **FR-11** | Q&A Backchannel & Upvoting | `QAManager` | `QAManagerTest` |
| **FR-12** | In-Situ Micro-Poll & Distribution | `PollEngine` | `PollEngineTest` |
| **FR-13** | Dynamic Word Cloud Engine | `PollEngine` | `WordCloudTest` |
| **FR-14** | Silent Pace Meter (5-Min Decay) | `PaceMeter` | `PaceMeterTest` |
| **FR-15** | ML Video & Q&A Lecture Summarizer | `MLVideoSummarizer` | `MLVideoSummarizerTest` |

---

## 2. Class-Level Unit Testing Specifications (43 Automated Tests)

### `AcousticComparatorTest` (12 Tests)
* **TC-AC-01 (In-Room Match)**: Identical vectors $\rightarrow$ $\text{Sim} \ge 0.95$, $\text{POR} \ge 80\%$ $\rightarrow$ `isVerified = TRUE`.
* **TC-AC-02 (Remote / Bedroom Ambient Mismatch)**: Uncorrelated domestic room noise vs. classroom acoustics $\rightarrow$ $\text{Sim} \le 0.40$ $\rightarrow$ `isVerified = FALSE`.
* **TC-AC-03 (Hardware Variance & Frequency Tolerance)**: Compares normalized frequencies within $\pm 120\text{Hz}$ tolerance for multipath room reverberation $\rightarrow$ `isVerified = TRUE`.
* **TC-AC-04 (Cross-Device Sample Rate Alignment)**: Host recording at 48,000Hz (PC) vs. Student recording at 44,100Hz (Mobile) $\rightarrow$ Physical frequency band resampling (150Hz–2200Hz in 50Hz increments) yields $\text{Sim} \ge 0.75$, $\text{Confidence} \ge 75\%$ $\rightarrow$ `isVerified = TRUE`.
* **TC-AC-05 (Closed Door / Quiet Noise Gate)**: Exterior closed door audio $\rightarrow$ Confidence $< 30\%$ $\rightarrow$ `isVerified = FALSE`.
* **TC-AC-06 (Heavy Exterior Door Bass Leakage)**: Attenuated sound with low-frequency leakage ($<450\text{Hz}$) but absent in-room mid-high resonance ($\ge 500\text{Hz}$) $\rightarrow$ Muffled Barrier Gate caps confidence at $\le 28\%$ $\rightarrow$ `isVerified = FALSE`.
* **TC-AC-WF-01 (Scale Invariance)**: 10x amplitude difference due to microphone gain $\rightarrow$ Z-score normalization yields correlation $r \approx 1.0$.
* **TC-AC-WF-02 (Network Lag Tolerance)**: 2 frames shift (100ms) passes $r \ge 0.60$.
* **TC-AC-WF-03 (Mobile & iOS Buffer Latency)**: 5 frames shift (250ms) passes with $\text{maxLag}=8$ frames ($\pm 400\text{ms}$).
* **TC-AC-WF-04 (Uncorrelated Noise Rejection)**: Random hallway noise rejected ($r < 0.30$).
* **TC-AC-WF-05 (Chord Local SNR & Power Detection)**: Harmonic chord peaks with $+9\text{dB}$ SNR pass; flat/muffled signals rejected.
* **TC-AC-WF-06 (End-to-End Waterfall Transition)**: Early exit on Layer 1 speech match; automatic promotion to Layer 2/3 on silence.

### `MLVideoSummarizerTest` (4 Tests)
* **TC-VS-01 (Relative Timestamp Conversion)**: `formatRelativeTime` converts absolute timestamps to MM:SS, clamping negative offsets to 00:00.
* **TC-VS-02 (Question Timeline Injection)**: `prepareQuestionsForPrompt` formats student questions with relative MM:SS times and author masking.
* **TC-VS-03 (Gemini 3.5 Flash-Lite 5-Field Generation & File Cleanup)**: Verifies file upload Part formatting, querying Gemini with dynamic model resolution, parsing 5-part schema (`tl_dr`, `smart_chapters`, `confusion_hotspots`, `action_items`, `extracted_glossary`), and automated remote file deletion.
* **TC-VS-04 (API Key Error Handling)**: Rejects gracefully with clear error when `GEMINI_API_KEY` is missing.

### `RollingBufferManagerTest`
* **TC-RBM-01 (Capacity Limit)**: 60 sequential 1s slices ingested into 45s buffer $\rightarrow$ oldest 15 slices evicted (FIFO).
* **TC-RBM-02 (Time-Slice Extraction)**: Request slice for student window $[t=18\text{s}, t=21\text{s}]$ $\rightarrow$ correctly extracts and composites 3 matching 1s slices.

### `DeviceBindingServiceTest`
* **TC-DBS-01 (Single Token)**: User authenticates from primary phone $\rightarrow$ Valid token issued.
* **TC-DBS-02 (Dual Device Invalidation)**: Same credentials entered on a second device $\rightarrow$ Primary token revoked immediately; migration counter incremented.
* **TC-DBS-03 (Migration Lockout)**: $> 2$ migrations in semester $\rightarrow$ Subsequent logins locked until instructor reset.

### `SpreadsheetExporterTest`
* **TC-SE-01 (CSV Format)**: Validates RFC 4180 format, headers, and student confidence percentages.
* **TC-SE-02 (Offline Binary XLSX)**: Compiles multi-student roster into valid `.xlsx` binary directly in client RAM without network connectivity.

### `QAManagerTest`
* **TC-QA-01 (Submission & Anonymous Masking)**: Student submits question with `isAnonymous = true` $\rightarrow$ Author ID masked as `"Anonymous"`; question successfully broadcasts to room.
* **TC-QA-02 (Upvote Deduplication & Dynamic Re-sorting)**: Student A upvotes question #101 $\rightarrow$ vote count increments to 1; Student A taps upvote again $\rightarrow$ toggled off (decrements to 0); questions sort descending by upvotes in $O(N \log N)$.
* **TC-QA-03 (Lecturer Moderation Controls)**: Lecturer pins question #102 $\rightarrow$ fixed to top position (index 0); lecturer dismisses question #103 $\rightarrow$ marked hidden and omitted from student view.

### `PollEngineTest`
* **TC-PE-01 (Single-Vote Protection)**: Student submits choice `"B"` $\rightarrow$ vote recorded; student attempts second vote `"C"` $\rightarrow$ rejected with `ALREADY_VOTED`.
* **TC-PE-02 (30-Second Countdown Timeout)**: Poll launched with 30s TTL $\rightarrow$ votes accepted during $[0, 30\text{s}]$; submission at $t=31\text{s}$ rejected with `POLL_CLOSED`.
* **TC-PE-03 (Real-Time Aggregate Distribution)**: Ingests 50 student votes across 4 options $\rightarrow$ accurately calculates percentage breakdown matching $\sum \% = 100\%$.

### `WordCloudTest`
* **TC-WC-01 (String Normalization & Frequency Tally)**: Ingests raw inputs `["Cloud", "cloud", " CLOUD "]` $\rightarrow$ normalizes to `cloud: 3`; trims whitespace, filters punctuation, and caps word length at $\le 20$ characters.

### `PaceMeterTest`
* **TC-PM-01 (Anonymous Pace Ingestion)**: Ingests 15 "Too Fast" and 5 "Good Pace" events without logging or associating student identities.
* **TC-PM-02 (5-Minute Rolling Decay Window)**: Events registered at $t=0$ remain active at $t=2\text{min}$; at $t=6\text{min}$ with no subsequent inputs, metrics decay exponentially to $0\%$ (neutral baseline).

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
    Lec->>Lec: Create session on projector (PIN: 4821, 1 sample, 45s TTL)
    
    Note over Eval1,Eval2: Min 2-4: Student Onboarding & Icebreaker
    Eval1->>Eval1: Open PWA -> Enter PIN -> Standby
    Eval2->>Eval2: Open PWA -> Enter PIN -> Standby (Remote / Simulation)
    Lec->>Eval1: Launch Word Cloud: "Describe Concurrency"
    Eval1->>Lec: Submit "Threads" -> Word cloud animates on projector

    Note over Lec: Min 4-6: Acoustic Checkpoint
    Lec->>Lec: Trigger Checkpoint -> Host 45s Rolling Buffer starts
    Eval1->>Eval1: Phone vibrates -> Tap "Verify" (Inside Class)
    Eval2->>Eval2: Phone vibrates -> Tap "Verify" (Remote / Non-room audio)
    Eval1-->>Eval1: GREEN BADGE: "Verified In-Room (Confidence: 89%)"
    Eval2-->>Eval2: RED BADGE: "Mismatch: Acoustic Profile Incompatible"

    Note over Lec,Eval1: Min 6-8: In-Situ Poll & Anonymous Q&A
    Lec->>Eval1: Launch 30s Micro-Poll ("What is time complexity?")
    Eval1->>Lec: Select "O(N log N)" -> Real-time Chart.js bar graph updates
    Eval1->>Lec: Post Anonymous Q&A: "Can we re-explain quicksort pivot?"
    Eval1->>Lec: Peers upvote question -> Ranks #1 on lecturer console

    Note over Lec: Min 8-10: Silent Pace Check & Live Export
    Eval1->>Lec: Tap "Good Pace" -> Lecturer checks discreet decay gauge
    Lec->>Lec: Click "Export XLSX" -> Complete attendance & poll report downloaded
```
