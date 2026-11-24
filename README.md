# EduFlow: Web-Based Classroom Teaching Suite

> **A lightweight, privacy-first web platform combining autonomous acoustic presence verification with real-time classroom engagement, in-situ assessment, and post-session multimodal lecture summarization.**

[![Status: Active](https://img.shields.io/badge/Status-Active-brightgreen.svg)]()
[![Platform: Web / PWA](https://img.shields.io/badge/Platform-Web%20%2F%20PWA-blue.svg)]()
[![Architecture: Modular & Event-Driven](https://img.shields.io/badge/Architecture-Modular%20%26%20Event--Driven-orange.svg)]()
[![Backend: Node.js](https://img.shields.io/badge/Backend-Node.js-339933.svg?logo=node.js&logoColor=white)]()
[![Realtime: Socket.io](https://img.shields.io/badge/Realtime-Socket.io-010101.svg?logo=socketdotio&logoColor=white)]()
[![DSP: Web Audio API](https://img.shields.io/badge/DSP-HTML5%20Web%20Audio-orange.svg)]()
[![AI: Google Gemini](https://img.shields.io/badge/AI-Google%20Gemini-blueviolet.svg)]()
[![Database: SQLite](https://img.shields.io/badge/Database-SQLite-003B57.svg?logo=sqlite&logoColor=white)]()

---

![EduFlow Hero UI Mockup](./docs/assets/eduflow_ui_mockup.jpg)

---

## 1. Executive Summary

EduFlow unifies university lecture operations within a single, cohesive web session accessed via a 4-digit PIN. The platform replaces fragmented, third-party classroom utilities with four integrated capabilities:
1. **Mathematical In-Room Presence Proof:** Verifies whether student devices occupy the exact acoustic environment of the lecturer without continuous tracking or biometric surveillance.
2. **Real-Time Interactive Engagement:** Synchronous backchannel Q&A with peer upvoting, 30-second comprehension micro-polls with live animated charts, dynamic icebreaker word clouds, and silent lecture pace feedback.
3. **Post-Session Multimodal Summarization:** Cross-references recorded lecture audio/video with time-stamped student interactions using Google Gemini to extract actionable pedagogical insights.
4. **Socratic Pre-Submission Assignment Review:** Evaluates student draft code repositories (.zip) and mathematical proofs (.pdf) against assignment specifications and hidden instructor rubrics, computing a 1-10 readiness score and guiding feedback without disclosing solutions.

---

## 2. Core Architectural Pillars

### Pillar 1: Autonomous Multi-Layer Acoustic Attendance
* **Dual-Window Ingestion:** The lecturer host captures a rolling 25-second continuous buffer of 50ms audio frames (speech cadence envelope and standardized room baseline slices). Student devices capture a discrete 3-second sample upon receiving a push notification.
* **Layer 1: Speech Cadence Correlation (Primary):** Evaluates voice energy envelopes across 300Hz-2500Hz using Lagged Pearson Cross-Correlation ($r \ge 0.60$ across a $\pm 400\text{ms}$ search window). Confirms attendance within 1-3 seconds during active speech.
* **Layer 2: Room Resonance Baseline & Muffled Barrier Gate:** Extracts ambient stationary frequencies (150Hz-450Hz) via Cosine Similarity and Peak Overlap Ratio ($\ge 60\%$). Incorporates an active Muffled Door Barrier Gate that rejects hallway sound through walls and doors by verifying high-frequency formant presence ($\ge 500\text{Hz}$). Confidence is hard-capped at $\le 28\%$ if muffled attenuation is detected.
* **Layer 3: Harmonic Beacon Chime (Fallback):** Plays a 400ms chord (1850Hz, 2450Hz, 3100Hz) at second 20.0 with relative SNR $\ge 5.0\text{dB}$ and absolute power gate $\ge -70.0\text{dB}$ to resolve dead-silent rooms.
* **Zero Audio Retention:** Microphones activate strictly for 3 seconds per checkpoint. Audio processing runs locally in volatile memory; raw audio is never recorded, stored, or transmitted to the network.

### Pillar 2: Real-Time Classroom Engagement
* **Prioritized Q&A Backchannel:** Students submit questions publicly or anonymously. Cryptographic token validation guarantees single-vote peer upvoting, dynamically surfacing critical student difficulties to the instructor console.
* **In-Situ Micro-Polls & Word Clouds:** Instructors launch 30-second comprehension checks. Results render instantly via Chart.js on the main display, alongside live frequency-weighted word clouds.
* **Silent Lecture Pace Meter:** A 3-state sentiment gauge (Too Fast, Good Pace, Confused) aggregated over a 5-minute rolling exponential decay window. Feedback is visible strictly to the lecturer, eliminating peer intimidation.

### Pillar 3: Post-Session Multimodal Summarizer
* **Pedagogical Video Synthesis:** Utilizes the Google Gemini Multimodal API to analyze 3-5 minute lecture recordings synchronized against timeline student questions.
* **Standardized 5-Field Report:**
  1. **TL;DR:** Cohort announcement summary ready for email dispatch.
  2. **Smart Chapters:** Timestamped topic transitions.
  3. **Confusion Hotspots:** Correlation between complex lecture segments and student question spikes.
  4. **Action Items:** Specific follow-ups and code examples to address unresolved student queries.
  5. **Extracted Glossary:** Essential technical terms introduced during the session.

### Pillar 4: Socratic Pre-Submission Assignment Review Engine
* **In-Memory Archive Decompression:** Ingests student repository submissions (.zip, up to 350MB) and reads central headers in-memory via AdmZip, filtering out heavy directories (`.git`, `node_modules`, `venv`, `build`, `target`) and binary files.
* **Multimodal Document Ingestion:** Directly ingests mathematical derivations and proof submissions (.pdf) through the Gemini File API.
* **Hidden Instructor Rubrics:** Incorporates instructor-defined grading criteria (text or uploaded document) that remain 100% hidden from student clients.
* **Socratic Pedagogical Guardrails:** Outputs an integer `readiness_score` (1-10), missing requirements checklist, and common pitfall warnings. The LLM acts strictly as a Socratic tutor—posing guiding questions and never writing code fixes.

---

## 3. Technology Stack

| Layer | Technology | Function |
| :--- | :--- | :--- |
| **Frontend Clients** | Vanilla HTML5, Modern CSS, ES6 JavaScript | Zero-framework, lightweight client interfaces for desktop and mobile. |
| **Mobile Architecture** | Progressive Web App (PWA) | Standalone display mode with iOS installation guidance and Web Push support. |
| **Realtime Transport** | Socket.io (WebSocket / HTTPS) | Sub-100ms bidirectional event streaming, room multiplexing, and state broadcast. |
| **Digital Signal Processing** | HTML5 Web Audio API | Client-side 512-bin FFT computation and frequency extraction (`echoCancellation: false`). |
| **Backend Core** | Node.js (v18+) | Event coordinator, 25-second rolling buffer manager, and acoustic validation engine. |
| **Archive Processing** | AdmZip | In-memory ZIP parsing with directory blacklists and whitelist text extraction. |
| **Post-Session & Socratic AI** | Google Gemini API (`@google/genai`) | Automated video summarization and pre-submission assignment review via `gemini-3.5-flash-lite`. |
| **Persistence** | SQLite3 & IndexedDB | Server-side lecture history archive and client-side offline store-and-forward queue. |
| **Data Reporting** | SheetJS (xlsx) | Client-side generation of audit-compliant `.xlsx` and `.csv` gradebook spreadsheets. |

---

## 4. Documentation Index

Detailed engineering documentation structured in accordance with IEEE 830 standards is available in the `docs/` directory:

* [Software Requirements Specification (SRS.md)](./docs/SRS.md): Comprehensive functional requirements (FR-01 through FR-16), non-functional constraints, and edge-case handling.
* [System Architecture & Low-Level Design (ARCHITECTURE.md)](./docs/ARCHITECTURE.md): Component topology, acoustic pipeline data flow, class diagrams, sequence flows, and payload definitions.
* [Use Cases & User Journeys (USE_CASES.md)](./docs/USE_CASES.md): Action-oriented, step-by-step user interaction scenarios (UC-01 through UC-17).
* [Statement of Work (SOW.md)](./docs/SOW.md): Project objectives, scope boundaries, contractual deliverables, risk management, and milestone roadmap.
* [Testing Strategy & QA (TESTING_STRATEGY.md)](./docs/TESTING_STRATEGY.md): Requirement traceability matrix, unit test suites (56 passing automated tests), and acoustic validation vectors.
* [Technical Survey & Feasibility (TECH_SURVEY.md)](./docs/TECH_SURVEY.md): Experimental DSP benchmarks, ambient noise evaluations, and hardware compatibility assessments.

---

## 5. Live Demonstration Protocol (10-Minute Walkthrough)

1. **Minute 00-02 (Session Initialization):** Lecturer launches session on host projector. System assigns 4-digit PIN (`4996`), initializes room WebSocket namespace, and arms the automated checkpoint scheduler.
2. **Minute 02-04 (Student Onboarding & Icebreaker):** Students scan the room QR code into their mobile PWA. The lecturer triggers an open word cloud prompt ("Define Concurrency in one keyword"); real-time keyword aggregations render live on the display.
3. **Minute 04-06 (Acoustic Verification):** System fires an automated 25-second checkpoint window. In-room students tap "Verify", capturing a 3-second audio slice. The engine validates Layer 1 speech cadence ($r \ge 0.60$) or Layer 2 room baseline ($\ge 60\%$), shutting down the microphone immediately. A remote or hallway student behind a closed door is rejected by the Muffled Barrier Gate ($\le 28\%$).
4. **Minute 06-08 (In-Situ Poll & Anonymous Q&A):** Lecturer triggers a 30-second comprehension poll. Student votes populate an animated Chart.js distribution on the main screen. Concurrently, a student posts an anonymous question that peers upvote to the top of the moderation queue.
5. **Minute 08-10 (Pace Feedback & Roster Export):** Students signal lecture pacing anonymously. The lecturer reviews the discreet gauge, concludes the lecture, and downloads the complete audit-verified gradebook spreadsheet via 1-click Excel export.

---

## 6. Quick Start & Local Execution

### Prerequisites
* Node.js v18.0.0 or higher
* Modern web browser (Chrome, Safari, Edge, Firefox)

### Installation & Launch
```bash
# 1. Install project dependencies
npm install

# 2. Execute automated test suite (56/56 tests must pass)
npm test

# 3. Start local development server
npm start
```

### Access Endpoints
* **Lecturer Cockpit:** `http://localhost:3000/lecturer.html`
* **Student Mobile PWA:** `http://localhost:3000/student.html`
* **Split Demonstration Workspace:** `http://localhost:3000/demo.html`
