/**
 * LLMReviewEngine - Pre-Submission Assignment Reviewer
 * Evaluates student draft submissions (PDF or ZIP repository archives) against assignment requirements
 * and hidden instructor rubrics using the Google Gemini Multimodal API (@google/genai).
 * Operates strictly as a Socratic tutor: calculates a readiness score (1-10), identifies missing requirements,
 * flags common pitfalls, and provides guiding questions without solving code or giving direct answers.
 */

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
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

// Default API version for Gemini Multimodal
process.env.GOOGLE_GENAI_API_VERSION = process.env.GOOGLE_GENAI_API_VERSION || 'v1beta';

// Strict Blacklist Directory Names & Patterns
const BLACKLIST_DIRS = [
  'node_modules',
  'venv',
  '.venv',
  'env',
  '.env',
  '.git',
  '.idea',
  '.vscode',
  '__pycache__',
  'dist',
  'build',
  'target',
  'bin',
  'obj'
];

// Strict Blacklist File Extensions (Binaries, Media, Archives)
const BLACKLIST_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.bmp', '.ico', '.webp', '.svg',
  '.mp3', '.wav', '.ogg', '.m4a', '.flac',
  '.mp4', '.avi', '.mov', '.mkv', '.webm',
  '.zip', '.tar', '.gz', '.7z', '.rar', '.bz2',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.exe', '.dll', '.so', '.dylib', '.class', '.pyc', '.pyo', '.o', '.a',
  '.bin', '.dat', '.db', '.sqlite',
  '.woff', '.woff2', '.ttf', '.eot', '.otf'
]);

// Strict Whitelist Text/Code File Extensions
const WHITELIST_EXTENSIONS = new Set([
  '.java', '.py', '.js', '.jsx', '.ts', '.tsx',
  '.c', '.cpp', '.cc', '.cxx', '.h', '.hpp',
  '.cs', '.html', '.css', '.scss', '.less',
  '.md', '.markdown', '.txt', '.json', '.sql',
  '.xml', '.yaml', '.yml', '.sh', '.bash',
  '.kt', '.kts', '.rs', '.go', '.rb', '.php',
  '.r', '.m', '.swift'
]);

// Limits to prevent memory explosion or payload overload
const MAX_FILE_SIZE_BYTES = 100 * 1024; // 100 KB per text file
const MAX_TOTAL_EXTRACTED_CHARS = 400 * 1024; // ~400 KB total text payload

/**
 * Normalizes entry file path and checks against directory blacklist.
 *
 * @param {string} entryPath - Relative path inside ZIP archive
 * @returns {boolean} True if path is blacklisted
 */
function isBlacklistedPath(entryPath) {
  if (!entryPath) return true;
  const normalized = entryPath.replace(/\\/g, '/');
  const segments = normalized.split('/');

  for (const segment of segments) {
    if (!segment) continue;
    const lower = segment.toLowerCase();
    if (BLACKLIST_DIRS.includes(lower)) return true;
    // Hidden directories or dotfiles (e.g., .git, .env)
    if (segment.startsWith('.') && segment !== '.' && segment !== '..') return true;
  }
  return false;
}

/**
 * Validates whether an entry qualifies under the text/code whitelist.
 *
 * @param {string} entryName - Base or relative file name
 * @returns {boolean}
 */
function isWhitelistedTextFile(entryName) {
  if (!entryName) return false;
  const ext = path.extname(entryName).toLowerCase();
  if (BLACKLIST_EXTENSIONS.has(ext)) return false;
  return WHITELIST_EXTENSIONS.has(ext);
}

/**
 * Extracts, filters, and concatenates text-based code files from an in-memory ZIP buffer or file path.
 * Applies strict blacklist filtering and whitelist validation.
 *
 * @param {Buffer|string} zipInput - In-memory ZIP buffer or absolute file path
 * @returns {string} Combined concatenated text string of valid repository files
 */
