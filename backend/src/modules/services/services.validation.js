const { z } = require('zod');
const { getDayName } = require('../../utils/time');

const serviceIdParamSchema = z.object({
  id: z
    .string()
    .regex(/^[1-9][0-9]*$/, 'Service id must be a positive integer')
    .transform(Number),
});

const listServicesQuerySchema = z.object({
  is_active: z
    .enum(['true', 'false'], {
      message: 'is_active must be true or false',
    })
    .transform((val) => val === 'true')
    .optional(),
});

const descriptionField = z.preprocess((val) => {
  if (val === undefined) return undefined;
  if (val === null) return null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return trimmed === '' ? null : trimmed;
  }
  return val;
}, z.string({ invalid_type_error: 'Description must be a string' }).max(1000, 'Description must be at most 1000 characters').nullable());

const createServiceSchema = z.object({
  name: z
    .string({
      required_error: 'Service name is required',
      invalid_type_error: 'Service name must be a string',
    })
    .trim()
    .min(2, 'Service name must be between 2 and 120 characters')
    .max(120, 'Service name must be between 2 and 120 characters'),
  description: descriptionField.optional().default(null),
  slot_duration_min: z
    .number({
      required_error: 'Slot duration is required',
      invalid_type_error: 'Slot duration must be an integer',
    })
    .int('Slot duration must be an integer')
    .min(5, 'Slot duration must be between 5 and 240 minutes')
    .max(240, 'Slot duration must be between 5 and 240 minutes'),
  capacity_per_slot: z
    .number({
      invalid_type_error: 'Capacity per slot must be an integer',
    })
    .int('Capacity per slot must be an integer')
    .min(1, 'Capacity per slot must be between 1 and 50')
    .max(50, 'Capacity per slot must be between 1 and 50')
    .optional()
    .default(1),
});

const updateServiceSchema = z
  .object({
    name: z
      .string({ invalid_type_error: 'Service name must be a string' })
      .trim()
      .min(2, 'Service name must be between 2 and 120 characters')
      .max(120, 'Service name must be between 2 and 120 characters')
      .optional(),
    description: descriptionField.optional(),
    slot_duration_min: z
      .number({ invalid_type_error: 'Slot duration must be an integer' })
      .int('Slot duration must be an integer')
      .min(5, 'Slot duration must be between 5 and 240 minutes')
      .max(240, 'Slot duration must be between 5 and 240 minutes')
      .optional(),
    capacity_per_slot: z
      .number({ invalid_type_error: 'Capacity per slot must be an integer' })
      .int('Capacity per slot must be an integer')
      .min(1, 'Capacity per slot must be between 1 and 50')
      .max(50, 'Capacity per slot must be between 1 and 50')
      .optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: 'At least one field is required',
  });

const toggleServiceActiveSchema = z.object({
  is_active: z.boolean({
    required_error: 'is_active is required',
    invalid_type_error: 'is_active must be a boolean',
  }),
});

const TIME_24H_REGEX = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

const scheduleSessionSchema = z
  .object({
    day_of_week: z
      .number({
        required_error: 'day_of_week is required',
        invalid_type_error: 'day_of_week must be an integer between 0 and 6',
      })
      .int('day_of_week must be an integer between 0 and 6')
      .min(0, 'day_of_week must be between 0 and 6')
      .max(6, 'day_of_week must be between 0 and 6'),
    open_time: z
      .string({
        required_error: 'open_time is required',
        invalid_type_error: 'open_time must be a string in HH:MM format',
      })
      .regex(TIME_24H_REGEX, 'open_time must be in HH:MM 24-hour format'),
    close_time: z
      .string({
        required_error: 'close_time is required',
        invalid_type_error: 'close_time must be a string in HH:MM format',
      })
      .regex(TIME_24H_REGEX, 'close_time must be in HH:MM 24-hour format'),
  })
  .superRefine((session, ctx) => {
    if (session.open_time >= session.close_time) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['open_time'],
        message: `${getDayName(session.day_of_week)} session ${session.open_time}-${session.close_time}: open_time must be earlier than close_time`,
      });
    }
  });

const replaceScheduleSchema = z.object({
  sessions: z
    .array(scheduleSessionSchema, {
      required_error: 'sessions is required',
      invalid_type_error: 'sessions must be an array',
    })
    .max(28, 'At most 28 sessions are allowed'),
});

module.exports = {
  serviceIdParamSchema,
  listServicesQuerySchema,
  createServiceSchema,
  updateServiceSchema,
  toggleServiceActiveSchema,
  replaceScheduleSchema,
};
