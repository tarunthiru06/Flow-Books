const fs = require('fs');
const path = require('path');

const progressFile = path.join(__dirname, '../../data/progress.json');

// Ensure data directory exists
const dataDir = path.dirname(progressFile);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// Ensure progress file exists
if (!fs.existsSync(progressFile)) {
  fs.writeFileSync(progressFile, JSON.stringify({}));
}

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
