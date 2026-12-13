const { z } = require('zod');
const { isValidCalendarDate } = require('../../utils/time');

const slotIdParamSchema = z.object({
  id: z
    .string()
    .regex(/^[1-9][0-9]*$/, 'Slot id must be a positive integer')
    .transform(Number),
});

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

const reasonField = z
  .preprocess(
    (val) => {
      if (val === undefined || val === null) return 'Slot closed by provider';
      if (typeof val === 'string') {
        const trimmed = val.trim();
        return trimmed === '' ? 'Slot closed by provider' : trimmed;
      }
      return val;
    },
    z
      .string({ invalid_type_error: 'reason must be a string' })
      .max(255, 'reason must be at most 255 characters')
  )
  .optional()
  .default('Slot closed by provider');

const closeSlotSchema = z.object({
  confirm: z
    .boolean({ invalid_type_error: 'confirm must be a boolean' })
    .optional()
    .default(false),
  reason: reasonField,
});

const closeDaySchema = z.object({
  date: z
    .string({
      required_error: 'date is required',
      invalid_type_error: 'date must be a YYYY-MM-DD string',
    })
    .refine(isValidCalendarDate, 'date must be a valid calendar date in YYYY-MM-DD format'),
  confirm: z
    .boolean({ invalid_type_error: 'confirm must be a boolean' })
    .optional()
    .default(false),
  reason: reasonField,
});

module.exports = {
  slotIdParamSchema,
  listSlotsQuerySchema,
  closeSlotSchema,
  closeDaySchema,
};
