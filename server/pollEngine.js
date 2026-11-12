/**
 * PollEngine - In-Situ Micro-Polls, Quizzes & Dynamic Word Cloud Engine for EduFlow
 * Handles single-vote enforcement, 30s timeout windows, real-time distribution calculation, and word frequency aggregation.
 */

class PollEngine {
  constructor() {
    // Map<pin, pollObject>
    this.activePolls = new Map();
    // Map<pin, Array<archivedPoll>>
    this.history = new Map();
  }

  /**
   * Create and launch a new poll or quiz in a session
   */
  createPoll({ pin, questionText, type = 'multiple_choice', options = [], ttlSeconds = 30, correctAnswer = null }) {
    if (!pin) throw new Error('PIN is required');
    if (!questionText || !questionText.trim()) throw new Error('Question text is required');

    const key = String(pin);

    // If an existing poll is open, archive it first
    if (this.activePolls.has(key)) {
      this.closePoll(key);
    }

    let defaultOptions = options;
    if (type === 'multiple_choice' && (!options || options.length === 0)) {
      defaultOptions = ['A', 'B', 'C', 'D'];
    } else if (type === 'boolean' && (!options || options.length === 0)) {
      defaultOptions = ['True', 'False'];
    } else if (type === 'word_cloud') {
      defaultOptions = [];
    }

    const pollId = `poll_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const expiresAt = Date.now() + (ttlSeconds * 1000);

    const poll = {
      id: pollId,
      pin: key,
      questionText: questionText.trim(),
      type, // 'multiple_choice' | 'boolean' | 'word_cloud'
      options: defaultOptions,
      correctAnswer, // e.g. 'A' or null
      ttlSeconds,
      createdAt: Date.now(),
      expiresAt,
      isActive: true,
      votes: new Map(), // Map<voterId, answer>
      wordFrequencies: new Map() // For word_cloud
    };

    this.activePolls.set(key, poll);
    return this.getPollState(key);
  }

  /**
   * Submit or update a student vote before the poll window closes
   * Supports changing/switching choice midway through the timer
   */
  submitVote({ pin, voterId, answer, allowChange = true }) {
    const key = String(pin);
    const poll = this.activePolls.get(key);

    if (!poll || !poll.isActive) {
      throw new Error('POLL_CLOSED');
    }

    if (Date.now() > poll.expiresAt) {
      this.closePoll(key);
      throw new Error('POLL_CLOSED');
    }

    const voterKey = String(voterId || 'guest');
    const existingVote = poll.votes.get(voterKey);

    if (existingVote !== undefined && !allowChange) {
      throw new Error('ALREADY_VOTED');
    }

    if (poll.type === 'word_cloud') {
      const cleanWord = this._normalizeWord(answer);
      if (!cleanWord) throw new Error('Invalid word submission');

      if (existingVote && existingVote !== cleanWord) {
        const oldFreq = poll.wordFrequencies.get(existingVote) || 1;
        if (oldFreq <= 1) {
          poll.wordFrequencies.delete(existingVote);
        } else {
          poll.wordFrequencies.set(existingVote, oldFreq - 1);
        }
      }

      poll.votes.set(voterKey, cleanWord);
      const currentCount = poll.wordFrequencies.get(cleanWord) || 0;
      poll.wordFrequencies.set(cleanWord, currentCount + 1);
    } else {
      if (!answer) throw new Error('Answer selection is required');
      poll.votes.set(voterKey, String(answer));
    }

    return {
      success: true,
      pollState: this.getPollState(key, voterKey)
    };
  }

  /**
   * Close active poll
   */
  closePoll(pin) {
    const key = String(pin);
    const poll = this.activePolls.get(key);
    if (!poll) return null;

    poll.isActive = false;

    // Archive poll
    if (!this.history.has(key)) {
      this.history.set(key, []);
    }
    this.history.get(key).push(poll);

    return this.getPollState(key);
  }

  /**
   * Get active poll state with aggregated distribution
   */
  getPollState(pin, voterId = null) {
    const key = String(pin);
    const poll = this.activePolls.get(key);
    if (!poll) return null;

    // Auto-check expiry
    if (poll.isActive && Date.now() > poll.expiresAt) {
      poll.isActive = false;
    }

    const totalVotes = poll.votes.size;
    const voterKey = voterId ? String(voterId) : null;
    const hasVoted = voterKey ? poll.votes.has(voterKey) : false;
    const myVote = hasVoted ? poll.votes.get(voterKey) : null;

    let distribution = {};
    let words = [];

    if (poll.type === 'word_cloud') {
      words = Array.from(poll.wordFrequencies.entries())
        .map(([text, count]) => ({ text, count }))
        .sort((a, b) => b.count - a.count);
    } else {
      // Calculate counts and percentages for each option
      poll.options.forEach(opt => {
        distribution[opt] = { count: 0, percentage: 0 };
      });

      for (const val of poll.votes.values()) {
        if (distribution[val]) {
          distribution[val].count += 1;
        }
      }

      if (totalVotes > 0) {
        let sumPct = 0;
        poll.options.forEach((opt, idx) => {
          if (idx === poll.options.length - 1) {
            // Remainder adjustment so sum is exactly 100%
            distribution[opt].percentage = totalVotes > 0 ? (100 - sumPct) : 0;
          } else {
            const pct = Math.round((distribution[opt].count / totalVotes) * 100);
            distribution[opt].percentage = pct;
            sumPct += pct;
          }
        });
      }
    }

    return {
      id: poll.id,
      pin: poll.pin,
      questionText: poll.questionText,
      type: poll.type,
      options: poll.options,
      correctAnswer: poll.correctAnswer,
      ttlSeconds: poll.ttlSeconds,
      expiresAt: poll.expiresAt,
      remainingSeconds: Math.max(0, Math.ceil((poll.expiresAt - Date.now()) / 1000)),
      isActive: poll.isActive,
      totalVotes,
      distribution,
      words,
      hasVoted,
      myVote
    };
  }

  /**
   * Normalize input for Word Cloud (lowercase, trim, filter punctuation, cap at 20 chars)
   */
  _normalizeWord(input) {
    if (!input || typeof input !== 'string') return '';
    const cleaned = input
      .trim()
      .toLowerCase()
      .replace(/[.,\/#!$%\^&\*;:{}=\-_`~()?"'<>@+]/g, '')
      .replace(/\s+/g, ' ');
    return cleaned.slice(0, 20);
  }

  /**
   * Clear session data
   */
  clearSession(pin) {
    this.activePolls.delete(String(pin));
    this.history.delete(String(pin));
  }
}

module.exports = PollEngine;

