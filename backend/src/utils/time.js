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

module.exports = {
  getNowIST,
};
