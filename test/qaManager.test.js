const test = require('node:test');
const assert = require('node:assert/strict');
const QAManager = require('../server/qaManager');

test('QAManager - TC-QA-01 (Submission & Anonymous Masking)', () => {
  const qa = new QAManager();
  const pin = '4821';

  // Identified submission
  const qIdentified = qa.addQuestion({
    pin,
    studentId: '21045',
    authorName: 'Emily Chen',
    text: 'Can you please explain quicksort pivot selection?',
    isAnonymous: false
  });

  assert.equal(qIdentified.authorName, 'Emily Chen');
  assert.equal(qIdentified.isAnonymous, false);
  assert.equal(qIdentified.upvotes, 0);

  // Anonymous submission
  const qAnonymous = qa.addQuestion({
    pin,
    studentId: '21099',
    authorName: 'Sarah Kim',
    text: 'Is worst-case complexity O(N^2) or O(N log N)?',
    isAnonymous: true
  });

  assert.equal(qAnonymous.authorName, 'Anonymous');
  assert.equal(qAnonymous.isAnonymous, true);
  assert.equal(qAnonymous.authorId, undefined); // authorId is masked in formatted output
});

test('QAManager - TC-QA-02 (Upvote Deduplication & Dynamic Re-sorting)', () => {
  const qa = new QAManager();
  const pin = '4821';

  const q1 = qa.addQuestion({ pin, studentId: 'S1', authorName: 'Student 1', text: 'Question 1' });
  const q2 = qa.addQuestion({ pin, studentId: 'S2', authorName: 'Student 2', text: 'Question 2' });

  // Student A upvotes Question 1
  const upvote1 = qa.toggleUpvote({ pin, questionId: q1.id, voterId: 'VoterA' });
  assert.equal(upvote1.action, 'added');
  assert.equal(upvote1.question.upvotes, 1);

  // Question 1 should now be at the top with 1 upvote vs 0
  let list = qa.getQuestions(pin);
  assert.equal(list[0].id, q1.id);
  assert.equal(list[0].upvotes, 1);

  // Duplicate upvote by Student A should remove the upvote (Deduplication toggle)
  const upvote2 = qa.toggleUpvote({ pin, questionId: q1.id, voterId: 'VoterA' });
  assert.equal(upvote2.action, 'removed');
  assert.equal(upvote2.question.upvotes, 0);

  // Check list again
  list = qa.getQuestions(pin);
  assert.equal(list[0].upvotes, 0);

  // Multiple voters upvote Q2
  qa.toggleUpvote({ pin, questionId: q2.id, voterId: 'V1' });
  qa.toggleUpvote({ pin, questionId: q2.id, voterId: 'V2' });
  qa.toggleUpvote({ pin, questionId: q2.id, voterId: 'V3' });

  list = qa.getQuestions(pin);
  assert.equal(list[0].id, q2.id);
  assert.equal(list[0].upvotes, 3);
});

test('QAManager - TC-QA-03 (Lecturer Moderation Controls: Pin, Answer, Dismiss)', () => {
  const qa = new QAManager();
  const pin = '4821';

  const q1 = qa.addQuestion({ pin, studentId: 'S1', text: 'Low upvote question' });
  const q2 = qa.addQuestion({ pin, studentId: 'S2', text: 'High upvote question' });
  const q3 = qa.addQuestion({ pin, studentId: 'S3', text: 'Inappropriate question' });

  // Upvote q2 to 5 upvotes
  for (let i = 0; i < 5; i++) {
    qa.toggleUpvote({ pin, questionId: q2.id, voterId: `v_${i}` });
  }

  // Lecturer pins q1 (even with 0 upvotes, should rise above q2 with 5 upvotes)
  const pinResult = qa.moderateQuestion({ pin, questionId: q1.id, action: 'pin' });
  assert.equal(pinResult.question.isPinned, true);

  let list = qa.getQuestions(pin);
  assert.equal(list[0].id, q1.id); // Pinned takes precedence over upvotes
  assert.equal(list[1].id, q2.id);

  // Lecturer dismisses q3
  qa.moderateQuestion({ pin, questionId: q3.id, action: 'dismiss' });

  // By default, dismissed questions are hidden from student list
  list = qa.getQuestions(pin);
  assert.equal(list.some(q => q.id === q3.id), false);

  // Can be retrieved with includeDismissed: true for audit/lecturer history
  const allList = qa.getQuestions(pin, { includeDismissed: true });
  assert.equal(allList.some(q => q.id === q3.id), true);

  // Lecturer marks q2 as answered
  const answerResult = qa.moderateQuestion({ pin, questionId: q2.id, action: 'answer' });
  assert.equal(answerResult.question.isAnswered, true);
});

test('QAManager - TC-QA-04 (Threaded Question Replies & Anonymity)', () => {
  const qa = new QAManager();
  const pin = '4821';

  const q = qa.addQuestion({ pin, studentId: 'S1', authorName: 'Alice', text: 'How does quicksort select pivot?' });
  assert.equal(q.replies.length, 0);

  // Identified reply
  const updated1 = qa.addReply({
    pin,
    questionId: q.id,
    studentId: 'S2',
    authorName: 'Bob',
    text: 'Usually by choosing the median of three elements.',
    isAnonymous: false
  });
  assert.equal(updated1.replies.length, 1);
  assert.equal(updated1.replies[0].authorName, 'Bob');
  assert.equal(updated1.replies[0].text, 'Usually by choosing the median of three elements.');

  // Anonymous reply
  const updated2 = qa.addReply({
    pin,
    questionId: q.id,
    studentId: 'S3',
    authorName: 'Charlie',
    text: 'Randomized pivot also works in expected O(N log N) time.',
    isAnonymous: true
  });
  assert.equal(updated2.replies.length, 2);
  assert.equal(updated2.replies[1].authorName, 'Anonymous');
  assert.equal(updated2.replies[1].isAnonymous, true);
});
