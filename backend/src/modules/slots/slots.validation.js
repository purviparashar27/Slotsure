const { z } = require('zod');
const { isValidCalendarDate } = require('../../utils/time');

const listSlotsQuerySchema = z.object({
  service_id: z
    .string({
      required_error: 'service_id is required',
      invalid_type_error: 'service_id must be a positive integer',
    })
    .regex(/^[1-9][0-9]*$/, 'service_id must be a positive integer')
    .transform(Number),
  date: z
    .string({
      required_error: 'date is required',
      invalid_type_error: 'date must be a YYYY-MM-DD string',
    })
    .refine(isValidCalendarDate, 'date must be a valid calendar date in YYYY-MM-DD format'),
});

module.exports = {
  listSlotsQuerySchema,
};
