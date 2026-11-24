# Statement of Work (SOW)
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Standard:** Contractual Scope Baseline & Deliverables Specification | **Date:** November 2026

---

## 1. Project Objective

Develop, test, and demonstrate a lightweight, web-based classroom teaching suite (**EduFlow**) adhering strictly to the KISS (Keep It Simple, Stupid) engineering paradigm. The system unifies autonomous in-room physical presence verification—powered by **Dual-Window Ambient Acoustic Fingerprinting** and **PWA On-Demand Web Push**—with real-time **Interactive Engagement Tools** (Prioritized Q&A backchannel with upvoting, 30-second comprehension micro-polls with live animated charts, dynamic word clouds, and silent pace feedback) and **Post-Session Multimodal AI Summarization**, consolidating fragmented classroom utilities into a single web session.

---

## 2. Scope Boundaries & Deliverables

### In-Scope Deliverables:

| Work Breakdown ID | Deliverable Module | Technical Scope Description |
| :--- | :--- | :--- |
| **WBS-01** | Lecturer Web Cockpit | Web application featuring single 4-digit PIN session setup, real-time verified roster, acoustic waterfall monitor, Chart.js poll launcher, Q&A moderation queue, silent pace gauge, and 1-click Excel/CSV gradebook export. |
| **WBS-02** | Student Mobile PWA | Zero-install progressive web application with iOS installation guidance (`display-mode: standalone`), background Web Push wake-up, 3-second FFT audio capture, instant poll response overlays, anonymous Q&A submission, and 3-button pace widget. |
| **WBS-03** | Dual-Window Acoustic Engine | 25-second continuous circular host buffer (50ms speech energy frames + 50Hz standardized room baseline slices) and 3-Layer Waterfall Comparator (Layer 1 Speech Cadence $r \ge 0.60$, Layer 2 Room Baseline $\ge 60\%$ with Muffled Door Barrier Gate, Layer 3 Harmonic Beacon Chime fallback). |
| **WBS-04** | Interactive Engagement Engines | Real-time modules: `QAManager` (single-vote upvote deduplication, descending rank, author identity masking), `PollEngine` (30s timer, live tallying, atomic single-vote locking), and `PaceMeter` (3-state feedback, anonymous 5-minute rolling exponential decay). |
| **WBS-05** | Security & Anti-Proxy Controls | Cryptographic JWT device token enforcement (soft device binding) limiting one active session per student ID, device migration tracking, and quorum rule evaluation ($\ge \lceil N / 2 \rceil$). |
| **WBS-06** | Persistent Course Forum | SQLite3 persistence for lecture Q&A threads and poll summaries; client-side IndexedDB caching enabling offline study and asynchronous post-lecture review. |
| **WBS-07** | Multimodal Lecture Summarizer | Post-session AI engine utilizing the Google Gemini Multimodal API (`gemini-3.5-flash-lite`); cross-references 3-5 minute lecture recordings with timestamped student questions to output a 5-part structured JSON report. |
| **WBS-08** | Classroom Demonstration Protocol | 10-minute end-to-end verification walkthrough proving room setup, in-room presence verification vs. closed-door spoof rejection, live student polling, Q&A moderation, and spreadsheet export. |
| **WBS-09** | Socratic Assignment Reviewer (`LLMReviewEngine`) | Pre-submission draft evaluation engine using Google Gemini (`gemini-3.5-flash-lite`); processes repository `.zip` archives (in-memory extraction with directory blacklist) and mathematical `.pdf` documents; evaluates against hidden instructor rubrics, computing an integer `readiness_score` (1-10) and Socratic guidance without disclosing solutions or code fixes. |

### Out-of-Scope (Explicit Project Exclusions):
* **Biometric Surveillance:** Explicitly excludes facial recognition, fingerprint scanning, or personal biometric identification.
* **Continuous Audio Monitoring:** Strictly excludes continuous 90-minute listening, raw voice recording, or audio streaming to remote cloud servers.
* **Native App Store Distribution:** Eliminates dependencies on Apple App Store or Google Play Store approval pipelines; platform operates entirely within standard mobile web browsers.
* **Proprietary Hardware Beacons:** Excludes physical Bluetooth Low Energy (BLE) transmitters, ultrasound emitters, or specialized room hardware.
* **Deep LMS Vendor Lock-In:** Focuses on open, universal spreadsheet data exchange (`.xlsx` and `.csv`) rather than proprietary LMS API dependencies.
* **Automated Final Grading:** The platform delivers formative, pre-submission Socratic feedback exclusively; final summative grading, credit recording, and official gradebook determination remain strictly with the human instructor.

