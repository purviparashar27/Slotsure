const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const env = require('../config/env');
const AppError = require('../utils/AppError');

/**
 * Extract JWT from Authorization Bearer header or httpOnly cookie.
 */
function extractToken(req) {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }

  if (req.cookies && typeof req.cookies.token === 'string' && req.cookies.token.trim()) {
    return req.cookies.token.trim();
  }

  return null;
}

/**
 * Verify JWT and reload the user from the database to enforce active status.
 */
async function authenticateJWT(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) {
      throw new AppError(401, 'Authentication required');
    }

    let decoded;
    try {
      decoded = jwt.verify(token, env.jwt.secret);
    } catch (_err) {
      throw new AppError(401, 'Invalid or expired token');
    }

    const [rows] = await pool.query(
      'SELECT id, full_name, email, phone, role, is_active FROM users WHERE id = ? LIMIT 1',
      [decoded.id]
    );

    const user = rows[0];
    if (!user || !user.is_active) {
      throw new AppError(403, 'Account is deactivated');
    }

    req.user = {
      userId: user.id,
      role: user.role,
      fullName: user.full_name,
      email: user.email,
      phone: user.phone,
    };

    next();
  } catch (err) {
    next(err);
  }
}

/**
 * Restrict route access to specific user roles.
 * @param {...string} roles
 */
function authorizeRoles(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      return next(new AppError(403, 'Access denied'));
    }
    return next();
  };
}

/**
 * Load the authenticated user's provider profile and attach req.providerId.
 */
async function attachProvider(req, res, next) {
  try {
    const [rows] = await pool.query(
      'SELECT id, is_active FROM providers WHERE user_id = ? LIMIT 1',
      [req.user.userId]
    );

    const provider = rows[0];
    if (!provider) {
      throw new AppError(403, 'Provider profile not found');
    }

    if (!provider.is_active) {
      throw new AppError(403, 'Provider account is deactivated');
    }

    req.providerId = provider.id;
    next();
  } catch (err) {
    next(err);
  }
}

module.exports = {
  authenticateJWT,
  authorizeRoles,
  attachProvider,
};
