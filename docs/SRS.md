# Software Requirements Specification (SRS)
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Standard:** IEEE 830 Concise Edition | **Target:** Phase 1 – Autonomous Attendance System

---

## 1. System Vision & Overview

EduFlow delivers autonomous in-class attendance verification using **Ambient Acoustic Room Fingerprinting** combined with **On-Demand Web Push Notifications** on mobile web browsers (PWA).

![EduFlow Architecture Diagram](./assets/eduflow_architecture.jpg)

### Core Operating Philosophy:
* **Zero Overhead for Lecturer**: Automated pre-scheduled sampling (Set & Forget).
* **Zero Overhead for Student**: Phone stays locked in pocket; 3-second active sample on tap.
* **Zero Hardware/App Store Barrier**: Runs 100% in mobile Safari (iOS) and Chrome (Android).

---

## 2. Functional Requirements (FR) Matrix

| ID | Requirement Name | Key Specification |
| :--- | :--- | :--- |
| **FR-01** | **Session Setup & Scheduler** | Lecturer creates session with duration, random checkpoint count ($N \in [1, 5]$), and generates 4-digit PIN + QR code. |
| **FR-02** | **Student Join & iOS PWA Gate** | Client detects OS. On iOS Safari, blocks entry until student performs *"Add to Home Screen"* (`display-mode: standalone`), unlocking Web Push API. If in offline hall, student opens app in foreground where local timer executes and stores proof in `IndexedDB` (`Store-and-Forward`). |
| **FR-03** | **On-Demand Web Push & Stale Check** | Server wakes sleeping phones via high-priority Web Push at checkpoint time (TTL = 45s). **Stale Push Protection**: Client validates push timestamp; if $>45\text{s}$ elapsed, client aborts without opening mic and displays *"Check-in Expired"*. |
| **FR-04** | **Raw Audio Capture & Acoustic Focus** | Client requests mic disabling OS filters (`echoCancellation: false`). Samples 3 seconds with `smoothingTimeConstant = 0.8`, focusing on room acoustics (150Hz–2000Hz) to support large rooms (up to 30m) while ensuring hallway rejection. |
| **FR-05** | **Lecturer Rolling Buffer & NTP Sync** | Host maintains a 45s circular RAM buffer of 300ms averaged FFT slices. Timestamps are normalized via NTP-style offset (`serverTimeOffset`). Server extracts and composites matching time slices. |
| **FR-06** | **Local FFT & Zero Audio Storage** | Client `AnalyserNode` (`fftSize = 512`) extracts top 5 peak frequencies and captures hardware `sampleRate`. **Microphone tracks are terminated immediately**. Raw audio is never saved or transmitted. |
| **FR-07** | **Acoustic Matching & Frequency Alignment** | Server resamples spectra into physical frequency bands (150Hz–2000Hz) across sample rates (48kHz/44.1kHz), and calculates Cosine Similarity ($\text{Sim} \ge 0.60$) and Peak Overlap with 120Hz tolerance $\rightarrow$ `VERIFIED_IN_ROOM`. |
| **FR-08** | **Quorum Attendance Evaluation** | Student is marked `PRESENT` if verified in $\ge \lceil N / 2 \rceil$ checkpoints (e.g. 2 of 3 passes), automatically tolerating restroom breaks. |
| **FR-09** | **Soft Device Binding (Anti-Proxy)** | 1 active session token per student ID. Logging in from another device invalidates the original device and increments a migration penalty. |
| **FR-10** | **Live & Offline Spreadsheet Export** | Lecturer dashboard downloads formatted CSV / Excel (`.xlsx`) files instantly, with timestamps, status, and confidence scores. Operates 100% offline. |

---

## 3. User Interface Mockup

![EduFlow UI Mockup](./assets/eduflow_ui_mockup.jpg)

---

## 4. Non-Functional Requirements (NFR)

* **NFR-PERF (Speed & Concurrency)**: Client FFT extraction $\le 200\text{ms}$; server matching $\le 300\text{ms}$; total verification cycle $\le 4\text{s}$. Server architecture SHALL support burst concurrency of up to 500 simultaneous acoustic payload evaluations per second.
* **NFR-PRIV (Privacy)**: Raw audio never leaves volatile RAM; zero persistent audio buffers; zero voice recordings.
* **NFR-BAT (Battery)**: Standby mobile battery consumption $\le 0.05\%$ over a 90-minute lecture.
* **NFR-SEC (Security)**: TLS 1.3 encryption (HTTPS/WSS); RFC 8292 VAPID-signed Web Push payloads; HMAC-SHA256 JWT tokens.
* **NFR-USAB (KISS)**: Maximum 2 taps for student to verify; maximum 3 clicks for lecturer to start session and export spreadsheet.

---

## 5. Edge Cases & Exception Handling

| Scenario | System Mitigation |
| :--- | :--- |
| **Student in Hallway / Cafeteria** | Microphone samples non-matching acoustics $\rightarrow$ $\text{Sim} < 0.40$ $\rightarrow$ Rejected (`ACOUSTIC_MISMATCH`). |
| **WhatsApp Forwarded PIN** | Remote student enters PIN from home $\rightarrow$ Room acoustics mismatch $\rightarrow$ Rejected. |
| **Device Sample Rate & Distance Drift** | Hardware variance (48kHz vs 44.1kHz) and room distance up to 30m $\rightarrow$ Resampled frequency bands (150Hz–2000Hz) guarantee robust alignment. |
| **Dead-Silent Room (No AC/Voice)** | Natural HVAC and electrical ballasts provide baseline peaks, or lecturer emits brief acoustic cue. |
| **Clock Drift Between Devices** | All timestamps normalized using `serverTimeOffset` (NTP sync) $\rightarrow$ Buffer slice aligns within sub-second precision. |
| **Restroom Break during Sample** | Misses 1 of 3 samples $\rightarrow$ Quorum rule ($\ge 2/3$) evaluates to `PRESENT`. |
| **Late Response / Stale Notification** | If within 45s, matched via Rolling Buffer. If network delayed push by $>45\text{s}$, client detects stale token and aborts. |
| **No Internet in Hallway (Offline)** | Lecturer verbally requests foreground check-in; PWA runs timer on screen, records 3s, caches proof in `IndexedDB` (`Store-and-Forward`). |
| **Dead Battery / Hardware Glitch** | Lecturer uses 1-click **Manual Override** with an audit note on the dashboard. |
| **Hybrid / Zoom Lecture** | Lecturer enables "Hybrid Mode"; Zoom participants tagged as `Present (Zoom)` via passcode or CSV reconcile. |
