const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const pool = require('../../config/db');
const env = require('../../config/env');
const AppError = require('../../utils/AppError');

// Precomputed valid cost-10 hash so non-existent email logins take the same time as real ones
const DUMMY_PASSWORD_HASH = bcrypt.hashSync('slotsure-dummy-timing-guard', 10);

/**
 * Register a new provider user and its provider profile inside a single transaction.
 */
async function registerProvider(input) {
  const [existingRows] = await pool.query(
    'SELECT email, phone FROM users WHERE email = ? OR phone = ? LIMIT 2',
    [input.email, input.phone]
  );

  if (existingRows.length > 0) {
    if (existingRows.some((row) => row.email === input.email)) {
      throw new AppError(409, 'Email is already registered');
    }
    throw new AppError(409, 'Phone number is already registered');
  }

  const passwordHash = await bcrypt.hash(input.password, 10);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [userResult] = await conn.query(
      `INSERT INTO users (full_name, email, phone, password_hash, role)
       VALUES (?, ?, ?, ?, 'provider')`,
      [input.full_name, input.email, input.phone, passwordHash]
    );

    const userId = userResult.insertId;

    const [providerResult] = await conn.query(
      `INSERT INTO providers (user_id, name, provider_type, address, city, pincode, contact_phone)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        userId,
        input.provider_name,
        input.provider_type,
        input.address,
        input.city,
        input.pincode,
        input.contact_phone,
      ]
    );

    await conn.commit();

    return {
      userId,
      providerId: providerResult.insertId,
      fullName: input.full_name,
      email: input.email,
      role: 'provider',
      providerName: input.provider_name,
    };
  } catch (err) {
    await conn.rollback();

    if (err && err.code === 'ER_DUP_ENTRY') {
      const msg = err.sqlMessage || err.message || '';
      if (msg.includes('uq_users_email')) {
        throw new AppError(409, 'Email is already registered');
      }
      if (msg.includes('uq_users_phone')) {
        throw new AppError(409, 'Phone number is already registered');
      }
      throw new AppError(409, 'Account with this email or phone already exists');
    }

    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Authenticate a user by email and password, returning JWT and profile payload.
 */
async function login({ email, password }) {
  const [userRows] = await pool.query(
    `SELECT id, full_name, email, phone, password_hash, role, is_active
     FROM users
     WHERE email = ?
     LIMIT 1`,
    [email]
  );

  const user = userRows[0];
  const hashToCompare = user ? user.password_hash : DUMMY_PASSWORD_HASH;
  const passwordMatches = await bcrypt.compare(password, hashToCompare);

  if (!user || !passwordMatches) {
    throw new AppError(401, 'Invalid email or password');
  }

  if (!user.is_active) {
    throw new AppError(403, 'Account is deactivated');
  }

  let provider = null;
  if (user.role === 'provider') {
    const [providerRows] = await pool.query(
      `SELECT id, name, provider_type, city, is_active
       FROM providers
       WHERE user_id = ?
       LIMIT 1`,
      [user.id]
    );

    const providerRow = providerRows[0];
    if (!providerRow) {
      throw new AppError(403, 'Provider profile not found');
    }
    if (!providerRow.is_active) {
      throw new AppError(403, 'Provider account is deactivated');
    }

    provider = {
      id: providerRow.id,
      name: providerRow.name,
      providerType: providerRow.provider_type,
      city: providerRow.city,
    };
  }

  const token = jwt.sign(
    { id: user.id, role: user.role },
    env.jwt.secret,
    { expiresIn: env.jwt.expiresIn }
  );

  return {
    token,
    user: {
      userId: user.id,
      fullName: user.full_name,
      email: user.email,
      phone: user.phone,
      role: user.role,
    },
    provider,
  };
}

/**
 * Retrieve the currently authenticated user and (if provider) their provider profile.
 */
async function getCurrentUser(user) {
  let provider = null;

  if (user.role === 'provider') {
    const [providerRows] = await pool.query(
      `SELECT id, name, provider_type, city, advance_booking_days, cancel_cutoff_minutes
       FROM providers
       WHERE user_id = ?
       LIMIT 1`,
      [user.userId]
    );

    const providerRow = providerRows[0];
    if (providerRow) {
      provider = {
        id: providerRow.id,
        name: providerRow.name,
        providerType: providerRow.provider_type,
        city: providerRow.city,
        advanceBookingDays: providerRow.advance_booking_days,
        cancelCutoffMinutes: providerRow.cancel_cutoff_minutes,
      };
    }
  }

  return {
    user: {
      userId: user.userId,
      fullName: user.fullName,
      email: user.email,
      phone: user.phone,
      role: user.role,
    },
    provider,
  };
}

module.exports = {
  registerProvider,
  login,
  getCurrentUser,
};
