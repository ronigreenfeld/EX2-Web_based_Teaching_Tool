# System Architecture & Low-Level Design (LLD)
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Target Phase:** Phase 1 – Autonomous Acoustic Attendance System | **Date:** November 2026

---

## 1. Visual Topology & Component Breakdown

![EduFlow Architecture Diagram](./assets/eduflow_architecture.jpg)

### Major Software Components:

| Tier | Component Name | Core Responsibility |
| :--- | :--- | :--- |
| **Client** | `LecturerDashboard` | Presentation UI: PIN generator, live spectrum display, roster monitor, and spreadsheet exporter. |
| **Client** | `StudentPWAApp` | Mobile PWA client: Standby manager, Web Push receiver, stale-check validator, and 3-second verification workflow. |
| **Client** | `PWAInstallationGate` | Detects iOS Safari; enforces *"Add to Home Screen"* (`display-mode: standalone`) to unlock Web Push API. |
| **Client** | `AudioDSPClient` | HTML5 `Web Audio API` pipeline: captures raw audio (`echoCancellation: false`, `smoothingTimeConstant: 0.8`), computes 512-bin FFT, terminates tracks in 3s. |
| **Client** | `OfflineSyncManager` | `IndexedDB` caching engine: operates in foreground when offline, queues cryptographic proofs until connectivity returns. |
| **Server** | `SessionCoordinator` | Central state machine: manages session lifecycle, PINs, active rosters, and automated checkpoint timers. |
| **Server** | `RollingBufferManager` | In-memory 45-second circular buffer on host: continuously ingests 300ms averaged FFT slices; composites matching time slices for student requests. |
| **Server** | `AcousticComparator` | Mathematical DSP engine: resamples spectra into standardized frequency bands (150Hz–2000Hz) across sample rates (48kHz/44.1kHz); calculates Cosine Similarity ($\text{Sim} \ge 0.60$) and Peak Overlap. |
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
        +int sampleRate
    }

    class AcousticComparator {
        -float cosineThreshold
        -float peakOverlapThreshold
        -int confidenceThreshold
        -int freqToleranceHz
        +compare(studentSlice: AcousticSlice, hostSlice: AcousticSlice) VerificationResult
        +alignAndWeightSpectrum(rawSpectrum: Float32Array, sampleRate: int) Float32Array
        -calculateCosineSimilarity(vecA: Float32Array, vecB: Float32Array) float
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
    SC->>Host: Open 45s Rolling Buffer & Continuous 300ms Ambient Streaming
    SC->>St: High-Priority Web Push ("Attendance Check Active - 45s")
    
    Note over St: Student taps notification at second 18
    St->>St: Check Push Age: < 45s (Valid, not stale)
    St->>DSP: Request Raw Audio (3s continuous sample, smoothing = 0.8)
    DSP->>DSP: Compute 512-bin FFT, extract sweet-spot peaks (150Hz–2000Hz), detect sampleRate
    DSP->>DSP: Terminate mic tracks immediately
    DSP-->>St: Return AcousticSlice(t_start, t_stop, serverOffset, peaks, spectrum, sampleRate)

    St->>SC: POST /api/attendance/verify (AcousticSlice + sampleRate)
    SC->>Host: Extract matching [t_start + offset, t_stop + offset] 3s composite average from buffer
    Host-->>SC: Return Baseline HostSlice (spectrum, peaks, sampleRate)
    SC->>AC: compare(StudentSlice, HostSlice)
    AC->>AC: Align physical frequency bands (44.1k vs 48k) & apply Low-Mid weighting
    AC-->>SC: Sim = 0.88, PeakOverlap = 80%, Confidence = 86% (VERIFIED)
    SC-->>St: 200 OK (Green Badge: Verified In-Room)
    SC->>Host: WebSocket Update: Roster updated in real time
```

---

## 4. Verification JSON Payload & Output Schema

```json
{
  "pin": "4821",
  "studentId": "std_84920",
  "checkpointIndex": 2,
  "timestampStart": 1731110412450,
  "timestampStop": 1731110415450,
  "serverTimeOffset": -145,
  "sampleRate": 44100,
  "dominantPeaks": [240, 480, 890, 1180, 1450],
  "normalizedSpectrum": [0.02, 0.85, 0.45, 0.12]
}
```

### Exported Spreadsheet Columns:
`Student_ID` | `Full_Name` | `Overall_Status` | `Quorum_Ratio` | `Confidence_Score` | `Checkpoints_Detail` | `Attendance_Mode` | `Timestamp`
