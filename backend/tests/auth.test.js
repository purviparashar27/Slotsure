process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_jwt_secret_for_jest_suite';
process.env.JWT_EXPIRES_IN = '7d';

const request = require('supertest');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

jest.mock('../src/config/db', () => ({
  query: jest.fn(),
  getConnection: jest.fn(),
}));

const pool = require('../src/config/db');
const app = require('../src/app');
const { authorizeRoles, attachProvider } = require('../src/middleware/auth');

function createMockConn() {
  return {
    beginTransaction: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
  };
}

describe('Health Check', () => {
  it('GET /api/health returns 200 OK', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, message: 'OK' });
  });
});

describe('Auth APIs 1-4', () => {
  const validRegistration = {
    full_name: '  Dr. Anita Verma  ',
    email: '  Anita@CityCareClinic.IN ',
    phone: '9876543210',
    password: 'Clinic@123',
    provider_name: '  City Care Clinic ',
    provider_type: 'clinic',
    address: '12, MG Road, Vijay Nagar',
    city: 'Indore',
    pincode: '452010',
    contact_phone: '7312345678',
    unknown_field: 'should_be_ignored',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('API 1: POST /api/v1/auth/register-provider', () => {
    it('registers provider in a transaction, normalizes email, strips unknown fields, and does not auto-login', async () => {
      const conn = createMockConn();
      pool.query.mockResolvedValueOnce([[]]);
      pool.getConnection.mockResolvedValueOnce(conn);
      conn.query
        .mockResolvedValueOnce([{ insertId: 1 }])
        .mockResolvedValueOnce([{ insertId: 10 }]);

      const res = await request(app)
        .post('/api/v1/auth/register-provider')
        .send(validRegistration);

      expect(res.status).toBe(201);
      expect(res.headers['set-cookie']).toBeUndefined();
      expect(res.body).toEqual({
        success: true,
        message: 'Provider registered successfully. Please log in.',
        data: {
          userId: 1,
          providerId: 10,
          fullName: 'Dr. Anita Verma',
          email: 'anita@citycareclinic.in',
          role: 'provider',
          providerName: 'City Care Clinic',
        },
      });
      expect(conn.beginTransaction).toHaveBeenCalledTimes(1);
      expect(conn.commit).toHaveBeenCalledTimes(1);
      expect(conn.rollback).not.toHaveBeenCalled();
      expect(conn.release).toHaveBeenCalledTimes(1);
      // Verify unknown field was not passed to SQL
      const userInsertParams = conn.query.mock.calls[0][1];
      expect(userInsertParams[1]).toBe('anita@citycareclinic.in');
      expect(userInsertParams).not.toContain('should_be_ignored');
    });

    it('rejects password longer than 72 characters with 400 (Edge Case 11)', async () => {
      const res = await request(app)
        .post('/api/v1/auth/register-provider')
        .send({
          ...validRegistration,
          password: `A1${'a'.repeat(71)}`,
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.message).toBe('Validation failed');
      expect(res.body.errors.some((e) => e.field === 'password')).toBe(true);
    });

    it('returns 400 with field errors for invalid phone, pincode, and provider_type', async () => {
      const res = await request(app)
        .post('/api/v1/auth/register-provider')
        .send({
          ...validRegistration,
          phone: '1234567890',
          pincode: '052010',
          provider_type: 'hospital',
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      const fields = res.body.errors.map((e) => e.field);
      expect(fields).toEqual(expect.arrayContaining(['phone', 'pincode', 'provider_type']));
    });

    it('returns 409 when email already exists in pre-check', async () => {
      pool.query.mockResolvedValueOnce([[{ email: 'anita@citycareclinic.in', phone: '9999999999' }]]);

      const res = await request(app)
        .post('/api/v1/auth/register-provider')
        .send(validRegistration);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        success: false,
        message: 'Email is already registered',
      });
    });

    it('handles ER_DUP_ENTRY on concurrent registrations (Edge Case 7)', async () => {
      const conn = createMockConn();
      pool.query.mockResolvedValueOnce([[]]);
      pool.getConnection.mockResolvedValueOnce(conn);
      const dupErr = new Error("Duplicate entry '9876543210' for key 'uq_users_phone'");
      dupErr.code = 'ER_DUP_ENTRY';
      dupErr.sqlMessage = "Duplicate entry '9876543210' for key 'uq_users_phone'";
      conn.query.mockRejectedValueOnce(dupErr);

      const res = await request(app)
        .post('/api/v1/auth/register-provider')
        .send(validRegistration);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        success: false,
        message: 'Phone number is already registered',
      });
      expect(conn.rollback).toHaveBeenCalledTimes(1);
      expect(conn.release).toHaveBeenCalledTimes(1);
    });

    it('rolls back user insert if provider insert fails (Edge Case 8)', async () => {
      const conn = createMockConn();
      pool.query.mockResolvedValueOnce([[]]);
      pool.getConnection.mockResolvedValueOnce(conn);
      conn.query
        .mockResolvedValueOnce([{ insertId: 5 }])
        .mockRejectedValueOnce(new Error('DB failure on providers insert'));

      const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
      const res = await request(app)
        .post('/api/v1/auth/register-provider')
        .send(validRegistration);
      consoleSpy.mockRestore();

      expect(res.status).toBe(500);
      expect(res.body).toEqual({
        success: false,
        message: 'Internal server error',
      });
      expect(conn.rollback).toHaveBeenCalledTimes(1);
      expect(conn.commit).not.toHaveBeenCalled();
      expect(conn.release).toHaveBeenCalledTimes(1);
    });
  });

  describe('API 2: POST /api/v1/auth/login', () => {
    it('logs in provider, sets 7-day httpOnly cookie, and returns 7-day JWT', async () => {
      const passwordHash = await bcrypt.hash('Clinic@123', 10);
      pool.query
        .mockResolvedValueOnce([
          [
            {
              id: 1,
              full_name: 'Dr. Anita Verma',
              email: 'anita@citycareclinic.in',
              phone: '9876543210',
              password_hash: passwordHash,
              role: 'provider',
              is_active: 1,
            },
          ],
        ])
        .mockResolvedValueOnce([
          [
            {
              id: 1,
              name: 'City Care Clinic',
              provider_type: 'clinic',
              city: 'Indore',
              is_active: 1,
            },
          ],
        ]);

      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: '  ANITA@citycareclinic.in ', password: 'Clinic@123' });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe('Login successful.');
      expect(res.body.data.user).toEqual({
        userId: 1,
        fullName: 'Dr. Anita Verma',
        email: 'anita@citycareclinic.in',
        phone: '9876543210',
        role: 'provider',
      });
      expect(res.body.data.provider).toEqual({
        id: 1,
        name: 'City Care Clinic',
        providerType: 'clinic',
        city: 'Indore',
      });

      const decoded = jwt.verify(res.body.data.token, process.env.JWT_SECRET);
      expect(decoded.id).toBe(1);
      expect(decoded.role).toBe('provider');
      expect(decoded.exp - decoded.iat).toBe(7 * 24 * 60 * 60);

      const cookies = res.headers['set-cookie'];
      expect(cookies).toBeDefined();
      expect(cookies[0]).toContain('token=');
      expect(cookies[0]).toContain('HttpOnly');
      expect(cookies[0]).toContain('Max-Age=604800');
    });

    it('returns identical 401 for wrong email and wrong password (Edge Case 9)', async () => {
      const passwordHash = await bcrypt.hash('Clinic@123', 10);

      // Wrong email
      pool.query.mockResolvedValueOnce([[]]);
      const resWrongEmail = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'missing@citycareclinic.in', password: 'Clinic@123' });

      // Wrong password
      pool.query.mockResolvedValueOnce([
        [
          {
            id: 1,
            full_name: 'Dr. Anita Verma',
            email: 'anita@citycareclinic.in',
            phone: '9876543210',
            password_hash: passwordHash,
            role: 'provider',
            is_active: 1,
          },
        ],
      ]);
      const resWrongPassword = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'anita@citycareclinic.in', password: 'WrongPassword1' });

      expect(resWrongEmail.status).toBe(401);
      expect(resWrongPassword.status).toBe(401);
      expect(resWrongEmail.body).toEqual({
        success: false,
        message: 'Invalid email or password',
      });
      expect(resWrongPassword.body).toEqual(resWrongEmail.body);
    });

    it('returns 403 when user or provider is deactivated', async () => {
      const passwordHash = await bcrypt.hash('Clinic@123', 10);

      pool.query.mockResolvedValueOnce([
        [
          {
            id: 1,
            full_name: 'Dr. Anita Verma',
            email: 'anita@citycareclinic.in',
            phone: '9876543210',
            password_hash: passwordHash,
            role: 'provider',
            is_active: 0,
          },
        ],
      ]);
      const resDeactivatedUser = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'anita@citycareclinic.in', password: 'Clinic@123' });

      expect(resDeactivatedUser.status).toBe(403);
      expect(resDeactivatedUser.body.message).toBe('Account is deactivated');

      pool.query
        .mockResolvedValueOnce([
          [
            {
              id: 1,
              full_name: 'Dr. Anita Verma',
              email: 'anita@citycareclinic.in',
              phone: '9876543210',
              password_hash: passwordHash,
              role: 'provider',
              is_active: 1,
            },
          ],
        ])
        .mockResolvedValueOnce([
          [
            {
              id: 1,
              name: 'City Care Clinic',
              provider_type: 'clinic',
              city: 'Indore',
              is_active: 0,
            },
          ],
        ]);
      const resDeactivatedProvider = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'anita@citycareclinic.in', password: 'Clinic@123' });

      expect(resDeactivatedProvider.status).toBe(403);
      expect(resDeactivatedProvider.body.message).toBe('Provider account is deactivated');
    });

    it('returns 400 when fields are missing', async () => {
      const res = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'anita@citycareclinic.in' });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });
  });

  describe('API 3: POST /api/v1/auth/logout', () => {
    it('clears the token cookie even without authentication', async () => {
      const res = await request(app).post('/api/v1/auth/logout');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        message: 'Logged out successfully.',
      });
      const cookies = res.headers['set-cookie'];
      expect(cookies).toBeDefined();
      expect(cookies[0]).toContain('token=;');
    });
  });

  describe('API 4: GET /api/v1/auth/me & Auth Middleware', () => {
    it('returns 401 when no token is provided (Edge Case 30)', async () => {
      const res = await request(app).get('/api/v1/auth/me');
      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        success: false,
        message: 'Authentication required',
      });
    });

    it('returns 401 when token is expired or invalid (Edge Case 30)', async () => {
      const expiredToken = jwt.sign({ id: 1, role: 'provider' }, process.env.JWT_SECRET, {
        expiresIn: -10,
      });

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${expiredToken}`);

      expect(res.status).toBe(401);
      expect(res.body).toEqual({
        success: false,
        message: 'Invalid or expired token',
      });
    });

    it('returns 403 when user is deactivated after token issuance (Edge Case 10)', async () => {
      const validToken = jwt.sign({ id: 1, role: 'provider' }, process.env.JWT_SECRET, {
        expiresIn: '7d',
      });

      pool.query.mockResolvedValueOnce([
        [
          {
            id: 1,
            full_name: 'Dr. Anita Verma',
            email: 'anita@citycareclinic.in',
            phone: '9876543210',
            role: 'provider',
            is_active: 0,
          },
        ],
      ]);

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Authorization', `Bearer ${validToken}`);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        success: false,
        message: 'Account is deactivated',
      });
    });

    it('returns user and provider via Bearer token or cookie', async () => {
      const validToken = jwt.sign({ id: 1, role: 'provider' }, process.env.JWT_SECRET, {
        expiresIn: '7d',
      });

      pool.query
        .mockResolvedValueOnce([
          [
            {
              id: 1,
              full_name: 'Dr. Anita Verma',
              email: 'anita@citycareclinic.in',
              phone: '9876543210',
              role: 'provider',
              is_active: 1,
            },
          ],
        ])
        .mockResolvedValueOnce([
          [
            {
              id: 1,
              name: 'City Care Clinic',
              provider_type: 'clinic',
              city: 'Indore',
              advance_booking_days: 7,
              cancel_cutoff_minutes: 60,
            },
          ],
        ]);

      const res = await request(app)
        .get('/api/v1/auth/me')
        .set('Cookie', [`token=${validToken}`]);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        message: 'User retrieved.',
        data: {
          user: {
            userId: 1,
            fullName: 'Dr. Anita Verma',
            email: 'anita@citycareclinic.in',
            phone: '9876543210',
            role: 'provider',
          },
          provider: {
            id: 1,
            name: 'City Care Clinic',
            providerType: 'clinic',
            city: 'Indore',
            advanceBookingDays: 7,
            cancelCutoffMinutes: 60,
          },
        },
      });
    });

    it('authorizeRoles and attachProvider enforce role and provider status', async () => {
      const next = jest.fn();
      authorizeRoles('provider')({ user: { role: 'visitor' } }, {}, next);
      expect(next).toHaveBeenCalledWith(
        expect.objectContaining({ statusCode: 403, message: 'Access denied' })
      );

      const nextAttach = jest.fn();
      const req = { user: { userId: 2 } };
      pool.query.mockResolvedValueOnce([[{ id: 15, is_active: 1 }]]);
      await attachProvider(req, {}, nextAttach);
      expect(req.providerId).toBe(15);
      expect(nextAttach).toHaveBeenCalledWith();
    });
  });

  describe('Rate Limiting', () => {
    it('returns 429 after 10 login requests from the same IP', async () => {
      pool.query.mockResolvedValue([[]]);
      let lastRes;
      // Earlier describe ran 4 login requests; send enough more to exceed 10
      for (let i = 0; i < 8; i += 1) {
        // eslint-disable-next-line no-await-in-loop
        lastRes = await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'nobody@example.com', password: 'Password1' });
      }
      expect(lastRes.status).toBe(429);
      expect(lastRes.body.success).toBe(false);
    });
  });
});
