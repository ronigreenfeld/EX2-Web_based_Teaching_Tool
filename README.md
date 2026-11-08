# EduFlow: Modern Web-Based Classroom Teaching Suite

> **A KISS-driven, privacy-first web application designed for university instruction.**

[![Status: Phase 1 Active](https://img.shields.io/badge/Status-Phase%201%20Active-brightgreen.svg)]()
[![Platform: Web / PWA](https://img.shields.io/badge/Platform-Web%20%2F%20PWA-blue.svg)]()
[![Architecture: KISS & Modular](https://img.shields.io/badge/Architecture-KISS%20%26%20Modular-orange.svg)]()

---

## 1. System Overview & Visual Architecture

EduFlow solves the in-class attendance fraud and friction problem by answering a simple physical question:
> *"Is the student's device physically breathing the same acoustic air as the lecturer at this moment?"*

![EduFlow Architecture Diagram](./docs/assets/eduflow_architecture.jpg)

### Why It Wins (Core Innovations):
* **Anti-WhatsApp Spoofing**: Ambient acoustic fingerprinting (HVAC, room reverb) rejects remote students entering forwarded PINs.
* **Zero Battery & Full Privacy**: Microphone is active for **only 3 seconds** upon user tap. Zero continuous listening; zero voice recording.
* **100% Web Sandbox (PWA)**: Runs in mobile Safari (iOS 16.4+) and Chrome (Android). No native app store download required.
* **Automated & Resilient**: Lecturer sets random checkpoints in advance (Set & Forget). 45-second Rolling Buffer accommodates student response delays.
* **Instant Spreadsheet**: 1-click live or offline Excel/CSV export with confidence metrics.

---

## 2. User Experience Mockup (Live Demo View)

![EduFlow UI Mockup](./docs/assets/eduflow_ui_mockup.jpg)

* **Lecturer Dashboard (Left)**: Active PIN, session countdown, live room audio feed, real-time verified roster, and 1-click CSV/Excel export.
* **Student Mobile PWA (Right)**: On-demand Web Push wake-up, 3-second audio wave countdown, and instant green verification badge.

---

## 3. Modular Platform Vision

| Pillar | Focus | Target Phase |
| :--- | :--- | :---: |
| **01. Autonomous Acoustic Attendance** | Room fingerprinting + Web Push + instant spreadsheet export. | **Phase 1 (Active)** |
| **02. Real-Time Feedback Stream** | Live student questions, ranking, and offline sync. | Phase 2 |
| **03. In-Situ Micro-Polls (KISS)** | Rapid comprehension checks with instant distribution graphs. | Phase 2 |
| **04. ML Video Summarizer** | Automatic chaptering & topic extraction from Zoom/Meet recordings. | Phase 3 |
| **05. LLM Homework Review** | Rubric-based code & essay feedback with cohort benchmarking. | Phase 3 |

---

## 4. Documentation Index

All formal specifications are maintained in the [`docs/`](./docs) folder:

* 📄 [**Software Requirements Specification (SRS.md)**](./docs/SRS.md): Concise functional (FR) and non-functional (NFR) specs.
* 📄 [**Statement of Work (SOW.md)**](./docs/SOW.md): Project goals, scope boundaries, and milestones.
* 📄 [**Technical Survey (TECH_SURVEY.md)**](./docs/TECH_SURVEY.md): Reality checks and empirical tool benchmarks.
* 📄 [**Use Cases (USE_CASES.md)**](./docs/USE_CASES.md): User stories, actor catalog, and edge-case scenarios.
* 📄 [**Architecture & Low-Level Design (ARCHITECTURE.md)**](./docs/ARCHITECTURE.md): Class diagrams, sequence diagrams, and schemas.
* 📄 [**Testing Strategy (TESTING_STRATEGY.md)**](./docs/TESTING_STRATEGY.md): Traceability matrix, class-level unit tests, and live demo script.

---

## 5. Live In-Class Demo Plan (10 Minutes)

1. **Min 0–2 (Setup)**: Lecturer launches session on projector (PIN: `4821`), sets 1 checkpoint (45s TTL).
2. **Min 2–4 (In-Room)**: Evaluator #1 inside the classroom taps notification $\rightarrow$ 3s mic sample $\rightarrow$ **Verified (Green)**.
3. **Min 4–6 (Hallway Test)**: Evaluator #2 outside in the corridor taps notification $\rightarrow$ **Acoustic Mismatch (Red)**.
4. **Min 6–8 (Spreadsheet Export)**: Lecturer clicks "Export XLSX" $\rightarrow$ opens verified gradebook sheet.
5. **Min 8–10 (Q&A)**: Review of KISS architecture and code simplicity.
