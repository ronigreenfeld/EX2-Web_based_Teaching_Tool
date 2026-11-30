# EduFlow: Web-Based Classroom Teaching Suite

> A lightweight, privacy-first web platform combining autonomous acoustic presence verification with real-time classroom engagement, in-situ assessment, and post-session multimodal lecture summarization.

---

## Video Demonstration

[![Watch EduFlow Demo Video](https://img.youtube.com/vi/JebwJObOInE/hqdefault.jpg)](https://youtu.be/JebwJObOInE?si=uv7uVnEQSGohe-7n)

* [Watch on YouTube](https://youtu.be/JebwJObOInE?si=uv7uVnEQSGohe-7n) | [Repository Video Copy (MP4)](./docs/video/eduflow_demo.mp4)

---

## 1. Executive Summary

EduFlow consolidates higher-education classroom operations into a unified web session accessed via a 4-digit PIN. Operating without proprietary hardware, third-party mobile applications, or biometric surveillance, the platform addresses four core pedagogical requirements:

1. **Acoustic Physical Presence Proof:** Verifies whether student mobile devices occupy the physical acoustic space of the lecturer without continuous tracking, location profiling, or audio recording.
2. **Synchronous Classroom Engagement:** Provides real-time backchannel Q&A with peer upvoting and dual sorting (newest/upvotes), 30-second comprehension micro-polls with live animated charts, dynamic icebreaker word clouds, and silent lecture pace feedback.
3. **Formative Socratic Assignment Review:** Evaluates student draft code repositories (.zip archives up to 350MB) and mathematical proofs (.pdf documents) against assignment specifications and hidden instructor rubrics, returning a 1-10 readiness score and guiding feedback without disclosing solutions.
4. **Post-Session Multimodal Summarization:** Cross-references recorded lecture video/audio with timestamped student backchannel interactions using Google Gemini to extract cohort summaries, smart chapters, confusion hotspots, action items, and technical glossaries.

---

## 2. Core Architectural Model

### 2.1 The 3-Tier Acoustic Waterfall Verification Engine

EduFlow uses a 3-tier physical acoustic verification model. Microphones activate for a maximum 3-second window per checkpoint. Raw audio is processed locally via the HTML5 Web Audio API and volatile server memory; raw audio is never recorded, stored, or transmitted over the network.

![EduFlow 3-Tier Acoustic Waterfall Verification Engine](./docs/assets/eduflow_3tier_acoustic_waterfall.jpg)

```mermaid
flowchart TD
    Start(["Checkpoint Initiated (25s Active Window)"]) --> Buffer["Lecturer Host Maintains 25s Rolling Buffer<br/>(Continuous 50ms Speech Frames + Room Baseline)"]
    Buffer --> Push["VAPID Web Push & WebSocket Notification Dispatched"]
    Push --> StudentTap["Student Taps 'Verify Presence'<br/>(3s Micro-Sample Captured Locally)"]
    
    StudentTap --> Stage1{"Stage 1: Speech Cadence<br/>Energy Envelope (300Hz-2500Hz)<br/>Pearson Correlation r >= 0.60?"}
    
    Stage1 -->|Yes: Active Speech Match| Pass1["Verified via Stage 1 (Speech Cadence)<br/>Immediate Mic Termination (0-3s)"]
    Stage1 -->|No: Speech Inconclusive| Stage2{"Stage 2: Room Resonance Baseline<br/>Resonance Match >= 60%?<br/>Muffled Door Gate (>500Hz Formants)?"}
    
    Stage2 -->|Yes: Ambient Match & No Door Attenuation| Pass2["Verified via Stage 2 (Room Resonance)<br/>Immediate Mic Termination"]
    Stage2 -->|Door / Wall Attenuation Detected| FailDoor["Rejected: Closed-Door Hallway Spoof<br/>Confidence Capped <= 28%"]
    Stage2 -->|Quiet Room / Inconclusive| Stage3["Stage 3: Acoustic Beacon Chime<br/>Host Plays 400ms Tone at Second 20.0<br/>Dynamic Gain & Clock Skew Elimination"]
    
    Stage3 --> DetectChime{"Chime Detected?<br/>Relative SNR >= 5dB & Power >= -70dB"}
    DetectChime -->|Yes: In-Room Acoustic Path| Pass3["Verified via Stage 3 (Acoustic Beacon)<br/>Immediate Mic Termination"]
    DetectChime -->|No: Outside Acoustic Field| FailGeneral["Rejected: Physical Presence Not Verified"]

    Pass1 --> RosterUpdate["Student Marked Present on Live Lecturer Cockpit"]
    Pass2 --> RosterUpdate
    Pass3 --> RosterUpdate
```

### 2.2 Verification Stage Details

* **Stage 1 (Speech Cadence Rhythm):** Evaluates voice rhythm envelopes across 300Hz-2500Hz using Lagged Pearson Cross-Correlation ($r \ge 0.60$ across a $\pm 400\text{ms}$ lag search window). Z-score normalization guarantees amplitude scale invariance, accommodating variable microphone gains. Delivers verification within 1-3 seconds during active lecture delivery.
* **Stage 2 (Room Baseline Resonance & Muffled Barrier Gate):** Measures ambient stationary room frequencies (150Hz-450Hz) via Cosine Similarity and Peak Overlap Ratio ($\ge 60\%$). Standardized 50Hz frequency binning neutralizes hardware sample rate differences (44.1kHz mobile vs. 48kHz desktop). Includes an active Muffled Door Barrier Gate that evaluates formant transmission above 500Hz: if acoustic barrier attenuation is detected (e.g. listening through a closed hallway door), confidence is hard-capped at $\le 28\%$ and rejected.
* **Stage 3 (Dynamic Acoustic Beacon Chime):** Serves as an automated fallback for quiet rooms where speech and ambient noise are absent. The host emits a 400ms chord (1850Hz, 2450Hz, 3100Hz) at second 20.0 of the active window. Incorporates $1/N$ dynamic speaker gain to prevent DAC clipping, multi-window FFT peak frame extraction, and server-side delta timing to eliminate client clock skew.

| Student Checkpoint Trigger (Mobile PWA) | Clean Verification Result (Stage 1 Pass) |
| :---: | :---: |
| <img src="./docs/assets/screenshot_student_checkpoint.jpg" width="260" alt="Student Checkpoint Prompt"/> | <img src="./docs/assets/screenshot_student_verified.jpg" width="260" alt="Student Verified Screen"/> |

---

## 3. Key Functional Modules

```mermaid
flowchart LR
    subgraph Cockpit ["Lecturer Cockpit (Desktop)"]
        LiveView["Live Cockpit<br/>(PIN, Roster, Pace, Polls, Q&A)"]
        RosterView["Attendance Roster<br/>(Historical Lessons, CSV/XLSX Export)"]
        AsgView["Assignments Studio<br/>(Spec Files, Hidden Rubrics)"]
        AIView["Post-Lecture AI<br/>(Gemini Video Summarizer)"]
    end

    subgraph StudentApp ["Student Mobile PWA"]
        AttTab["Presence Verification<br/>(3s Capture, Clean Badges)"]
        EngageTab["Interactive Tools<br/>(Polls, Word Cloud, Anonymous Q&A)"]
        PaceTab["Discreet Pace Meter<br/>(Too Fast, Good Pace, Confused)"]
        HwTab["Socratic Homework Review<br/>(ZIP/PDF Ingestion, Guidance)"]
    end

    Cockpit <-->|Bidirectional WebSockets / HTTPS| StudentApp
```

### Module 1: Live Lecturer Cockpit & Roster Management

![Lecturer Live Session Cockpit](./docs/assets/screenshot_lecturer_cockpit.jpg)

* **Single-Screen Cockpit:** Centralizes PIN display, real-time presence counters, interactive Q&A queue, active poll charts, and silent pace feedback without viewport scrolling.
* **Historical Lesson Playback:** Allows instructors to select past lessons by date and topic, review historical rosters, and inspect per-checkpoint verification logs.
* **Academic Multi-Course Support:** Switch dynamically between course presets (CS101, MATH201, EE302) or upload custom roster spreadsheets.
* **Fail-Open Attendance Finalization:** In accordance with institutional policy, if a lecture concludes with zero checkpoints executed, 100% presence is granted by default to prevent punitive penalties.
* **Master Semester Matrix Export:** Compiles attendance percentages, quiz marks, and timestamp audits into gradebook-compliant `.xlsx` and `.csv` files locally via SheetJS.

### Module 2: Real-Time Classroom Engagement
* **Prioritized Q&A Backchannel:** Students submit questions publicly or anonymously. Peers upvote entries with single-vote deduplication. Instructors can sort questions dynamically by upvotes or by newest first. Includes one-click moderation (Pin, Mark Answered, Dismiss).
* **In-Situ Micro-Polls:** Instructors broadcast 30-second comprehension checks. Results render dynamically via Chart.js on the main classroom display.
* **Dynamic Word Clouds:** Ingests free-form single-word student submissions (up to 20 characters) and renders frequency-weighted SVG word clouds.
* **Silent Lecture Pace Meter:** 3-state sentiment gauge (Too Fast, Good Pace, Confused) aggregated over an anonymous 5-minute rolling exponential decay window, visible strictly to the instructor.

### Module 3: Socratic Pre-Submission Assignment Reviewer (FR-16)
* **In-Memory Archive Streaming:** Ingests student draft code repositories (.zip archives up to 350MB) and reads central directory headers in-memory via AdmZip. Skips heavy directories (`.git`, `node_modules`, `venv`, `build`, `target`) and binary files, extracting text within strict memory budgets (100KB per file, 400KB combined).
* **Multimodal Proof Ingestion:** Uploads mathematical derivations and PDF reports directly to the Gemini File API and removes them immediately post-evaluation.
* **Hidden Instructor Rubrics:** Incorporates grading criteria defined by the instructor while keeping rubric text and files strictly isolated from student API responses.
* **Socratic Pedagogical Guardrails:** Computes an integer readiness score (1-10), missing deliverables checklist, and common pitfall warnings. The LLM acts strictly as a Socratic tutor, formulating guiding questions and never writing code solutions.

### Module 4: Post-Lecture Multimodal Summarizer (FR-15)

![Post-Lecture AI Video Summarizer](./docs/assets/screenshot_ai_summarizer.jpg)

* **Media & Timeline Cross-Referencing:** Analyzes 3-5 minute lecture recordings synchronized with student backchannel question timestamps using Google Gemini.
* **Structured 5-Part Output:**
  1. **TL;DR:** Cohort announcement summary ready for email dispatch.
  2. **Smart Chapters:** Timestamped topic transitions.
  3. **Confusion Hotspots:** Highlights specific video timestamps with high student question activity.
  4. **Action Items:** Follow-up recommendations and code examples for subsequent sessions.
  5. **Extracted Glossary:** Essential technical terminology introduced during the lecture.

---

## 4. Technology Stack

| Architecture Layer | Technology | Engineering Purpose |
| :--- | :--- | :--- |
| **Frontend Clients** | Vanilla HTML5, CSS3, ES6 JavaScript | Zero-framework, lightweight client interfaces for desktop and mobile. |
| **Mobile Architecture** | Progressive Web App (PWA) | Standalone execution on iOS and Android with Web Push notifications. |
| **Realtime Transport** | Socket.io (WebSocket / HTTPS) | Bidirectional event streaming and room namespace multiplexing. |
| **Digital Signal Processing** | HTML5 Web Audio API | 512-bin FFT frequency spectrum and energy envelope computation. |
| **Backend Runtime** | Node.js (v18+) | Event coordinator, 25-second rolling buffer manager, and acoustic pipeline. |
| **Archive Processing** | AdmZip | In-memory ZIP header extraction with directory blacklist filtering. |
| **Pedagogical AI** | Google Gemini API (`@google/genai`) | Automated lecture video summarization and Socratic assignment review. |
| **Persistence** | SQLite3 & IndexedDB | Server-side lecture history and client-side offline store-and-forward queue. |
| **Data Reporting** | SheetJS (xlsx) | Client-side generation of audit-compliant `.xlsx` and `.csv` gradebooks. |

---

## 5. Documentation Directory

Formal engineering documentation aligned with IEEE software standards is maintained in the `docs/` directory:

* [System Architecture & Low-Level Design (ARCHITECTURE.md)](./docs/ARCHITECTURE.md): Component topology, acoustic pipeline data flow, class diagrams, sequence flows, and payload definitions.
* [Software Requirements Specification (SRS.md)](./docs/SRS.md): Comprehensive functional requirements (FR-01 through FR-16), non-functional constraints, and edge-case handling.
* [Use Cases & User Journeys (USE_CASES.md)](./docs/USE_CASES.md): Action-oriented, step-by-step user interaction scenarios (UC-01 through UC-17).
* [Statement of Work (SOW.md)](./docs/SOW.md): Project objectives, scope boundaries, contractual deliverables, risk management, and milestone roadmap.
* [Testing Strategy & QA (TESTING_STRATEGY.md)](./docs/TESTING_STRATEGY.md): Requirement traceability matrix, unit test suites (56 passing automated tests), and acoustic validation vectors.
* [Technical Survey & Feasibility (TECH_SURVEY.md)](./docs/TECH_SURVEY.md): Experimental DSP benchmarks, ambient noise evaluations, and hardware compatibility assessments.

---

## 6. Quick Start & Local Execution

### Prerequisites
* Node.js v18.0.0 or higher
* Modern web browser (Chrome, Safari, Edge, Firefox)

### Installation & Execution
```bash
# 1. Install dependencies
npm install

# 2. Run automated test suite (56/56 passing tests)
npm test

# 3. Start local development server
npm start
```

### Access Endpoints
* **Lecturer Cockpit:** `http://localhost:3000/lecturer.html`
* **Student Mobile PWA:** `http://localhost:3000/student.html`
* **Split Demonstration Portal:** `http://localhost:3000/demo.html`
