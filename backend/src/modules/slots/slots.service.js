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

module.exports = {
  listSlots,
};
