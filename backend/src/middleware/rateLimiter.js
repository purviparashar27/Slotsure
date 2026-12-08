const rateLimit = require('express-rate-limit');
const { sendError } = require('../utils/response');

/**
 * Create a rate limiter for public auth endpoints (10 requests per 15 min per IP).
 */
function createAuthRateLimiter(maxRequests = 10) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max: maxRequests,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      sendError(res, 429, 'Too many requests. Please try again after 15 minutes.');
    },
  });
}

const registerRateLimiter = createAuthRateLimiter();
const loginRateLimiter = createAuthRateLimiter();

module.exports = {
  createAuthRateLimiter,
  registerRateLimiter,
  loginRateLimiter,
};
