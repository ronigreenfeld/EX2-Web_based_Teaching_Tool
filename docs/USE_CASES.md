# Use Cases & Client Stories
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Target Phase:** Phase 1 – Autonomous Acoustic Attendance System | **Date:** November 2026

---

## 1. Actors & User Stories

| Actor | Role | Agile User Story |
| :--- | :--- | :--- |
| **Lecturer** | Educator / Host | *"As an instructor, I want to set random checkpoints once before class and get an instant Excel sheet, so I never waste lecture time taking attendance."* |
| **In-Person Student** | Attendee in Room | *"As a student, I want to keep my phone locked in my pocket without draining battery or worrying that the mic is recording my conversations."* |
| **Student (iOS User)** | iPhone Owner | *"As an iOS user, I want clear guidance on enabling alerts via Add to Home Screen, so I never miss a checkpoint."* |
| **Student (Restroom)** | Brief Absence | *"As a student who stepped out to the restroom for 5 minutes, I want the system to recognize that I was present for the majority of the lecture."* |
| **Administrator** | Department Auditor | *"As an administrator, I want mathematical proof that a student was in the room, eliminating WhatsApp QR proxy cheating."* |

---

## 2. Use Case Matrix (Phase 1)

| UC ID | Name | Trigger & Preconditions | Main Success Scenario | Exception / Alternate Flow |
| :---: | :--- | :--- | :--- | :--- |
| **UC-01** | **Session Setup** | Lecturer starts class; enters duration & sample count ($N$). | System generates 4-digit PIN + QR code; arms automated random scheduler. | Lecturer can trigger manual checkpoint at any time. |
| **UC-02** | **Student Join & iOS Gate** | Student scans QR or opens URL. | System checks for Standalone PWA. If iOS Safari, prompts "Add to Home Screen". Student enters PIN $\rightarrow$ Handshake calculates `serverTimeOffset` (NTP sync) $\rightarrow$ PWA enters Standby. | If offline hall, student is instructed to keep app ready in foreground. |
| **UC-03** | **Acoustic Checkpoint** | Scheduled timer fires (e.g. min 34). | Phone vibrates via Web Push $\rightarrow$ Student taps "Verify" $\rightarrow$ Host emits subtle Acoustic Anchor $\rightarrow$ 3s mic sample $\rightarrow$ Green checkmark ($\text{Sim} \ge 0.65$). | Student mic is stopped and destroyed immediately after 3s. |
| **UC-04** | **Late Response & Stale Check** | Student taps notification after 20s. | Server queries lecturer's **45s Rolling Buffer** using normalized timestamp slice $\rightarrow$ Verified. | If notification is delayed $>45\text{s}$ by network, client detects stale token and aborts (`Check-in Expired`). |
| **UC-05** | **Restroom Quorum** | Student misses sample #2 (in restroom). | Student passes sample #1 and #3 $\rightarrow$ Quorum rule ($\ge 2/3$) scores overall status as **PRESENT**. | If student passes only 1 sample, marked ABSENT. |
| **UC-06** | **Remote Spoof Rejection** | Absent student enters PIN from home. | Remote student samples quiet bedroom $\rightarrow$ $\text{Sim} < 0.35$ $\rightarrow$ Server rejects (`ACOUSTIC_MISMATCH`). | Lecturer dashboard logs mismatch audit event. |
| **UC-07** | **Single-Session Lockout** | Friend enters Sarah's login on his laptop in class. | Server detects new device; invalidates Sarah's phone token; flags excessive migration $\rightarrow$ Account locked. | Requires manual lecturer clearance to re-activate. |
| **UC-08** | **Offline Store & Forward** | Classroom has zero cell/Wi-Fi signal. | Lecturer asks students to open PWA in foreground. Foreground timer fires $\rightarrow$ 3s sample $\rightarrow$ Encrypted proof cached in `IndexedDB` $\rightarrow$ Auto-synced upon exiting hall. | Lecturer roster updates retroactively upon network reconnect. |
| **UC-09** | **Spreadsheet Export** | Lecture concludes. | Lecturer clicks "Export XLSX/CSV" $\rightarrow$ Downloads complete matrix with timestamps and confidence scores. | Works 100% offline from browser memory. |
| **UC-10** | **Manual Override** | Student phone battery died during class. | Lecturer clicks student row $\rightarrow$ Selects "Manual Override -> Set Present" with audit note. | Marked as `Present (Manual Override)` in spreadsheet. |
