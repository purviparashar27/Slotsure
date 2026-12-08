const pool = require('../../config/db');
const AppError = require('../../utils/AppError');
const {
  getNowIST,
  addDaysToDate,
  getDayName,
  formatTimeHHMM,
  timeToMinutes,
} = require('../../utils/time');
const { generateSlotsForService } = require('../../utils/slotGenerator');

const UPDATABLE_COLUMNS = {
  name: 'name',
  description: 'description',
  slot_duration_min: 'slot_duration_min',
  capacity_per_slot: 'capacity_per_slot',
};

function formatService(row) {
  const formatted = {
    id: row.id,
    name: row.name,
    description: row.description,
    slotDurationMin: row.slot_duration_min,
    capacityPerSlot: row.capacity_per_slot,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
  };

  if (row.session_count !== undefined) {
    formatted.sessionCount = Number(row.session_count);
  }

  return formatted;
}

async function findOwnedService(providerId, serviceId) {
  const [rows] = await pool.query(
    `SELECT id, name, description, slot_duration_min, capacity_per_slot, is_active, created_at
     FROM services
     WHERE id = ? AND provider_id = ?
     LIMIT 1`,
    [serviceId, providerId]
  );

  if (rows.length === 0) {
    throw new AppError(404, 'Service not found');
  }

  return rows[0];
}

/**
 * List all services belonging to a provider, optionally filtered by is_active.
 */
async function listServices(providerId, filters = {}) {
  const params = [providerId];
  let whereClause = 'WHERE sv.provider_id = ?';

  if (filters.is_active !== undefined) {
    whereClause += ' AND sv.is_active = ?';
    params.push(filters.is_active ? 1 : 0);
  }

  const [rows] = await pool.query(
    `SELECT sv.id, sv.name, sv.description, sv.slot_duration_min, sv.capacity_per_slot,
            sv.is_active, sv.created_at,
            (SELECT COUNT(*) FROM schedules sc WHERE sc.service_id = sv.id) AS session_count
     FROM services sv
     ${whereClause}
     ORDER BY sv.name ASC`,
    params
  );

  return {
    services: rows.map(formatService),
  };
}

/**
 * Create a new service for the authenticated provider.
 */
async function createService(providerId, input) {
  try {
    const [result] = await pool.query(
      `INSERT INTO services (provider_id, name, description, slot_duration_min, capacity_per_slot)
       VALUES (?, ?, ?, ?, ?)`,
      [
        providerId,
        input.name,
        input.description,
        input.slot_duration_min,
        input.capacity_per_slot,
      ]
    );

    const row = await findOwnedService(providerId, result.insertId);
    return formatService(row);
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'A service with this name already exists');
    }
    throw err;
  }
}

/**
 * Update supplied fields of an owned service. Existing slots are untouched.
 */
async function updateService(providerId, serviceId, updates) {
  await findOwnedService(providerId, serviceId);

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

  params.push(serviceId, providerId);

  try {
    await pool.query(
      `UPDATE services SET ${setClauses.join(', ')} WHERE id = ? AND provider_id = ?`,
      params
    );
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      throw new AppError(409, 'A service with this name already exists');
    }
    throw err;
  }

  const updated = await findOwnedService(providerId, serviceId);
  return formatService(updated);
}

/**
 * Activate or deactivate an owned service and count remaining upcoming booked appointments.
 */
async function toggleServiceActive(providerId, serviceId, isActive) {
  await findOwnedService(providerId, serviceId);

  await pool.query(
    'UPDATE services SET is_active = ? WHERE id = ? AND provider_id = ?',
    [isActive ? 1 : 0, serviceId, providerId]
  );

  const { date: todayIST } = getNowIST();
  const [countRows] = await pool.query(
    `SELECT COUNT(*) AS upcoming
     FROM appointments a
     JOIN slots s ON s.id = a.slot_id
     WHERE s.service_id = ? AND a.status = 'booked' AND s.slot_date >= ?`,
    [serviceId, todayIST]
  );

  const upcomingBookedCount = Number(countRows[0].upcoming);

  return {
    id: serviceId,
    isActive,
    upcomingBookedCount,
  };
}

/**
 * Retrieve the weekly schedule for an owned service.
 */
