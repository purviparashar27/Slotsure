const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

process.env.TZ = process.env.TZ || 'Asia/Kolkata';

const DEFAULT_JWT_EXPIRES_IN = '7d';
const DEFAULT_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Parse a duration string like "7d", "24h", "60m", "3600s" into milliseconds
 * so cookie maxAge stays aligned with JWT_EXPIRES_IN.
 */
function parseDurationToMs(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value * 1000;
  }
  if (typeof value !== 'string') return DEFAULT_COOKIE_MAX_AGE_MS;

  const match = value.trim().match(/^(\d+)\s*([smhd])?$/i);
  if (!match) return DEFAULT_COOKIE_MAX_AGE_MS;

  const amount = Number(match[1]);
  const unit = (match[2] || 's').toLowerCase();
  const multipliers = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return amount * multipliers[unit];
}

const jwtExpiresIn = process.env.JWT_EXPIRES_IN || DEFAULT_JWT_EXPIRES_IN;
const rawCorsOrigin = process.env.CORS_ORIGIN;
const corsOrigin = rawCorsOrigin
  ? rawCorsOrigin.split(',').map((origin) => origin.trim()).filter(Boolean)
  : true;

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: Number(process.env.PORT) || 5000,
  tz: process.env.TZ,
  corsOrigin,
  db: {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
  },
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: jwtExpiresIn,
    cookieMaxAgeMs: parseDurationToMs(jwtExpiresIn),
  },
};

if (!env.jwt.secret) {
  throw new Error('JWT_SECRET is required in environment configuration');
}

module.exports = env;
