const express = require('express');
const validate = require('../../middleware/validate');
const {
  authenticateJWT,
  authorizeRoles,
  attachProvider,
} = require('../../middleware/auth');
const servicesController = require('./services.controller');
const slotsController = require('../slots/slots.controller');
const { closeDaySchema } = require('../slots/slots.validation');
const {
  serviceIdParamSchema,
  listServicesQuerySchema,
  createServiceSchema,
  updateServiceSchema,
  toggleServiceActiveSchema,
  replaceScheduleSchema,
} = require('./services.validation');

const router = express.Router();

router.use(authenticateJWT, authorizeRoles('provider'), attachProvider);

router.get(
  '/',
  validate(listServicesQuerySchema, 'query'),
  servicesController.listServices
);

router.post(
  '/',
  validate(createServiceSchema),
  servicesController.createService
);

router.put(
  '/:id',
  validate(serviceIdParamSchema, 'params'),
  validate(updateServiceSchema),
  servicesController.updateService
);

router.patch(
  '/:id/active',
  validate(serviceIdParamSchema, 'params'),
  validate(toggleServiceActiveSchema),
  servicesController.toggleServiceActive
);

router.get(
  '/:id/schedule',
  validate(serviceIdParamSchema, 'params'),
  servicesController.getSchedule
);

router.put(
  '/:id/schedule',
  validate(serviceIdParamSchema, 'params'),
  validate(replaceScheduleSchema),
  servicesController.replaceSchedule
);

router.post(
  '/:id/close-day',
  validate(serviceIdParamSchema, 'params'),
  validate(closeDaySchema),
  slotsController.closeDay
);

module.exports = router;
