# Software Requirements Specification (SRS)
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Standard:** IEEE Std 830-1998 (Concise Engineering Edition) | **Date:** November 2026

---

## 1. System Vision & Architecture Principles

EduFlow is an integrated, privacy-centric web platform engineered to streamline higher-education classroom management and augment in-person pedagogy. Adhering to the KISS (Keep It Simple, Stupid) design paradigm, the platform unifies acoustic physical presence verification with interactive classroom feedback over a shared WebSocket and Progressive Web Application (PWA) infrastructure.

### Operating Directives
* **Unified Event Pipeline:** Attendance tracking, comprehension polling, live Q&A, and pace monitoring operate through a single 4-digit PIN session without external tools or proprietary hardware.
* **Frictionless Instructor Experience:** Fully automated random checkpoint scheduling, single-click poll broadcasting with live Chart.js distributions, dual-sorted Q&A moderation, and single-click Excel export.
* **Privacy-First Mobile Architecture:** Operates as a zero-install progressive web application. Microphones activate strictly for 3 seconds per checkpoint, raw audio is never recorded, and student question feeds support anonymous identity masking.

```mermaid
flowchart TD
    subgraph InputTier ["Input & Ingestion Tier"]
        MicHost["Lecturer Host Microphone<br/>(Continuous 50ms frames, 25s buffer)"]
        MicStudent["Student Mobile Microphone<br/>(3s Micro-Sample, FFT AnalyserNode)"]
        FormInput["Student Text / File Submissions<br/>(Polls, Questions, ZIP/PDF Drafts)"]
    end

    subgraph ProcessingTier ["Core Processing & Verification"]
        Waterfall["3-Tier Acoustic Waterfall Engine<br/>(Speech Cadence, Room Baseline, Beacon Chime)"]
        EngagementEngine["Real-Time Engagement Engines<br/>(Q&A Sorter, Poll Tallies, Pace Decay)"]
        SocraticEngine["Pedagogical AI Engines<br/>(AdmZip Extractor, Gemini 1.5 Flash)"]
    end

    subgraph OutputTier ["Output & Visualization Tier"]
        LecturerCockpit["Lecturer Cockpit Display<br/>(Real-Time Roster, Charts, Q&A Queue)"]
        StudentPWA["Student PWA Interface<br/>(Clean Badges, Modal Overlays, Socratic Hints)"]
        Reports["Gradebook & Summary Artifacts<br/>(XLSX/CSV Spreadsheets, JSON Summaries)"]
    end

    MicHost --> Waterfall
    MicStudent --> Waterfall
    FormInput --> EngagementEngine
    FormInput --> SocraticEngine

    Waterfall --> LecturerCockpit
    Waterfall --> StudentPWA
    EngagementEngine --> LecturerCockpit
    EngagementEngine --> StudentPWA
    SocraticEngine --> LecturerCockpit
    SocraticEngine --> StudentPWA
    LecturerCockpit --> Reports
```

---

## 2. Functional Requirements (FR) Matrix