---

## 3. Milestones & Project Lifecycle

| Milestone | Deliverable Specification | Target Verification Criteria | Status |
| :---: | :--- | :--- | :---: |
| **M1** | Project Repository & System Vision | Structured repository, dependency baseline, and architectural overview (`README.md`). | **Complete** |
| **M2** | Scope & Requirements Specification | Formal requirements and scope baseline (`SOW.md` and `SRS.md`). | **Complete** |
| **M3** | Technical Feasibility & DSP Survey | Empirical acoustic benchmarks and mobile platform constraints (`TECH_SURVEY.md`). | **Complete** |
| **M4** | Use Cases & User Journeys | Step-by-step action-oriented user interaction workflows (`USE_CASES.md`). | **Complete** |
| **M5** | System Architecture & LLD | Component topology, class diagrams, sequence flows, and schemas (`ARCHITECTURE.md`). | **Complete** |
| **M6** | Testing Strategy & QA Suite | Requirement traceability matrix and 56 passing automated test suites (`TESTING_STRATEGY.md`). | **Complete** |
| **M7** | Working Demonstration Web Application | End-to-end operational software stack running locally on Node.js and modern browsers. | **Complete** |
| **M8** | Live Classroom Demonstration | 10-minute live demonstration evaluating multi-device attendance, polling, and AI summarization. | **Ready** |

---

## 4. Engineering Risk Management Matrix

| Risk ID | Identified Technical Risk | Severity | Automated Mitigation Architecture |
| :--- | :--- | :---: | :--- |
| **RSK-01** | OS Audio Pre-Processing & Filtering | High | Request raw microphone stream with explicit disabling constraints: `{ echoCancellation: false, noiseSuppression: false, autoGainControl: false }`. |
| **RSK-02** | Dead-Silent Room (Absence of Voice/HVAC) | Medium | System automatically promotes verification to Layer 3: host plays a 400ms chord (1850Hz, 2450Hz, 3100Hz) at second 20.0, verified with relative SNR $\ge 5.0\text{dB}$. |
| **RSK-03** | Inter-Device Clock Drift & Skew | High | Multi-ping NTP handshake during initial student connection computes bidirectional clock offset (`serverTimeOffset`) for sub-second buffer indexing. |
| **RSK-04** | Hardware Sample Rate Discrepancies | High | System dynamically resamples and bins FFT spectra into standardized frequency bands (150Hz-2000Hz), reconciling 44.1kHz (mobile) and 48kHz (desktop) hardware rates. |
| **RSK-05** | Network Latency & Stale Push Notifications | Medium | Host maintains a 25-second circular rolling buffer to accommodate variable student response times; client discards push notifications older than 25 seconds. |
| **RSK-06** | iOS Background Push Restrictions | High | PWA Installation Gate verifies standalone display mode (`display-mode: standalone`), guiding iOS Safari users to "Add to Home Screen" to unlock Web Push. |
| **RSK-07** | Classroom Cellular/Wi-Fi Disconnection | Medium | OfflineSyncManager caches verification proofs and Q&A interactions locally in IndexedDB (`Store-and-Forward`), automatically synchronizing upon reconnection. |
| **RSK-08** | In-Room Microphone Gain Variance | Medium | Compares normalized relative frequency peak ratios and envelope shapes (Pearson correlation and Cosine similarity) rather than absolute amplitude levels. |
| **RSK-09** | Q&A Upvote Spam & Ballot Stuffing | Medium | Cryptographic client token validation restricts each connected student to a single upvote per question with monotonic counter validation. |
| **RSK-10** | Concurrent Poll Ingestion Race Conditions | Medium | In-memory atomic counters in PollEngine enforce single-vote constraints per student token with synchronized timestamp checks. |
| **RSK-11** | Pace Meter Peer Bias & Pressure | Low | Pace feedback is 100% anonymous, visible exclusively to the instructor, and automatically decays to baseline over a 5-minute rolling window. |
| **RSK-12** | Excessive Archive Payloads & Code Bloat | Medium | In-memory ZIP extraction inspects central directory headers; skips dependency trees (`node_modules`, `venv`, `.git`) and binary assets, enforcing a 400 KB text extraction budget. |
