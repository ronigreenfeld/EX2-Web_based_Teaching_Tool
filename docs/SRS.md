# Software Requirements Specification (SRS)
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Standard:** IEEE Std 830-1998 (Concise Engineering Edition) | **Date:** November 2026

---

## 1. System Vision & Architecture Principles

EduFlow is an integrated, privacy-centric web platform designed to streamline classroom management and augment in-person pedagogy. Operating under the KISS (Keep It Simple, Stupid) design paradigm, the platform unifies acoustic physical presence verification with interactive classroom feedback over a shared WebSocket and PWA infrastructure.

### Operating Directives:
* **Unified Event Pipeline:** Attendance tracking, comprehension polling, live Q&A, and pace monitoring operate through a single 4-digit PIN session without external tools.
* **Frictionless Instructor Experience:** Fully automated random checkpoint scheduling, single-click poll launching with animated Chart.js distributions, and centralized moderation.
* **Privacy-First Mobile Architecture:** Runs as a zero-install progressive web application (PWA). Microphones activate strictly for 3 seconds per checkpoint, raw audio is never recorded, and student question feeds support anonymous identity masking.

---

## 2. Functional Requirements (FR) Matrix

| Requirement ID | Module | Title | Technical Specification |
| :--- | :--- | :--- | :--- |
| **FR-01** | Session Management | Session Setup & Scheduler | Instructor initiates a session specifying course ID, duration, and checkpoint count ($N \in [1, 5]$). System generates a 4-digit PIN, QR code, and arms a Poisson-distributed random timer. |
| **FR-02** | Client PWA | PWA Gate & Clock Sync | Enforces standalone PWA execution on iOS Safari (`display-mode: standalone`). Computes network round-trip time and clock skew (`serverTimeOffset`) via a 3-way NTP handshake upon join. |
| **FR-03** | Notification Tier | On-Demand Push & TTL | Wakes sleeping mobile clients via RFC 8292 VAPID Web Push with a 25-second TTL. Clients discard notifications received after 25 seconds without opening the microphone. |
| **FR-04** | Signal Ingestion | Dual-Window Audio Capture | Host records continuous 50ms frames of voice energy (300Hz-2500Hz) and 50Hz standardized room baseline slices. Student captures 60 frames (50ms each) and a 512-bin FFT spectrum over a 3-second window (`echoCancellation: false`). |
| **FR-05** | Host Memory | 25-Second Rolling Buffer | Host maintains a circular in-memory buffer retaining the preceding 25 seconds of normalized audio frames, enabling temporal alignment with student verification payloads. |
| **FR-06** | Privacy Engine | Immediate Microphone Cutoff | Client closes and releases all audio tracks immediately upon verification ($\le 3\text{s}$) or stage completion. Raw audio waveforms are never saved, stored, or transmitted. |
| **FR-07** | DSP Engine | 3-Layer Acoustic Waterfall | Server evaluates: **Layer 1: Speech Cadence** (Lagged Pearson Correlation $r \ge 0.60$, $\pm 400\text{ms}$ lag); **Layer 2: Room Resonance Baseline** (150Hz-450Hz Cosine Similarity $\ge 60\%$) with Muffled Door Barrier Gate; **Layer 3: Harmonic Beacon Chime** (400ms chord at 1850Hz, 2450Hz, 3100Hz with relative SNR $\ge 5.0\text{dB}$ and power $\ge -70.0\text{dB}$). |
| **FR-08** | Attendance Logic | Quorum Rule Evaluation | Students achieve full attendance credit if verified in $\ge \lceil N / 2 \rceil$ checkpoints (e.g., passing 2 of 3 samples), automatically tolerating transient restroom absences. |
| **FR-09** | Security & Auth | Soft Device Binding | Enforces a single active JWT device token per student ID. Subsequent logins from secondary devices immediately invalidate previous tokens and record a migration audit log. |
| **FR-10** | Data Export | Audit Spreadsheet Export | Compiles attendance records, acoustic confidence metrics, quiz scores, and timestamps into gradebook-compliant `.xlsx` and `.csv` files locally via SheetJS. |
| **FR-11** | Interactive Tools | Prioritized Q&A Backchannel | Students post questions publicly or anonymously. Peers upvote entries with single-vote deduplication, dynamically reordering the instructor's queue. Threads persist to an offline course forum. |
| **FR-12** | Interactive Tools | In-Situ Micro-Polls | Instructor launches 30-second single/multiple-choice polls. Student PWAs display modal overlays; the host screen renders real-time animated bar charts via Chart.js. |
| **FR-13** | Interactive Tools | Dynamic Word Cloud | Ingests free-form single-word student submissions (maximum 20 characters), normalizes text, and renders an animated SVG frequency word cloud on the room display. |
| **FR-14** | Interactive Tools | Silent Lecture Pace Meter | Ingests 3-state student pace feedback (Too Fast, Good Pace, Confused) into an anonymous 5-minute rolling exponential decay window displayed exclusively to the instructor. |
| **FR-15** | Post-Session AI | Multimodal Video Summarizer | Processes 3-5 minute lecture recordings cross-referenced with timeline student questions using the Google Gemini Multimodal API (`gemini-3.5-flash-lite`). Outputs structured 5-part JSON schema. |
| **FR-16** | Future Roadmap | LLM Assignment Review (Stub) | Architecture placeholder for automated rubric-based code and written assignment evaluation with cohort benchmarking. |

---

## 3. Multimodal Lecture Summarizer Output Schema (FR-15)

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

---

## 4. Non-Functional Requirements (NFR)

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

## 5. Edge Cases & Fault Tolerance Matrix

| Edge Case Scenario | System Mitigation Strategy |
| :--- | :--- |
| **Remote Bedroom Spoofing** | Absent student attempts check-in from home. Speech cadence correlation fails and room spectral baseline lacks classroom ambient harmonics, resulting in `ACOUSTIC_MISMATCH`. |
| **Hallway / Closed-Door Leakage** | Student samples audio outside a closed classroom door. Layer 2 Muffled Door Gate detects missing formants ($\ge 500\text{Hz}$) due to wall/door barrier attenuation. Confidence capped at $\le 28\%$; verification rejected. |
| **WhatsApp PIN Forwarding** | Remote student enters valid 4-digit PIN received via messaging app. System proceeds to acoustic verification; mismatch in ambient acoustic vector rejects the attempt. |
| **Stale Web Push Notification** | Mobile device receives push notification with $>25\text{s}$ network delay. Client verifies timestamp, detects expiration, and aborts verification without opening the microphone. |
| **Dead-Silent Lecture Hall** | If lecture hall lacks speech or mechanical hum, system seamlessly falls back to Layer 3: host plays a 400ms chord (1850Hz, 2450Hz, 3100Hz) at second 20.0, detected with SNR $\ge 5.0\text{dB}$. |
| **Complete Network Blackout** | Lecture hall experiences loss of internet connectivity. OfflineSyncManager utilizes IndexedDB to queue local attendance vectors and questions, automatically synchronizing upon exit. |
| **Duplicate Voting & Upvoting** | Server validates client device tokens and rejects subsequent vote submissions with `DUPLICATE_VOTE_REJECTED`. |
| **Inappropriate Q&A Submissions** | Lecturer dashboard provides single-click "Dismiss" and "Hide" actions, immediately removing offensive content from all client displays. |
| **Hybrid / Zoom Participation** | Lecturer enables "Hybrid Mode" in session settings. Remote students enter a pre-shared Zoom passcode, marking their status as `Present (Zoom)` without acoustic verification. |
