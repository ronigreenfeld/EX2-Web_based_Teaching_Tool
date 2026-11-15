# Statement of Work (SOW)
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Target Phase:** EduFlow Unified Classroom Platform (Phase 1: Verification & Phase 2: Live Engagement) | **Date:** November 2026

---

## 1. Project Objective

Develop and demonstrate a unified, web-based classroom teaching suite (**EduFlow**) operating under the **KISS** principle. The system combines autonomous in-room physical presence verification (via **Ambient Acoustic Room Fingerprinting** and **PWA On-Demand Web Push**) with frictionless **Real-Time Classroom Engagement** (Anonymous/Public Q&A backchannel with upvoting, in-situ micro-polls with live animated charts, dynamic word clouds, and a discreet pace feedback meter), completely replacing fragmented single-purpose tools with a single cohesive session.

---

## 2. Scope Boundaries

### In-Scope (Deliverables):
1. **Lecturer Web Dashboard**:
   - Unified session creator (single 4-digit PIN + QR code) for both attendance and engagement.
   - Automated random acoustic scheduler, live spectral monitor, real-time verified roster, and 1-click Excel/CSV exporter.
   - In-situ poll launcher with countdown timer, correct-answer toggling, and real-time distribution charts (`Chart.js`).
   - Moderated Q&A backchannel console (sort by upvotes, pin urgent queries, dismiss answered).
   - Discreet, 5-minute decaying pace and comprehension meter (strictly visible to lecturer).
2. **Student Mobile PWA**:
   - Zero-install standalone web application with iOS installation gate (`display-mode: standalone`).
   - Background Web Push notification receiver and 3-second raw audio FFT sampler.
   - Real-time Q&A interface with public/anonymous submission toggle and upvote button.
   - Modal overlay for live micro-polls, pop quizzes, and word-cloud keyword submissions.
   - 3-button silent pace feedback widget (*Too Fast*, *Confused*, *Good Pace*).
3. **Acoustic Matching Engine**:
   - In-memory 25-second Rolling Buffer on host.
   - 2-Stage Waterfall Verification Pipeline: Stage 1 Speech Envelope Correlation (300Hz–2500Hz, $\pm 3$ lag tolerance, $r \ge 0.60$) + Low-Freq Room Baseline fallback (100Hz–450Hz).
   - Stage 2 Harmonic Chord Beacon (1850Hz, 2450Hz, 3100Hz) at second 24.0 with Local SNR $\ge 7.5\text{dB}$ on $\ge 2$ frequencies.
   - Immediate microphone track termination upon Stage 1 success ($\le 3\text{s}$) or Stage 2 completion.
4. **Interactive Engagement Engines**:
   - `QAManager`: In-memory deduplicated upvoting, descending ranking, anonymous author masking, and SQLite persistence.
   - `PollEngine`: Dynamic question broadcast, 30-second countdown enforcement, real-time vote tallying, and single-vote protection.
   - `PaceMeter`: Silent 3-state student pace ingestion, anonymous aggregation, and 5-minute exponential rolling decay window.
5. **Anti-Proxy & Quorum Rules**:
   - Single device token enforcement (soft device binding) preventing credential sharing.
   - Quorum rule (e.g., passing $\ge 2$ of 3 samples for full attendance credit).
6. **Persistent Course Forum**:
   - Asynchronous storage of lecture Q&A threads and poll statistics in SQLite.
   - Client-side `IndexedDB` caching for offline study and post-lecture review.
7. **Classroom Live Demo**:
   - 10-minute end-to-end presentation demonstrating room setup, in-room acoustic verification vs. remote spoof rejection, live student Q&A upvoting, an in-situ micro-poll with real-time chart animation, and 1-click spreadsheet export.

### Out-of-Scope (Explicit Exclusions):
* No biometric data collection (facial recognition, fingerprinting).
* No continuous 90-minute audio listening or voice recording.
* No native app store binaries (iOS App Store / Google Play).
* No proprietary hardware beacons (BLE beacons, room sensors).
* No deep LMS vendor lock-in (future export stubs only).
* *Future Stubs (Phase 3)*: Multimodal lecture video summarization (`MLVideoSummarizer`) and automated homework assessment (`LLMReviewEngine`).

---

## 3. Milestones & Lifecycle Deliverables

| Milestone | Deliverable | Status |
| :---: | :--- | :---: |
| **M1** | Repository & Vision (`README.md`) | **Complete** |
| **M2** | Statement of Work (`SOW.md`) & Requirements Spec (`SRS.md`) | **Complete** |
| **M3** | Technical Survey & Feasibility Report (`TECH_SURVEY.md`) | **Complete** |
| **M4** | Use Cases & Client Stories (`USE_CASES.md`) | **Complete** |
| **M5** | Architecture & Low-Level Design (`ARCHITECTURE.md`) | **Complete** |
| **M6** | Testing Strategy & Traceability (`TESTING_STRATEGY.md`) | **Complete** |
| **M7** | Working Demo Web Application (KISS Stack - Unified Platform) | **Next** |
| **M8** | Live Classroom Demonstration (10 Minutes) | **Next** |

---

## 4. Key Risk Management

| Risk | Mitigation Strategy |
| :--- | :--- |
| **OS Noise Filtering** | Explicitly disable browser processing: `{ echoCancellation: false, noiseSuppression: false, autoGainControl: false }`. |
| **Dead-Silent Room (No AC/Voice)** | Host emits subtle **Acoustic Anchor** hum during checkpoint to guarantee shared spectral peaks. |
| **Clock Drift Between Devices** | Initial handshake calculates `serverTimeOffset` (NTP sync) for sub-second buffer alignment. |
| **Hardware Variance & Room Distance** | Resample spectra into standardized frequency bands (150Hz–2000Hz) to reconcile 48kHz/44.1kHz rates and ensure 30m room propagation. |
| **Late Student Tap (Jitter) / Stale Push** | Host 45-second **Rolling Buffer** slices exact matching 3s interval; client drops pushes $>45\text{s}$ old. |
| **iOS Push Restriction** | **PWA Gate** blocks entry until user performs "Add to Home Screen" (`display-mode: standalone`). |
| **Offline Hall Blackout** | Verbal instructor prompt; foreground PWA execution + `IndexedDB` store-and-forward. |
| **Microphone Gain Discrepancy** | Match normalized relative frequency peaks and spectral shapes rather than raw sound amplitudes. |
| **Q&A Spam & Upvote Manipulation** | Client token deduplication limits each user to 1 upvote per question; lecturer maintains instant pin/dismiss controls. |
| **Poll Concurrency & Race Conditions** | In-memory atomic counters in `PollEngine` enforce single-vote per student token with monotonic timestamp checks. |
| **Pace Meter Peer Pressure** | Feedback is 100% anonymous, visible *exclusively* on lecturer dashboard, and auto-decays over 5 minutes. |