| Requirement ID | Module | Title | Technical Specification |
| :--- | :--- | :--- | :--- |
| **FR-01** | Session Management | Session Setup & Scheduler | Instructor initiates a session specifying course ID (CS101, MATH201, EE302, or custom roster), lesson date/topic, and checkpoint count ($N \in [1, 5]$). System generates a 4-digit PIN, high-resolution QR code, and arms a Poisson-distributed random timer. |
| **FR-02** | Client PWA | PWA Gate & Clock Sync | Enforces standalone PWA execution on iOS Safari (`display-mode: standalone`). Computes network round-trip time and clock skew (`serverTimeOffset`) via a 3-way NTP handshake upon joining. |
| **FR-03** | Notification Tier | On-Demand Push & TTL | Wakes sleeping mobile clients via RFC 8292 VAPID Web Push with a 25-second time-to-live (TTL). Clients discard notifications received after 25 seconds without opening the microphone. |
| **FR-04** | Signal Ingestion | Dual-Window Audio Capture | Host records continuous 50ms frames of voice energy (300Hz-2500Hz) and standardized 50Hz room baseline slices. Student captures 60 frames (50ms each) and a 512-bin FFT spectrum over a 3-second window (`echoCancellation: false`). |
| **FR-05** | Host Memory | 25-Second Rolling Buffer | Host maintains a circular in-memory buffer retaining the preceding 25 seconds of normalized audio frames, enabling temporal alignment with student verification payloads. |
| **FR-06** | Privacy Engine | Immediate Microphone Cutoff | Client closes and releases all audio tracks immediately upon verification ($\le 3\text{s}$) or stage completion. Raw audio waveforms are never saved, stored, or transmitted over the network. |
| **FR-07** | DSP Engine | 3-Tier Acoustic Waterfall | Server evaluates: **Stage 1: Speech Cadence** (Lagged Pearson Correlation $r \ge 0.60$, $\pm 400\text{ms}$ lag); **Stage 2: Room Resonance Baseline** (150Hz-450Hz Cosine Similarity $\ge 60\%$) with Muffled Door Barrier Gate (checking formants $\ge 500\text{Hz}$ and capping $\le 28\%$ on closed-door attenuation); **Stage 3: Dynamic Harmonic Beacon Chime** (400ms chord at second 20.0 with $1/N$ dynamic gain, peak frame extraction, and clock skew elimination; detected with relative SNR $\ge 5.0\text{dB}$ and power $\ge -70.0\text{dB}$). |
| **FR-08** | Attendance Logic | Quorum Rule & Fail-Open | Students achieve attendance credit if verified in $\ge \lceil N / 2 \rceil$ checkpoints (tolerating transient restroom absences). If $N = 0$ checkpoints were executed during a session, 100% presence is granted by default (Fail-Open policy). |
| **FR-09** | Security & Auth | Soft Device Binding | Enforces a single active JWT device token per student ID. Subsequent logins from secondary devices immediately invalidate previous tokens and record a migration audit log. |
| **FR-10** | Data Export | Audit Spreadsheet Export | Compiles attendance records, acoustic confidence metrics, quiz scores, and timestamps into gradebook-compliant `.xlsx` and `.csv` files locally via SheetJS. |
| **FR-11** | Interactive Tools | Prioritized Q&A Backchannel | Students post questions publicly or anonymously. Peers upvote entries with single-vote deduplication. Lecturer console supports dynamic sorting (by Upvotes or Newest First) and moderation actions (Pin, Mark Answered, Dismiss). |
| **FR-12** | Interactive Tools | In-Situ Micro-Polls | Instructor broadcasts 30-second single/multiple-choice polls. Student PWAs display modal overlays; the host screen renders real-time animated bar charts via Chart.js. |
| **FR-13** | Interactive Tools | Dynamic Word Cloud | Ingests free-form single-word student submissions (maximum 20 characters), normalizes text, and renders an animated SVG frequency word cloud on the room display. |
| **FR-14** | Interactive Tools | Silent Lecture Pace Meter | Ingests 3-state student pace feedback (Too Fast, Good Pace, Confused) into an anonymous 5-minute rolling exponential decay window displayed exclusively to the instructor. |
| **FR-15** | Post-Session AI | Multimodal Video Summarizer | Processes 3-5 minute lecture recordings cross-referenced with timeline student questions using the Google Gemini Multimodal API. Outputs structured 5-part JSON schema (TL;DR, Smart Chapters, Confusion Hotspots, Action Items, Glossary). |
| **FR-16** | Pre-Submission AI | Socratic Assignment Reviewer | Evaluates student pre-submission drafts (.pdf documents and repository .zip archives) against assignment requirements and instructor-hidden rubrics via Gemini. Acts strictly as a Socratic tutor, calculating an integer `readiness_score` (1-10), identifying missing requirements, detecting common pitfalls, and generating guiding questions without revealing code solutions. |

---

## 3. The 3-Tier Acoustic Waterfall Specification (FR-07)

![EduFlow 3-Tier Acoustic Waterfall Verification Engine](./assets/eduflow_3tier_acoustic_waterfall.jpg)

