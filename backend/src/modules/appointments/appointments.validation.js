const { z } = require('zod');
const { isValidCalendarDate } = require('../../utils/time');

const ALLOWED_STATUS_UPDATES = ['completed', 'no_show', 'cancelled'];
const ALL_APPOINTMENT_STATUSES = ['booked', 'completed', 'cancelled', 'no_show'];
const APPOINTMENT_SOURCES = ['online', 'walk_in'];

const appointmentIdParamSchema = z.object({
  id: z
    .string()
    .regex(/^[1-9][0-9]*$/, 'Appointment id must be a positive integer')
    .transform(Number),
});

const createWalkInSchema = z.object({
  slot_id: z
    .number({
      required_error: 'slot_id is required',
      invalid_type_error: 'slot_id must be a positive integer',
    })
    .int('slot_id must be a positive integer')
    .positive('slot_id must be a positive integer'),
  visitor_name: z
    .string({
      required_error: 'visitor_name is required',
      invalid_type_error: 'visitor_name must be a string',
    })
    .trim()
    .min(2, 'visitor_name must be between 2 and 100 characters')
    .max(100, 'visitor_name must be between 2 and 100 characters'),
  visitor_phone: z
    .preprocess(
      (val) => {
        if (val === undefined || val === null) return null;
        if (typeof val === 'string') {
          const trimmed = val.trim();
          return trimmed === '' ? null : trimmed;
        }
        return val;
      },
      z
        .string({ invalid_type_error: 'visitor_phone must be a string' })
        .regex(/^[6-9][0-9]{9}$/, 'visitor_phone must be a valid 10-digit Indian mobile number')
        .nullable()
    )
    .optional()
    .default(null),
});

const changeAppointmentStatusSchema = z.object({
  status: z.enum(ALLOWED_STATUS_UPDATES, {
    required_error: `Status must be one of: ${ALLOWED_STATUS_UPDATES.join(', ')}`,
    invalid_type_error: `Status must be one of: ${ALLOWED_STATUS_UPDATES.join(', ')}`,
    message: `Status must be one of: ${ALLOWED_STATUS_UPDATES.join(', ')}`,
  }),
  reason: z
    .preprocess(
      (val) => {
        if (val === undefined || val === null) return null;
        if (typeof val === 'string') {
          const trimmed = val.trim();
          return trimmed === '' ? null : trimmed;
        }
        return val;
      },
      z
        .string({ invalid_type_error: 'reason must be a string' })
        .max(255, 'reason must be at most 255 characters')
        .nullable()
    )
    .optional()
    .default(null),
});

const listAppointmentsQuerySchema = z.object({
  date: z
    .string({ invalid_type_error: 'date must be a YYYY-MM-DD string' })
    .refine(isValidCalendarDate, 'date must be a valid calendar date in YYYY-MM-DD format')
    .optional(),
  service_id: z
    .string({ invalid_type_error: 'service_id must be a positive integer' })
    .regex(/^[1-9][0-9]*$/, 'service_id must be a positive integer')
    .transform(Number)
    .optional(),
  slot_id: z
    .string({ invalid_type_error: 'slot_id must be a positive integer' })
    .regex(/^[1-9][0-9]*$/, 'slot_id must be a positive integer')
    .transform(Number)
    .optional(),
  status: z
    .enum(ALL_APPOINTMENT_STATUSES, {
      message: 'Invalid status filter. Must be one of: booked, completed, cancelled, no_show',
    })
    .optional(),
  source: z
    .enum(APPOINTMENT_SOURCES, {
      message: 'Invalid source filter. Must be one of: online, walk_in',
    })
    .optional(),
  page: z
    .string()
    .regex(/^-?\d+$/, 'page must be an integer')
    .transform((val) => Math.max(Number(val), 1))
    .optional()
    .default('1'),
  limit: z
    .string()
    .regex(/^-?\d+$/, 'limit must be an integer')
    .transform((val) => {
      const n = Number(val);
      if (n < 1) return 10;
      return Math.min(n, 50);
    })
    .optional()
    .default('10'),
});

module.exports = {
  ALLOWED_STATUS_UPDATES,
  appointmentIdParamSchema,
  createWalkInSchema,
  changeAppointmentStatusSchema,
  listAppointmentsQuerySchema,
};
