const express = require('express');
const validate = require('../../middleware/validate');
const {
  authenticateJWT,
  authorizeRoles,
  attachProvider,
} = require('../../middleware/auth');
const appointmentsController = require('./appointments.controller');
const {
  appointmentIdParamSchema,
  createWalkInSchema,
  changeAppointmentStatusSchema,
  listAppointmentsQuerySchema,
} = require('./appointments.validation');

const router = express.Router();

router.use(authenticateJWT, authorizeRoles('provider'), attachProvider);

router.get(
  '/',
  validate(listAppointmentsQuerySchema, 'query'),
  appointmentsController.listAppointments
);

router.post(
  '/',
  validate(createWalkInSchema),
  appointmentsController.addWalkIn
);

router.patch(
  '/:id/status',
  validate(appointmentIdParamSchema, 'params'),
  validate(changeAppointmentStatusSchema),
  appointmentsController.changeStatus
);

module.exports = router;
