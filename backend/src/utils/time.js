const istDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const istTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

/**
 * Returns the current IST date and time using server clock.
 * @returns {{ date: string, time: string }} date as YYYY-MM-DD, time as HH:MM:SS
 */
function getNowIST() {
  const now = new Date();
  const date = istDateFormatter.format(now);
  let time = istTimeFormatter.format(now);
  // Intl hour12:false can format midnight as 24:00:00 in some locales/engines
  if (time.startsWith('24:')) {
    time = `00:${time.slice(3)}`;
  }
  return { date, time };
}

/**
 * Validates that a string is YYYY-MM-DD and represents a real calendar date.
 * @param {string} dateStr
 * @returns {boolean}
 */
function isValidCalendarDate(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [year, month, day] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

/**
 * Adds days to a YYYY-MM-DD date string using UTC arithmetic to avoid timezone shifts.
 * @param {string} dateStr
 * @param {number} days
 * @returns {string}
 */
function addDaysToDate(dateStr, days) {
  const [year, month, day] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return dt.toISOString().slice(0, 10);
}

/**
 * Returns weekday index (0 = Sunday .. 6 = Saturday) for a YYYY-MM-DD date.
 * @param {string} dateStr
 * @returns {number}
 */
function getDayOfWeek(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/**
 * Returns human-readable weekday name for day_of_week (0..6).
 * @param {number} dayOfWeek
 * @returns {string}
 */
function getDayName(dayOfWeek) {
  return DAY_NAMES[dayOfWeek] || 'Unknown';
}

/**
 * Strips seconds from HH:MM:SS -> HH:MM.
 * @param {string} timeStr
 * @returns {string}
 */
function formatTimeHHMM(timeStr) {
  return typeof timeStr === 'string' ? timeStr.slice(0, 5) : timeStr;
}

/**
 * Converts HH:MM or HH:MM:SS into minutes since midnight.
 * @param {string} timeStr
 * @returns {number}
 */
function timeToMinutes(timeStr) {
  const [hours, minutes] = timeStr.split(':').map(Number);
  return hours * 60 + minutes;
}

/**
 * Converts minutes since midnight into HH:MM:00.
 * @param {number} totalMinutes
 * @returns {string}
 */
function minutesToTimeHHMMSS(totalMinutes) {
  const hours = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const minutes = String(totalMinutes % 60).padStart(2, '0');
  return `${hours}:${minutes}:00`;
}

module.exports = {
  getNowIST,
  isValidCalendarDate,
  addDaysToDate,
  getDayOfWeek,
  getDayName,
  formatTimeHHMM,
  timeToMinutes,
  minutesToTimeHHMMSS,
};
