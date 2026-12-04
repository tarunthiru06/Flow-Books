const fs = require('fs');
const os = require('os');
const path = require('path');

const IS_SERVERLESS = Boolean(
  process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.VERCEL
);
const progressFile = IS_SERVERLESS
  ? path.join(os.tmpdir(), 'folio-data', 'progress.json')
  : path.join(__dirname, '../../data/progress.json');

// Ensure data directory exists
const dataDir = path.dirname(progressFile);
try {
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  if (!fs.existsSync(progressFile)) {
    fs.writeFileSync(progressFile, JSON.stringify({}));
  }
} catch {}

/**
 * Read all progress data
 */
function readProgress() {
  try {
    const data = fs.readFileSync(progressFile, 'utf8');
    return JSON.parse(data);
  } catch (error) {
    console.error('Error reading progress:', error);
    return {};
  }
}

/**
 * Save progress data
 */
function writeProgress(data) {
  try {
    fs.writeFileSync(progressFile, JSON.stringify(data, null, 2));
  } catch (error) {
    console.error('Error writing progress:', error);
  }
}

/**
 * Get progress for a specific book
 * @param {string} bookId 
 * @returns {number} The saved progress (e.g., scroll percentage or position)
 */
function getProgress(bookId) {
  const data = readProgress();
  return data[bookId] || 0;
}

/**
 * Save progress for a specific book
 * @param {string} bookId 
 * @param {number} progress 
 */
function saveProgress(bookId, progress) {
  const data = readProgress();
  data[bookId] = progress;
  writeProgress(data);
}

module.exports = {
  getProgress,
  saveProgress
};
