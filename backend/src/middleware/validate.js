const AppError = require('../utils/AppError');

/**
 * Validate request data against a Zod schema and strip unknown fields.
 * @param {import('zod').ZodTypeAny} schema
 * @param {'body'|'query'|'params'} [source='body']
 */
function validate(schema, source = 'body') {
  return (req, res, next) => {
    const input = req[source] && typeof req[source] === 'object' ? req[source] : {};
    const result = schema.safeParse(input);

    if (!result.success) {
      const errors = result.error.issues.map((issue) => ({
        field: issue.path.length > 0 ? issue.path.join('.') : source,
        message: issue.message,
      }));
      return next(new AppError(400, 'Validation failed', { errors }));
    }

    req[source] = result.data;
    return next();
  };
}

module.exports = validate;
