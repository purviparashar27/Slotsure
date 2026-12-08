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

describe('Services APIs 7-10', () => {
  const providerToken = jwt.sign({ id: 1, role: 'provider' }, process.env.JWT_SECRET, {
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

  const serviceRow = {
    id: 3,
    name: 'General Consultation',
    description: 'Walk-in and booked OPD consultation',
    slot_duration_min: 15,
    capacity_per_slot: 2,
    is_active: 1,
    session_count: 6,
    created_at: '2026-12-05 10:20:00',
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('API 7: GET /api/v1/provider/services', () => {
    it('lists all own services with sessionCount and boolean conversion', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[serviceRow]]);

      const res = await request(app)
        .get('/api/v1/provider/services')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        message: 'Services retrieved.',
        data: {
          services: [
            {
              id: 3,
              name: 'General Consultation',
              description: 'Walk-in and booked OPD consultation',
              slotDurationMin: 15,
              capacityPerSlot: 2,
              isActive: true,
              sessionCount: 6,
              createdAt: '2026-12-05 10:20:00',
            },
          ],
        },
      });
    });

    it('filters by is_active=false and rejects invalid is_active values', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[]]);

      const resFiltered = await request(app)
        .get('/api/v1/provider/services?is_active=false')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(resFiltered.status).toBe(200);
      expect(resFiltered.body.data.services).toEqual([]);
      const [sql, params] = pool.query.mock.calls[2];
      expect(sql).toContain('AND sv.is_active = ?');
      expect(params).toEqual([1, 0]);

      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);

      const resInvalid = await request(app)
        .get('/api/v1/provider/services?is_active=maybe')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(resInvalid.status).toBe(400);
      expect(resInvalid.body.success).toBe(false);
    });
  });

  describe('API 8: POST /api/v1/provider/services', () => {
    it('creates a service, defaults capacity_per_slot to 1, and strips unknown fields', async () => {
      const createdRow = {
        id: 3,
        name: 'General Consultation',
        description: null,
        slot_duration_min: 15,
        capacity_per_slot: 1,
        is_active: 1,
        created_at: '2026-12-05 10:20:00',
      };

      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([{ insertId: 3 }])
        .mockResolvedValueOnce([[createdRow]]);

      const res = await request(app)
        .post('/api/v1/provider/services')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({
          name: '  General Consultation  ',
          slot_duration_min: 15,
          provider_id: 999,
        });

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        success: true,
        message: 'Service created.',
        data: {
          id: 3,
          name: 'General Consultation',
          description: null,
          slotDurationMin: 15,
          capacityPerSlot: 1,
          isActive: true,
          createdAt: '2026-12-05 10:20:00',
        },
      });
      // provider_id comes from req.providerId (1), not request body (999)
      expect(pool.query.mock.calls[2][1]).toEqual([1, 'General Consultation', null, 15, 1]);
    });

    it('returns 409 when service name already exists for the provider (Edge Case 12)', async () => {
      const dupErr = new Error("Duplicate entry '1-General Consultation' for key 'uq_service_name'");
      dupErr.code = 'ER_DUP_ENTRY';

      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockRejectedValueOnce(dupErr);

      const res = await request(app)
        .post('/api/v1/provider/services')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({
          name: 'General Consultation',
          slot_duration_min: 15,
          capacity_per_slot: 2,
        });

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        success: false,
        message: 'A service with this name already exists',
      });
    });

    it('returns 400 for out-of-range slot_duration_min or capacity_per_slot', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);

      const res = await request(app)
        .post('/api/v1/provider/services')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({
          name: 'X',
          slot_duration_min: 3,
          capacity_per_slot: 51,
        });

      expect(res.status).toBe(400);
      const fields = res.body.errors.map((e) => e.field);
      expect(fields).toEqual(
        expect.arrayContaining(['name', 'slot_duration_min', 'capacity_per_slot'])
      );
    });
  });

  describe('API 9: PUT /api/v1/provider/services/:id', () => {
    it('updates supplied fields of an owned service and returns updated shape', async () => {
      const updatedRow = {
        id: 3,
        name: 'General OPD Consultation',
        description: 'Updated description',
        slot_duration_min: 20,
        capacity_per_slot: 3,
        is_active: 1,
        created_at: '2026-12-05 10:20:00',
      };

      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[serviceRow]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[updatedRow]]);

      const res = await request(app)
        .put('/api/v1/provider/services/3')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({
          name: 'General OPD Consultation',
          description: 'Updated description',
          slot_duration_min: 20,
          capacity_per_slot: 3,
          is_active: false,
        });

      expect(res.status).toBe(200);
      expect(res.body.message).toBe(
        'Service updated. Changes apply to slots generated from now on.'
      );
      expect(res.body.data.slotDurationMin).toBe(20);
      expect(res.body.data.capacityPerSlot).toBe(3);

      const [updateSql] = pool.query.mock.calls[3];
      expect(updateSql).not.toContain('is_active');
    });

    it('returns 404 when service does not exist or belongs to another provider (Edge Case 6)', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[]]);

      const res = await request(app)
        .put('/api/v1/provider/services/999')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ name: 'Other Clinic Service' });

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ success: false, message: 'Service not found' });
    });

    it('returns 409 when renaming to an existing service name (Edge Case 12)', async () => {
      const dupErr = new Error('Duplicate');
      dupErr.code = 'ER_DUP_ENTRY';

      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[serviceRow]])
        .mockRejectedValueOnce(dupErr);

      const res = await request(app)
        .put('/api/v1/provider/services/3')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ name: 'Blood Test' });

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        success: false,
        message: 'A service with this name already exists',
      });
    });

    it('returns 400 when body has no valid fields or invalid :id', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);

      const resEmpty = await request(app)
        .put('/api/v1/provider/services/3')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({});

      expect(resEmpty.status).toBe(400);
      expect(resEmpty.body.errors[0].message).toBe('At least one field is required');

      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);

      const resBadId = await request(app)
        .put('/api/v1/provider/services/abc')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ name: 'Valid Name' });

      expect(resBadId.status).toBe(400);
    });
  });

  describe('API 10: PATCH /api/v1/provider/services/:id/active', () => {
    it('deactivates service and returns upcomingBookedCount', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[serviceRow]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([[{ upcoming: 4 }]]);

      const res = await request(app)
        .patch('/api/v1/provider/services/3/active')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ is_active: false });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        message: 'Service deactivated. 4 upcoming booking(s) remain active.',
        data: { id: 3, isActive: false, upcomingBookedCount: 4 },
      });
    });

    it('returns 400 when is_active is missing or not a boolean', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);

      const res = await request(app)
        .patch('/api/v1/provider/services/3/active')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ is_active: 'false' });

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('returns 404 when service belongs to another provider', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[]]);

      const res = await request(app)
        .patch('/api/v1/provider/services/999/active')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ is_active: false });

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ success: false, message: 'Service not found' });
    });
  });
});
