const test = require('node:test');
const assert = require('node:assert');
const {
  formatRelativeTime,
  prepareQuestionsForPrompt,
  generateLectureSummary
} = require('../server/videoSummarizer');

test('MLVideoSummarizer - formatRelativeTime converts offsets to MM:SS', () => {
  const sessionStart = 1700000000000;

  // Exact 0ms -> 00:00
  assert.strictEqual(formatRelativeTime(sessionStart, sessionStart), '00:00');

  // 195 seconds (3 minutes, 15 seconds) -> 03:15
  const timestamp3m15s = sessionStart + (195 * 1000);
  assert.strictEqual(formatRelativeTime(timestamp3m15s, sessionStart), '03:15');

  // 45 seconds -> 00:45
  const timestamp45s = sessionStart + (45 * 1000);
  assert.strictEqual(formatRelativeTime(timestamp45s, sessionStart), '00:45');

  // Timestamp before sessionStart clamped to 00:00
  const earlyTimestamp = sessionStart - 5000;
  assert.strictEqual(formatRelativeTime(earlyTimestamp, sessionStart), '00:00');
});

test('MLVideoSummarizer - prepareQuestionsForPrompt correctly formats and injects relativeTime', () => {
  const sessionStart = 1700000000000;
  const questions = [
    {
      id: 'q_1',
      text: 'Why do we need quicksort partitioning?',
      timestamp: sessionStart + 195000, // 03:15
      authorName: 'Alice',
      upvotes: 4,
      isAnswered: false
    },
    {
      id: 'q_2',
      text: 'Is worst case really O(N^2)?',
      createdAt: sessionStart + 272000, // 04:32
      isAnonymous: true,
      upvotes: 7,
      isAnswered: true
    }
  ];

  const processed = prepareQuestionsForPrompt(questions, sessionStart);
  assert.strictEqual(processed.length, 2);

  assert.strictEqual(processed[0].questionId, 'q_1');
  assert.strictEqual(processed[0].relativeTime, '03:15');
  assert.strictEqual(processed[0].authorName, 'Alice');
  assert.strictEqual(processed[0].upvotes, 4);
  assert.strictEqual(processed[0].isAnswered, false);

  assert.strictEqual(processed[1].questionId, 'q_2');
  assert.strictEqual(processed[1].relativeTime, '04:32');
  assert.strictEqual(processed[1].authorName, 'Anonymous');
  assert.strictEqual(processed[1].upvotes, 7);
  assert.strictEqual(processed[1].isAnswered, true);
});

test('MLVideoSummarizer - generateLectureSummary uploads, queries gemini-1.5-flash and cleans up file', async () => {
  const sessionStart = 1700000000000;
  const dummyQuestions = [
    { id: 'q_1', text: 'What is time complexity?', timestamp: sessionStart + 195000 }
  ];

  let uploadedFileName = null;
  let deletedFileName = null;
  let capturedModel = null;
  let capturedSystemInstruction = null;

  const mockClient = {
    files: {
      upload: async ({ file, mimeType }) => {
        uploadedFileName = 'files/mock_lecture_video_123';
        return {
          name: uploadedFileName,
          uri: 'https://generativelanguage.googleapis.com/v1beta/files/mock_lecture_video_123',
          state: 'ACTIVE',
          mimeType
        };
      },
      delete: async ({ name }) => {
        deletedFileName = name;
        return { success: true };
      }
    },
    models: {
      generateContent: async ({ model, contents, config }) => {
        capturedModel = model;
        capturedSystemInstruction = config.systemInstruction;

        return {
          text: JSON.stringify({
            tl_dr: "Prof. Alex covered Quicksort runtime analysis and memory efficiency.",
            smart_chapters: [
              { timestamp: "00:00", topic: "Introduction to Algorithms" },
              { timestamp: "02:45", topic: "Quicksort and Partitioning" }
            ],
            confusion_hotspots: [
              {
                time_range: "03:15 - 04:30",
                issue: "Students struggled with partitioning invariants, evidenced by video pause and Q&A questions."
              }
            ],
            action_items: [
              "Upload comparable code example",
              "Answer Alice's question about partitioning"
            ],
            extracted_glossary: [
              "Quicksort",
              "Partitioning",
              "Pivot"
            ]
          })
        };
      }
    }
  };

  const result = await generateLectureSummary(
    'dummy_lecture.mp4',
    'video/mp4',
    dummyQuestions,
    sessionStart,
    { client: mockClient }
  );

  assert.strictEqual(capturedModel, 'gemini-3.5-flash-lite');
  assert.ok(capturedSystemInstruction.includes('academic assistant'));
  assert.strictEqual(uploadedFileName, 'files/mock_lecture_video_123');
  assert.strictEqual(deletedFileName, 'files/mock_lecture_video_123'); // Verified cleanup

  // Test 5 new schema fields
  assert.strictEqual(result.tl_dr, 'Prof. Alex covered Quicksort runtime analysis and memory efficiency.');
  assert.strictEqual(result.smart_chapters.length, 2);
  assert.strictEqual(result.smart_chapters[0].topic, 'Introduction to Algorithms');
  assert.strictEqual(result.confusion_hotspots.length, 1);
  assert.strictEqual(result.confusion_hotspots[0].time_range, '03:15 - 04:30');
  assert.strictEqual(result.action_items.length, 2);
  assert.strictEqual(result.action_items[0], 'Upload comparable code example');
  assert.strictEqual(result.extracted_glossary.length, 3);
  assert.strictEqual(result.extracted_glossary[0], 'Quicksort');

  // Test backward-compatibility aliases
  assert.strictEqual(result.chapters.length, 2);
  assert.strictEqual(result.chapters[0].title, 'Introduction to Algorithms');
  assert.strictEqual(result.executiveSummary, 'Prof. Alex covered Quicksort runtime analysis and memory efficiency.');
  assert.strictEqual(result.unansweredQuestions.length, 1);
});

test('MLVideoSummarizer - throws descriptive error if GEMINI_API_KEY is missing and no client injected', async () => {
  const originalKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  try {
    await assert.rejects(
      async () => {
        await generateLectureSummary('dummy_file.mp4', 'video/mp4', [], Date.now());
      },
      /GEMINI_API_KEY/
    );
  } finally {
    if (originalKey !== undefined) {
      process.env.GEMINI_API_KEY = originalKey;
    }
  }
});

