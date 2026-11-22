# System Architecture & Low-Level Design (LLD)
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Standard:** IEEE 1016 Software Design Description | **Platform:** Unified Real-Time Classroom Suite | **Date:** November 2026

---

## 1. Visual Topology & System Architecture

![EduFlow System Architecture](./assets/eduflow_architecture.jpg)

The platform employs a decoupled Client-Server architecture operating over bidirectional WebSockets (Socket.io) and HTTPS. The architecture separates into four primary tiers:

```mermaid
flowchart TD
    subgraph ClientTier ["Client Tier (PWA & Web Applications)"]
        LD["Lecturer Dashboard<br/>(Presentation, Roster, Polls, Q&A, Pace Gauge)"]
        SP["Student PWA<br/>(Standby, Attendance, Micro-Polls, Anonymous Q&A)"]
    end

    subgraph TransportTier ["Transport & Security Gateway (WSS / HTTPS)"]
        WS["Socket.io Event Gateway<br/>(JSON Streams, Room Namespaces)"]
        SEC["Security Controller<br/>(JWT Device Tokens, VAPID Web Push)"]
    end

    subgraph CoreEngine ["Server Core (Session State Machine)"]
        SC["SessionCoordinator<br/>(Lifecycle, PIN Auth, Roster State, Event Dispatcher)"]
    end

    subgraph FunctionalModules ["Processing Engines"]
        direction TB
        subgraph ModAttendance ["Acoustic Presence Engine"]
            RBM["RollingBufferManager<br/>(25s Circular Host Audio Buffer)"]
            AC["AcousticComparator<br/>(3-Layer Pipeline: Cadence, Room Baseline, Chime)"]
        end
        subgraph ModEngagement ["Interactive Teaching Engines"]
            QA["QABackchannelManager<br/>(Live & Offline Q&A, Upvote Deduplication)"]
            PQ["PollAndQuizEngine<br/>(Live Polls, Word Clouds, Distribution Aggregation)"]
            PM["PaceMeterController<br/>(5-Minute Rolling Exponential Decay)"]
        end
        subgraph ModPostSession ["Post-Session Analytics"]
            VS["MLVideoSummarizer<br/>(Google Gemini Multimodal Synthesis)"]
        end
    end

    subgraph PersistenceTier ["Persistence Tier"]
        DB[(SQLite3 Database<br/>Lecture History, Q&A Forum)]
        IDB[(IndexedDB<br/>Client Offline Cache)]
    end

    LD <-->|Bidirectional WSS / HTTPS| WS
    SP <-->|Bidirectional WSS / HTTPS| WS
    SP -.->|Store & Forward| IDB
    WS <--> CoreEngine
    SEC --- CoreEngine
    SC --> ModAttendance
    SC --> ModEngagement
    SC --> ModPostSession
    SC --> DB
```

---

## 2. Component Directory

| Tier | Component | Primary Responsibility |
| :--- | :--- | :--- |
| **Client** | `LecturerDashboard` | Desktop cockpit: session setup, live roster monitor, acoustic waterfall status, poll launcher with Chart.js, Q&A moderation queue, and Excel export. |
| **Client** | `StudentPWAApp` | Mobile PWA client: background standby, 3-second FFT audio capture, instant poll modal overlays, anonymous Q&A submission, and silent pace feedback. |
| **Client** | `PWAInstallationGate` | Identifies iOS Safari clients and enforces "Add to Home Screen" (`display-mode: standalone`) to unlock Web Push notifications and persistent execution. |
| **Client** | `AudioDSPClient` | HTML5 Web Audio API engine: samples raw microphone input (`echoCancellation: false`), computes 512-bin FFT, and terminates audio tracks within 3 seconds. |
| **Client** | `OfflineSyncManager` | Client-side IndexedDB caching engine: queues attendance proofs and Q&A interactions during network blackouts for automated synchronization upon reconnect. |
| **Server** | `SessionCoordinator` | Central session state machine: manages room lifecycle, 4-digit PIN authentication, roster evaluation, and unified JSON event dispatching. |
| **Server** | `RollingBufferManager` | In-memory 25-second circular host buffer: ingests continuous 50ms speech energy frames and 50Hz standardized room baseline slices for synchronized temporal alignment. |
| **Server** | `AcousticComparator` | 3-Layer Waterfall presence engine: Layer 1 Speech Cadence ($r \ge 0.60$), Layer 2 Room Resonance Baseline ($\ge 60\%$) with Muffled Door Gate, and Layer 3 Harmonic Beacon Chime fallback. |
| **Server** | `QABackchannelManager` | Manages real-time and post-lecture question feeds, single-vote upvote deduplication, author identity masking, and thread persistence. |
| **Server** | `PollAndQuizEngine` | Broadcasts single/multiple-choice polls and free-form word clouds; aggregates live vote distributions for real-time chart rendering. |
| **Server** | `PaceMeterController` | Ingests anonymous student pace sentiment (Too Fast, Confused, Good Pace); maintains a 5-minute rolling exponential decay window visible strictly to the instructor. |
| **Server** | `MLVideoSummarizer` | Post-session multimodal video/audio summarizer using the Google Gemini API (`@google/genai`); synchronizes student questions against relative video timestamps. |
| **Server** | `DeviceBindingService` | Security controller: enforces a single active JWT device token per student ID to prevent proxy attendance delegation. |
| **Server** | `PushDispatcher` | RFC 8292 VAPID service: broadcasts high-priority push events to wake sleeping mobile service workers during checkpoints. |
| **Server** | `SpreadsheetExporter` | Data compiler: formats combined attendance rosters, quiz performance, and timestamp logs into `.xlsx` and `.csv` workbooks. |

