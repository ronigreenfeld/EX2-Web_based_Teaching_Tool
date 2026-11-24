const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const os = require('os');
const AdmZip = require('adm-zip');

const {
  evaluateSubmission,
  processZipSubmission,
  isBlacklistedPath,
  isWhitelistedTextFile,
  extractJsonString,
  BLACKLIST_DIRS,
  BLACKLIST_EXTENSIONS,
  WHITELIST_EXTENSIONS
} = require('../server/assignmentReviewer');

test('LLMReviewEngine - isBlacklistedPath filters sensitive and build directories', () => {
  // Blacklisted directories
  assert.strictEqual(isBlacklistedPath('node_modules/express/index.js'), true);
  assert.strictEqual(isBlacklistedPath('venv/bin/activate'), true);
  assert.strictEqual(isBlacklistedPath('.venv/lib/python.py'), true);
  assert.strictEqual(isBlacklistedPath('project/.git/HEAD'), true);
  assert.strictEqual(isBlacklistedPath('.vscode/settings.json'), true);
  assert.strictEqual(isBlacklistedPath('src/__pycache__/app.cpython-310.pyc'), true);
  assert.strictEqual(isBlacklistedPath('dist/bundle.js'), true);
  assert.strictEqual(isBlacklistedPath('build/output.js'), true);
  assert.strictEqual(isBlacklistedPath('target/classes/Main.class'), true);

  // Valid paths
  assert.strictEqual(isBlacklistedPath('src/Main.java'), false);
  assert.strictEqual(isBlacklistedPath('algorithms/quicksort.py'), false);
  assert.strictEqual(isBlacklistedPath('README.md'), false);
  assert.strictEqual(isBlacklistedPath('tests/test_sorting.py'), false);
});

test('LLMReviewEngine - isWhitelistedTextFile accepts code/text and rejects binaries', () => {
  // Allowed source and documentation formats
  assert.strictEqual(isWhitelistedTextFile('Main.java'), true);
  assert.strictEqual(isWhitelistedTextFile('solution.py'), true);
  assert.strictEqual(isWhitelistedTextFile('index.js'), true);
  assert.strictEqual(isWhitelistedTextFile('app.ts'), true);
  assert.strictEqual(isWhitelistedTextFile('Heap.cpp'), true);
  assert.strictEqual(isWhitelistedTextFile('README.md'), true);
  assert.strictEqual(isWhitelistedTextFile('config.json'), true);
  assert.strictEqual(isWhitelistedTextFile('queries.sql'), true);

  // Rejected binary and archive formats
  assert.strictEqual(isWhitelistedTextFile('Main.class'), false);
  assert.strictEqual(isWhitelistedTextFile('compiled.pyc'), false);
  assert.strictEqual(isWhitelistedTextFile('diagram.png'), false);
  assert.strictEqual(isWhitelistedTextFile('video.mp4'), false);
  assert.strictEqual(isWhitelistedTextFile('archive.zip'), false);
  assert.strictEqual(isWhitelistedTextFile('document.pdf'), false);
  assert.strictEqual(isWhitelistedTextFile('program.exe'), false);
});

test('LLMReviewEngine - extractJsonString strips markdown fences', () => {
  const markdownJson = '```json\n{"readiness_score": 8, "socratic_hints": []}\n```';
  assert.strictEqual(extractJsonString(markdownJson), '{"readiness_score": 8, "socratic_hints": []}');

  const plainJson = '{"readiness_score": 5}';
  assert.strictEqual(extractJsonString(plainJson), '{"readiness_score": 5}');

  assert.strictEqual(extractJsonString(''), '{}');
  assert.strictEqual(extractJsonString(null), '{}');
});

