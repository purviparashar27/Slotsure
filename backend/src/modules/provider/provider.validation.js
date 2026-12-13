const { z } = require('zod');
const { PROVIDER_TYPES } = require('../auth/auth.validation');
const { isValidCalendarDate } = require('../../utils/time');

const updateProviderProfileSchema = z
  .object({
    name: z
      .string({ invalid_type_error: 'Name must be a string' })
      .trim()
      .min(2, 'Name must be between 2 and 150 characters')
      .max(150, 'Name must be between 2 and 150 characters')
      .optional(),
    provider_type: z
      .enum(PROVIDER_TYPES, {
        invalid_type_error: `Provider type must be one of: ${PROVIDER_TYPES.join(', ')}`,
        message: `Provider type must be one of: ${PROVIDER_TYPES.join(', ')}`,
      })
      .optional(),
    address: z
      .string({ invalid_type_error: 'Address must be a string' })
      .trim()
      .min(5, 'Address must be between 5 and 500 characters')
      .max(500, 'Address must be between 5 and 500 characters')
      .optional(),
    city: z
      .string({ invalid_type_error: 'City must be a string' })
      .trim()
      .min(2, 'City must be between 2 and 100 characters')
      .max(100, 'City must be between 2 and 100 characters')
      .optional(),
    pincode: z
      .string({ invalid_type_error: 'Pincode must be a string' })
      .trim()
      .regex(/^[1-9][0-9]{5}$/, 'Pincode must be a valid 6-digit Indian pincode')
      .optional(),
    contact_phone: z
      .preprocess(
        (val) => {
          if (val === undefined) return undefined;
          if (val === null) return null;
          if (typeof val === 'string') {
            const trimmed = val.trim();
            return trimmed === '' ? null : trimmed;
          }
          return val;
        },
        z
          .string({ invalid_type_error: 'Contact phone must be a string' })
          .regex(/^[0-9]{10,15}$/, 'Contact phone must be 10 to 15 digits')
          .nullable()
      )
      .optional(),
    advance_booking_days: z
      .number({ invalid_type_error: 'Advance booking days must be an integer' })
      .int('Advance booking days must be an integer')
      .min(1, 'Advance booking days must be between 1 and 60')
      .max(60, 'Advance booking days must be between 1 and 60')
      .optional(),
    cancel_cutoff_minutes: z
      .number({ invalid_type_error: 'Cancel cutoff minutes must be an integer' })
      .int('Cancel cutoff minutes must be an integer')
      .min(0, 'Cancel cutoff minutes must be between 0 and 1440')
      .max(1440, 'Cancel cutoff minutes must be between 0 and 1440')
      .optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required',
  });

const dashboardQuerySchema = z.object({
  date: z
    .string({ invalid_type_error: 'date must be a YYYY-MM-DD string' })
    .refine(isValidCalendarDate, 'date must be a valid calendar date in YYYY-MM-DD format')
    .optional(),
  service_id: z
    .string({ invalid_type_error: 'service_id must be a positive integer' })
    .regex(/^[1-9][0-9]*$/, 'service_id must be a positive integer')
    .transform(Number)
    .optional(),
});

module.exports = {
  updateProviderProfileSchema,
  dashboardQuerySchema,
};
