const crypto = require('crypto');

const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

/**
 * Generate a short public booking reference like SS-4F7K2M
 * (omits 0, O, 1, I to avoid visual ambiguity).
 * @returns {string}
 */
function generateBookingRef() {
  let code = '';
  for (let i = 0; i < 6; i += 1) {
    code += ALPHABET[crypto.randomInt(0, ALPHABET.length)];
  }
  return `SS-${code}`;
}

module.exports = {
  generateBookingRef,
};
