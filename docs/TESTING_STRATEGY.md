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

---

## 2. Class-Level Unit Testing Specifications

### `AcousticComparatorTest`
* **TC-AC-01 (In-Room Match)**: Identical vectors $\rightarrow$ $\text{Sim} \ge 0.95$, $\text{POR} \ge 80\%$ $\rightarrow$ `isVerified = TRUE`.
* **TC-AC-02 (Remote / Bedroom Ambient Mismatch)**: Uncorrelated domestic room noise vs. classroom acoustics $\rightarrow$ $\text{Sim} \le 0.40$ $\rightarrow$ `isVerified = FALSE`.
* **TC-AC-03 (WhatsApp Call Rejection)**: Audio forwarded over VoIP call (Opus compression + noise suppression) $\rightarrow$ $\text{Sim} \le 0.42$ $\rightarrow$ `isVerified = FALSE`.
* **TC-AC-04 (Hardware Variance & Gain Invariance)**: Compares **Normalized Frequencies (Peak Locations)** rather than absolute sound amplitudes (gain). Budget Android mic vs. MacBook mic $\rightarrow$ within $\pm 120\text{Hz}$ tolerance for multipath room reverberation $\rightarrow$ `isVerified = TRUE`.
* **TC-AC-05 (Cross-Device Sample Rate Alignment)**: Host recording at 48,000Hz (Windows PC) vs. Student recording at 44,100Hz (Mobile device) with matching physical acoustic peaks $\rightarrow$ Physical frequency band resampling ($100\text{Hz}$–$3000\text{Hz}$) yields $\text{Sim} \ge 0.75$, $\text{POR} = 100\%$, $\text{Confidence} \ge 75\%$ $\rightarrow$ `isVerified = TRUE`.
* **TC-AC-06 (Muffled Audio Barrier Gate)**: Attenuated sound with low-frequency leakage ($<450\text{Hz}$) and absent in-room mid-high resonance ($500\text{Hz}$–$2200\text{Hz}$) $\rightarrow$ Dual-band correlation caps score at $\le 28\%$ $\rightarrow$ `isVerified = FALSE`.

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
