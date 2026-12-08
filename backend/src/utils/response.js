/**
 * Send a standardized JSON success response.
 */
function sendSuccess(res, statusCode = 200, message = 'OK', data = undefined) {
  const payload = {
    success: true,
    message,
  };
  if (data !== undefined) {
    payload.data = data;
  }
  return res.status(statusCode).json(payload);
}

/**
 * Send a standardized JSON error response.
 */
function sendError(res, statusCode = 500, message = 'Internal server error', extras = {}) {
  const payload = {
    success: false,
    message,
  };
  if (extras.errors) {
    payload.errors = extras.errors;
  }
  if (extras.data !== undefined) {
    payload.data = extras.data;
  }
  return res.status(statusCode).json(payload);
}

module.exports = {
  sendSuccess,
  sendError,
};
