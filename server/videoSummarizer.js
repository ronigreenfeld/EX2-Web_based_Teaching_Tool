/**
 * MLVideoSummarizer
 * Post-session multimodal video and audio lecture summarizer using Google Gemini API (@google/genai).
 * Synchronizes student questions to relative video timestamps and extracts structured chapters,
 * executive summaries, and pedagogical insights on unanswered questions.
 */

const fs = require('fs');
const path = require('path');
const { GoogleGenAI } = require('@google/genai');

// Auto-load local .env file in Node 20+ environments if present
try {
  const envPath = path.resolve(__dirname, '../.env');
  if (typeof process.loadEnvFile === 'function' && fs.existsSync(envPath)) {
    process.loadEnvFile(envPath);
  }
} catch (e) {
  // Silent fallback in production cloud environments
}

// Ensure default API version for Gemini Multimodal is v1beta
process.env.GOOGLE_GENAI_API_VERSION = process.env.GOOGLE_GENAI_API_VERSION || 'v1beta';

/**
 * Calculates a relative video timestamp string (MM:SS) from absolute timestamps.
 * Clamps negative offsets to 00:00.
 *
 * @param {number|string} timestamp - Question creation UNIX timestamp (ms)
 * @param {number|string} sessionStartTime - Session start UNIX timestamp (ms)
 * @returns {string} Formatted relative timestamp "MM:SS"
 */
function formatRelativeTime(timestamp, sessionStartTime) {
  const qTime = typeof timestamp === 'number' ? timestamp : Number(timestamp) || 0;
  const sTime = typeof sessionStartTime === 'number' ? sessionStartTime : Number(sessionStartTime) || 0;
  const diffMs = Math.max(0, qTime - sTime);

  const totalSeconds = Math.floor(diffMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

/**
 * Prepares and formats question objects with injected relative timestamps.
 *
 * @param {Array<Object>} questionsArray - Raw question items from QAManager
 * @param {number} sessionStartTime - Session start UNIX timestamp (ms)
 * @returns {Array<Object>} Processed question list with relativeTime field
 */
function prepareQuestionsForPrompt(questionsArray, sessionStartTime) {
  if (!Array.isArray(questionsArray)) return [];

  return questionsArray.map(q => {
    const qTimestamp = q.timestamp || q.createdAt || sessionStartTime;
    return {
      questionId: String(q.id || q.questionId || 'unknown'),
      text: String(q.text || '').trim(),
      relativeTime: formatRelativeTime(qTimestamp, sessionStartTime),
      authorName: q.authorName || (q.isAnonymous ? 'Anonymous' : 'Student'),
      upvotes: typeof q.upvotes === 'number' ? q.upvotes : 0,
      isAnswered: Boolean(q.isAnswered)
    };
  });
}

/**
 * Creates and initializes an authenticated GoogleGenAI client instance.
 *
 * @param {string|null} customApiKey - Optional override API key
 * @returns {GoogleGenAI}
 */
function getGenAIClient(customApiKey = null) {
  const apiKey = customApiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY or GOOGLE_API_KEY environment variable is required for MLVideoSummarizer');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { apiVersion: 'v1beta' }
  });
}

/**
 * Automatically discovers active models available to the authenticated API key.
 *
 * @param {Object} ai - GenAI client instance
 * @param {string} [preferredModel] - Desired model name
 * @returns {Promise<string>} An available model name supported by Google
 */
