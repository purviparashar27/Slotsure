const { z } = require('zod');

const PROVIDER_TYPES = ['clinic', 'diagnostic_lab', 'government_office', 'other'];

const registerProviderSchema = z.object({
  full_name: z
    .string({
      required_error: 'Full name is required',
      invalid_type_error: 'Full name must be a string',
    })
    .trim()
    .min(2, 'Full name must be between 2 and 100 characters')
    .max(100, 'Full name must be between 2 and 100 characters'),
  email: z
    .string({
      required_error: 'Email is required',
      invalid_type_error: 'Email must be a string',
    })
    .trim()
    .toLowerCase()
    .email('Email must be a valid email address')
    .max(150, 'Email must be at most 150 characters'),
  phone: z
    .string({
      required_error: 'Phone is required',
      invalid_type_error: 'Phone must be a string',
    })
    .trim()
    .regex(/^[6-9][0-9]{9}$/, 'Phone must be a valid 10-digit Indian mobile number'),
  password: z
    .string({
      required_error: 'Password is required',
      invalid_type_error: 'Password must be a string',
    })
    .min(8, 'Password must be between 8 and 72 characters')
    .max(72, 'Password must be between 8 and 72 characters')
    .regex(/[a-zA-Z]/, 'Password must contain at least one letter')
    .regex(/[0-9]/, 'Password must contain at least one digit'),
  provider_name: z
    .string({
      required_error: 'Provider name is required',
      invalid_type_error: 'Provider name must be a string',
    })
    .trim()
    .min(2, 'Provider name must be between 2 and 150 characters')
    .max(150, 'Provider name must be between 2 and 150 characters'),
  provider_type: z.enum(PROVIDER_TYPES, {
    required_error: 'Provider type is required',
    invalid_type_error: `Provider type must be one of: ${PROVIDER_TYPES.join(', ')}`,
    message: `Provider type must be one of: ${PROVIDER_TYPES.join(', ')}`,
  }),
  address: z
    .string({
      required_error: 'Address is required',
      invalid_type_error: 'Address must be a string',
    })
    .trim()
    .min(5, 'Address must be between 5 and 500 characters')
    .max(500, 'Address must be between 5 and 500 characters'),
  city: z
    .string({
      required_error: 'City is required',
      invalid_type_error: 'City must be a string',
    })
    .trim()
    .min(2, 'City must be between 2 and 100 characters')
    .max(100, 'City must be between 2 and 100 characters'),
  pincode: z
    .string({
      required_error: 'Pincode is required',
      invalid_type_error: 'Pincode must be a string',
    })
    .trim()
    .regex(/^[1-9][0-9]{5}$/, 'Pincode must be a valid 6-digit Indian pincode'),
  contact_phone: z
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
        .string({ invalid_type_error: 'Contact phone must be a string' })
        .regex(/^[0-9]{10,15}$/, 'Contact phone must be 10 to 15 digits')
        .nullable()
    )
    .optional()
    .default(null),
});

const loginSchema = z.object({
  email: z
    .string({
      required_error: 'Email is required',
      invalid_type_error: 'Email must be a string',
    })
    .trim()
    .toLowerCase()
    .min(1, 'Email is required'),
  password: z
    .string({
      required_error: 'Password is required',
      invalid_type_error: 'Password must be a string',
    })
    .min(1, 'Password is required'),
});

module.exports = {
  PROVIDER_TYPES,
  registerProviderSchema,
  loginSchema,
};