```mermaid
flowchart TD
    subgraph TriggerStage ["Active Checkpoint Phase (0s - 25s)"]
        T0["T = 0s: Checkpoint Broadcasted<br/>25s Active Window Open"]
        HostBuf["Host records 50ms frames in 25s circular buffer"]
        PushNotif["Web Push / WebSocket wakes Student PWA"]
    end

    subgraph VerificationPath ["Student Verification Flow"]
        StudentTap["Student Taps 'Verify Presence' (0s - 25s)"]
        Capture["Web Audio API: 3s Capture Window<br/>60 frames @ 50ms (300-2500Hz) + 512-bin FFT"]
        Payload["POST /api/session/:pin/verify-acoustic"]
    end

    subgraph Stage1Eval ["Stage 1: Speech Cadence Envelope Correlation"]
        AlignS1["Time-align host buffer slice matching student timestamp"]
        Corr["Lagged Pearson Correlation (maxLag = +/- 400ms)"]
        CheckS1{"r >= 0.60?"}
        PassS1["Stage 1 Verified: Speech Rhythm Match<br/>Microphone Closes (0-3s)"]
    end

    subgraph Stage2Eval ["Stage 2: Room Baseline Resonance & Muffled Barrier"]
        ResMatch["Cosine Similarity (150-450Hz) >= 60%?"]
        DoorGate{"Muffled Barrier Gate:<br/>Formants >= 500Hz Present?"}
        PassS2["Stage 2 Verified: Room Baseline Match<br/>Microphone Closes"]
        RejectDoor["Rejected: Closed Door Hallway Spoof<br/>Confidence Capped <= 28%"]
    end

    subgraph Stage3Eval ["Stage 3: Fallback Acoustic Beacon Chime (T = 20s)"]
        ScheduleChime["Awaiting Stage 3: Student context armed for T = 20.0s"]
        PlayTone["Host plays 400ms chord (1850Hz, 2450Hz, 3100Hz)<br/>1/N dynamic gain applied"]
        SampleChime["Student captures 800ms FFT around T = 20.0s<br/>Microphone Closes"]
        DetectPeak{"Multi-window FFT:<br/>Relative SNR >= 5dB & Power >= -70dB?"}
        PassS3["Stage 3 Verified: In-Room Beacon Match"]
        RejectGeneral["Rejected: Physical Presence Not Verified"]
    end

    T0 --> HostBuf
    T0 --> PushNotif
    PushNotif --> StudentTap
    StudentTap --> Capture --> Payload --> AlignS1 --> Corr --> CheckS1

    CheckS1 -->|Yes| PassS1
    CheckS1 -->|No: Speech Absent| ResMatch

    ResMatch --> DoorGate
    DoorGate -->|Yes: In-Room Formants| PassS2
    DoorGate -->|No: Heavy Attenuation| RejectDoor
    DoorGate -->|Inconclusive / Dead Silence| ScheduleChime

    ScheduleChime --> PlayTone --> SampleChime --> DetectPeak
    DetectPeak -->|Yes| PassS3
    DetectPeak -->|No| RejectGeneral
```

### Technical Parameters & Thresholds
1. **Stage 1 (Speech Cadence):**
   - Bandpass filter: 300Hz to 2500Hz.
   - Frame step: 50ms per energy slice (60 frames total per 3-second capture).
   - Correlation Metric: Lagged Pearson Cross-Correlation $r \ge 0.60$ with lag search $\pm 8$ frames ($\pm 400\text{ms}$).
   - Normalization: Z-score normalization of energy arrays ensures scale invariance across different smartphone microphone sensitivities.
2. **Stage 2 (Room Resonance & Muffled Barrier):**
   - Ambient frequency band: 150Hz to 450Hz.
   - Resampling: Standardized 50Hz frequency bins to reconcile mobile (44.1kHz) and desktop (48kHz) hardware differences.
   - Barrier Gate: Evaluates transmission above 500Hz. If low-frequency rumble leaks through but higher formants are attenuated by a closed door, confidence is capped at $\le 28\%$ and the attempt is rejected with status `ACOUSTIC_MISMATCH`.
