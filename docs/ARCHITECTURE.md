# System Architecture & Low-Level Design (LLD)
## Project: EduFlow – Unified Web-Based Classroom Teaching Suite
**Platform Architecture:** Unified Real-Time Classroom Engine (Acoustic Presence, Q&A, Polls, Pace) | **Date:** November 2026

---

## 1. Visual Topology & Component Breakdown

![EduFlow System Topology & Acoustic Physical Pipeline](./assets/eduflow_architecture.jpg)

### 1.1 Unified Component Topology

```mermaid
flowchart TD
    subgraph ClientTier ["Client Tier (PWA & Web Apps)"]
        LD["Lecturer Dashboard<br/>(Presentation, Roster, Polls, Q&A, Pace Gauge)"]
        SP["Student PWA<br/>(Standby, Attendance, Micro-Polls, Anonymous Q&A)"]
    end

    subgraph TransportTier ["Unified Transport & Security (WSS / HTTPS)"]
        WS["Socket.io Event Gateway<br/>(JSON Event Streams & Rooms)"]
        SEC["Security & Device Controller<br/>(DeviceBindingService, VAPID Push)"]
    end

    subgraph CoreEngine ["Unified Core (Session State Machine)"]
        SC["SessionCoordinator<br/>(Session Lifecycle, PIN Auth, Roster, Event Dispatcher)"]
    end

    subgraph FunctionalModules ["Active Functional Engines"]
        direction TB
        subgraph ModAttendance ["Acoustic Presence Module"]
            RBM["RollingBufferManager<br/>(45s Circular Audio Buffer)"]
            AC["AcousticComparator<br/>(Dual-Band Resampling & Matching)"]
        end
        subgraph ModEngagement ["Interactive Teaching Engines"]
            QA["QABackchannelManager<br/>(Live & Offline Q&A, Upvoting, Anonymity)"]
            PQ["PollAndQuizEngine<br/>(Live Polls, Word Clouds, Real-Time Charting)"]
            PM["PaceMeterController<br/>(Anonymous 5-Min Decaying Sentiment Gauge)"]
        end
        subgraph ModPostSession ["Post-Session Analytics & Summarization"]
            VS["MLVideoSummarizer<br/>(Gemini 1.5 Flash Video & Q&A Synthesis)"]
        end
    end

    subgraph FutureStubs ["Future Platform Extensions (Stubs)"]
        LLMStub["LLMReviewEngine<br/>(Rubric-Based Code & Essay Evaluation)"]
    end

    LD <-->|Bidirectional WSS / HTTPS| WS
    SP <-->|Bidirectional WSS / HTTPS| WS
    WS <--> CoreEngine
    SEC --- CoreEngine
    SC --> ModAttendance
    SC --> ModEngagement
    SC --> ModPostSession
    SC -.-> FutureStubs
```

### Major Software Components:

| Tier | Component Name | Core Responsibility |
| :--- | :--- | :--- |
| **Client** | `LecturerDashboard` | Unified UI: Session PIN, live roster, acoustic monitor, poll launcher with live charts, prioritized Q&A feed, and silent pace gauge. |
| **Client** | `StudentPWAApp` | Mobile PWA client: Background standby, acoustic 3s capture, instant micro-poll answer modal, anonymous Q&A submission, and pace buttons. |
| **Client** | `PWAInstallationGate` | Detects iOS Safari; enforces *"Add to Home Screen"* (`display-mode: standalone`) to unlock Web Push and persistent background operation. |
| **Client** | `AudioDSPClient` | HTML5 `Web Audio API` pipeline: captures raw audio (`echoCancellation: false`), computes 512-bin FFT, terminates tracks in 3s. |
| **Client** | `OfflineSyncManager` | `IndexedDB` caching engine: operates offline during hall blackouts, queues Q&A posts and attendance proofs until connectivity returns. |
| **Server** | `SessionCoordinator` | Central state machine: manages unified room sessions, PIN authentication, roster states, and dispatches generalized JSON event streams. |
| **Server** | `QABackchannelManager` | Manages real-time and post-lecture question feeds, single-vote upvote deduplication, anonymous identity masking, and thread persistence. |
| **Server** | `PollAndQuizEngine` | Broadcasts interactive single/multi-choice polls and free-form word clouds; aggregates real-time vote distributions for live chart rendering. |
| **Server** | `PaceMeterController` | Collects anonymous student pace sentiment (Too Fast / Confused / Good Pace); maintains a 5-minute rolling decay window visible strictly to the lecturer. |
| **Server** | `RollingBufferManager` | In-memory 25-second circular buffer on host: continuously ingests 50ms speech energy frames + low-frequency baseline slices; composites time-aligned baseline slices for attendance verification. |
| **Server** | `AcousticComparator` | 2-Stage Waterfall Verification Pipeline: Stage 1 evaluates Z-score normalized Speech Envelope Correlation (300Hz–2500Hz, $\pm 3$ lag tolerance, $r \ge 0.60$) + Low-Freq Room Baseline fallback (100Hz–450Hz); Stage 2 evaluates 0.4s harmonic chord beacon (1850Hz, 2450Hz, 3100Hz) with Local SNR (Peak Prominence) $\ge 7.5\text{dB}$ on $\ge 2$ frequencies. |
| **Server** | `DeviceBindingService` | Security controller: enforces 1 active JWT device token per student ID; penalizes multi-device proxy attempts. |
| **Server** | `PushDispatcher` | RFC 8292 VAPID service: broadcasts high-priority push events to registered Service Workers. |
| **Server** | `SpreadsheetExporter` | Data compiler: compiles combined attendance, quiz performance, and participation metrics into `.csv` and `.xlsx` workbooks. |
| **Server** | `MLVideoSummarizer` | Post-session multimodal video/audio lecture summarizer using Google Gemini API (`@google/genai` with `gemini-1.5-flash`); maps question timestamps relative to `sessionStartTime` to generate structured chapters, executive summary, and unanswered question insights. |
| **Future** | `LLMReviewEngine` | *(Architecture Stub)* Automated rubric-based assignment evaluation, code analysis, and cohort benchmark generator. |