---

## 3. Class Diagram & Object Model

```mermaid
classDiagram
    class SessionCoordinator {
        -string sessionId
        -string sessionPin
        -long sessionStartTime
        -Map~string, StudentSession~ activeRoster
        +createSession(courseId: string, duration: int) string
        +broadcastEvent(eventType: string, payload: Object) void
        +handleClientDisconnect(studentId: string) void
    }

    class MLVideoSummarizer {
        +generateLectureSummary(filePath: string, mimeType: string, questionsArray: List~QuestionItem~, sessionStartTime: long) SummarizerOutput
    }

    class QABackchannelManager {
        -Map~string, List~QuestionItem~~ courseQuestions
        +submitQuestion(pin: string, studentId: string, text: string, isAnon: boolean) QuestionItem
        +upvoteQuestion(questionId: string, studentId: string) int
        +updateStatus(questionId: string, status: string) void
        +getCourseForum(courseId: string) List~QuestionItem~
    }

    class QuestionItem {
        +string id
        +string authorMasked
        +string text
        +int upvotes
        +Set~string~ upvoterTokens
        +string status
        +long timestamp
    }

    class PollAndQuizEngine {
        -Map~string, PollSession~ activePolls
        +launchPoll(pin: string, config: PollConfig) PollSession
        +submitVote(pollId: string, studentId: string, answer: string) boolean
        +closePoll(pollId: string) PollResult
        +submitWord(pollId: string, word: string) Map~string, int~
    }

    class PollSession {
        +string pollId
        +string prompt
        +string pollType
        +List~string~ options
        +Map~string, int~ tallies
        +long expiresAt
    }

    class PaceMeterController {
        -CircularQueue~PaceFeedback~ rollingPace
        -int decayWindowMinutes
        +recordFeedback(pin: string, studentId: string, sentiment: string) void
        +getLecturerPaceGauge(pin: string) PaceSummary
    }

    class RollingBufferManager {
        -int windowSeconds
        -CircularQueue~EnvelopeSlice~ bufferQueue
        +ingestHostSlice(timestamp: long, envelope: Float32Array, lowFreqBase: float) void
        +extractMatchingSlice(startTime: long, stopTime: long) EnvelopeSlice
    }

    class AcousticComparator {
        -float cosineThreshold
        -float peakOverlapThreshold
        -float confidenceThreshold
        -float freqToleranceHz
        +alignAndWeightSpectrum(rawSpectrum: number[], sampleRate: int) number[]
        +compare(studentSlice: Object, hostSlice: Object) Object
        +calculateCosineSimilarity(vecA: number[], vecB: number[]) float
        +calculatePeakOverlap(peaksA: number[], peaksB: number[]) float
        +normalizeEnvelope(energyArray: number[]) number[]
        +correlateSpeechEnvelopes(studentEnv: number[], hostEnv: number[], maxLag: int) float
        +detectChordPeaks(fftDbArray: Float32Array, sampleRate: int, fftSize: int, targetFreqs: number[]) Object
        +evaluateWaterfall(stage1Payload: Object, stage2Payload: Object, hostBufferSlice: Object) Object
    }

    SessionCoordinator *-- QABackchannelManager
    SessionCoordinator *-- PollAndQuizEngine
    SessionCoordinator *-- PaceMeterController
    SessionCoordinator *-- RollingBufferManager
    SessionCoordinator ..> AcousticComparator
    SessionCoordinator ..> MLVideoSummarizer
    QABackchannelManager *-- QuestionItem
    PollAndQuizEngine *-- PollSession
```