function processZipSubmission(zipInput) {
  if (!zipInput) {
    throw new Error('A valid ZIP buffer or file path is required for extraction');
  }

  const zip = new AdmZip(zipInput);
  const zipEntries = zip.getEntries();
  const validFiles = [];
  let totalChars = 0;

  for (const entry of zipEntries) {
    if (entry.isDirectory) continue;

    const entryPath = entry.entryName;
    if (isBlacklistedPath(entryPath)) continue;
    if (!isWhitelistedTextFile(entryPath)) continue;

    // Reject individual files exceeding size limit
    if (entry.header.size > MAX_FILE_SIZE_BYTES) {
      validFiles.push({
        path: entryPath,
        content: `[File content skipped: size (${Math.round(entry.header.size / 1024)} KB) exceeds 100 KB limit]`
      });
      continue;
    }

    try {
      const content = entry.getData().toString('utf8');
      if (totalChars + content.length > MAX_TOTAL_EXTRACTED_CHARS) {
        validFiles.push({
          path: entryPath,
          content: `[File content truncated: total archive extraction limit reached]`
        });
        break;
      }

      validFiles.push({
        path: entryPath,
        content
      });
      totalChars += content.length;
    } catch (readErr) {
      // Skip corrupt or unreadable entries
      continue;
    }
  }

  if (validFiles.length === 0) {
    return 'No valid text or source code files found in the submitted archive.';
  }

  return validFiles
    .map(f => `--- File: ${f.path} ---\n${f.content}`)
    .join('\n\n');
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
    throw new Error('GEMINI_API_KEY or GOOGLE_API_KEY environment variable is required for LLMReviewEngine');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: { apiVersion: 'v1beta' }
  });
}

/**
 * Discovers active models on the authenticated API key supporting generateContent.
 *
 * @param {Object} ai - GenAI client instance
 * @param {string} [preferredModel] - Preferred model name
 * @returns {Promise<string>} Available model name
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
        if (preferredModel && available.includes(preferredModel)) {
          return preferredModel;
        }
        const m35 = available.find(id => id === 'gemini-3.5-flash-lite' || id === 'gemini-3.5-flash');
        if (m35) return m35;

        const mLatest = available.find(id => id === 'gemini-flash-latest' || id === 'gemini-flash-lite-latest');
        if (mLatest) return mLatest;

        const flashModels = available.filter(id => id.includes('flash'));
        if (flashModels.length > 0) return flashModels[0];
        return available[0];
      }
    }
  } catch (err) {
    // Fallback if list API is not permitted
  }
  return preferredModel || 'gemini-3.5-flash-lite';
}

/**
 * Cleans markdown code blocks (```json ... ```) from Gemini string responses.
 *
 * @param {string} raw - Raw LLM text output
 * @returns {string} Sanitized JSON text
 */
