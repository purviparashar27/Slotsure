class AppError extends Error {
  /**
   * @param {number} statusCode
   * @param {string} message
   * @param {{ errors?: Array<{ field: string, message: string }>, data?: object }} [options]
   */
  constructor(statusCode, message, options = {}) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = true;
    if (options.errors) {
      this.errors = options.errors;
    }
    if (options.data !== undefined) {
      this.data = options.data;
    }
    Error.captureStackTrace(this, this.constructor);
  }
}

module.exports = AppError;
