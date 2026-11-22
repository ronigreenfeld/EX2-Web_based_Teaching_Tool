# Software Requirements Specification (SRS)
## Project: EduFlow – Unified Web-Based Classroom Teaching Suite
**Standard:** IEEE 830 Concise Edition | **Platform:** Unified Real-Time Classroom Suite | **Date:** November 2026

---

## 1. System Vision & Overview

EduFlow is an integrated, privacy-first web-based classroom teaching suite operating under the **KISS** principle. It unifies **Ambient Acoustic Presence Verification** with real-time **Interactive Teaching Tools** (Q&A Backchannel, Micro-Polls, Word Clouds, and Silent Pace Gauge) over a shared WebSocket/PWA infrastructure.

### Core Operating Philosophy:
* **Unified Single Platform**: Attendance and interactive teaching run over one shared real-time event pipeline and unified session PIN.
* **Zero Overhead for Lecturer**: Automated checkpoint scheduler, 1-click poll launcher with live visual charts, and prioritized Q&A.
* **Zero Overhead & Full Privacy for Student**: Runs in mobile PWA without native app downloads; mic activates for only 3 seconds; questions support anonymous posting.

---

## 2. Functional Requirements (FR) Matrix

| ID | Requirement Name | Key Specification (1–2 Sentences Max) |
| :--- | :--- | :--- |
| **FR-01** | **Session Setup & Scheduler** | Lecturer creates unified session with duration, checkpoint count ($N \in [1, 5]$), and generates a shared 4-digit PIN + QR code. |
| **FR-02** | **Student Join & iOS PWA Gate** | Client detects OS; on iOS Safari, enforces *"Add to Home Screen"* (`display-mode: standalone`) to unlock background Web Push and offline cache. |
| **FR-03** | **On-Demand Web Push & Stale Check** | Server wakes sleeping devices via high-priority Web Push (TTL = 25s); client drops pushes $>25\text{s}$ old and aborts verification without opening mic. |
| **FR-04** | **Dual-Window Raw Audio Capture** | Client requests raw mic (`echoCancellation: false`); Stage 1 captures 3s speech energy envelope (60 frames @ 50ms, 300Hz–2500Hz); Stage 2 (if needed) captures 800ms window at second 24 for beacon detection. |
| **FR-05** | **Lecturer Rolling Buffer & NTP Sync** | Host maintains a 25s circular RAM buffer of continuous 50ms speech energy frames normalized via NTP offset (`serverTimeOffset`) to extract matching student intervals. |
| **FR-06** | **Immediate Mic Termination & Zero Audio Storage** | Client closes mic tracks immediately upon Stage 1 success ($\le 3\text{s}$) or Stage 2 completion; raw audio is never recorded, stored, or transmitted. |
| **FR-07** | **2-Stage Waterfall Verification Pipeline** | Server correlates Z-score normalized Speech Envelope ($r \ge 0.60$ with $\pm 3$ frame lag tolerance); falls back to second 24.0 harmonic chord (1850Hz, 2450Hz, 3100Hz) requiring Local SNR $\ge 7.5\text{dB}$ on $\ge 2$ frequencies. |
| **FR-08** | **Quorum Attendance Evaluation** | Student is marked `PRESENT` if verified in $\ge \lceil N / 2 \rceil$ checkpoints (e.g. 2 of 3 passes), automatically tolerating temporary restroom breaks. |
| **FR-09** | **Soft Device Binding (Anti-Proxy)** | Enforces 1 active session token per student ID; logging in from another device invalidates the original session and increments migration audit. |
| **FR-10** | **Spreadsheet Export & Reporting** | Dashboard exports combined attendance rosters, quiz performance, and confidence metrics to gradebook-ready `.csv` and `.xlsx` workbooks offline. |
| **FR-11** | **Live & Persistent Q&A Backchannel** | Students submit questions (anonymous or identified) and upvote peers' queries with single-vote deduplication; lecturer moderates (pin, answer), and threads persist into an offline course forum. |
| **FR-12** | **In-Situ Micro-Polls & Pop Quizzes** | Lecturer launches single/multi-choice polls with 30s countdown; student PWAs receive instant response modals, and the lecturer screen streams live animated distribution charts (Chart.js / SVG). |
| **FR-13** | **Interactive Dynamic Word Cloud** | Lecturer broadcasts an open prompt, aggregating free-form student keyword submissions into a real-time animated word cloud on the presentation display. |
| **FR-14** | **Silent Comprehension & Pace Meter** | Students submit 1-tap pace sentiment (Too Fast / Confused / Good Pace); system aggregates a 5-minute rolling decay index displayed *strictly* on the lecturer dashboard. |
| **FR-15** | **ML Video & Q&A Summarizer** | Lecturer uploads a 3–5 min lecture recording (MP4/MP3) via dashboard; system synchronizes question timestamps relative to `sessionStartTime` and calls Google Gemini API (`@google/genai` with `gemini-1.5-flash`) to generate structured chapters, executive summary, and unanswered question insights. |
| **FR-16** | **Future: LLM Homework Review (Stub)** | *(Architecture Stub)* Automated rubric-based assignment evaluation, code analysis, and cohort benchmark generator. |

### ML Video & Q&A Summarizer Output Schema (FR-15):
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

---

## 3. Non-Functional Requirements (NFR)

* **NFR-PERF (Speed & Concurrency)**: Client FFT $\le 200\text{ms}$; poll vote ingestion $\le 100\text{ms}$; live chart update $\le 250\text{ms}$; supports 500 simultaneous connected students per room.
* **NFR-PRIV (Privacy & Anonymity)**: Raw audio never leaves volatile RAM; anonymous Q&A masks student identity across all UI feeds while preserving token integrity.
* **NFR-BAT (Battery)**: Standby mobile battery consumption $\le 0.05\%$ over a 90-minute lecture.
* **NFR-SEC (Security)**: TLS 1.3 encryption (HTTPS/WSS); RFC 8292 VAPID-signed Web Push payloads; HMAC-SHA256 device tokens.
* **NFR-USAB (KISS Usability)**: Maximum 2 taps for student to answer a poll or verify attendance; 1-click poll launch for lecturer.

---

## 4. Edge Cases & Exception Handling

| Scenario | System Mitigation |
| :--- | :--- |
| **Remote / Attenuated Spoof Attempt** | Absent student samples quiet or muffled audio $\rightarrow$ Dual-band correlation detects missing spectral profile $\rightarrow$ Rejected (`ACOUSTIC_MISMATCH`). |
| **WhatsApp Forwarded PIN** | Remote student enters PIN from home $\rightarrow$ Room acoustics mismatch $\rightarrow$ Rejected. |
| **Duplicate Poll / Q&A Upvoting** | Server validates student device token and enforces single-vote constraint per item. |
| **Inappropriate Q&A Submission** | Lecturer dashboard provides 1-click hide/delete control with audit token logging. |
| **Late Response / Stale Notification** | If within 25s, matched via Rolling Buffer; if network delayed push $>25\text{s}$, client detects stale token and aborts. |
| **Dead-Silent Room (No AC/Voice)** | Natural HVAC and electrical ballasts provide baseline peaks, or lecturer emits brief acoustic anchor. |
| **Offline Classroom / Network Blackout** | Offline Sync Manager caches Q&A and attendance proofs in `IndexedDB` (`Store-and-Forward`) until reconnect. |
| **Hybrid / Zoom Lecture** | Lecturer enables "Hybrid Mode"; Zoom participants tagged as `Present (Zoom)` via passcode. |