3. **Stage 3 (Acoustic Beacon Chime):**
   - Timing: Emitted at second 20.0 of the 25-second checkpoint window.
   - Duration: 400ms.
   - Frequencies: Chord composed of 1850Hz, 2450Hz, and 3100Hz.
   - Dynamic Gain: $1/N$ gain scaling prevents digital-to-analog converter clipping on laptop speakers.
   - Signal Thresholds: Relative Signal-to-Noise Ratio (SNR) $\ge 5.0\text{dB}$ relative to adjacent spectrum and absolute power gate $\ge -70.0\text{dB}$.
   - Timing Synchronization: Evaluated using server-side delta timestamps to eliminate client device clock drift.

---

## 4. Multimodal Lecture Summarizer Schema (FR-15)

The post-session video summarizer cross-references a 3-5 minute recorded session with timestamped student Q&A interactions and outputs a validated JSON schema:

```json
{
  "tl_dr": "A 2-3 sentence cohort summary suitable for immediate email announcement.",
  "smart_chapters": [
    { "timestamp": "00:00", "topic": "Introduction to Graph Traversal" },
    { "timestamp": "02:15", "topic": "Dijkstra Algorithm and Priority Queue Optimization" }
  ],
  "confusion_hotspots": [
    { 
      "time_range": "02:30 - 03:45", 
      "issue": "Students questioned handling negative edge weights, evidenced by Q&A upvotes."
    }
  ],
  "action_items": [
    "Upload Python code snippet illustrating Bellman-Ford comparison",
    "Clarify priority queue key updates during next recitation"
  ],
  "extracted_glossary": [
    "Dijkstra Algorithm",
    "Priority Queue",
    "Relaxation Step",
    "Negative Cycle"
  ]
}
```

---

## 5. Pre-Submission Assignment Review Engine Specification (FR-16)

### 5.1 Ingestion & Processing Guardrails
* **Supported Draft Formats:** Accepts student pre-submission drafts in `.zip` (source code repositories) and `.pdf` (mathematical proofs and theoretical reports) with an ingestion threshold up to 350 MB.
* **In-Memory Archive Extraction:** Utilizes `AdmZip` to read central directory headers directly in RAM without writing uncompressed files to disk.
* **Directory Blacklist:** Skips heavy directories: `.git`, `node_modules`, `venv`, `.venv`, `__pycache__`, `build`, `target`, `bin`, `obj`, `dist`, `.idea`, `.vscode`, `vendor`.
* **Language Whitelist:** Restricts parsed files to active source code and documentation: `.py`, `.java`, `.cpp`, `.c`, `.h`, `.hpp`, `.cs`, `.html`, `.css`, `.js`, `.ts`, `.md`, `.txt`, `.json`, `.sql`, `.sh`, `.kt`, `.rs`, `.go`.
* **Payload Budgets:** Enforces a maximum of 100 KB per text file and a combined maximum of 400 KB total concatenated text payload to prevent RAM exhaustion and context overflow.
* **Multimodal PDF Processing:** Ingests PDF documents via the Google Gemini File API (`files.upload`) and purges them (`files.delete`) immediately upon evaluation completion.
* **Hidden Instructor Rubric:** Incorporates instructor-defined grading rubrics into the LLM evaluation context while completely stripping rubric text and files from student API payloads.
* **Socratic Guardrails:** The LLM acts strictly as a Socratic tutor. It is prohibited from generating code corrections, rewriting student functions, or disclosing answers; all guidance is structured as conceptual critique and leading questions.

### 5.2 Output Schema (FR-16)

```json
{
  "readiness_score": 8,
  "missing_requirements": [
    "Missing README.md with execution instructions and benchmark results",
    "Missing test cases verifying non-degenerate polygon coordinates"
  ],
  "common_pitfalls_found": [
    "Potential division by zero in plane normal vector calculation",
    "O(N^4) nested volume loop detected in projection inner step"
  ],
  "socratic_hints": [
    "How does your step vector ensure uniform sampling across non-square voxels?",
    "Consider what happens when the three plane points are collinear."
  ]
}
```

