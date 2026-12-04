const express = require('express');
const router = express.Router();
const bookController = require('../controllers/bookController');

// Define book routes
router.get('/trending', bookController.getTrendingBooks);
router.get('/recommendations', bookController.getRecommendations);
router.get('/search', bookController.searchBooks);
router.get('/verify-ia', bookController.verifyIaItem);
router.get('/resolve', bookController.resolveArchiveBook); // ?title=&author=&olid=&lang=eng
router.get('/category/:categoryName', bookController.getBooksByCategory);
router.get('/:id/read', bookController.getReadingUrls);
router.get('/text', bookController.getTextContent);

module.exports = router;
