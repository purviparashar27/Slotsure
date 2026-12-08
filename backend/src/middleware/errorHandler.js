const AppError = require('../utils/AppError');
const { sendError } = require('../utils/response');

/**
 * Global Express error handling middleware.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  if (err instanceof AppError) {
    return sendError(res, err.statusCode, err.message, {
      errors: err.errors,
      data: err.data,
    });
  }

  // Handle malformed JSON request bodies cleanly
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return sendError(res, 400, 'Invalid JSON payload');
  }

  console.error('Unhandled server error:', err);
  return sendError(res, 500, 'Internal server error');
}

module.exports = errorHandler;
