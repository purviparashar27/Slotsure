const pool = require('../../config/db');
const AppError = require('../../utils/AppError');
const { getNowIST, addDaysToDate, formatTimeHHMM } = require('../../utils/time');
const { generateBookingRef } = require('../../utils/bookingRef');

const MAX_DEADLOCK_RETRIES = 3;
const MAX_REF_RETRIES = 5;

function isDeadlockError(err) {
  return Boolean(err && (err.errno === 1213 || err.code === 'ER_LOCK_DEADLOCK'));
}

function isDuplicateRefError(err) {
  if (!err || err.code !== 'ER_DUP_ENTRY') return false;
  const msg = err.sqlMessage || err.message || '';
  return msg.includes('uq_appt_ref');
}

/**
 * Single reusable booking function used by both provider walk-ins (API 18)
 * and future visitor online bookings. All booking rules live here.
 */
async function createAppointment({
  providerId = null,
  slotId,
  userId = null,
  visitorName,
  visitorPhone = null,
  source,
}) {
  for (let attempt = 1; attempt <= MAX_DEADLOCK_RETRIES; attempt += 1) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [slotRows] = await conn.query(
        `SELECT s.id, s.service_id, s.slot_date, s.start_time, s.end_time, s.capacity,
                s.booked_count, s.status, sv.provider_id, sv.name AS service_name,
                sv.is_active AS service_active, p.is_active AS provider_active,
                p.advance_booking_days
         FROM slots s
         JOIN services sv ON sv.id = s.service_id
         JOIN providers p ON p.id = sv.provider_id
         WHERE s.id = ?
         FOR UPDATE OF s`,
        [slotId]
      );

      const slot = slotRows[0];
      if (!slot || (providerId !== null && slot.provider_id !== providerId)) {
        throw new AppError(404, 'Slot not found');
      }

      if (!slot.service_active || !slot.provider_active) {
        throw new AppError(409, 'This service is not accepting bookings');
      }

      if (slot.status !== 'open') {
        throw new AppError(409, 'This slot is closed');
      }

      const { date: todayIST, time: nowIST } = getNowIST();
      if (slot.slot_date < todayIST || (slot.slot_date === todayIST && slot.end_time <= nowIST)) {
        throw new AppError(400, 'This slot has already ended');
      }

      const maxDate = addDaysToDate(todayIST, Number(slot.advance_booking_days));
      if (slot.slot_date > maxDate) {
        throw new AppError(400, 'This date is outside the booking window');
      }

      if (slot.booked_count >= slot.capacity) {
        throw new AppError(409, 'This slot is full');
      }

      if (userId !== null) {
        const [dupUserRows] = await conn.query(
          `SELECT id FROM appointments
           WHERE slot_id = ? AND user_id = ? AND status = 'booked'
           LIMIT 1`,
          [slotId, userId]
        );
        if (dupUserRows.length > 0) {
          throw new AppError(409, 'You already have a booking in this slot');
        }
      }

      const [tokenRows] = await conn.query(
        'SELECT COALESCE(MAX(token_number), 0) + 1 AS next_token FROM appointments WHERE slot_id = ?',
        [slotId]
      );
      const tokenNumber = Number(tokenRows[0].next_token);

      let bookingRef;
      let insertResult;
      let inserted = false;

      for (let refAttempt = 1; refAttempt <= MAX_REF_RETRIES; refAttempt += 1) {
        bookingRef = generateBookingRef();
        try {
          // eslint-disable-next-line no-await-in-loop
          [insertResult] = await conn.query(
            `INSERT INTO appointments
               (booking_ref, slot_id, user_id, visitor_name, visitor_phone, token_number, source, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'booked')`,
            [bookingRef, slotId, userId, visitorName, visitorPhone, tokenNumber, source]
          );
          inserted = true;
          break;
        } catch (err) {
          if (isDuplicateRefError(err) && refAttempt < MAX_REF_RETRIES) {
            // Retry with a fresh booking_ref
            // eslint-disable-next-line no-continue
            continue;
          }
          throw err;
        }
      }

      if (!inserted) {
        throw new AppError(500, 'Failed to generate unique booking reference');
      }

      await conn.query('UPDATE slots SET booked_count = booked_count + 1 WHERE id = ?', [slotId]);

      await conn.commit();

      return {
        appointmentId: insertResult.insertId,
        bookingRef,
        tokenNumber,
        visitorName,
        visitorPhone,
        source,
        status: 'booked',
        slot: {
          id: slot.id,
          slotDate: slot.slot_date,
          startTime: formatTimeHHMM(slot.start_time),
          endTime: formatTimeHHMM(slot.end_time),
          capacity: slot.capacity,
          bookedCount: slot.booked_count + 1,
        },
        service: {
          id: slot.service_id,
          name: slot.service_name,
        },
      };
    } catch (err) {
      await conn.rollback();
      if (isDeadlockError(err) && attempt < MAX_DEADLOCK_RETRIES) {
        // Retry transaction on MySQL deadlock (error 1213)
        // eslint-disable-next-line no-continue
        continue;
      }
      throw err;
    } finally {
      conn.release();
    }
  }

  throw new AppError(500, 'Booking failed due to concurrent lock contention');
}