*Note: `readiness_score` is an integer clamped between 1 and 10 indicating submission completeness relative to rubric criteria.*

---

## 6. Non-Functional Requirements (NFR)

| ID | Category | Specification Metric |
| :--- | :--- | :--- |
| **NFR-PERF-01** | Latency | End-to-end WebSocket message propagation $\le 100\text{ms}$ under nominal local network conditions. |
| **NFR-PERF-02** | DSP Computation | Client FFT generation and feature vector extraction $\le 200\text{ms}$ on standard mobile hardware. |
| **NFR-PERF-03** | Concurrency | Host server supports 500 concurrently connected WebSocket clients per classroom session without memory leakage. |
| **NFR-PRIV-01** | Privacy | Microphone sampling duration strictly limited to 3 seconds. Audio buffers discarded from volatile memory immediately post-analysis. |
| **NFR-PRIV-02** | Anonymity | Anonymous Q&A submissions strip student identifiers before broadcasting to client feeds and database tables. |
| **NFR-BAT-01** | Mobile Efficiency | Background battery consumption during a 90-minute lecture session $\le 0.05\%$. |
| **NFR-SEC-01** | Transport Encryption | All traffic encrypted via TLS 1.3 (HTTPS and WSS). Web Push payloads signed using RFC 8292 VAPID specifications. |
| **NFR-USAB-01** | Ergonomics | Maximum 2 taps required for a student to verify presence or submit a poll response. |

---

## 7. Edge Cases & Fault Tolerance Matrix

| Edge Case Scenario | System Mitigation Strategy |
| :--- | :--- |
| **Remote Bedroom Spoofing** | Absent student attempts check-in from home. Speech cadence correlation fails and room spectral baseline lacks classroom ambient harmonics, resulting in `ACOUSTIC_MISMATCH`. |
| **Hallway / Closed-Door Leakage** | Student samples audio outside a closed classroom door. Stage 2 Muffled Door Gate detects missing formants ($\ge 500\text{Hz}$) due to wall/door barrier attenuation. Confidence capped at $\le 28\%$; verification rejected. |
| **WhatsApp PIN Forwarding** | Remote student enters valid 4-digit PIN received via messaging app. System proceeds to acoustic verification; mismatch in ambient acoustic vector rejects the attempt. |
| **Stale Web Push Notification** | Mobile device receives push notification with $>25\text{s}$ network delay. Client verifies timestamp, detects expiration, and aborts verification without opening the microphone. |
| **Dead-Silent Lecture Hall** | If lecture hall lacks speech or mechanical hum, system seamlessly falls back to Stage 3: host plays a 400ms chord (1850Hz, 2450Hz, 3100Hz) at second 20.0, detected with SNR $\ge 5.0\text{dB}$. |
| **Complete Network Blackout** | Lecture hall experiences loss of internet connectivity. OfflineSyncManager utilizes IndexedDB to queue local attendance vectors and questions, automatically synchronizing upon exit. |
| **Duplicate Voting & Upvoting** | Server validates client device tokens and rejects subsequent vote submissions with `DUPLICATE_VOTE_REJECTED`. |
| **Inappropriate Q&A Submissions** | Lecturer dashboard provides single-click "Dismiss" and "Hide" actions, immediately removing offensive content from all client displays. |
| **Hybrid / Zoom Participation** | Lecturer enables "Hybrid Mode" in session settings. Remote students enter a pre-shared Zoom passcode, marking their status as `Present (Zoom)` without acoustic verification. |
| **Zero Checkpoints Taken (Fail-Open)** | If an instructor finishes a class session without having triggered any checkpoints, the system automatically awards 100% presence to all enrolled students to prevent punitive penalties. |
| **Bloated Repository Upload** | Student uploads a 100+ MB code archive containing build artifacts, `.git` histories, or heavy volume datasets. `AdmZip` skips non-whitelisted assets in memory, keeping LLM payload strictly under 400 KB. |
