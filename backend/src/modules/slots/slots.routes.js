const express = require('express');
const validate = require('../../middleware/validate');
const {
  authenticateJWT,
  authorizeRoles,
  attachProvider,
} = require('../../middleware/auth');
const slotsController = require('./slots.controller');
const { listSlotsQuerySchema } = require('./slots.validation');

const router = express.Router();

router.use(authenticateJWT, authorizeRoles('provider'), attachProvider);

router.get(
  '/',
  validate(listSlotsQuerySchema, 'query'),
  slotsController.listSlots
);

module.exports = router;
