/**
 * EduFlow PaceMeterController
 * Module 3: Silent Comprehension & Pace Meter (FR-14)
 * 
 * Provides anonymous, 5-minute rolling window sentiment aggregation
 * for real-time lecture pacing without singling out any student.
 * 
 * Enforces Single Active Vote per student:
 * - A student can only have 1 active pace sentiment in the 5-min window.
 * - Changing sentiment midway updates/overwrites their previous vote.
 * - Votes automatically expire and decay after 5 minutes.
 */

class PaceMeterController {
  constructor(options = {}) {
    this.decayWindowMs = (options.decayWindowMinutes || 5) * 60 * 1000;
    // Map of sessionPin -> Map of voterId -> { sentiment, timestamp }
    this.sessionVotes = new Map();
  }

  /**
   * Helper to retrieve or create session votes map
   */
  _getSessionVotes(pin) {
    const key = String(pin);
    if (!this.sessionVotes.has(key)) {
      this.sessionVotes.set(key, new Map());
    }
    return this.sessionVotes.get(key);
  }

  /**
   * Ingests student pace sentiment with Single-Vote enforcement.
   * If the student previously voted within the 5-minute window,
   * their sentiment is updated/overwritten rather than duplicated.
   * Valid sentiments: 'too_fast' | 'good_pace' | 'confused'
   */
  recordFeedback({ pin, voterId, sentiment, timestamp = Date.now() }) {
    if (!pin) throw new Error('Session PIN is required');
    const normalizedSentiment = String(sentiment || '').toLowerCase().trim();
    const validSentiments = ['too_fast', 'good_pace', 'confused'];

    if (!validSentiments.includes(normalizedSentiment)) {
      throw new Error(`Invalid sentiment. Must be one of: ${validSentiments.join(', ')}`);
    }

    const votes = this._getSessionVotes(pin);
    // Use voterId if provided, or generate unique key
    const voterKey = String(voterId || `anon_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`);

    // Record or update single active vote for this student
    votes.set(voterKey, {
      sentiment: normalizedSentiment,
      timestamp
    });

    this.pruneOldEntries(pin, timestamp);
    return this.getPaceSummary(pin, timestamp);
  }

  /**
   * Discards votes older than the rolling decay window (5 minutes).
   */
  pruneOldEntries(pin, now = Date.now()) {
    const key = String(pin);
    if (!this.sessionVotes.has(key)) return;
    const votes = this.sessionVotes.get(key);
    const cutoff = now - this.decayWindowMs;

    for (const [voterKey, entry] of votes.entries()) {
      if (entry.timestamp < cutoff) {
        votes.delete(voterKey);
      }
    }
  }

  /**
   * Computes the 5-minute rolling summary strictly for the lecturer gauge.
   */
  getPaceSummary(pin, now = Date.now()) {
    this.pruneOldEntries(pin, now);
    const votes = this._getSessionVotes(pin);

    let tooFast = 0;
    let goodPace = 0;
    let confused = 0;

    for (const entry of votes.values()) {
      if (entry.sentiment === 'too_fast') tooFast++;
      else if (entry.sentiment === 'good_pace') goodPace++;
      else if (entry.sentiment === 'confused') confused++;
    }

    const totalResponses = tooFast + goodPace + confused;

    const tooFastRatio = totalResponses > 0 ? Number((tooFast / totalResponses).toFixed(2)) : 0;
    const goodPaceRatio = totalResponses > 0 ? Number((goodPace / totalResponses).toFixed(2)) : 0;
    const confusedRatio = totalResponses > 0 ? Number((confused / totalResponses).toFixed(2)) : 0;

    // Recommendation logic based on IEEE classroom pacing dynamics
    let recommendedAction = 'NEUTRAL';
    if (totalResponses === 0) {
      recommendedAction = 'NEUTRAL';
    } else if (confusedRatio >= 0.35) {
      recommendedAction = 'SLOW_DOWN_EXPLAIN';
    } else if (tooFastRatio >= 0.35) {
      recommendedAction = 'SLOW_DOWN';
    } else if (goodPaceRatio >= 0.60) {
      recommendedAction = 'MAINTAIN_PACE';
    } else {
      recommendedAction = 'BALANCED';
    }

    return {
      pin: String(pin),
      activeWindowMinutes: Math.round(this.decayWindowMs / 60000),
      totalResponses,
      counts: {
        tooFast,
        goodPace,
        confused
      },
      sentiment: {
        tooFastRatio,
        goodPaceRatio,
        confusedRatio
      },
      recommendedAction
    };
  }

  /**
   * Clears state for a session PIN upon conclusion.
   */
  clearSession(pin) {
    this.sessionVotes.delete(String(pin));
  }
}

module.exports = new PaceMeterController();