test('LLMReviewEngine - processZipSubmission extracts text files and skips blacklisted files', () => {
  const zip = new AdmZip();

  // Valid files
  zip.addFile('src/QuickSort.java', Buffer.from('public class QuickSort { public void sort() {} }', 'utf8'));
  zip.addFile('algorithms/heap.py', Buffer.from('def insert_heap(val): pass', 'utf8'));
  zip.addFile('README.md', Buffer.from('# Assignment 1\nComplexity analysis here.', 'utf8'));

  // Blacklisted directory files
  zip.addFile('node_modules/dummy/index.js', Buffer.from('module.exports = {};', 'utf8'));
  zip.addFile('.git/config', Buffer.from('[core]\nrepositoryformatversion = 0', 'utf8'));
  zip.addFile('venv/pyvenv.cfg', Buffer.from('home = /usr/bin', 'utf8'));

  // Blacklisted extension files
  zip.addFile('src/QuickSort.class', Buffer.from([0xCA, 0xFE, 0xBA, 0xBE]));
  zip.addFile('assets/architecture.png', Buffer.from([0x89, 0x50, 0x4E, 0x47]));

  const zipBuffer = zip.toBuffer();
  const extractedText = processZipSubmission(zipBuffer);

  // Verify valid files are included
  assert.ok(extractedText.includes('--- File: src/QuickSort.java ---'));
  assert.ok(extractedText.includes('public class QuickSort'));
  assert.ok(extractedText.includes('--- File: algorithms/heap.py ---'));
  assert.ok(extractedText.includes('def insert_heap'));
  assert.ok(extractedText.includes('--- File: README.md ---'));

  // Verify blacklisted files are excluded
  assert.ok(!extractedText.includes('node_modules'));
  assert.ok(!extractedText.includes('.git/config'));
  assert.ok(!extractedText.includes('venv/pyvenv.cfg'));
  assert.ok(!extractedText.includes('QuickSort.class'));
  assert.ok(!extractedText.includes('architecture.png'));
});

test('LLMReviewEngine - evaluateSubmission processes ZIP draft and returns Socratic schema', async () => {
  const zip = new AdmZip();
  zip.addFile('solution.py', Buffer.from('def quicksort(arr): return sorted(arr)', 'utf8'));
  const zipBuffer = zip.toBuffer();

  let capturedModel = null;
  let capturedSystemInstruction = null;
  let capturedContents = null;

  const mockClient = {
    models: {
      generateContent: async ({ model, contents, config }) => {
        capturedModel = model;
        capturedSystemInstruction = config.systemInstruction;
        capturedContents = contents;

        return {
          text: JSON.stringify({
            readiness_score: 6,
            missing_requirements: [
              'Missing Min-Heap priority queue implementation',
              'Missing comprehensive unit test suite'
            ],
            common_pitfalls_found: [
              'Using built-in sorted() instead of manual quicksort partitioning'
            ],
            socratic_hints: [
              'How does 3-way partitioning prevent quadratic time when duplicates exist?',
              'What invariants must a binary tree satisfy to function as a min-heap?'
            ]
          })
        };
      }
    }
  };

  const assignmentText = 'Implement QuickSort and Min-Heap Priority Queue.';
  const hiddenRubric = 'Deduct points if built-in sorting libraries are called.';

  const result = await evaluateSubmission(zipBuffer, 'zip', assignmentText, hiddenRubric, {
    client: mockClient,
    model: 'gemini-3.5-flash-lite'
  });

  assert.strictEqual(result.readiness_score, 6);
  assert.strictEqual(result.missing_requirements.length, 2);
  assert.strictEqual(result.common_pitfalls_found.length, 1);
  assert.strictEqual(result.socratic_hints.length, 2);

  // Validate Socratic tutor system instruction
  assert.ok(capturedSystemInstruction.includes('You are an academic Socratic tutor'));
  assert.ok(capturedSystemInstruction.includes('DO NOT provide final code or exact solutions'));
  assert.ok(capturedSystemInstruction.includes('Calculate a readiness_score from 1 to 10'));

  // Validate extracted text was supplied in prompt contents
  assert.ok(capturedContents[0].text.includes('=== STUDENT CODE REPOSITORY SUBMISSION (EXTRACTED FILES) ==='));
  assert.ok(capturedContents[0].text.includes('def quicksort(arr)'));
});