---

## 4. Sequence Workflows

### Sequence A: In-Situ Micro-Poll Execution & Dynamic Chart Broadcast
```mermaid
sequenceDiagram
    autonumber
    actor Lecturer as Lecturer
    participant SC as SessionCoordinator
    participant PQ as PollAndQuizEngine
    actor Students as Students (PWA)

    Lecturer->>SC: launch_poll (Prompt, Options, TTL: 30s)
    SC->>PQ: createPollSession(config)
    SC->>Students: WebSocket Broadcast: poll_active (Prompt, Options, TTL = 30s)
    Note over Students: Student PWA vibrates & displays 30s response modal
    Students->>SC: submit_poll_vote (pollId, selectedOption)
    SC->>PQ: recordVote(studentId, selectedOption)
    PQ-->>SC: liveTalliesUpdated: {OptionA: 12, OptionB: 48, ...}
    SC->>Lecturer: WebSocket Stream: poll_live_tallies (Chart.js updates dynamically)
    Note over Lecturer: 30s timer expires
    SC->>Students: Broadcast: poll_closed (Correct Option, Class Summary)
```

### Sequence B: Q&A Backchannel & Real-Time Upvoting
```mermaid
sequenceDiagram
    autonumber
    actor StudentA as Student A (Author)
    participant SC as SessionCoordinator
    participant QA as QABackchannelManager
    actor StudentB as Student B (Peer)
    actor Lecturer as Lecturer

    StudentA->>SC: post_question (text, isAnonymous: true)
    SC->>QA: submitQuestion(anonymize = true)
    QA-->>SC: QuestionItem (id: "q_104", author: "Anonymous Student", upvotes: 1)
    SC->>StudentB: WebSocket Broadcast: question_posted (q_104)
    SC->>Lecturer: WebSocket Broadcast: question_posted (q_104)
    Note over StudentB: Student B reviews question and taps Upvote
    StudentB->>SC: upvote_question (q_104)
    SC->>QA: registerUpvote(q_104, studentB_Token)
    QA-->>SC: Updated Upvotes: 15
    SC->>Lecturer: live_qa_reordered (q_104 rises to top of Lecturer console)
    Lecturer->>SC: mark_question_answered (q_104)
    SC->>StudentA: status_updated (q_104: Answered)
```