---

## 2. Low-Level Class Diagram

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
        -float speechEnvelopeThreshold
        -float localSnrThresholdDb
        -int maxLagFrames
        +evaluateWaterfall(stage1Payload: Object, stage2Payload: Object, hostSlice: EnvelopeSlice) WaterfallResult
        +normalizeEnvelope(energyArray: Float32Array) Float32Array
        +correlateSpeechEnvelopes(studentEnv: Float32Array, hostEnv: Float32Array, maxLag: int) float
        +detectChordPeaks(fftDbArray: Float32Array, sampleRate: int, fftSize: int, targetFreqs: List~int~) ChordResult
    }

    %% Unified Relationships
    SessionCoordinator *-- QABackchannelManager
    SessionCoordinator *-- PollAndQuizEngine
    SessionCoordinator *-- PaceMeterController
    SessionCoordinator *-- RollingBufferManager
    SessionCoordinator ..> AcousticComparator
    QABackchannelManager *-- QuestionItem
    PollAndQuizEngine *-- PollSession
```

---

## 3. Real-Time Interaction Sequence Diagrams

### Sequence A: In-Situ Micro-Poll & Dynamic Chart Broadcast
```mermaid
sequenceDiagram
    autonumber
    actor Lect as Lecturer
    participant SC as SessionCoordinator
    participant PQ as PollAndQuizEngine
    actor St as Students (PWA)

    Lect->>SC: launch_poll (Prompt: "Time Complexity of Quicksort?", Options: [A, B, C, D], TTL: 30s)
    SC->>PQ: createPollSession(config)
    SC->>St: WebSocket Broadcast: poll_active (Prompt, Options, TTL = 30s)
    Note over St: Student PWA vibrates & opens 30s selection modal
    St->>SC: submit_poll_vote (pollId, selectedOption: "B")
    SC->>PQ: recordVote(studentId, "B")
    PQ-->>SC: liveTalliesUpdated: {A: 3, B: 42, C: 4, D: 1}
    SC->>Lect: WebSocket Stream: poll_live_tallies (Chart.js animates dynamically)
    Note over Lect: 30s timer expires
    SC->>St: Broadcast: poll_closed (Correct: "B", Class Summary)
```

### Sequence B: Q&A Backchannel & Real-Time Upvoting
```mermaid
sequenceDiagram
    autonumber
    actor StA as Student A (Shy)
    participant SC as SessionCoordinator
    participant QA as QABackchannelManager
    actor StB as Student B (Peer)
    actor Lect as Lecturer

    StA->>SC: post_question (text: "Why divide by N-1 in sample variance?", isAnonymous: true)
    SC->>QA: submitQuestion(anonymize = true)
    QA-->>SC: QuestionItem (id: "q_104", author: "Anonymous Student", upvotes: 1)
    SC->>StB: WebSocket Broadcast: question_posted (q_104)
    SC->>Lect: WebSocket Broadcast: question_posted (q_104)
    Note over StB: Student B sees question & taps Upvote
    StB->>SC: upvote_question (q_104)
    SC->>QA: registerUpvote(q_104, studentB_Token)
    QA-->>SC: Updated Upvotes: 14 (Trending Question)
    SC->>Lect: live_qa_reordered (q_104 rises to top of Lecturer Q&A Queue)
    Lect->>SC: mark_question_answered (q_104)
    SC->>StA: status_updated (q_104: Answered by Lecturer)
