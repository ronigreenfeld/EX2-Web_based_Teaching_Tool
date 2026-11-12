# Use Cases & Client Stories
## Project: EduFlow – Web-Based Classroom Teaching Suite
**Target Phase:** EduFlow Unified Classroom Platform (Phase 1: Verification & Phase 2: Live Engagement) | **Date:** November 2026

---

## 1. Actors & User Stories

| Actor | Role | Agile User Story |
| :--- | :--- | :--- |
| **Lecturer (Host & Instructor)** | Educator & Room Moderator | *"As an instructor, I want to manage attendance hands-free and simultaneously run live polls and review ranked questions, so I can adapt my teaching pace dynamically without wasting class time."* |
| **In-Person Student** | Attendee in Room | *"As an in-person student, I want to verify my physical presence seamlessly with my phone in my pocket and participate in class polls without draining battery or compromising privacy."* |
| **Hesitant / Shy Student** | In-Class Participant | *"As a shy student in a large 200-seat lecture hall, I want to ask questions anonymously and upvote classmates' queries, so the lecturer clarifies difficult points without putting me on the spot."* |
| **Pace-Conscious Student** | Passive Feedback Provider | *"As a student struggling with lecture speed, I want to quietly signal that the pace is too fast without interrupting the lecture, so the instructor knows the room needs clarification."* |
| **Student (iOS User)** | iPhone Owner | *"As an iOS user, I want clear guidance on enabling alerts via Add to Home Screen, so I never miss an acoustic checkpoint or a live quiz."* |
| **Student (Restroom / Brief Absence)** | Transient Absence | *"As a student who stepped out to the restroom for 5 minutes, I want the system to recognize that I was present for the majority of the lecture."* |
| **Offline / Reviewing Student** | Asynchronous Learner | *"As a student studying from home after class, I want persistent access to lecture Q&A threads and poll outcomes in an organized forum to consolidate my understanding."* |
| **Administrator** | Department Auditor | *"As an administrator, I want mathematical proof of physical presence and structured lecture engagement logs, eliminating proxy attendance fraud."* |

---

## 2. Student Experience Flow & User Interface

![EduFlow UI Mockup – Lecturer Dashboard (Left) & Student Mobile PWA (Right)](./assets/eduflow_ui_mockup.jpg)

### 2.1 Unified Interaction Journey

```mermaid
flowchart TD
    Start(["Student Arrives in Hall"]) --> Scan["Scan Room QR / Enter PIN"]
    Scan --> Check["Standalone PWA & NTP Sync"]
    Check --> ActiveSession{"In Active Session"}

    ActiveSession -->|Push Alert| Checkpoint["Acoustic Checkpoint (3s Mic Sample)"]
    Checkpoint -->|Pass| Present["Verified Present (Quorum Count)"]

    ActiveSession -->|Real-time| Engagement["Live Interaction (PWA Tabs)"]
    Engagement --> QnA["Submit / Upvote Questions (Anon/Public)"]
    Engagement --> Poll["Answer Live Micro-Polls & Word Clouds"]
    Engagement --> Pace["Tap Pace Feedback (Silent Decay Gauge)"]

    Present --> PostLecture["Session Ends"]
    Engagement --> PostLecture
    PostLecture --> Forum["Asynchronous Forum & Offline Review"]
```

---

## 3. Core Verification & Attendance Use Cases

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

---

## 4. Live Engagement & Interactive Teaching Use Cases

| UC ID | Name | Trigger & Preconditions | Main Success Scenario | Exception / Alternate Flow |
| :---: | :--- | :--- | :--- | :--- |
| **UC-11** | **Live Anonymous Q&A & Upvoting** | Lecture in progress; student has a query or encounters ambiguity. | Student opens Q&A tab, selects *Anonymous*, and submits question $\rightarrow$ Socket dispatches to `QAManager` $\rightarrow$ Query displays in real-time on all screens $\rightarrow$ Peers tap Upvote $\rightarrow$ Deduplicated votes dynamically re-sort list, surfacing the most pressing question on the lecturer's console. | Lecturer can click *Dismiss* or *Pin* on any question; inappropriate content can be hidden instantly. |
| **UC-12** | **In-Situ Micro-Poll & Distribution** | Lecturer finishes complex theorem; triggers 30s comprehension poll. | Modal question pops up on student PWAs with vibration $\rightarrow$ Students select option $\rightarrow$ `PollEngine` aggregates answers in memory $\rightarrow$ Dynamic bar/pie chart (`Chart.js`) animates live on host projector $\rightarrow$ Timer expires, voting locks, and correct answer highlights. | Late/disconnected submissions after timer expiry are rejected with `POLL_CLOSED`. Results persist to session log. |
| **UC-13** | **Interactive Icebreaker Word Cloud** | Lecturer begins new topic; initiates open word prompt. | Students type a single concept keyword (max 20 chars) in PWA $\rightarrow$ Engine normalizes and tallies frequencies $\rightarrow$ Live word cloud (`d3-cloud`) on projector dynamically shifts and magnifies popular keywords. | Lecturer can click any outlier or improper word on projector to blacklist/suppress it from display. |
| **UC-14** | **Silent Pace & Comprehension Feedback** | Student feels lecture pace is overwhelming or unclear. | Student taps "Too Fast" or "Confused" button in PWA pace widget $\rightarrow$ `PaceMeter` aggregates signal anonymously into a 5-minute rolling decay window $\rightarrow$ Discreet warning gauge updates *only* on lecturer console. | Gauge is strictly hidden from students to prevent peer bias; metrics automatically decay to neutral baseline every 5 minutes. |
| **UC-15** | **Post-Lesson Forum & Async Review** | Lecture concludes; lecturer marks session archived. | Session questions, official lecturer responses, and poll outcome charts are compiled into the persistent Course Forum $\rightarrow$ Students browse and search threads from home, posting follow-up comments. | If student is offline, cached IndexedDB forum snapshot allows read-only review until connectivity resumes. |
