/**
 * QAManager - Live Q&A Backchannel & Persistent Course Forum Engine for EduFlow
 * Supports:
 * - Real-time live classroom Q&A during lecture
 * - 24/7 Asynchronous Course Forum outside lecture hours (FR-11)
 * - Single-vote upvoting deduplication
 * - Anonymous question and reply posting
 * - Threaded replies and comments
 * - Cross-session persistence keyed by courseId
 */

class QAManager {
  constructor() {
    // Map<scopeId (courseId or pin), Map<questionId, questionObject>>
    this.sessions = new Map();
    // Map<pin, courseId>
    this.pinToCourseId = new Map();

    // Pre-populate realistic course forum threads for 24/7 access
    this._seedCourseForums();
  }

  /**
   * Links a live session PIN to a parent Course ID so live questions persist in course forum
   */
  bindPinToCourse(pin, courseId) {
    if (pin && courseId) {
      this.pinToCourseId.set(String(pin), String(courseId));
    }
  }

  /**
   * Resolves scope (PIN or CourseId) to unified forum key
   */
  _resolveScope(pinOrCourse) {
    const key = String(pinOrCourse || '');
    if (this.pinToCourseId.has(key)) {
      return this.pinToCourseId.get(key);
    }
    return key;
  }

  /**
   * Helper to retrieve or create session question map
   */
  _getSessionQuestions(pinOrCourse) {
    const scope = this._resolveScope(pinOrCourse);
    if (!this.sessions.has(scope)) {
      this.sessions.set(scope, new Map());
    }
    return this.sessions.get(scope);
  }

  /**
   * Add a new question to the course forum or live session
   */
  addQuestion({ pin, courseId, studentId, authorName = 'Student', text, isAnonymous = false }) {
    const scope = courseId || pin;
    if (!scope) throw new Error('PIN or Course ID is required');
    if (!text || !text.trim()) throw new Error('Question text cannot be empty');

    const cleanText = text.trim().slice(0, 500); // 500 character limit
    const questions = this._getSessionQuestions(scope);

    const questionId = `q_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const question = {
      id: questionId,
      pin: String(pin || scope),
      courseId: String(courseId || this._resolveScope(scope)),
      authorId: String(studentId || 'unknown'),
      authorName: isAnonymous ? 'Anonymous' : String(authorName || 'Student'),
      isAnonymous: Boolean(isAnonymous),
      text: cleanText,
      upvotes: 0,
      voterTokens: new Set(),
      replies: [],
      isPinned: false,
      isAnswered: false,
      isDismissed: false,
      createdAt: Date.now()
    };

    questions.set(questionId, question);
    return this._formatQuestion(question);
  }

  /**
   * Add a reply or comment to an existing question (Course Forum feature)
   */
  addReply({ pin, courseId, questionId, studentId, authorName = 'Student', text, isAnonymous = false }) {
    const scope = courseId || pin;
    if (!scope) throw new Error('PIN or Course ID is required');
    if (!questionId) throw new Error('Question ID is required');
    if (!text || !text.trim()) throw new Error('Reply text cannot be empty');

    const questions = this._getSessionQuestions(scope);
    const question = questions.get(questionId);

    if (!question) {
      throw new Error(`Question ${questionId} not found in scope ${scope}`);
    }

    if (!question.replies) {
      question.replies = [];
    }

    const replyId = `rep_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const reply = {
      id: replyId,
      questionId,
      authorId: String(studentId || 'unknown'),
      authorName: isAnonymous ? 'Anonymous' : String(authorName || 'Student'),
      isAnonymous: Boolean(isAnonymous),
      text: text.trim().slice(0, 500),
      createdAt: Date.now()
    };

    question.replies.push(reply);
    return this._formatQuestion(question);
  }

  /**
   * Toggle an upvote for a question (Deduplication)
   * Tapping upvote twice removes the upvote.
   */
  toggleUpvote({ pin, courseId, questionId, voterId }) {
    const scope = courseId || pin;
    const questions = this._getSessionQuestions(scope);
    const question = questions.get(questionId);

    if (!question) {
      throw new Error(`Question ${questionId} not found in scope ${scope}`);
    }

    const voterKey = String(voterId || 'guest');
    let action = 'added';

    if (question.voterTokens.has(voterKey)) {
      question.voterTokens.delete(voterKey);
      question.upvotes = Math.max(0, question.upvotes - 1);
      action = 'removed';
    } else {
      question.voterTokens.add(voterKey);
      question.upvotes += 1;
      action = 'added';
    }

    return {
      action,
      question: this._formatQuestion(question, voterKey)
    };
  }

  /**
   * Moderate a question (Lecturer action: pin, answer, dismiss, delete)
   */
  moderateQuestion({ pin, courseId, questionId, action }) {
    const scope = courseId || pin;
    const questions = this._getSessionQuestions(scope);
    const question = questions.get(questionId);

    if (!question) {
      throw new Error(`Question ${questionId} not found in scope ${scope}`);
    }

    switch (action) {
      case 'pin':
        question.isPinned = !question.isPinned;
        break;
      case 'answer':
        question.isAnswered = !question.isAnswered;
        break;
      case 'dismiss':
        question.isDismissed = true;
        break;
      case 'delete':
        questions.delete(questionId);
        return { action: 'deleted', questionId };
      default:
        throw new Error(`Unknown moderation action: ${action}`);
    }

    return {
      action,
      question: this._formatQuestion(question)
    };
  }

