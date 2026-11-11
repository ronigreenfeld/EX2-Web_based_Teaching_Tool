# Testing Strategy & Quality Assurance
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Target Phase:** Phase 1 – Autonomous Acoustic Attendance System | **Date:** November 2026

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

---

## 2. Class-Level Unit Testing Specifications

### `AcousticComparatorTest`
* **TC-AC-01 (In-Room Match)**: Identical vectors $\rightarrow$ $\text{Sim} \ge 0.95$, $\text{POR} \ge 80\%$ $\rightarrow$ `isVerified = TRUE`.
* **TC-AC-02 (Hallway Mismatch)**: Attenuated corridor audio vs. classroom $\rightarrow$ $\text{Sim} \le 0.40$ $\rightarrow$ `isVerified = FALSE`.
* **TC-AC-03 (WhatsApp Call Rejection)**: Audio forwarded over VoIP call (Opus compression + noise suppression) $\rightarrow$ $\text{Sim} \le 0.42$ $\rightarrow$ `isVerified = FALSE`.
* **TC-AC-04 (Hardware Variance & Gain Invariance)**: Compares **Normalized Frequencies (Peak Locations)** rather than absolute sound amplitudes (gain). Budget Android mic vs. MacBook mic $\rightarrow$ within $\pm 120\text{Hz}$ tolerance for multipath room reverberation $\rightarrow$ `isVerified = TRUE`.
* **TC-AC-05 (Cross-Device Sample Rate Alignment)**: Host recording at 48,000Hz (Windows PC) vs. Student recording at 44,100Hz (Mobile device) with matching physical acoustic peaks $\rightarrow$ Physical frequency band resampling ($100\text{Hz}$–$3000\text{Hz}$) yields $\text{Sim} \ge 0.75$, $\text{POR} = 100\%$, $\text{Confidence} \ge 75\%$ $\rightarrow$ `isVerified = TRUE`.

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

---

## 3. Acoustic Test Vectors (CI/CD Verification)

| Vector ID | Acoustic Environment | Target Match vs. Auditorium | Expected Verdict |
| :---: | :--- | :---: | :---: |
| **`V_AUD_01`** | Baseline Auditorium (50Hz AC hum, room reverb) | $\text{Sim} = 1.00$ | **VERIFIED (Pass)** |
| **`V_AUD_02`** | Auditorium + Student Whispering (+3dB noise) | $\text{Sim} = 0.84, \text{POR} = 80\%$ | **VERIFIED (Pass)** |
| **`V_HALL_01`** | Hallway outside closed door (Acoustic attenuation) | $\text{Sim} = 0.38, \text{POR} = 20\%$ | **REJECTED (Mismatch)** |
| **`V_CAFE_01`** | Cafeteria (Dishes, chatter, espresso machine) | $\text{Sim} = 0.24, \text{POR} = 0\%$ | **REJECTED (Mismatch)** |
| **`V_VOIP_01`** | WhatsApp voice call relaying room sound | $\text{Sim} = 0.39, \text{POR} = 20\%$ | **REJECTED (Mismatch)** |

---

## 4. Live 10-Minute Classroom Demo Script

```mermaid
sequenceDiagram
    autonumber
    actor Lec as Lecturer
    actor Eval1 as Evaluator #1 (Inside Room)
    actor Eval2 as Evaluator #2 (Outside Hallway)

    Note over Lec: Min 0-2: Launch Session
    Lec->>Lec: Create session on projector (PIN: 4821, 1 sample, 45s TTL)
    
    Note over Eval1,Eval2: Min 2-4: Student Onboarding
    Eval1->>Eval1: Open PWA -> Enter PIN -> Standby (Phone in pocket)
    Eval2->>Eval2: Open PWA -> Enter PIN -> Standby -> Walk to hallway

    Note over Lec: Min 4-7: Checkpoint Execution
    Lec->>Lec: Trigger Checkpoint -> Host 45s Rolling Buffer starts
    Eval1->>Eval1: Phone vibrates -> Tap "Verify" (Inside Class)
    Eval2->>Eval2: Phone vibrates -> Tap "Verify" (Outside in Hallway)
    
    Note over Eval1,Eval2: Min 7-8: Instant Verdicts
    Eval1-->>Eval1: GREEN BADGE: "Verified In-Room (Confidence: 89%)"
    Eval2-->>Eval2: RED BADGE: "Mismatch: Acoustic Profile Incompatible"

    Note over Lec: Min 8-10: Live Spreadsheet Export
    Lec->>Lec: Dashboard updates in real time
    Lec->>Lec: Click "Export XLSX" -> Open downloaded Excel sheet
```