function extractJsonString(raw) {
  if (!raw || typeof raw !== 'string') return '{}';
  return raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

/**
 * Evaluates an assignment draft submission against assignment instructions and hidden lecturer rubrics.
 * Enforces Socratic pedagogical guidance without providing final code or direct answers.
 *
 * @param {string|Buffer} fileData - File path (for PDF) or Buffer/path (for ZIP)
 * @param {string} fileType - Submission format: 'pdf' or 'zip'
 * @param {string} assignmentText - Visible assignment requirements
 * @param {string} [hiddenRubric] - Optional instructor grading rubric (never disclosed directly to student)
 * @param {Object} [options] - Optional configurations (client, apiKey, model)
 * @returns {Promise<Object>} Output adhering to schema: { readiness_score, missing_requirements, common_pitfalls_found, socratic_hints }
 */
async function evaluateSubmission(fileData, fileType, assignmentText, hiddenRubric = '', options = {}) {
  const normalizedType = String(fileType || '').toLowerCase().replace(/^\./, '');
  if (!fileData) {
    throw new Error('A submission file (PDF or ZIP) is required for evaluation');
  }

  if (normalizedType !== 'pdf' && normalizedType !== 'zip') {
    throw new Error(`Unsupported file type '${fileType}'. Supported formats are: 'pdf' and 'zip'.`);
  }

  const ai = options.client || getGenAIClient(options.apiKey);
  const targetModel = await resolveAvailableModel(ai, options.model || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite');

  let uploadedPdf = null;
  let submissionContentPart = null;

  try {
    if (normalizedType === 'pdf') {
      // PDF handling via Google Gemini File API
      const pdfPath = typeof fileData === 'string' ? fileData : null;
      if (!pdfPath || !fs.existsSync(pdfPath)) {
        throw new Error('A valid local file path is required to upload PDF submissions');
      }

      uploadedPdf = await ai.files.upload({
        file: pdfPath,
        config: {
          mimeType: 'application/pdf',
          displayName: 'assignment_draft_submission'
        }
      });

      submissionContentPart = {
        fileData: {
          fileUri: uploadedPdf.uri,
          mimeType: uploadedPdf.mimeType || 'application/pdf'
        }
      };
    } else {
      // ZIP extraction with strict blacklist & whitelist
      const extractedCodeText = processZipSubmission(fileData);
      submissionContentPart = {
        text: `=== STUDENT CODE REPOSITORY SUBMISSION (EXTRACTED FILES) ===\n\n${extractedCodeText}`
      };
    }

    const systemInstruction = `You are an academic Socratic tutor. Evaluate the submission against the rubric (or assignment text if the rubric is empty). DO NOT provide final code or exact solutions. Calculate a readiness_score from 1 to 10. Point out missing requirements and provide Socratic hints. Output strict JSON matching the schema.`;

    const promptText = `
=== ASSIGNMENT REQUIREMENTS ===
${assignmentText || 'General university course assignment. Evaluate completeness, logic, and structure.'}

=== LECTURER'S HIDDEN RUBRIC ===
${hiddenRubric || 'Grade on functional correctness, modularity, edge-case handling, and documentation completeness.'}

=== INSTRUCTIONS FOR THE SOCRATIC EVALUATION ===
1. readiness_score: An integer from 1 to 10 representing how close this draft is to completion and submission-readiness (10 = fully ready, 1 = barely started).
2. missing_requirements: Array of strings listing specific mandatory items or deliverables missing from the submission (e.g. 'No README found', 'Missing unit test suite', 'Missing complexity analysis').
3. common_pitfalls_found: Array of strings describing logical flaws, unhandled edge cases, or bad patterns found in the student's work.
4. socratic_hints: Array of guiding Socratic questions that prompt the student to discover their errors or improve their implementation on their own. NEVER reveal the code solution or write answers for them.

Output ONLY a valid JSON object matching this exact schema:
{
  "readiness_score": 7,
  "missing_requirements": ["string"],
  "common_pitfalls_found": ["string"],
  "socratic_hints": ["string"]
}
`.trim();

    const parts = [
      submissionContentPart,
      { text: promptText }
    ];

    const response = await ai.models.generateContent({
      model: targetModel,
      contents: parts,
      config: {
        systemInstruction,
        temperature: 0.2,
        responseMimeType: 'application/json'
      }
    });

    const candidateText = response && response.text ? response.text : '';
    const cleanJson = extractJsonString(candidateText);

    let parsed = {};
    try {
      parsed = JSON.parse(cleanJson);
    } catch (parseErr) {
      console.warn('[LLMReviewEngine] JSON parse fallback. Raw response:', candidateText);
      parsed = {
        readiness_score: 5,
        missing_requirements: ['Could not parse structured requirements from model output'],
        common_pitfalls_found: ['Automated review returned non-standard format'],
        socratic_hints: ['Review your assignment instructions and check all file deliverables carefully.']
      };
    }

    // Sanitize and guarantee schema compliance
    const readinessScore = Math.max(1, Math.min(10, Math.round(Number(parsed.readiness_score) || 5)));
    const missingRequirements = Array.isArray(parsed.missing_requirements) ? parsed.missing_requirements.map(String) : [];
    const commonPitfalls = Array.isArray(parsed.common_pitfalls_found) ? parsed.common_pitfalls_found.map(String) : [];
    const socraticHints = Array.isArray(parsed.socratic_hints) ? parsed.socratic_hints.map(String) : [];

    return {
      readiness_score: readinessScore,
      missing_requirements: missingRequirements,
      common_pitfalls_found: commonPitfalls,
      socratic_hints: socraticHints
    };

  } finally {
    // Delete temporary uploaded file from Google Gemini File API storage
    if (uploadedPdf && uploadedPdf.name) {
      try {
        await ai.files.delete({ name: uploadedPdf.name });
      } catch (delErr) {
        console.warn('[LLMReviewEngine] Note: Could not delete remote uploaded file:', delErr.message);
      }
    }
  }
}

module.exports = {
  evaluateSubmission,
  processZipSubmission,
  isBlacklistedPath,
  isWhitelistedTextFile,
  extractJsonString,
  getGenAIClient,
  resolveAvailableModel,
  BLACKLIST_DIRS,
  BLACKLIST_EXTENSIONS,
  WHITELIST_EXTENSIONS
};
