const pool = require('../../config/db');
const AppError = require('../../utils/AppError');

const UPDATABLE_COLUMNS = {
  name: 'name',
  provider_type: 'provider_type',
  address: 'address',
  city: 'city',
  pincode: 'pincode',
  contact_phone: 'contact_phone',
  advance_booking_days: 'advance_booking_days',
  cancel_cutoff_minutes: 'cancel_cutoff_minutes',
};

function formatProviderProfile(row) {
  return {
    id: row.id,
    name: row.name,
    providerType: row.provider_type,
    address: row.address,
    city: row.city,
    pincode: row.pincode,
    contactPhone: row.contact_phone,
    advanceBookingDays: row.advance_booking_days,
    cancelCutoffMinutes: row.cancel_cutoff_minutes,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    owner: {
      userId: row.user_id,
      fullName: row.full_name,
      email: row.email,
      phone: row.phone,
    },
  };
}

/**
 * Retrieve the provider profile and owner details for req.providerId.
 */
async function getProfile(providerId) {
  const [rows] = await pool.query(
    `SELECT p.id, p.name, p.provider_type, p.address, p.city, p.pincode, p.contact_phone,
            p.advance_booking_days, p.cancel_cutoff_minutes, p.is_active, p.created_at,
            u.id AS user_id, u.full_name, u.email, u.phone
     FROM providers p
     JOIN users u ON u.id = p.user_id
     WHERE p.id = ?
     LIMIT 1`,
    [providerId]
  );

  if (rows.length === 0) {
    throw new AppError(404, 'Provider profile not found');
  }

  return formatProviderProfile(rows[0]);
}

/**
 * Dynamically update supplied fields of the provider profile and return the updated record.
 */
async function updateProfile(providerId, updates) {
  const setClauses = [];
  const params = [];

  for (const [key, column] of Object.entries(UPDATABLE_COLUMNS)) {
    if (Object.prototype.hasOwnProperty.call(updates, key) && updates[key] !== undefined) {
      setClauses.push(`${column} = ?`);
      params.push(updates[key]);
    }
  }

  if (setClauses.length === 0) {
    throw new AppError(400, 'At least one field is required');
  }

  params.push(providerId);

  await pool.query(
    `UPDATE providers SET ${setClauses.join(', ')} WHERE id = ?`,
    params
  );

  return getProfile(providerId);
}

module.exports = {
  getProfile,
  updateProfile,
};
