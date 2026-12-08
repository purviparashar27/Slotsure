const {
  getNowIST,
  addDaysToDate,
  getDayOfWeek,
  timeToMinutes,
  minutesToTimeHHMMSS,
} = require('./time');

/**
 * Generate slots from a service's weekly schedule within [fromDate, toDate],
 * clamped to [todayIST, todayIST + advance_booking_days].
 * Safe to call repeatedly or concurrently via INSERT IGNORE + uq_slot.
 *
 * @param {import('mysql2/promise').Pool | import('mysql2/promise').PoolConnection} conn
 * @param {{ id: number, slot_duration_min: number, capacity_per_slot: number, advance_booking_days: number }} service
 * @param {string} fromDate YYYY-MM-DD
 * @param {string} toDate YYYY-MM-DD
 * @returns {Promise<number>} number of newly inserted slots
 */
async function generateSlotsForService(conn, service, fromDate, toDate) {
  const { date: todayIST, time: nowIST } = getNowIST();
  const maxDate = addDaysToDate(todayIST, Number(service.advance_booking_days));

  const effectiveFrom = fromDate > todayIST ? fromDate : todayIST;
  const effectiveTo = toDate < maxDate ? toDate : maxDate;

  if (effectiveFrom > effectiveTo) {
    return 0;
  }

  const [scheduleRows] = await conn.query(
    `SELECT day_of_week, open_time, close_time
     FROM schedules
     WHERE service_id = ?
     ORDER BY day_of_week ASC, open_time ASC`,
    [service.id]
  );

  if (scheduleRows.length === 0) {
    return 0;
  }

  const sessionsByDay = new Map();
  for (const row of scheduleRows) {
    if (!sessionsByDay.has(row.day_of_week)) {
      sessionsByDay.set(row.day_of_week, []);
    }
    sessionsByDay.get(row.day_of_week).push({
      openMin: timeToMinutes(row.open_time),
      closeMin: timeToMinutes(row.close_time),
    });
  }

  const duration = Number(service.slot_duration_min);
  const capacity = Number(service.capacity_per_slot);
  const placeholders = [];
  const params = [];

  for (let currentDate = effectiveFrom; currentDate <= effectiveTo; currentDate = addDaysToDate(currentDate, 1)) {
    const weekday = getDayOfWeek(currentDate);
    const daySessions = sessionsByDay.get(weekday);
    if (!daySessions || daySessions.length === 0) {
      continue;
    }

    for (const session of daySessions) {
      for (let t = session.openMin; t + duration <= session.closeMin; t += duration) {
        const startTime = minutesToTimeHHMMSS(t);
        const endTime = minutesToTimeHHMMSS(t + duration);

        // Skip slots that have already ended today; slots running right now are still created
        if (currentDate === todayIST && endTime <= nowIST) {
          continue;
        }

        placeholders.push("(?, ?, ?, ?, ?, 0, 'open')");
        params.push(service.id, currentDate, startTime, endTime, capacity);
      }
    }
  }

  if (placeholders.length === 0) {
    return 0;
  }

  const [result] = await conn.query(
    `INSERT IGNORE INTO slots (service_id, slot_date, start_time, end_time, capacity, booked_count, status)
     VALUES ${placeholders.join(', ')}`,
    params
  );

  return Number(result.affectedRows || 0);
}

module.exports = {
  generateSlotsForService,
};