async function resolveAvailableModel(ai, preferredModel) {
  try {
    if (ai.models && typeof ai.models.list === 'function') {
      const pager = await ai.models.list();
      const available = [];
      const items = (pager && Array.isArray(pager.page)) ? pager.page : [];
      for (const m of items) {
        const methods = m.supportedGenerationMethods || [];
        if (methods.length === 0 || methods.includes('generateContent')) {
          const id = (m.name || '').replace(/^models\//, '');
          if (id) available.push(id);
        }
      }

      if (available.length > 0) {
        console.log('[MLVideoSummarizer] Live models supporting generateContent:', available.join(', '));
        if (preferredModel && available.includes(preferredModel)) {
          return preferredModel;
        }

        const m35 = available.find(id => id === 'gemini-3.5-flash-lite' || id === 'gemini-3.5-flash');
        if (m35) return m35;

        const mLatest = available.find(id => id === 'gemini-flash-latest' || id === 'gemini-flash-lite-latest');
        if (mLatest) return mLatest;

        const flashModels = available.filter(id => id.includes('flash'));
        if (flashModels.length > 0) {
          const match = flashModels.find(id => id.includes('3.5') || id.includes('2.5') || id.includes('2.0') || id.includes('1.5'));
          return match || flashModels[0];
        }
        return available[0];
      }
    }
  } catch (listErr) {
    console.warn('[MLVideoSummarizer] Note: Model discovery list check returned:', listErr.message);
  }

  return preferredModel || 'gemini-3.5-flash-lite';
}

/**
 * Generates an academic lecture summary cross-referencing media content with session Q&A.
 *
 * @param {string} filePath - Absolute path to local MP4/MP3 recording file
 * @param {string} mimeType - MIME type of the media file (e.g. 'video/mp4', 'audio/mp3')
 * @param {Array<Object>} questionsArray - List of questions posted during session
 * @param {number} sessionStartTime - Session start UNIX timestamp (ms)
 * @param {Object} [options] - Optional settings (e.g. customApiKey, model)
 * @returns {Promise<Object>} Output adhering to { chapters, executiveSummary, unansweredQuestions }
 */
async function generateLectureSummary(filePath, mimeType, questionsArray, sessionStartTime, options = {}) {
  if (!filePath) {
    throw new Error('A valid media filePath is required for video summarization');
  }

  const ai = options.client || getGenAIClient(options.apiKey);
  const targetModel = options.model || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const effectiveStartTime = Number(sessionStartTime) || Date.now();

  // Step A: Process questionsArray to inject relativeTime (MM:SS)
  const processedQuestions = prepareQuestionsForPrompt(questionsArray, effectiveStartTime);

  let uploadedFile = null;

  try {
    // Step B: Upload the media file using the Gemini File API
    const resolvedMime = mimeType || 'video/mp4';
    const uploadConfig = {
      file: filePath,
      mimeType: resolvedMime,
      config: {
        mimeType: resolvedMime,
        displayName: 'lecture_recording'
      }
    };

    if (ai.files && typeof ai.files.upload === 'function') {
      uploadedFile = await ai.files.upload(uploadConfig);
    } else if (ai.files && ai.files.apiClient && typeof ai.files.apiClient.uploadFile === 'function') {
      uploadedFile = await ai.files.apiClient.uploadFile(filePath, { mimeType: resolvedMime });
    } else if (typeof ai.files.uploadFile === 'function') {
      uploadedFile = await ai.files.uploadFile(filePath, { mimeType: resolvedMime });
    } else {
      throw new Error('Gemini File API upload method is not available on client');
    }

    // For video/audio uploads, poll until processing completes if in PROCESSING state
    let activeFile = uploadedFile;
    let pollAttempts = 0;
    while (activeFile && activeFile.state === 'PROCESSING' && pollAttempts < 30) {
      await new Promise(resolve => setTimeout(resolve, 2000));
      if (typeof ai.files.get === 'function') {
        activeFile = await ai.files.get({ name: uploadedFile.name });
      } else {
        break;
      }
      pollAttempts++;
    }

    if (activeFile && activeFile.state === 'FAILED') {
      throw new Error(`Gemini File API processing failed for file: ${uploadedFile.name}`);
    }

    // Step C: Call Gemini model with the uploaded file and strict System Prompt
    const systemInstruction = "You are an expert academic assistant. Analyze the lecture recording AND the provided JSON of student questions. Output STRICT JSON conforming to the requested schema. Cross-reference student questions with the video timeline using their relative timestamps.";

    const promptText = `Student Questions Log (with relative video timestamps):\n${JSON.stringify(processedQuestions, null, 2)}\n\nAnalyze the lecture recording alongside the questions log. Output strict JSON with the following exact structure:
{
  "tl_dr": "A 2-3 sentence summary intended for a student announcement email.",
  "smart_chapters": [
    { "timestamp": "MM:SS", "topic": "Topic Name" }
  ],
  "confusion_hotspots": [
    {
      "time_range": "MM:SS - MM:SS",
      "issue": "Description of concept students struggled with, evidenced by video context and Q&A questions."
    }
  ],
  "action_items": [
    "Concrete follow-up action for the lecturer or teaching staff",
    "Specific question or topic requiring follow-up"
  ],
  "extracted_glossary": [
    "KeyTerm1",
    "KeyTerm2"
  ]
}`;

    const filePart = {
      fileData: {
        fileUri: activeFile.uri,
        mimeType: activeFile.mimeType || resolvedMime
      }
    };

    let chosenModel = targetModel;
    if (ai.models && typeof ai.models.list === 'function') {
      chosenModel = await resolveAvailableModel(ai, targetModel);
    }

    const candidateModels = [
      chosenModel,
      targetModel,
      'gemini-3.5-flash-lite',
      'gemini-3.5-flash',
      'gemini-flash-latest',
      'gemini-flash-lite-latest',
      'gemini-2.5-flash',
      'gemini-2.5-flash-lite',
      'gemini-3.6-flash',
      'gemini-3.7-flash',
      'gemini-3.8-flash'
    ].filter(Boolean).filter((m, i, arr) => arr.indexOf(m) === i);

    let response = null;
    let lastError = null;

    for (const modelToTry of candidateModels) {
      try {
        response = await ai.models.generateContent({
          model: modelToTry,
          contents: [
            filePart,
            promptText
          ],
          config: {
            systemInstruction,
            responseMimeType: 'application/json'
          }
        });
        if (response) break;
      } catch (genErr) {
        lastError = genErr;
        const msg = String(genErr.message || '');
        if (msg.includes('not found') || msg.includes('404') || msg.includes('NOT_FOUND')) {
          console.warn(`[MLVideoSummarizer] Model ${modelToTry} not found, falling back to next candidate...`);
          continue;
        }
        throw genErr;
      }
    }

    if (!response && lastError) {
      throw lastError;
    }

    const responseText = response && response.text ? response.text : '{}';
    let parsedResult;

    try {
      parsedResult = JSON.parse(responseText);
    } catch (parseErr) {
      // Clean possible markdown code fence wrappers
      const cleanJson = responseText.replace(/```(?:json)?/g, '').replace(/```/g, '').trim();
      parsedResult = JSON.parse(cleanJson);
    }

    const rawChapters = Array.isArray(parsedResult.smart_chapters)
      ? parsedResult.smart_chapters
      : (Array.isArray(parsedResult.chapters) ? parsedResult.chapters.map(c => ({ timestamp: c.timestamp, topic: c.topic || c.title })) : []);

    const rawHotspots = Array.isArray(parsedResult.confusion_hotspots)
      ? parsedResult.confusion_hotspots
      : (Array.isArray(parsedResult.unansweredQuestions) ? parsedResult.unansweredQuestions.map(u => ({ time_range: 'During lecture', issue: u.insight || u.issue || 'Student question discussed' })) : []);

    const rawActions = Array.isArray(parsedResult.action_items)
      ? parsedResult.action_items
      : [];

    const rawGlossary = Array.isArray(parsedResult.extracted_glossary)
      ? parsedResult.extracted_glossary
      : [];

    const tlDrSummary = String(parsedResult.tl_dr || parsedResult.executiveSummary || '');

    return {
      tl_dr: tlDrSummary,
      smart_chapters: rawChapters,
      confusion_hotspots: rawHotspots,
      action_items: rawActions,
      extracted_glossary: rawGlossary,
      // Backward compatibility aliases:
      chapters: rawChapters.map(c => ({ timestamp: c.timestamp, title: c.topic })),
      executiveSummary: tlDrSummary,
      unansweredQuestions: rawHotspots.map((h, i) => ({ questionId: `ref_${i + 1}`, insight: `${h.time_range}: ${h.issue}` }))
    };
  } finally {
    // Step D: Clean up/delete the file from the Gemini File API after generation
    if (uploadedFile && uploadedFile.name) {
      try {
        if (typeof ai.files.delete === 'function') {
          await ai.files.delete({ name: uploadedFile.name });
        } else if (typeof ai.files.deleteFile === 'function') {
          await ai.files.deleteFile(uploadedFile.name);
        }
      } catch (cleanupErr) {
        console.warn(`[MLVideoSummarizer] Warning: Failed to delete remote Gemini file ${uploadedFile.name}:`, cleanupErr.message);
      }
    }
  }
}

module.exports = {
  formatRelativeTime,
  prepareQuestionsForPrompt,
  getGenAIClient,
  generateLectureSummary
};

