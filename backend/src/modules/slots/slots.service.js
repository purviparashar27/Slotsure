const pool = require('../../config/db');
const AppError = require('../../utils/AppError');
const { getNowIST, addDaysToDate, formatTimeHHMM } = require('../../utils/time');
const { generateSlotsForService } = require('../../utils/slotGenerator');

function computeTimeState(slotDate, startTime, endTime, todayIST, nowIST) {
  if (slotDate < todayIST || (slotDate === todayIST && endTime <= nowIST)) {
    return 'ended';
  }
  if (slotDate === todayIST && startTime <= nowIST && nowIST < endTime) {
    return 'running';
  }
  return 'upcoming';
}

/**
 * List slots of an owned service for a specific date, generating missing slots on demand
 * when the date is inside the booking window and the service is active.
 */
async function listSlots(providerId, serviceId, date) {
  const [serviceRows] = await pool.query(
    `SELECT sv.id, sv.name, sv.slot_duration_min, sv.capacity_per_slot, sv.is_active,
            p.advance_booking_days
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
  const { date: todayIST, time: nowIST } = getNowIST();
  const maxDate = addDaysToDate(todayIST, Number(service.advance_booking_days));

  if (date >= todayIST && date <= maxDate && Boolean(service.is_active)) {
    await generateSlotsForService(pool, service, date, date);
  }

  const [slotRows] = await pool.query(
    `SELECT id, start_time, end_time, capacity, booked_count, status
     FROM slots
     WHERE service_id = ? AND slot_date = ?
     ORDER BY start_time ASC`,
    [serviceId, date]
  );

  const slots = slotRows.map((slot) => {
    const availableSeats =
      slot.status === 'open' ? Math.max(slot.capacity - slot.booked_count, 0) : 0;
    const timeState = computeTimeState(
      date,
      slot.start_time,
      slot.end_time,
      todayIST,
      nowIST
    );
    const canAddWalkIn =
      slot.status === 'open' && timeState !== 'ended' && availableSeats > 0;

    return {
      id: slot.id,
      startTime: formatTimeHHMM(slot.start_time),
      endTime: formatTimeHHMM(slot.end_time),
      capacity: slot.capacity,
      bookedCount: slot.booked_count,
      availableSeats,
      status: slot.status,
      timeState,
      canAddWalkIn,
    };
  });

  return {
    service: {
      id: service.id,
      name: service.name,
      slotDurationMin: service.slot_duration_min,
      capacityPerSlot: service.capacity_per_slot,
      isActive: Boolean(service.is_active),
    },
    date,
    slots,
  };
}

/**
 * Close a single open, non-ended slot, cancelling its booked appointments if confirm is true.
 */
async function closeSlot(providerId, slotId, { confirm, reason }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [rows] = await conn.query(
      `SELECT s.id, s.slot_date, s.end_time, s.status, s.booked_count
       FROM slots s
       JOIN services sv ON sv.id = s.service_id
       WHERE s.id = ? AND sv.provider_id = ?
       FOR UPDATE OF s`,
      [slotId, providerId]
    );

    const slot = rows[0];
    if (!slot) {
      throw new AppError(404, 'Slot not found');
    }

    if (slot.status === 'closed') {
      throw new AppError(400, 'This slot is already closed');
    }

    const { date: todayIST, time: nowIST } = getNowIST();
    if (slot.slot_date < todayIST || (slot.slot_date === todayIST && slot.end_time <= nowIST)) {
      throw new AppError(400, 'Cannot close a slot that has already ended');
    }

    const bookedCount = Number(slot.booked_count);
    if (bookedCount > 0 && confirm !== true) {
      await conn.rollback();
      throw new AppError(
        409,
        `This slot has ${bookedCount} booked appointment(s). Send confirm: true to cancel them and close the slot.`,
        { data: { bookedCount } }
      );
    }

    if (bookedCount > 0) {
      await conn.query(
        `UPDATE appointments
         SET status = 'cancelled', cancelled_by = 'provider', cancel_reason = ?
         WHERE slot_id = ? AND status = 'booked'`,
        [reason, slotId]
      );
    }

    await conn.query("UPDATE slots SET status = 'closed', booked_count = 0 WHERE id = ?", [
      slotId,
    ]);

    await conn.commit();

    return {
      slotId: slot.id,
      status: 'closed',
      appointmentsCancelled: bookedCount,
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Close all open, non-ended slots of an owned service for a specific date.
 */
async function closeDay(providerId, serviceId, { date, confirm, reason }) {
  const { date: todayIST, time: nowIST } = getNowIST();
  if (date < todayIST) {
    throw new AppError(400, 'Date cannot be in the past');
  }

  const [serviceRows] = await pool.query(
    'SELECT id FROM services WHERE id = ? AND provider_id = ? LIMIT 1',
    [serviceId, providerId]
  );

  if (serviceRows.length === 0) {
    throw new AppError(404, 'Service not found');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [slotRows] = await conn.query(
      `SELECT id, status, booked_count, end_time
       FROM slots
       WHERE service_id = ? AND slot_date = ?
       ORDER BY id ASC
       FOR UPDATE`,
      [serviceId, date]
    );

    if (slotRows.length === 0) {
      throw new AppError(404, 'No slots found for this date');
    }

    const slotsToCloseList = slotRows.filter(
      (s) => s.status === 'open' && !(date === todayIST && s.end_time <= nowIST)
    );
    const slotsSkipped = slotRows.length - slotsToCloseList.length;
    const slotsToClose = slotsToCloseList.length;

    const bookedTotal = slotsToCloseList.reduce(
      (sum, s) => sum + Number(s.booked_count),
      0
    );

    if (bookedTotal > 0 && confirm !== true) {
      await conn.rollback();
      throw new AppError(
        409,
        `This day has ${bookedTotal} booked appointment(s) across ${slotsToClose} slot(s). Send confirm: true to cancel them and close the day.`,
        { data: { slotsToClose, bookedCount: bookedTotal } }
      );
    }

    if (slotsToClose > 0) {
      const slotIds = slotsToCloseList.map((s) => s.id);
      const placeholders = slotIds.map(() => '?').join(', ');

      if (bookedTotal > 0) {
        await conn.query(
          `UPDATE appointments
           SET status = 'cancelled', cancelled_by = 'provider', cancel_reason = ?
           WHERE slot_id IN (${placeholders}) AND status = 'booked'`,
          [reason, ...slotIds]
        );
      }

      await conn.query(
        `UPDATE slots SET status = 'closed', booked_count = 0 WHERE id IN (${placeholders})`,
        slotIds
      );
    }

    await conn.commit();

    return {
      serviceId,
      date,
      slotsClosed: slotsToClose,
      appointmentsCancelled: bookedTotal,
      slotsSkipped,
    };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

module.exports = {
  listSlots,
  closeSlot,
  closeDay,
};
