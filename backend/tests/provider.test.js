process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_jwt_secret_for_jest_suite';
process.env.JWT_EXPIRES_IN = '7d';

const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.mock('../src/config/db', () => ({
  query: jest.fn(),
  getConnection: jest.fn(),
}));

const pool = require('../src/config/db');
const app = require('../src/app');

describe('Provider Profile APIs 5-6', () => {
  const providerToken = jwt.sign({ id: 1, role: 'provider' }, process.env.JWT_SECRET, {
    expiresIn: '7d',
  });

  const visitorToken = jwt.sign({ id: 2, role: 'visitor' }, process.env.JWT_SECRET, {
    expiresIn: '7d',
  });

  const activeUserRow = {
    id: 1,
    full_name: 'Dr. Anita Verma',
    email: 'anita@citycareclinic.in',
    phone: '9876543210',
    role: 'provider',
    is_active: 1,
  };

  const activeProviderRow = {
    id: 1,
    is_active: 1,
  };

  const profileRow = {
    id: 1,
    name: 'City Care Clinic',
    provider_type: 'clinic',
    address: '12, MG Road, Vijay Nagar',
    city: 'Indore',
    pincode: '452010',
    contact_phone: '7312345678',
    advance_booking_days: 7,
    cancel_cutoff_minutes: 60,
    is_active: 1,
    created_at: '2026-12-05 10:15:00',
    user_id: 1,
    full_name: 'Dr. Anita Verma',
    email: 'anita@citycareclinic.in',
    phone: '9876543210',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('Access Control (Middleware Chain)', () => {
    it('returns 401 when unauthenticated', async () => {
      const res = await request(app).get('/api/v1/provider/profile');
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ success: false, message: 'Authentication required' });
    });

    it('returns 403 when role is not provider', async () => {
      pool.query.mockResolvedValueOnce([
        [
          {
            id: 2,
            full_name: 'Visitor User',
            email: 'visitor@example.com',
            phone: '9876543211',
            role: 'visitor',
            is_active: 1,
          },
        ],
      ]);

      const res = await request(app)
        .get('/api/v1/provider/profile')
        .set('Authorization', `Bearer ${visitorToken}`);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({ success: false, message: 'Access denied' });
    });

    it('returns 403 when provider account is deactivated', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[{ id: 1, is_active: 0 }]]);

      const res = await request(app)
        .get('/api/v1/provider/profile')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        success: false,
        message: 'Provider account is deactivated',
      });
    });
  });

  describe('API 5: GET /api/v1/provider/profile', () => {
    it('returns formatted provider profile and owner details', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[profileRow]]);

      const res = await request(app)
        .get('/api/v1/provider/profile')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        message: 'Profile retrieved.',
        data: {
          id: 1,
          name: 'City Care Clinic',
          providerType: 'clinic',
          address: '12, MG Road, Vijay Nagar',
          city: 'Indore',
          pincode: '452010',
          contactPhone: '7312345678',
          advanceBookingDays: 7,
          cancelCutoffMinutes: 60,
          isActive: true,
          createdAt: '2026-12-05 10:15:00',
          owner: {
            userId: 1,
            fullName: 'Dr. Anita Verma',
            email: 'anita@citycareclinic.in',
            phone: '9876543210',
          },
        },
      });
    });
  });

  describe('API 6: PUT /api/v1/provider/profile', () => {
    it('updates supplied fields only, ignores unknown fields, and returns updated profile', async () => {
      const updatedRow = {
        ...profileRow,
        name: 'City Care Multispeciality Clinic',
        advance_booking_days: 14,
        cancel_cutoff_minutes: 120,
      };

      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[updatedRow]]);

      const res = await request(app)
        .put('/api/v1/provider/profile')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({
          name: '  City Care Multispeciality Clinic  ',
          advance_booking_days: 14,
          cancel_cutoff_minutes: 120,
          is_active: false,
          user_id: 999,
        });

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe('Profile updated.');
      expect(res.body.data.name).toBe('City Care Multispeciality Clinic');
      expect(res.body.data.advanceBookingDays).toBe(14);
      expect(res.body.data.cancelCutoffMinutes).toBe(120);

      // Verify UPDATE query only touched allowed supplied columns
      const [updateSql, updateParams] = pool.query.mock.calls[2];
      expect(updateSql).toContain('UPDATE providers SET name = ?, advance_booking_days = ?, cancel_cutoff_minutes = ? WHERE id = ?');
      expect(updateSql).not.toContain('is_active');
      expect(updateSql).not.toContain('user_id');
      expect(updateParams).toEqual(['City Care Multispeciality Clinic', 14, 120, 1]);
    });

    it('allows clearing contact_phone with empty string or null', async () => {
      const updatedRow = { ...profileRow, contact_phone: null };

      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[updatedRow]]);

      const res = await request(app)
        .put('/api/v1/provider/profile')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ contact_phone: '' });

      expect(res.status).toBe(200);
      expect(res.body.data.contactPhone).toBeNull();
      const [, updateParams] = pool.query.mock.calls[2];
      expect(updateParams).toEqual([null, 1]);
    });

    it('returns 400 when body is empty or contains only unknown fields (Edge Case 29)', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);

      const res = await request(app)
        .put('/api/v1/provider/profile')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ is_active: false, unknown: 'value' });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      expect(res.body.errors[0].message).toBe('At least one field is required');
    });

    it('returns 400 for out-of-range advance_booking_days, cancel_cutoff_minutes, and invalid pincode', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);

      const res = await request(app)
        .put('/api/v1/provider/profile')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({
          advance_booking_days: 61,
          cancel_cutoff_minutes: -1,
          pincode: '012345',
        });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
      const fields = res.body.errors.map((e) => e.field);
      expect(fields).toEqual(
        expect.arrayContaining(['advance_booking_days', 'cancel_cutoff_minutes', 'pincode'])
      );
    });
  });
});
