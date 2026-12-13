const pool = require('../../config/db');
const AppError = require('../../utils/AppError');
const { getNowIST, formatTimeHHMM } = require('../../utils/time');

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

/**
 * Compute dashboard summary, open-slot seat utilization, per-service breakdown,
 * and next 3 upcoming appointments for a given date (default today IST).
 */
async function getDashboard(providerId, { date, service_id: serviceId } = {}) {
  const { date: todayIST, time: nowIST } = getNowIST();
  const targetDate = date || todayIST;

  if (serviceId !== undefined) {
    const [svcRows] = await pool.query(
      'SELECT id FROM services WHERE id = ? AND provider_id = ? LIMIT 1',
      [serviceId, providerId]
    );
    if (svcRows.length === 0) {
      throw new AppError(404, 'Service not found');
    }
  }

  const serviceFilter = serviceId !== undefined ? ' AND sv.id = ?' : '';
  const serviceParam = serviceId !== undefined ? [serviceId] : [];

  const [statusRows] = await pool.query(
    `SELECT a.status, a.source, COUNT(*) AS cnt
     FROM appointments a
     JOIN slots s ON s.id = a.slot_id
     JOIN services sv ON sv.id = s.service_id
     WHERE sv.provider_id = ? AND s.slot_date = ?${serviceFilter}
     GROUP BY a.status, a.source`,
    [providerId, targetDate, ...serviceParam]
  );

  const summary = {
    totalAppointments: 0,
    booked: 0,
    completed: 0,
    cancelled: 0,
    noShow: 0,
    walkIns: 0,
    onlineBookings: 0,
  };

  for (const row of statusRows) {
    const count = Number(row.cnt);
    summary.totalAppointments += count;

    if (row.status === 'booked') summary.booked += count;
    else if (row.status === 'completed') summary.completed += count;
    else if (row.status === 'cancelled') summary.cancelled += count;
    else if (row.status === 'no_show') summary.noShow += count;

    if (row.source === 'walk_in') summary.walkIns += count;
    else if (row.source === 'online') summary.onlineBookings += count;
  }

  const [seatRows] = await pool.query(
    `SELECT COALESCE(SUM(s.capacity), 0) AS total_seats,
            COALESCE(SUM(s.booked_count), 0) AS booked_seats
     FROM slots s
     JOIN services sv ON sv.id = s.service_id
     WHERE sv.provider_id = ? AND s.slot_date = ? AND s.status = 'open'${serviceFilter}`,
    [providerId, targetDate, ...serviceParam]
  );

  const totalSeats = Number(seatRows[0]?.total_seats || 0);
  const bookedSeats = Number(seatRows[0]?.booked_seats || 0);
  const utilizationPercent = totalSeats > 0 ? Math.round((bookedSeats / totalSeats) * 100) : 0;

  const [serviceRows] = await pool.query(
    `SELECT sv.id AS service_id, sv.name,
            COALESCE(SUM(a.status = 'booked'), 0) AS booked,
            COALESCE(SUM(a.status = 'completed'), 0) AS completed,
            COALESCE(SUM(a.status = 'cancelled'), 0) AS cancelled,
            COALESCE(SUM(a.status = 'no_show'), 0) AS no_show
     FROM services sv
     LEFT JOIN slots s ON s.service_id = sv.id AND s.slot_date = ?
     LEFT JOIN appointments a ON a.slot_id = s.id
     WHERE sv.provider_id = ?${serviceFilter}
     GROUP BY sv.id, sv.name
     ORDER BY sv.name ASC`,
    [targetDate, providerId, ...serviceParam]
  );

  const [upcomingRows] = await pool.query(
    `SELECT a.id, a.booking_ref, a.token_number, a.visitor_name, a.source,
            s.start_time, s.end_time, sv.name AS service_name
     FROM appointments a
     JOIN slots s ON s.id = a.slot_id
     JOIN services sv ON sv.id = s.service_id
     WHERE sv.provider_id = ? AND s.slot_date = ? AND a.status = 'booked'
       AND (s.slot_date > ? OR (s.slot_date = ? AND s.end_time > ?))${serviceFilter}
     ORDER BY s.start_time ASC, a.token_number ASC
     LIMIT 3`,
    [providerId, targetDate, todayIST, todayIST, nowIST, ...serviceParam]
  );

  return {
    date: targetDate,
    summary,
    seats: {
      totalSeats,
      bookedSeats,
      utilizationPercent,
    },
    services: serviceRows.map((row) => ({
      serviceId: row.service_id,
      name: row.name,
      booked: Number(row.booked),
      completed: Number(row.completed),
      cancelled: Number(row.cancelled),
      noShow: Number(row.no_show),
    })),
    upcoming: upcomingRows.map((row) => ({
      id: row.id,
      bookingRef: row.booking_ref,
      tokenNumber: row.token_number,
      visitorName: row.visitor_name,
      source: row.source,
      startTime: formatTimeHHMM(row.start_time),
      endTime: formatTimeHHMM(row.end_time),
      serviceName: row.service_name,
    })),
  };
}

module.exports = {
  getProfile,
  updateProfile,
  getDashboard,
};
