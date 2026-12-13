const express = require('express');
const validate = require('../../middleware/validate');
const {
  authenticateJWT,
  authorizeRoles,
  attachProvider,
} = require('../../middleware/auth');
const providerController = require('./provider.controller');
const {
  updateProviderProfileSchema,
  dashboardQuerySchema,
} = require('./provider.validation');

const router = express.Router();

router.use(authenticateJWT, authorizeRoles('provider'), attachProvider);

router.get('/profile', providerController.getProfile);

router.put(
  '/profile',
  validate(updateProviderProfileSchema),
  providerController.updateProfile
);

router.get(
  '/dashboard',
  validate(dashboardQuerySchema, 'query'),
  providerController.getDashboard
);

module.exports = router;
