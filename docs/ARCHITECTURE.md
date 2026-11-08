# System Architecture & Low-Level Design (LLD)
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Target Phase:** Phase 1 – Autonomous Acoustic Attendance System | **Date:** November 2026

---

## 1. Visual Topology & Component Breakdown

![EduFlow Architecture Diagram](./assets/eduflow_architecture.jpg)

### Major Software Components:

| Tier | Component Name | Core Responsibility |
| :--- | :--- | :--- |
| **Client** | `LecturerDashboard` | Presentation UI: PIN generator, live spectrum display, roster monitor, and spreadsheet exporter. Emits subtle **Acoustic Anchor** hum on checkpoint. |
| **Client** | `StudentPWAApp` | Mobile PWA client: Standby manager, Web Push receiver, stale-check validator, and 3-second verification workflow. |
| **Client** | `PWAInstallationGate` | Detects iOS Safari; enforces *"Add to Home Screen"* (`display-mode: standalone`) to unlock Web Push API. |
| **Client** | `AudioDSPClient` | HTML5 `Web Audio API` pipeline: captures raw audio (`echoCancellation: false`), computes 512-bin FFT, terminates tracks in 3s. |
| **Client** | `OfflineSyncManager` | `IndexedDB` caching engine: operates in foreground when offline, queues cryptographic proofs until connectivity returns. |
| **Server** | `SessionCoordinator` | Central state machine: manages session lifecycle, PINs, active rosters, and automated checkpoint timers. |
| **Server** | `RollingBufferManager` | In-memory 45-second circular buffer on host: stores 1-second FFT slices indexed by server-synced UTC timestamps. |
| **Server** | `AcousticComparator` | Mathematical engine: normalizes timestamps using `serverTimeOffset`; executes Peak Extraction and Cosine Similarity ($\text{Sim} \ge 0.65$). |
| **Server** | `DeviceBindingService` | Security controller: enforces 1 active JWT device token per student ID; penalizes multi-device logins. |
| **Server** | `PushDispatcher` | RFC 8292 VAPID service: broadcasts high-priority push events to registered Service Workers. |
| **Server** | `SpreadsheetExporter` | Data compiler: generates gradebook-ready `.csv` and `.xlsx` workbooks online and offline. |

---

## 2. Low-Level Class Diagram

```mermaid
classDiagram
    class SessionCoordinator {
        -string sessionId
        -string sessionPin
        -int totalSamples
        -int quorumThreshold
        -Map~string, StudentSession~ activeRoster
        +createSession(courseId: string, duration: int, samples: int) string
        +triggerCheckpoint(index: int) void
        +recordVerification(studentId: string, result: VerificationResult) void
        +overrideStudent(studentId: string, status: string, note: string) void
    }

    class RollingBufferManager {
        -int windowSeconds
        -CircularQueue~AcousticSlice~ bufferQueue
        +ingestHostSlice(timestamp: long, spectrum: Float32Array) void
        +extractMatchingSlice(startTime: long, stopTime: long) AcousticSlice
    }

    class AcousticSlice {
        +long timestampStart
        +long timestampStop
        +Float32Array normalizedSpectrum
        +List~int~ dominantPeaks
    }

    class AcousticComparator {
        -float cosineThreshold
        -float peakOverlapThreshold
        +compareVectors(studentSlice: AcousticSlice, hostSlice: AcousticSlice, timeOffset: int) VerificationResult
        -calculateCosine(vecA: Float32Array, vecB: Float32Array) float
        -calculatePeakOverlap(peaksA: List~int~, peaksB: List~int~) float
    }

    class VerificationResult {
        +boolean isVerified
        +float cosineSimilarity
        +float peakOverlapRatio
        +string status
    }

    class DeviceBindingService {
        -Map~string, string~ activeTokens
        -Map~string, int~ migrationCounts
        +validateToken(studentId: string, token: string) boolean
        +handleDeviceMigration(studentId: string, newFingerprint: string) boolean
    }

    class PushDispatcher {
        +dispatchCheckpoint(subscriptions: List~PushSub~, payload: Object) void
    }

    class SpreadsheetExporter {
        +generateCSV(roster: List~StudentSession~) string
        +generateXLSX(roster: List~StudentSession~) Uint8Array
    }

    class AudioDSPClient {
        -AudioContext audioCtx
        -AnalyserNode analyserNode
        +requestRawMic() Promise~boolean~
        +captureSample(durationMs: int) Promise~AcousticSlice~
        +terminateTracks() void
    }

    class PWAInstallationGate {
        +isStandalone() boolean
        +isIOS() boolean
        +enforceGate() boolean
    }

    %% Relationships
    SessionCoordinator *-- RollingBufferManager
    SessionCoordinator *-- PushDispatcher
    SessionCoordinator *-- SpreadsheetExporter
    SessionCoordinator ..> AcousticComparator
    SessionCoordinator ..> DeviceBindingService
    AcousticComparator ..> AcousticSlice
```

---

## 3. Core Sequence Diagram: Time-Aligned Checkpoint

```mermaid
sequenceDiagram
    autonumber
    participant SC as SessionCoordinator
    participant Host as Lecturer Host (Rolling Buffer)
    actor St as Student (PWA)
    participant DSP as AudioDSPClient
    participant AC as AcousticComparator

    Note over SC: Random Checkpoint Triggered
    SC->>Host: Open 45s Rolling Buffer & Emit Subtle Acoustic Anchor (120Hz Hum)
    SC->>St: High-Priority Web Push ("Attendance Check Active - 45s")
    
    Note over St: Student taps notification at second 18
    St->>St: Check Push Age: < 45s (Valid, not stale)
    St->>DSP: Request Raw Audio (3s sample, filters OFF)
    DSP->>DSP: Compute 512-bin FFT & extract top 5 peaks
    DSP->>DSP: Terminate mic tracks immediately
    DSP-->>St: Return AcousticSlice(t_start, t_stop, serverOffset, peaks, spectrum)

    St->>SC: POST /api/attendance/verify (AcousticSlice + serverTimeOffset)
    SC->>Host: Extract matching [t_start + offset, t_stop + offset] slice from 45s buffer
    Host-->>SC: Return Baseline HostSlice
    SC->>AC: compareVectors(StudentSlice, HostSlice)
    AC-->>SC: Sim = 0.88, PeakOverlap = 80% (VERIFIED)
    SC-->>St: 200 OK (Green Badge: Verified In-Room)
    SC->>Host: WebSocket Update: Roster updated in real time
```

---

## 4. Verification JSON Payload & Output Schema

```json
{
  "sessionId": "CS101-2026-11-09",
  "studentId": "std_84920",
  "checkpointIndex": 2,
  "timestampStart": 1731110412450,
  "timestampStop": 1731110415450,
  "serverTimeOffset": -145,
  "dominantPeaks": [120, 240, 360, 520, 1180],
  "normalizedSpectrum": [0.02, 0.85, 0.45, 0.12]
}
```

### Exported Spreadsheet Columns:
`Student_ID` | `Full_Name` | `Overall_Status` | `Quorum_Ratio` | `Confidence_Score` | `Checkpoints_Detail` | `Attendance_Mode` | `Timestamp`
