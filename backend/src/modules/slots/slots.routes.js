const express = require('express');
const validate = require('../../middleware/validate');
const {
  authenticateJWT,
  authorizeRoles,
  attachProvider,
} = require('../../middleware/auth');
const slotsController = require('./slots.controller');
const {
  slotIdParamSchema,
  listSlotsQuerySchema,
  closeSlotSchema,
} = require('./slots.validation');

const router = express.Router();

router.use(authenticateJWT, authorizeRoles('provider'), attachProvider);

router.get(
  '/',
  validate(listSlotsQuerySchema, 'query'),
  slotsController.listSlots
);

router.patch(
  '/:id/close',
  validate(slotIdParamSchema, 'params'),
  validate(closeSlotSchema),
  slotsController.closeSlot
);

module.exports = router;