  /**
   * Get sorted questions for a course forum or live session
   */
  getQuestions(pinOrCourse, { includeDismissed = false, currentStudentId = null } = {}) {
    const questions = this._getSessionQuestions(pinOrCourse);
    const list = [];

    for (const q of questions.values()) {
      if (!includeDismissed && q.isDismissed) continue;
      list.push(this._formatQuestion(q, currentStudentId));
    }

    // Sort priority:
    // 1. Pinned questions first
    // 2. Upvote count descending
    // 3. Newest first
    list.sort((a, b) => {
      if (a.isPinned !== b.isPinned) {
        return a.isPinned ? -1 : 1;
      }
      if (b.upvotes !== a.upvotes) {
        return b.upvotes - a.upvotes;
      }
      if (b.createdAt !== a.createdAt) {
        return b.createdAt - a.createdAt;
      }
      return b.id.localeCompare(a.id);
    });

    return list;
  }

  /**
   * Format question object for client consumption
   */
  _formatQuestion(q, currentStudentId = null) {
    const currentVoter = currentStudentId ? String(currentStudentId) : null;
    const replies = (q.replies || []).map(r => ({
      id: r.id,
      questionId: r.questionId,
      authorName: r.isAnonymous ? 'Anonymous' : r.authorName,
      isAnonymous: r.isAnonymous,
      text: r.text,
      createdAt: r.createdAt
    }));

    return {
      id: q.id,
      pin: q.pin,
      courseId: q.courseId,
      authorName: q.isAnonymous ? 'Anonymous' : q.authorName,
      isAnonymous: q.isAnonymous,
      text: q.text,
      upvotes: q.upvotes,
      voters: Array.from(q.voterTokens),
      replies,
      isPinned: q.isPinned,
      isAnswered: q.isAnswered,
      isDismissed: q.isDismissed,
      createdAt: q.createdAt,
      hasUpvoted: currentVoter ? q.voterTokens.has(currentVoter) : false
    };
  }

  /**
   * Seed pedagogical questions for courses to make forums active 24/7
   */
  _seedCourseForums() {
    // CS101 Forum Seed
    const csMap = new Map();
    const q1 = {
      id: 'cs101_q1',
      pin: 'CS101',
      courseId: 'CS101',
      authorId: '20101',
      authorName: 'Emily Chen',
      isAnonymous: false,
      text: 'What is the key difference between Quicksort and MergeSort in terms of auxiliary memory efficiency?',
      upvotes: 4,
      voterTokens: new Set(['20102', '20103', '20104', '20105']),
      replies: [
        {
          id: 'cs101_r1',
          questionId: 'cs101_q1',
          authorId: '20102',
          authorName: 'Liam Johnson',
          isAnonymous: false,
          text: 'MergeSort requires O(N) auxiliary memory to merge sub-arrays, whereas Quicksort operates in-place requiring only O(log N) auxiliary recursion stack space.',
          createdAt: Date.now() - 3600000 * 24
        },
        {
          id: 'cs101_r2',
          questionId: 'cs101_q1',
          authorId: 'lecturer',
          authorName: 'Prof. Alex R. (Lecturer)',
          isAnonymous: false,
          text: 'Spot on answer, Liam! This in-place efficiency is the primary advantage of Quicksort in memory-constrained production systems.',
          createdAt: Date.now() - 3600000 * 18
        }
      ],
      isPinned: false,
      isAnswered: true,
      isDismissed: false,
      createdAt: Date.now() - 3600000 * 48
    };

    const q2 = {
      id: 'cs101_q2',
      pin: 'CS101',
      courseId: 'CS101',
      authorId: '20103',
      authorName: 'Noa Levi',
      isAnonymous: true,
      text: 'In the final exam, should we focus primarily on worst-case time complexity proofs or average-case analysis?',
      upvotes: 2,
      voterTokens: new Set(['20106', '20107']),
      replies: [
        {
          id: 'cs101_r3',
          questionId: 'cs101_q2',
          authorId: 'lecturer',
          authorName: 'Prof. Alex R. (Lecturer)',
          isAnonymous: false,
          text: 'Full understanding of both cases is expected, including the specific conditions that trigger the worst case (e.g., sorted array with boundary pivot).',
          createdAt: Date.now() - 3600000 * 6
        }
      ],
      isPinned: false,
      isAnswered: true,
      isDismissed: false,
      createdAt: Date.now() - 3600000 * 12
    };

    csMap.set(q1.id, q1);
    csMap.set(q2.id, q2);
    this.sessions.set('CS101', csMap);

    // MATH201 Forum Seed
    const mathMap = new Map();
    const mq1 = {
      id: 'math201_q1',
      pin: 'MATH201',
      courseId: 'MATH201',
      authorId: '30101',
      authorName: 'Amit Katz',
      isAnonymous: false,
      text: 'What is the most recommended approach to verify whether a set of vectors spans an entire vector space?',
      upvotes: 3,
      voterTokens: new Set(['30102', '30103', '30104']),
      replies: [
        {
          id: 'math201_r1',
          questionId: 'math201_q1',
          authorId: 'lecturer',
          authorName: 'Dr. Sarah K. (Lecturer)',
          isAnonymous: false,
          text: 'Row-reduce the matrix whose rows are the vectors and verify whether the number of non-zero rows equals the dimension of the space.',
          createdAt: Date.now() - 3600000 * 15
        }
      ],
      isPinned: false,
      isAnswered: true,
      isDismissed: false,
      createdAt: Date.now() - 3600000 * 30
    };
    mathMap.set(mq1.id, mq1);
    this.sessions.set('MATH201', mathMap);
  }

  /**
   * Clear session data
   */
  clearSession(pinOrCourse) {
    const scope = this._resolveScope(pinOrCourse);
    this.sessions.delete(scope);
    this.pinToCourseId.delete(String(pinOrCourse));
  }
}

module.exports = QAManager;