/**
 * Change status of a 'booked' appointment to completed, no_show, or cancelled.
 */
async function changeAppointmentStatus(providerId, appointmentId, { status, reason }) {
  const [ownerRows] = await pool.query(
    `SELECT a.id, a.slot_id
     FROM appointments a
     JOIN slots s ON s.id = a.slot_id
     JOIN services sv ON sv.id = s.service_id
     WHERE a.id = ? AND sv.provider_id = ?
     LIMIT 1`,
    [appointmentId, providerId]
  );

  if (ownerRows.length === 0) {
    throw new AppError(404, 'Appointment not found');
  }

  const slotId = ownerRows[0].slot_id;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Lock slot first, then appointment (matches booking lock order to avoid deadlocks)
    const [slotRows] = await conn.query(
      'SELECT id, slot_date, start_time, end_time, booked_count FROM slots WHERE id = ? FOR UPDATE',
      [slotId]
    );
    const [apptRows] = await conn.query(
      'SELECT id, booking_ref, status FROM appointments WHERE id = ? FOR UPDATE',
      [appointmentId]
    );

    const slot = slotRows[0];
    const appt = apptRows[0];

    if (!slot || !appt) {
      throw new AppError(404, 'Appointment not found');
    }

    if (appt.status !== 'booked') {
      throw new AppError(400, `Cannot change an appointment that is already ${appt.status}`);
    }

    const { date: todayIST, time: nowIST } = getNowIST();

    if (status === 'completed' && slot.slot_date > todayIST) {
      throw new AppError(400, 'Cannot complete an appointment for a future date');
    }

    if (
      status === 'no_show' &&
      (slot.slot_date > todayIST || (slot.slot_date === todayIST && nowIST < slot.start_time))
    ) {
      throw new AppError(400, 'Cannot mark no-show before the slot starts');
    }

    if (status === 'cancelled' && slot.slot_date < todayIST) {
      throw new AppError(
        400,
        'Cannot cancel an appointment whose date has passed. Mark it as completed or no_show instead'
      );
    }

    const isCancelled = status === 'cancelled';
    const cancelledBy = isCancelled ? 'provider' : null;
    const cancelReason = isCancelled ? reason || 'Cancelled by provider' : null;

    await conn.query(
      `UPDATE appointments
       SET status = ?, cancelled_by = ?, cancel_reason = ?
       WHERE id = ?`,
      [status, cancelledBy, cancelReason, appointmentId]
    );

    let updatedBookedCount = slot.booked_count;
    if (isCancelled) {
      await conn.query(
        'UPDATE slots SET booked_count = GREATEST(booked_count - 1, 0) WHERE id = ?',
        [slotId]
      );
      updatedBookedCount = Math.max(slot.booked_count - 1, 0);
    }

    await conn.commit();

    return {
      id: appt.id,
      bookingRef: appt.booking_ref,
      status,
      cancelledBy,
      cancelReason,
      slot: {
        id: slot.id,
        bookedCount: updatedBookedCount,
      },
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

function getAllowedStatusChanges(status, slotDate, startTime, todayIST, nowIST) {
  if (status !== 'booked') {
    return [];
  }

  const allowed = [];
  if (slotDate <= todayIST) {
    allowed.push('completed');
  }
  if (slotDate < todayIST || (slotDate === todayIST && nowIST >= startTime)) {
    allowed.push('no_show');
  }
  if (slotDate >= todayIST) {
    allowed.push('cancelled');
  }
  return allowed;
}

/**
 * List appointments for the provider in queue order (start_time ASC, token_number ASC)
 * with optional filters and pagination.
 */
async function listAppointments(providerId, filters = {}) {
  const { date: todayIST, time: nowIST } = getNowIST();
  const targetDate = filters.date || todayIST;
  const page = filters.page || 1;
  const limit = filters.limit || 10;
  const offset = (page - 1) * limit;

  if (filters.service_id !== undefined) {
    const [svcRows] = await pool.query(
      'SELECT id FROM services WHERE id = ? AND provider_id = ? LIMIT 1',
      [filters.service_id, providerId]
    );
    if (svcRows.length === 0) {
      throw new AppError(404, 'Service not found');
    }
  }

  if (filters.slot_id !== undefined) {
    const [slotRows] = await pool.query(
      `SELECT s.id
       FROM slots s
       JOIN services sv ON sv.id = s.service_id
       WHERE s.id = ? AND sv.provider_id = ?
       LIMIT 1`,
      [filters.slot_id, providerId]
    );
    if (slotRows.length === 0) {
      throw new AppError(404, 'Slot not found');
    }
  }

  const conditions = ['sv.provider_id = ?', 's.slot_date = ?'];
  const params = [providerId, targetDate];

  if (filters.service_id !== undefined) {
    conditions.push('sv.id = ?');
    params.push(filters.service_id);
  }
  if (filters.slot_id !== undefined) {
    conditions.push('s.id = ?');
    params.push(filters.slot_id);
  }
  if (filters.status !== undefined) {
    conditions.push('a.status = ?');
    params.push(filters.status);
  }
  if (filters.source !== undefined) {
    conditions.push('a.source = ?');
    params.push(filters.source);
  }

  const whereSql = conditions.join(' AND ');

  const [countRows] = await pool.query(
    `SELECT COUNT(*) AS total
     FROM appointments a
     JOIN slots s ON s.id = a.slot_id
     JOIN services sv ON sv.id = s.service_id
     WHERE ${whereSql}`,
    params
  );

  const total = Number(countRows[0]?.total || 0);
  const totalPages = total === 0 ? 0 : Math.ceil(total / limit);

  const [rows] = await pool.query(
    `SELECT a.id, a.booking_ref, a.token_number, a.visitor_name, a.visitor_phone, a.source,
            a.status, a.cancelled_by, a.cancel_reason, a.created_at, a.updated_at,
            s.id AS slot_id, s.slot_date, s.start_time, s.end_time,
            sv.id AS service_id, sv.name AS service_name
     FROM appointments a
     JOIN slots s ON s.id = a.slot_id
     JOIN services sv ON sv.id = s.service_id
     WHERE ${whereSql}
     ORDER BY s.start_time ASC, a.token_number ASC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  const appointments = rows.map((row) => ({
    id: row.id,
    bookingRef: row.booking_ref,
    tokenNumber: row.token_number,
    visitorName: row.visitor_name,
    visitorPhone: row.visitor_phone,
    source: row.source,
    status: row.status,
    cancelledBy: row.cancelled_by,
    cancelReason: row.cancel_reason,
    allowedStatusChanges: getAllowedStatusChanges(
      row.status,
      row.slot_date,
      row.start_time,
      todayIST,
      nowIST
    ),
    slot: {
      id: row.slot_id,
      slotDate: row.slot_date,
      startTime: formatTimeHHMM(row.start_time),
      endTime: formatTimeHHMM(row.end_time),
    },
    service: {
      id: row.service_id,
      name: row.service_name,
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));

  return {
    appointments,
    pagination: {
      page,
      limit,
      total,
      totalPages,
    },
  };
}

module.exports = {
  createAppointment,
  changeAppointmentStatus,
  listAppointments,
};
