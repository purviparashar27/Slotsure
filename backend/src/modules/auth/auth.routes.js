const express = require('express');
const validate = require('../../middleware/validate');
const { authenticateJWT } = require('../../middleware/auth');
const { registerRateLimiter, loginRateLimiter } = require('../../middleware/rateLimiter');
const authController = require('./auth.controller');
const { registerProviderSchema, loginSchema } = require('./auth.validation');

const router = express.Router();

router.post(
  '/register-provider',
  registerRateLimiter,
  validate(registerProviderSchema),
  authController.registerProvider
);

router.post(
  '/login',
  loginRateLimiter,
  validate(loginSchema),
  authController.login
);

router.post('/logout', authController.logout);

router.get('/me', authenticateJWT, authController.me);

module.exports = router;
