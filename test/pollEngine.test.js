const test = require('node:test');
const assert = require('node:assert/strict');
const PollEngine = require('../server/pollEngine');

test('PollEngine - TC-PE-01 (Single-Vote Protection & Midway Choice Change)', () => {
  const engine = new PollEngine();
  const pin = '4821';

  engine.createPoll({
    pin,
    questionText: 'What is the time complexity of binary search?',
    type: 'multiple_choice',
    options: ['O(N)', 'O(log N)', 'O(N^2)', 'O(1)'],
    ttlSeconds: 30
  });

  // First vote by Student 1
  const vote1 = engine.submitVote({ pin, voterId: 'student_1', answer: 'O(log N)' });
  assert.equal(vote1.success, true);
  assert.equal(vote1.pollState.totalVotes, 1);
  assert.equal(vote1.pollState.distribution['O(log N)'].count, 1);

  // Student 1 switches choice to 'O(N)' before expiry
  const vote2 = engine.submitVote({ pin, voterId: 'student_1', answer: 'O(N)' });
  assert.equal(vote2.success, true);
  // Total votes must remain strictly 1 (no duplicate vote inflation)
  assert.equal(vote2.pollState.totalVotes, 1);
  assert.equal(vote2.pollState.distribution['O(N)'].count, 1);
  assert.equal(vote2.pollState.distribution['O(log N)'].count, 0);

  // If allowChange is explicitly disabled, duplicate throws ALREADY_VOTED
  assert.throws(() => {
    engine.submitVote({ pin, voterId: 'student_1', answer: 'O(1)', allowChange: false });
  }, /ALREADY_VOTED/);

  // Total votes remain 1
  const state = engine.getPollState(pin);
  assert.equal(state.totalVotes, 1);
});

test('PollEngine - TC-PE-02 (30-Second Countdown Timeout)', () => {
  const engine = new PollEngine();
  const pin = '4821';

  // Create poll with 1 second TTL for test
  engine.createPoll({
    pin,
    questionText: 'Test Timeout',
    options: ['A', 'B'],
    ttlSeconds: 1
  });

  // Vote during active window
  const vote1 = engine.submitVote({ pin, voterId: 'student_1', answer: 'A' });
  assert.equal(vote1.success, true);

  // Artificially age the poll beyond expiry
  const activePoll = engine.activePolls.get(pin);
  activePoll.expiresAt = Date.now() - 1000;

  // Vote after expiry should be rejected with POLL_CLOSED
  assert.throws(() => {
    engine.submitVote({ pin, voterId: 'student_2', answer: 'B' });
  }, /POLL_CLOSED/);

  const state = engine.getPollState(pin);
  assert.equal(state.isActive, false);
});

test('PollEngine - TC-PE-03 (Real-Time Aggregate Distribution)', () => {
  const engine = new PollEngine();
  const pin = '4821';

  engine.createPoll({
    pin,
    questionText: 'Quick Concept Check',
    options: ['Option A', 'Option B', 'Option C', 'Option D'],
    ttlSeconds: 30
  });

  // Ingest 50 votes:
  // Option A: 25 votes (50%)
  // Option B: 15 votes (30%)
  // Option C: 5 votes (10%)
  // Option D: 5 votes (10%)
  for (let i = 0; i < 25; i++) engine.submitVote({ pin, voterId: `v_a_${i}`, answer: 'Option A' });
  for (let i = 0; i < 15; i++) engine.submitVote({ pin, voterId: `v_b_${i}`, answer: 'Option B' });
  for (let i = 0; i < 5; i++) engine.submitVote({ pin, voterId: `v_c_${i}`, answer: 'Option C' });
  for (let i = 0; i < 5; i++) engine.submitVote({ pin, voterId: `v_d_${i}`, answer: 'Option D' });

  const state = engine.getPollState(pin);
  assert.equal(state.totalVotes, 50);
  assert.equal(state.distribution['Option A'].count, 25);
  assert.equal(state.distribution['Option A'].percentage, 50);

  assert.equal(state.distribution['Option B'].count, 15);
  assert.equal(state.distribution['Option B'].percentage, 30);

  assert.equal(state.distribution['Option C'].count, 5);
  assert.equal(state.distribution['Option C'].percentage, 10);

  assert.equal(state.distribution['Option D'].count, 5);
  assert.equal(state.distribution['Option D'].percentage, 10);

  const totalPct = state.options.reduce((sum, opt) => sum + state.distribution[opt].percentage, 0);
  assert.equal(totalPct, 100);
});

test('PollEngine - TC-WC-01 (String Normalization & Word Frequency)', () => {
  const engine = new PollEngine();
  const pin = '4821';

  engine.createPoll({
    pin,
    questionText: 'Describe concurrency in one word',
    type: 'word_cloud',
    ttlSeconds: 60
  });

  // Submit variations: "Cloud", "cloud", " CLOUD ", "cloud!!!"
  engine.submitVote({ pin, voterId: 's1', answer: 'Cloud' });
  engine.submitVote({ pin, voterId: 's2', answer: 'cloud' });
  engine.submitVote({ pin, voterId: 's3', answer: ' CLOUD ' });
  engine.submitVote({ pin, voterId: 's4', answer: 'cloud!!!' });
  engine.submitVote({ pin, voterId: 's5', answer: 'Threads' });

  const state = engine.getPollState(pin);
  assert.equal(state.totalVotes, 5);

  const cloudEntry = state.words.find(w => w.text === 'cloud');
  assert.ok(cloudEntry);
  assert.equal(cloudEntry.count, 4);

  const threadsEntry = state.words.find(w => w.text === 'threads');
  assert.ok(threadsEntry);
  assert.equal(threadsEntry.count, 1);
});

