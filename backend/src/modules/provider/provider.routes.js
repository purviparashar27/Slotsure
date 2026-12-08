const express = require('express');
const validate = require('../../middleware/validate');
const {
  authenticateJWT,
  authorizeRoles,
  attachProvider,
} = require('../../middleware/auth');
const providerController = require('./provider.controller');
const { updateProviderProfileSchema } = require('./provider.validation');

const router = express.Router();

router.use(authenticateJWT, authorizeRoles('provider'), attachProvider);

router.get('/profile', providerController.getProfile);

router.put(
  '/profile',
  validate(updateProviderProfileSchema),
  providerController.updateProfile
);

module.exports = router;