test('LLMReviewEngine - evaluateSubmission uploads PDF via Gemini File API and deletes on completion', async () => {
  const tempPdfPath = path.join(os.tmpdir(), `test_draft_${Date.now()}.pdf`);
  fs.writeFileSync(tempPdfPath, '%PDF-1.4 Mock PDF Content For Socratic Review');

  let uploadedFileName = null;
  let deletedFileName = null;
  let uploadedMimeType = null;

  const mockClient = {
    files: {
      upload: async ({ file, config }) => {
        uploadedFileName = 'files/mock_pdf_doc_123';
        uploadedMimeType = config.mimeType;
        return {
          name: uploadedFileName,
          uri: 'https://generativelanguage.googleapis.com/v1beta/files/mock_pdf_doc_123',
          mimeType: config.mimeType
        };
      },
      delete: async ({ name }) => {
        deletedFileName = name;
        return { success: true };
      }
    },
    models: {
      generateContent: async () => ({
        text: JSON.stringify({
          readiness_score: 9,
          missing_requirements: [],
          common_pitfalls_found: ['Edge case with empty array not tested'],
          socratic_hints: ['What should decreaseKey do if the new key is greater than current?']
        })
      })
    }
  };

  try {
    const result = await evaluateSubmission(tempPdfPath, 'pdf', 'Assignment details', 'Rubric details', {
      client: mockClient,
      model: 'gemini-3.5-flash-lite'
    });

    assert.strictEqual(result.readiness_score, 9);
    assert.strictEqual(result.missing_requirements.length, 0);
    assert.strictEqual(result.common_pitfalls_found.length, 1);
    assert.strictEqual(result.socratic_hints.length, 1);

    // Verify PDF was uploaded with application/pdf and deleted in cleanup
    assert.strictEqual(uploadedMimeType, 'application/pdf');
    assert.strictEqual(deletedFileName, 'files/mock_pdf_doc_123');
  } finally {
    if (fs.existsSync(tempPdfPath)) {
      try { fs.unlinkSync(tempPdfPath); } catch (e) {}
    }
  }
});

test('LLMReviewEngine - evaluateSubmission clamps readiness_score between 1 and 10', async () => {
  const zip = new AdmZip();
  zip.addFile('main.py', Buffer.from('# code', 'utf8'));

  const mockClientOver = {
    models: {
      generateContent: async () => ({
        text: JSON.stringify({
          readiness_score: 15, // Out of bounds high
          missing_requirements: [],
          common_pitfalls_found: [],
          socratic_hints: []
        })
      })
    }
  };

  const resOver = await evaluateSubmission(zip.toBuffer(), 'zip', 'Asg', 'Rubric', {
    client: mockClientOver
  });
  assert.strictEqual(resOver.readiness_score, 10);

  const mockClientUnder = {
    models: {
      generateContent: async () => ({
        text: JSON.stringify({
          readiness_score: -3, // Out of bounds low
          missing_requirements: [],
          common_pitfalls_found: [],
          socratic_hints: []
        })
      })
    }
  };

  const resUnder = await evaluateSubmission(zip.toBuffer(), 'zip', 'Asg', 'Rubric', {
    client: mockClientUnder
  });
  assert.strictEqual(resUnder.readiness_score, 1);
});

test('LLMReviewEngine - evaluateSubmission rejects unsupported file formats', async () => {
  await assert.rejects(
    async () => {
      await evaluateSubmission('file.exe', 'exe', 'Asg', 'Rubric');
    },
    /Unsupported file type 'exe'/
  );

  await assert.rejects(
    async () => {
      await evaluateSubmission(null, 'pdf', 'Asg', 'Rubric');
    },
    /A submission file \(PDF or ZIP\) is required/
  );
});