### Sequence C: 3-Layer Waterfall Acoustic Presence Verification
```mermaid
sequenceDiagram
    autonumber
    participant SC as SessionCoordinator
    participant Host as Lecturer Host (Rolling Buffer)
    actor Student as Student (PWA)
    participant DSP as AudioDSPClient
    participant AC as AcousticComparator

    Note over SC: Checkpoint Triggered (25-Second Active Window)
    SC->>Host: Open 25s Rolling Buffer (continuous 50ms speech & 50Hz spectral baseline)
    SC->>Student: High-Priority Web Push ("Attendance Checkpoint Active")
    
    rect rgb(240, 253, 244)
        Note over Student,DSP: Layer 1: Speech Cadence Rhythm (0-3s upon tap)
        Student->>DSP: Tap "Verify" -> Open Mic (3s capture window)
        DSP->>DSP: Sample 60 frames @ 50ms in 300Hz-2500Hz band + FFT baseline
        DSP-->>Student: Return Verification Payload
        Student->>SC: POST /api/session/{pin}/verify-acoustic (Payload)
        SC->>Host: Extract time-aligned HostSlice from 25s buffer
        Host-->>SC: Return Baseline HostSlice
        SC->>AC: correlateSpeechEnvelopes(studentEnv, hostEnv, maxLag = 8 frames / 400ms)
        alt Layer 1 Verified (Speech Active, r >= 0.60)
            AC-->>SC: Correlation >= 0.60 (STAGE_1_VERIFIED)
            SC-->>Student: 200 OK (VERIFIED: Speech Cadence Match)
            Student->>DSP: terminateMicTracks() [Microphone terminates immediately]
        else Layer 1 Inconclusive -> Transition to Layer 2
            Note over SC,AC: Layer 2: Room Spectral Baseline & Muffled Door Gate
            SC->>AC: compare(studentSlice, hostSlice)
            alt Layer 2 Verified (Baseline >= 60% & Formants Present)
                AC-->>SC: Confidence >= 60% (ROOM_SPECTRAL_VERIFIED)
                SC-->>Student: 200 OK (VERIFIED: Room Baseline Resonance Match)
                Student->>DSP: terminateMicTracks() [Microphone terminates immediately]
            else Muffled Barrier Detected (Mid-Highs Attenuated by Door/Wall)
                AC-->>SC: Confidence Capped <= 28% (ACOUSTIC_MISMATCH: Closed Door Leakage)
                SC-->>Student: 200 OK (Status: ACOUSTIC_MISMATCH - Rejected)
                Student->>DSP: terminateMicTracks()
            else Layer 2 Inconclusive & Time Remaining -> Fallback to Layer 3
                SC-->>Student: 200 OK (Status: AWAIT_STAGE_2 - Schedule Chime Sample)
                Note over Student: Maintain audio context; schedule 800ms sample at Second 20.0
            end
        end
    end

    rect rgb(254, 249, 195)
        Note over Host,Student: Layer 3: Second 20.0 Harmonic Beacon Chime Fallback
        Note over Host: Second 20.0: Play 400ms soft chime [1850Hz, 2450Hz, 3100Hz]
        Host->>Host: playAcousticBeacon(1850, 2450, 3100, duration = 400ms)
        Student->>DSP: Sample 800ms window around Second 20 (fftSize = 4096)
        DSP-->>Student: Return Stage 2 FFT dB slice
        Student->>DSP: terminateMicTracks() [Microphone closes permanently]
        Student->>SC: POST /api/session/{pin}/verify-beacon (FFT Slice)
        SC->>AC: detectChordPeaks(fftDbArray, sampleRate, 4096, targetFreqs)
        AC-->>SC: Relative SNR >= 5dB & Absolute Power >= -70dB (STAGE_2_VERIFIED)
        SC-->>Student: 200 OK (VERIFIED: Harmonic Chime Match)
    end
    SC->>Host: WebSocket Update: Roster updated live on Lecturer Cockpit
```

---

## 5. Event Payload Definitions

### Interactive Q&A Event (`question_posted`):
```json
{
  "pin": "4996",
  "questionId": "qa_9182",
  "text": "Can Dijkstra's algorithm handle directed graphs with negative edge weights?",
  "isAnonymous": true,
  "authorMasked": "Anonymous Student",
  "upvotes": 18,
  "status": "ACTIVE",
  "timestamp": 1731110412000
}
```

### In-Situ Poll Event (`poll_active`):
```json
{
  "pin": "4996",
  "pollId": "poll_402",
  "type": "MULTIPLE_CHOICE",
  "prompt": "What is the average-case time complexity of QuickSelect?",
  "options": ["O(N)", "O(N log N)", "O(N^2)", "O(1)"],
  "correctOptionIndex": 0,
  "ttlSeconds": 30,
  "tallies": { "0": 84, "1": 18, "2": 4, "3": 1 }
}
```

### Silent Pace Gauge Event (`pace_summary`):
```json
{
  "pin": "4996",
  "activeWindowMinutes": 5,
  "totalResponses": 46,
  "sentiment": {
    "tooFastRatio": 0.15,
    "goodPaceRatio": 0.80,
    "confusedRatio": 0.05
  },
  "recommendedAction": "MAINTAIN_PACE"
}
```

### Multimodal Lecture Summarizer Schema (`generateLectureSummary`):
```json
{
  "tl_dr": "A 2-3 sentence summary intended for a student announcement email.",
  "smart_chapters": [
    { "timestamp": "00:00", "topic": "Topic Name" }
  ],
  "confusion_hotspots": [
    { 
      "time_range": "12:00 - 15:00", 
      "issue": "Students struggled with X, evidenced by video context and Q&A questions."
    }
  ],
  "action_items": [
    "Upload comparable code example",
    "Answer Idan's question about multiple inheritance"
  ],
  "extracted_glossary": ["Term1", "Term2"]
}
```
