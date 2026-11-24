const test = require('node:test');
const assert = require('node:assert');
const assignmentManager = require('../server/assignmentManager');

test('AssignmentManager - seeds default CS101 assignments', () => {
  const assignments = assignmentManager.getAssignments('CS101', false);
  assert.ok(assignments.length >= 2);

  // Hidden rubric should be stripped for student queries
  assert.strictEqual(assignments[0].rubric, undefined);
  assert.ok(assignments[0].title.includes('Assignment 1'));
  assert.ok(assignments[1].title.includes('Assignment 2'));
});

test('AssignmentManager - getAssignments includes rubric only when requested by lecturer', () => {
  const studentList = assignmentManager.getAssignments('CS101', false);
  assert.strictEqual(studentList[0].rubric, undefined);

  const lecturerList = assignmentManager.getAssignments('CS101', true);
  assert.ok(lecturerList[0].rubric && lecturerList[0].rubric.includes('Hidden Instructor'));
});

test('AssignmentManager - createAssignment and deleteAssignment lifecycle', () => {
  const created = assignmentManager.createAssignment({
    title: 'Assignment 3: Dynamic Programming',
    courseId: 'CS101',
    dueDate: '2026-12-30T23:59',
    description: 'Implement Knapsack 0/1 and Bellman-Ford algorithm.',
    rubric: 'Hidden Rubric: 50% Knapsack, 50% Bellman-Ford'
  });

  assert.ok(created.id);
  assert.strictEqual(created.title, 'Assignment 3: Dynamic Programming');

  // Verify retrieval
  const found = assignmentManager.getAssignmentById(created.id, true);
  assert.ok(found);
  assert.strictEqual(found.rubric, 'Hidden Rubric: 50% Knapsack, 50% Bellman-Ford');

  // Verify deletion
  const deleted = assignmentManager.deleteAssignment(created.id);
  assert.strictEqual(deleted, true);

  const notFound = assignmentManager.getAssignmentById(created.id);
  assert.strictEqual(notFound, null);
});

test('AssignmentManager - hides rubric file metadata from students and preserves for lecturers', () => {
  const created = assignmentManager.createAssignment({
    title: 'Assignment 4: Distributed Consensus',
    courseId: 'CS101',
    dueDate: '2026-12-31T23:59',
    description: '',
    fileName: 'consensus_spec.pdf',
    fileUrl: '/uploads/assignments/consensus_spec.pdf',
    rubric: 'Paxos and Raft consensus validation',
    rubricFileName: 'grading_rubric.pdf',
    rubricFileUrl: '/api/assignment/file/grading_rubric.pdf'
  });

  const forStudent = assignmentManager.getAssignmentById(created.id, false);
  assert.strictEqual(forStudent.rubric, undefined);
  assert.strictEqual(forStudent.rubricFileName, undefined);
  assert.strictEqual(forStudent.rubricFileUrl, undefined);
  assert.strictEqual(forStudent.fileName, 'consensus_spec.pdf');

  const forLecturer = assignmentManager.getAssignmentById(created.id, true);
  assert.strictEqual(forLecturer.rubric, 'Paxos and Raft consensus validation');
  assert.strictEqual(forLecturer.rubricFileName, 'grading_rubric.pdf');
  assert.strictEqual(forLecturer.rubricFileUrl, '/api/assignment/file/grading_rubric.pdf');

  assignmentManager.deleteAssignment(created.id);
});

test('AssignmentManager - deleteAssignment returns false for non-existent id', () => {
  const res = assignmentManager.deleteAssignment('non_existent_id_9999');
  assert.strictEqual(res, false);
});