async function getSchedule(providerId, serviceId) {
  const service = await findOwnedService(providerId, serviceId);

  const [rows] = await pool.query(
    `SELECT id, day_of_week, open_time, close_time
     FROM schedules
     WHERE service_id = ?
     ORDER BY day_of_week ASC, open_time ASC`,
    [serviceId]
  );

  return {
    serviceId: service.id,
    serviceName: service.name,
    slotDurationMin: service.slot_duration_min,
    sessions: rows.map((row) => ({
      id: row.id,
      dayOfWeek: row.day_of_week,
      dayName: getDayName(row.day_of_week),
      openTime: formatTimeHHMM(row.open_time),
      closeTime: formatTimeHHMM(row.close_time),
    })),
  };
}

function validateScheduleSessions(sessions, slotDurationMin) {
  const byDay = new Map();

  for (const session of sessions) {
    const dayName = getDayName(session.day_of_week);
    const openMin = timeToMinutes(session.open_time);
    const closeMin = timeToMinutes(session.close_time);

    if (closeMin - openMin < slotDurationMin) {
      throw new AppError(
        400,
        `${dayName} session ${session.open_time}-${session.close_time} is shorter than the ${slotDurationMin} minute slot duration`
      );
    }

    if (!byDay.has(session.day_of_week)) {
      byDay.set(session.day_of_week, []);
    }
    byDay.get(session.day_of_week).push({ ...session, openMin, closeMin });
  }

  for (const [dayOfWeek, daySessions] of byDay.entries()) {
    daySessions.sort((a, b) => a.openMin - b.openMin);
    const dayName = getDayName(dayOfWeek);

    for (let i = 1; i < daySessions.length; i += 1) {
      const prev = daySessions[i - 1];
      const curr = daySessions[i];
      if (curr.openMin < prev.closeMin) {
        throw new AppError(
          400,
          `${dayName} sessions ${prev.open_time}-${prev.close_time} and ${curr.open_time}-${curr.close_time} overlap`
        );
      }
    }
  }
}

/**
 * Replace the weekly schedule for an owned service, clean up future empty open slots,
 * and generate slots for today .. today + advance_booking_days.
 */
async function replaceSchedule(providerId, serviceId, sessions) {
  const [serviceRows] = await pool.query(
    `SELECT sv.id, sv.slot_duration_min, sv.capacity_per_slot, p.advance_booking_days
     FROM services sv
     JOIN providers p ON p.id = sv.provider_id
     WHERE sv.id = ? AND sv.provider_id = ?
     LIMIT 1`,
    [serviceId, providerId]
  );

  if (serviceRows.length === 0) {
    throw new AppError(404, 'Service not found');
  }

  const service = serviceRows[0];
  validateScheduleSessions(sessions, Number(service.slot_duration_min));

  const { date: todayIST, time: nowIST } = getNowIST();
  const generatedTo = addDaysToDate(todayIST, Number(service.advance_booking_days));

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    await conn.query('DELETE FROM schedules WHERE service_id = ?', [serviceId]);

    if (sessions.length > 0) {
      const placeholders = sessions.map(() => '(?, ?, ?, ?)').join(', ');
      const insertParams = [];
      for (const s of sessions) {
        insertParams.push(serviceId, s.day_of_week, `${s.open_time}:00`, `${s.close_time}:00`);
      }
      await conn.query(
        `INSERT INTO schedules (service_id, day_of_week, open_time, close_time)
         VALUES ${placeholders}`,
        insertParams
      );
    }

    await conn.query(
      `DELETE FROM slots
       WHERE service_id = ?
         AND status = 'open'
         AND booked_count = 0
         AND (slot_date > ? OR (slot_date = ? AND start_time > ?))
         AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = slots.id)`,
      [serviceId, todayIST, todayIST, nowIST]
    );

    const slotsCreated = await generateSlotsForService(conn, service, todayIST, generatedTo);

    await conn.commit();

    return {
      serviceId: service.id,
      sessionsSaved: sessions.length,
      slotsCreated,
      generatedFrom: todayIST,
      generatedTo,
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = {
  listServices,
  createService,
  updateService,
  toggleServiceActive,
  getSchedule,
  replaceSchedule,
};