```

### Sequence C: 25s Dual-Window Waterfall Checkpoint
```mermaid
sequenceDiagram
    autonumber
    participant SC as SessionCoordinator
    participant Host as Lecturer Host (Rolling Buffer)
    actor St as Student (PWA)
    participant DSP as AudioDSPClient
    participant AC as AcousticComparator

    Note over SC: Random Checkpoint Triggered (25s Window)
    SC->>Host: Open 25s Rolling Buffer & Continuous 50ms Speech Streaming
    SC->>St: High-Priority Web Push ("Attendance Check Active - 25s")
    
    rect rgb(240, 253, 244)
        Note over St,DSP: Stage 1: Immediate Tap & Speech Envelope (0-3s upon tap)
        St->>DSP: Tap "Verify Presence" -> Open Mic (3s window)
        DSP->>DSP: Capture 60 frames @ 50ms in 300Hz-2500Hz band
        DSP-->>St: Return Stage 1 Payload (t_start, t_stop, speechEnvelope[60])
        St->>SC: POST /api/attendance/verify-stage1 (Stage 1 Payload)
        SC->>Host: Extract matching [t_start, t_stop] speech slice from 25s buffer
        Host-->>SC: Return Baseline HostSlice
        SC->>AC: correlateSpeechEnvelopes(studentEnv, hostEnv, maxLag = 3)
        alt Stage 1 Pass (Speech active, r >= 0.60)
            AC-->>SC: Correlation = 0.84 >= 0.60 (STAGE_1_VERIFIED)
            SC-->>St: 200 OK (VERIFIED: In-Room Speech Rhythm Match)
            St->>DSP: terminateMicTracks() [Mic closes immediately at second 3]
        else Stage 1 Inconclusive (Quiet room, r < 0.60)
            AC-->>SC: Correlation < 0.60 -> AWAIT_STAGE_2
            SC-->>St: 200 OK (Status: AWAIT_STAGE_2 - Sync to Second 24)
            Note over St: Keep permission alive; schedule 0.8s capture at Second 24
        end
    end

    rect rgb(254, 249, 195)
        Note over Host,St: Stage 2: Second 24.0 Harmonic Chord Beacon Fallback
        Note over Host: At Second 24.0: Play 400ms Soft Chime [1850Hz, 2450Hz, 3100Hz]
        Host->>Host: playAcousticBeacon(1850, 2450, 3100, duration = 400ms)
        St->>DSP: Capture 800ms window around Second 24 (fftSize = 4096)
        DSP-->>St: Return Stage 2 FFT dB slice
        St->>DSP: terminateMicTracks() [Mic closes permanently]
        St->>SC: POST /api/attendance/verify-stage2 (FFT Slice)
        SC->>AC: detectChordPeaks(fftDbArray, sampleRate, 4096, [1850, 2450, 3100])
        AC-->>SC: Peak Prominence SNR >= 7.5dB on 3 of 3 tones (STAGE_2_VERIFIED)
        SC-->>St: 200 OK (VERIFIED: Harmonic Chime Match)
    end
    SC->>Host: WebSocket Update: Roster updated in real time
```

---

## 4. Unified Event Payload Schemas

### Interactive Q&A Payload:
```json
{
  "pin": "4821",
  "questionId": "qa_9182",
  "text": "Can Dijkstra's algorithm work with negative edge weights?",
  "isAnonymous": true,
  "authorMasked": "Anonymous Student",
  "upvotes": 18,
  "status": "ACTIVE",
  "timestamp": 1731110412000
}
```

### In-Situ Poll & Quiz Payload:
```json
{
  "pin": "4821",
  "pollId": "poll_402",
  "type": "MULTIPLE_CHOICE",
  "prompt": "What is the worst-case time complexity of QuickSelect?",
  "options": ["O(N)", "O(N log N)", "O(N^2)", "O(1)"],
  "correctOptionIndex": 2,
  "ttlSeconds": 30,
  "tallies": { "0": 12, "1": 24, "2": 82, "3": 1 }
}
```

### Silent Pace Gauge Payload (Strictly Lecturer Dashboard):
```json
{
  "pin": "4821",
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

### ML Video & Q&A Summarizer Output Schema:
```json
{
  "chapters": [
    { "timestamp": "00:00", "title": "Topic Name" }
  ],
  "executiveSummary": "Brief TL;DR of the lecture",
  "unansweredQuestions": [
    {
      "questionId": "q_1",
      "insight": "Student asked X at 03:15, but the lecturer moved on to Y without answering."
    }
  ]
}
```



