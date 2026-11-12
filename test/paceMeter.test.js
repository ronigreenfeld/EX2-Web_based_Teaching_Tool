const test = require('node:test');
const assert = require('node:assert');
const paceMeter = require('../server/paceMeter');

test('PaceMeter - TC-PM-01 (Anonymous Pace Ingestion)', () => {
  const pin = 'TEST-PACE-01';
  paceMeter.clearSession(pin);

  const t0 = 1700000000000;

  // Ingest 15 'too_fast' and 5 'good_pace' events with distinct voter IDs
  for (let i = 0; i < 15; i++) {
    paceMeter.recordFeedback({ pin, voterId: `student_fast_${i}`, sentiment: 'too_fast', timestamp: t0 + i * 100 });
  }
  for (let i = 0; i < 5; i++) {
    paceMeter.recordFeedback({ pin, voterId: `student_good_${i}`, sentiment: 'good_pace', timestamp: t0 + 2000 + i * 100 });
  }

  const summary = paceMeter.getPaceSummary(pin, t0 + 3000);

  assert.strictEqual(summary.totalResponses, 20);
  assert.strictEqual(summary.counts.tooFast, 15);
  assert.strictEqual(summary.counts.goodPace, 5);
  assert.strictEqual(summary.counts.confused, 0);

  // 15/20 = 0.75, 5/20 = 0.25
  assert.strictEqual(summary.sentiment.tooFastRatio, 0.75);
  assert.strictEqual(summary.sentiment.goodPaceRatio, 0.25);
  assert.strictEqual(summary.sentiment.confusedRatio, 0.0);
  assert.strictEqual(summary.recommendedAction, 'SLOW_DOWN');

  paceMeter.clearSession(pin);
});

test('PaceMeter - TC-PM-02 (5-Minute Rolling Decay Window)', () => {
  const pin = 'TEST-PACE-02';
  paceMeter.clearSession(pin);

  const t0 = 1700000000000; // t = 0 min
  const t2min = t0 + 2 * 60 * 1000; // t = 2 min
  const t4min = t0 + 4 * 60 * 1000; // t = 4 min
  const t6min = t0 + 6 * 60 * 1000; // t = 6 min (t0 events expired)

  // t = 0 min: 10 'confused' feedbacks
  for (let i = 0; i < 10; i++) {
    paceMeter.recordFeedback({ pin, voterId: `student_confused_${i}`, sentiment: 'confused', timestamp: t0 + i * 10 });
  }

  // At t = 2 min: all 10 are still active
  const summary2min = paceMeter.getPaceSummary(pin, t2min);
  assert.strictEqual(summary2min.totalResponses, 10);
  assert.strictEqual(summary2min.sentiment.confusedRatio, 1.0);
  assert.strictEqual(summary2min.recommendedAction, 'SLOW_DOWN_EXPLAIN');

  // At t = 4 min: add 5 'good_pace' feedbacks
  for (let i = 0; i < 5; i++) {
    paceMeter.recordFeedback({ pin, voterId: `student_good_${i}`, sentiment: 'good_pace', timestamp: t4min + i * 10 });
  }
  const summary4min = paceMeter.getPaceSummary(pin, t4min + 1000);
  assert.strictEqual(summary4min.totalResponses, 15);
  assert.strictEqual(summary4min.counts.confused, 10);
  assert.strictEqual(summary4min.counts.goodPace, 5);

  // At t = 6 min: the initial 10 events from t=0 (> 5 min ago) decay and are pruned!
  const summary6min = paceMeter.getPaceSummary(pin, t6min);
  assert.strictEqual(summary6min.totalResponses, 5);
  assert.strictEqual(summary6min.counts.confused, 0);
  assert.strictEqual(summary6min.counts.goodPace, 5);
  assert.strictEqual(summary6min.sentiment.goodPaceRatio, 1.0);
  assert.strictEqual(summary6min.recommendedAction, 'MAINTAIN_PACE');

  // At t = 10 min: all events have decayed to neutral
  const summary10min = paceMeter.getPaceSummary(pin, t0 + 10 * 60 * 1000);
  assert.strictEqual(summary10min.totalResponses, 0);
  assert.strictEqual(summary10min.recommendedAction, 'NEUTRAL');

  paceMeter.clearSession(pin);
});

test('PaceMeter - TC-PM-03 (Input Validation & Neutral Recommendation)', () => {
  const pin = 'TEST-PACE-03';
  paceMeter.clearSession(pin);

  assert.throws(() => {
    paceMeter.recordFeedback({ pin: '', sentiment: 'too_fast' });
  }, /PIN is required/);

  assert.throws(() => {
    paceMeter.recordFeedback({ pin, sentiment: 'random_junk' });
  }, /Invalid sentiment/);

  const emptySummary = paceMeter.getPaceSummary(pin);
  assert.strictEqual(emptySummary.totalResponses, 0);
  assert.strictEqual(emptySummary.recommendedAction, 'NEUTRAL');
  assert.strictEqual(emptySummary.sentiment.tooFastRatio, 0);
  assert.strictEqual(emptySummary.sentiment.goodPaceRatio, 0);
  assert.strictEqual(emptySummary.sentiment.confusedRatio, 0);

  paceMeter.clearSession(pin);
});

test('PaceMeter - TC-PM-04 (Single-Vote Override & Mid-Lesson Status Change)', () => {
  const pin = 'TEST-PACE-04';
  paceMeter.clearSession(pin);

  const t0 = 1700000000000;

  // Student 1 votes 'too_fast'
  paceMeter.recordFeedback({ pin, voterId: 'student_1', sentiment: 'too_fast', timestamp: t0 });
  let summary = paceMeter.getPaceSummary(pin, t0 + 1000);
  assert.strictEqual(summary.totalResponses, 1);
  assert.strictEqual(summary.counts.tooFast, 1);
  assert.strictEqual(summary.counts.goodPace, 0);

  // Student 1 changes status to 'good_pace' midway -> MUST replace previous vote, NOT add to it!
  paceMeter.recordFeedback({ pin, voterId: 'student_1', sentiment: 'good_pace', timestamp: t0 + 60000 });
  summary = paceMeter.getPaceSummary(pin, t0 + 61000);
  assert.strictEqual(summary.totalResponses, 1, 'Total responses must remain 1 after status change');
  assert.strictEqual(summary.counts.tooFast, 0, 'Previous too_fast vote must be cleared');
  assert.strictEqual(summary.counts.goodPace, 1, 'Updated to good_pace');

  // Student 2 votes 'confused'
  paceMeter.recordFeedback({ pin, voterId: 'student_2', sentiment: 'confused', timestamp: t0 + 70000 });
  summary = paceMeter.getPaceSummary(pin, t0 + 71000);
  assert.strictEqual(summary.totalResponses, 2);
  assert.strictEqual(summary.counts.goodPace, 1);
  assert.strictEqual(summary.counts.confused, 1);
  assert.strictEqual(summary.counts.tooFast, 0);

  // Student 2 changes status to 'too_fast'
  paceMeter.recordFeedback({ pin, voterId: 'student_2', sentiment: 'too_fast', timestamp: t0 + 80000 });
  summary = paceMeter.getPaceSummary(pin, t0 + 81000);
  assert.strictEqual(summary.totalResponses, 2);
  assert.strictEqual(summary.counts.goodPace, 1);
  assert.strictEqual(summary.counts.tooFast, 1);
  assert.strictEqual(summary.counts.confused, 0);

  paceMeter.clearSession(pin);
});
