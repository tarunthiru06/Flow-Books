const express = require('express');
const router = express.Router();
const bookController = require('../controllers/bookController');

router.post('/', bookController.saveProgress);
router.get('/:bookId', bookController.getProgress);

module.exports = router;
