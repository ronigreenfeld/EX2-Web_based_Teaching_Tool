# Statement of Work (SOW)
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Target Phase:** Phase 1 – Autonomous Acoustic Attendance System | **Date:** November 2026

---

## 1. Project Objective

Develop and demonstrate an autonomous, web-based classroom attendance verification system (**EduFlow**) operating under the **KISS** principle. The system verifies in-room physical presence via **Ambient Acoustic Room Fingerprinting** and **PWA On-Demand Web Push**, completely replacing paper roll-calls and easily spoofed QR codes, and delivers an instant online/offline Excel/CSV spreadsheet.

---

## 2. Scope Boundaries (Phase 1)

### In-Scope (Deliverables):
1. **Lecturer Web Dashboard**: Session creator, automated random scheduler, live acoustic monitor, real-time verified roster, and 1-click Excel/CSV exporter.
2. **Student Mobile PWA**: Zero-install standalone web app with iOS installation gate, Web Push notification receiver, 3-second raw audio FFT sampler, and instant verification feedback.
3. **Acoustic Matching Engine**: In-memory 45-second Rolling Buffer on host, Peak Matching, and Cosine Similarity calculation ($\ge 65\%$ threshold).
4. **Anti-Proxy & Quorum Rules**: Single device token enforcement (soft device binding) and quorum tolerance (e.g., 2 of 3 samples for full attendance).
5. **Classroom Live Demo**: 10-minute end-to-end presentation showing in-room verification, hallway rejection, and spreadsheet export.

### Out-of-Scope (Explicit Exclusions):
* No biometric data collection (facial recognition, fingerprinting).
* No continuous 90-minute audio listening or voice recording.
* No native app store binaries (iOS App Store / Google Play).
* No proprietary hardware beacons (BLE beacons, room sensors).
* No deep LMS integrations (Moodle, Blackboard API hooks).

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
| **M7** | Working Demo Web Application (KISS Stack) | **Next** |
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
