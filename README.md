# EduFlow: Modern Web-Based Classroom Teaching Suite

> **A KISS-driven, privacy-first web platform combining autonomous acoustic attendance verification with real-time classroom engagement (Q&A backchannel, in-situ micro-polls, word clouds, and silent pace feedback).**

[![Status: Unified Platform Active](https://img.shields.io/badge/Status-Unified%20Platform%20Active-brightgreen.svg)]()
[![Platform: Web / PWA](https://img.shields.io/badge/Platform-Web%20%2F%20PWA-blue.svg)]()
[![Architecture: KISS & Modular](https://img.shields.io/badge/Architecture-KISS%20%26%20Modular-orange.svg)]()
[![Backend: Node.js](https://img.shields.io/badge/Backend-Node.js-339933.svg?logo=node.js&logoColor=white)]()
[![Realtime: Socket.io](https://img.shields.io/badge/Realtime-Socket.io-010101.svg?logo=socketdotio&logoColor=white)]()
[![Audio: Web Audio API](https://img.shields.io/badge/DSP-HTML5%20Web%20Audio-orange.svg)]()
[![Charts: Chart.js](https://img.shields.io/badge/Charts-Chart.js-FF6384.svg?logo=chartdotjs&logoColor=white)]()
[![Database: SQLite](https://img.shields.io/badge/Database-SQLite-003B57.svg?logo=sqlite&logoColor=white)]()

---

### Core Tech Stack
`Node.js` • `Socket.io` • `HTML5 Web Audio API (FFT)` • `Chart.js` • `SQLite3` • `Standalone PWA & Web Push`

---

## 1. System Overview & Visual Architecture

EduFlow transforms university lectures by replacing fragmented, single-purpose tools with a **single unified classroom session**. Under one 4-digit PIN, it provides mathematical proof of physical presence and enables frictionless in-class interaction:

> *"Is the student's device physically breathing the same acoustic air as the lecturer at this moment, while actively participating in the lecture's flow?"*

![EduFlow Architecture Diagram](./docs/assets/eduflow_architecture.jpg)

### Why It Wins (Core Innovations):
* **Anti-WhatsApp Presence Verification**: 2-Stage Waterfall Verification (Stage 1 Speech Envelope Correlation + Stage 2 Harmonic Beacon Chime at second 24) rejects remote students entering forwarded PINs.
* **Zero Battery Drain & Full Privacy**: Microphones activate for **only 3 seconds** upon on-demand user verification; tracks close immediately upon verification. Zero continuous listening; zero raw audio recorded or stored.
* **Anonymous Q&A Backchannel & Upvoting**: Students submit questions publicly or anonymously; peer upvoting dynamically surfaces critical difficulties to the lecturer console.
* **In-Situ Assessment & Word Clouds**: 30-second comprehension micro-polls with real-time animated charts (`Chart.js`) and dynamic icebreaker word clouds (`d3-cloud`).
* **Silent Dynamic Pace Meter**: Discreet, 5-minute decaying sentiment gauge (*Too Fast / Confused / Good Pace*) visible *strictly* to the lecturer, eliminating student embarrassment.
* **100% Web Sandbox (PWA)**: Zero-install application running smoothly in mobile Safari (iOS 16.4+) and Chrome (Android) with Web Push notification triggers.
* **Instant Offline & Online Export**: 1-click Excel/CSV gradebook export, with session threads archived in SQLite for post-lecture forum review.

---

## 2. User Experience Mockup (Live Demo View)

![EduFlow UI Mockup](./docs/assets/eduflow_ui_mockup.jpg)

* **Lecturer Dashboard (Left)**: Unified session PIN, timer countdown, live acoustic spectrum monitor, real-time verified roster, live poll launcher (`Chart.js`), Q&A moderation queue, silent pace meter, and 1-click Excel/CSV export.
* **Student Mobile PWA (Right)**: On-demand Web Push wake-up, circular 3-second acoustic verification countdown, Q&A submission/upvoting tab with anonymous toggle, and live poll modal overlays.

---

## 3. Unified Platform Architecture & Vision

| Pillar | Focus | Target Phase |
| :--- | :--- | :---: |
| **01. Autonomous Acoustic Attendance** | Ambient room fingerprinting + Web Push + instant spreadsheet export. | **Active (Unified Suite)** |
| **02. Real-Time Q&A & Backchannel** | Live student questions, deduplicated upvoting, anonymous masking, and persistent forum. | **Active (Unified Suite)** |
| **03. In-Situ Micro-Polls & Silent Pace** | Rapid 30s comprehension checks with live animated charts (`Chart.js`), word clouds, and 5-min decay pace gauge. | **Active (Unified Suite)** |
| **04. ML Video Summarizer** | Automatic chaptering & topic extraction from Zoom/Meet recordings. | Phase 3 (Stub) |
| **05. LLM Homework Review** | Rubric-based code & essay feedback with cohort benchmarking. | Phase 3 (Stub) |

---

## 4. Documentation Index

All formal engineering specifications (IEEE 830 compliant) are maintained in the [`docs/`](./docs) folder:

* 📄 [**Software Requirements Specification (SRS.md)**](./docs/SRS.md): Functional requirements (FR-01 to FR-14), non-functional constraints, and edge cases.
* 📄 [**Statement of Work (SOW.md)**](./docs/SOW.md): Project objective, unified scope boundaries, deliverables, and risk management.
* 📄 [**Architecture & Low-Level Design (ARCHITECTURE.md)**](./docs/ARCHITECTURE.md): Component topology, class diagrams, sequence diagrams, and JSON payload schemas.
* 📄 [**Use Cases & Client Stories (USE_CASES.md)**](./docs/USE_CASES.md): User stories, unified student experience flow, and use case matrix (UC-01 to UC-15).
* 📄 [**Testing Strategy & Quality Assurance (TESTING_STRATEGY.md)**](./docs/TESTING_STRATEGY.md): Requirement traceability matrix, unit test specifications, and acoustic test vectors.
* 📄 [**Technical Survey (TECH_SURVEY.md)**](./docs/TECH_SURVEY.md): Empirical feasibility studies, DSP benchmarks, and platform constraints.

---

## 5. Live In-Class Demo Plan (10 Minutes)

1. **Min 0–2 (Unified Setup)**: Lecturer launches session on projector (single PIN: `4821`, automated scheduler armed).
2. **Min 2–4 (Onboarding & Icebreaker)**: Students scan QR/PIN into PWA; lecturer triggers dynamic Word Cloud ("Describe Concurrency in 1 word") $\rightarrow$ animated keyword cloud displays live on projector.
3. **Min 4–6 (Acoustic Checkpoint)**: Checkpoint fires (25s window) $\rightarrow$ In-room student taps "Verify", captures 3s speech envelope slice, and passes Stage 1 verification ($r \ge 0.60$, mic closes immediately). Remote / unverified spoof attempt without classroom sound is rejected ($r \le 0.25$).
4. **Min 6–8 (Micro-Poll & Anonymous Q&A)**: Lecturer launches 30s comprehension poll $\rightarrow$ students vote on mobile $\rightarrow$ live animated `Chart.js` bar chart renders on projector. Student posts anonymous question $\rightarrow$ peers upvote to #1 rank.
5. **Min 8–10 (Silent Pace & Gradebook Export)**: Student taps pace feedback $\rightarrow$ lecturer discreet gauge updates. Lecturer clicks "Export XLSX" $\rightarrow$ complete attendance and engagement audit log downloaded.

---

## 6. Quick Start & Execution

```bash
# 1. Install dependencies
npm install

# 2. Run unit tests (21/21 passing)
npm test

# 3. Start local server
npm start
```

### Application URLs
* **Unified Live Demo View (Split Screen):** `http://localhost:3000/demo.html`
* **Lecturer Interface:** `http://localhost:3000/lecturer.html`
* **Student Mobile PWA:** `http://localhost:3000/student.html`
