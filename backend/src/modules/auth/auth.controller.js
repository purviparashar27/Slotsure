const env = require('../../config/env');
const { sendSuccess } = require('../../utils/response');
const authService = require('./auth.service');

const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: 'lax',
  secure: env.nodeEnv === 'production',
};

async function registerProvider(req, res, next) {
  try {
    const data = await authService.registerProvider(req.body);
    return sendSuccess(
      res,
      201,
      'Provider registered successfully. Please log in.',
      data
    );
  } catch (err) {
    return next(err);
  }
}

async function login(req, res, next) {
  try {
    const result = await authService.login(req.body);

    res.cookie('token', result.token, {
      ...COOKIE_OPTIONS,
      maxAge: env.jwt.cookieMaxAgeMs,
    });

    return sendSuccess(res, 200, 'Login successful.', result);
  } catch (err) {
    return next(err);
  }
}

function logout(req, res) {
  res.clearCookie('token', COOKIE_OPTIONS);
  return sendSuccess(res, 200, 'Logged out successfully.');
}

async function me(req, res, next) {
  try {
    const data = await authService.getCurrentUser(req.user);
    return sendSuccess(res, 200, 'User retrieved.', data);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  registerProvider,
  login,
  logout,
  me,
};
