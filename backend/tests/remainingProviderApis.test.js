process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_jwt_secret_for_jest_suite';
process.env.JWT_EXPIRES_IN = '7d';

const request = require('supertest');
const jwt = require('jsonwebtoken');

jest.mock('../src/config/db', () => ({
  query: jest.fn(),
  getConnection: jest.fn(),
}));

jest.mock('../src/utils/time', () => {
  const actual = jest.requireActual('../src/utils/time');
  return {
    ...actual,
    getNowIST: jest.fn(() => ({ date: '2026-12-07', time: '10:05:00' })),
  };
});

const pool = require('../src/config/db');
const app = require('../src/app');

function createMockConn() {
  return {
    beginTransaction: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
  };
}

describe('APIs 14, 15, 16, 17', () => {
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

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('API 14: PATCH /api/v1/provider/slots/:id/close', () => {
    it('returns 409 with bookedCount when confirm is not true (Edge Case 18)', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query.mockResolvedValueOnce([
        [
          {
            id: 501,
            slot_date: '2026-12-07',
            end_time: '11:15:00',
            status: 'open',
            booked_count: 2,
          },
        ],
      ]);

      const res = await request(app)
        .patch('/api/v1/provider/slots/501/close')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({});

      expect(res.status).toBe(409);
      expect(res.body.data).toEqual({ bookedCount: 2 });
      expect(conn.rollback).toHaveBeenCalled();
    });

    it('cancels booked appointments and closes slot when confirm is true (Edge Case 19)', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query
        .mockResolvedValueOnce([
          [
            {
              id: 501,
              slot_date: '2026-12-07',
              end_time: '11:15:00',
              status: 'open',
              booked_count: 2,
            },
          ],
        ])
        .mockResolvedValueOnce([{ affectedRows: 2 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .patch('/api/v1/provider/slots/501/close')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ confirm: true, reason: 'Doctor on emergency leave' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        message: 'Slot closed. 2 appointment(s) cancelled.',
        data: { slotId: 501, status: 'closed', appointmentsCancelled: 2 },
      });
      expect(conn.commit).toHaveBeenCalledTimes(1);
    });

    it('returns 400 if slot is already closed or ended (Edge Case 20)', async () => {
      const conn1 = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);
      pool.getConnection.mockResolvedValueOnce(conn1);

      conn1.query.mockResolvedValueOnce([
        [{ id: 501, slot_date: '2026-12-07', end_time: '11:15:00', status: 'closed', booked_count: 0 }],
      ]);

      const resClosed = await request(app)
        .patch('/api/v1/provider/slots/501/close')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({});
      expect(resClosed.status).toBe(400);
      expect(resClosed.body.message).toBe('This slot is already closed');

      const conn2 = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);
      pool.getConnection.mockResolvedValueOnce(conn2);

      conn2.query.mockResolvedValueOnce([
        [{ id: 502, slot_date: '2026-12-07', end_time: '09:15:00', status: 'open', booked_count: 0 }],
      ]);

      const resEnded = await request(app)
        .patch('/api/v1/provider/slots/502/close')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({});
      expect(resEnded.status).toBe(400);
      expect(resEnded.body.message).toBe('Cannot close a slot that has already ended');
    });
  });

  describe('API 15: POST /api/v1/provider/services/:id/close-day', () => {
    it('rejects past date with 400 and missing slots with 404 (Edge Case 21)', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);

      const resPast = await request(app)
        .post('/api/v1/provider/services/3/close-day')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ date: '2026-12-06' });
      expect(resPast.status).toBe(400);
      expect(resPast.body.message).toBe('Date cannot be in the past');

      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[{ id: 3 }]]);
      pool.getConnection.mockResolvedValueOnce(conn);
      conn.query.mockResolvedValueOnce([[]]);

      const resNoSlots = await request(app)
        .post('/api/v1/provider/services/3/close-day')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ date: '2026-12-25' });
      expect(resNoSlots.status).toBe(404);
      expect(resNoSlots.body.message).toBe('No slots found for this date');
    });

    it('returns 409 when bookings exist without confirm, then closes open non-ended slots and skips ended ones (Edge Case 22)', async () => {
      const slotRows = [
        { id: 10, status: 'open', booked_count: 1, end_time: '09:15:00' }, // ended today -> skipped
        { id: 11, status: 'closed', booked_count: 0, end_time: '11:00:00' }, // already closed -> skipped
        { id: 12, status: 'open', booked_count: 2, end_time: '11:15:00' }, // to close
        { id: 13, status: 'open', booked_count: 3, end_time: '11:30:00' }, // to close
      ];

      const conn1 = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[{ id: 3 }]]);
      pool.getConnection.mockResolvedValueOnce(conn1);
      conn1.query.mockResolvedValueOnce([slotRows]);

      const resConfirmNeeded = await request(app)
        .post('/api/v1/provider/services/3/close-day')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ date: '2026-12-07' });

      expect(resConfirmNeeded.status).toBe(409);
      expect(resConfirmNeeded.body.data).toEqual({ slotsToClose: 2, bookedCount: 5 });

      const conn2 = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[{ id: 3 }]]);
      pool.getConnection.mockResolvedValueOnce(conn2);
      conn2.query
        .mockResolvedValueOnce([slotRows])
        .mockResolvedValueOnce([{ affectedRows: 5 }])
        .mockResolvedValueOnce([{ affectedRows: 2 }]);

      const resClosed = await request(app)
        .post('/api/v1/provider/services/3/close-day')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ date: '2026-12-07', confirm: true, reason: 'Public holiday' });

      expect(resClosed.status).toBe(200);
      expect(resClosed.body).toEqual({
        success: true,
        message: 'Day closed. 2 slot(s) closed, 5 appointment(s) cancelled.',
        data: {
          serviceId: 3,
          date: '2026-12-07',
          slotsClosed: 2,
          appointmentsCancelled: 5,
          slotsSkipped: 2,
        },
      });
    });
  });

  describe('API 16: GET /api/v1/provider/dashboard', () => {
    it('returns aggregated dashboard stats, utilizationPercent, per-service breakdown, and upcoming', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([
          [
            { status: 'booked', source: 'walk_in', cnt: 4 },
            { status: 'booked', source: 'online', cnt: 2 },
            { status: 'completed', source: 'walk_in', cnt: 5 },
            { status: 'cancelled', source: 'online', cnt: 2 },
            { status: 'no_show', source: 'walk_in', cnt: 1 },
          ],
        ])
        .mockResolvedValueOnce([[{ total_seats: 48, booked_seats: 11 }]])
        .mockResolvedValueOnce([
          [
            {
              service_id: 3,
              name: 'General Consultation',
              booked: 6,
              completed: 5,
              cancelled: 2,
              no_show: 1,
            },
          ],
        ])
        .mockResolvedValueOnce([
          [
            {
              id: 88,
              booking_ref: 'SS-4F7K2M',
              token_number: 3,
              visitor_name: 'Ramesh Gupta',
              source: 'walk_in',
              start_time: '11:15:00',
              end_time: '11:30:00',
              service_name: 'General Consultation',
            },
          ],
        ]);

      const res = await request(app)
        .get('/api/v1/provider/dashboard')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        message: 'Dashboard retrieved.',
        data: {
          date: '2026-12-07',
          summary: {
            totalAppointments: 14,
            booked: 6,
            completed: 5,
            cancelled: 2,
            noShow: 1,
            walkIns: 10,
            onlineBookings: 4,
          },
          seats: {
            totalSeats: 48,
            bookedSeats: 11,
            utilizationPercent: 23,
          },
          services: [
            {
              serviceId: 3,
              name: 'General Consultation',
              booked: 6,
              completed: 5,
              cancelled: 2,
              noShow: 1,
            },
          ],
          upcoming: [
            {
              id: 88,
              bookingRef: 'SS-4F7K2M',
              tokenNumber: 3,
              visitorName: 'Ramesh Gupta',
              source: 'walk_in',
              startTime: '11:15',
              endTime: '11:30',
              serviceName: 'General Consultation',
            },
          ],
        },
      });
    });

    it('returns zeros and utilizationPercent 0 when there is no data (Edge Case 26)', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([[{ total_seats: 0, booked_seats: 0 }]])
        .mockResolvedValueOnce([[]])
        .mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/provider/dashboard?date=2026-12-10')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.seats.utilizationPercent).toBe(0);
      expect(res.body.data.summary.totalAppointments).toBe(0);
      expect(res.body.data.upcoming).toEqual([]);
    });

    it('returns 404 when service_id belongs to another provider', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/provider/dashboard?service_id=999')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(res.status).toBe(404);
      expect(res.body.message).toBe('Service not found');
    });
  });

  describe('API 17: GET /api/v1/provider/appointments', () => {
    it('lists appointments in queue order with allowedStatusChanges and pagination', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[{ total: 2 }]])
        .mockResolvedValueOnce([
          [
            {
              id: 88,
              booking_ref: 'SS-4F7K2M',
              token_number: 1,
              visitor_name: 'Ramesh Gupta',
              visitor_phone: '9812345678',
              source: 'walk_in',
              status: 'booked',
              cancelled_by: null,
              cancel_reason: null,
              created_at: '2026-12-07 08:55:10',
              updated_at: '2026-12-07 08:55:10',
              slot_id: 501,
              slot_date: '2026-12-07',
              start_time: '09:00:00',
              end_time: '09:15:00',
              service_id: 3,
              service_name: 'General Consultation',
            },
            {
              id: 89,
              booking_ref: 'SS-9K2M4F',
              token_number: 2,
              visitor_name: 'Sita Sharma',
              visitor_phone: null,
              source: 'walk_in',
              status: 'completed',
              cancelled_by: null,
              cancel_reason: null,
              created_at: '2026-12-07 08:56:10',
              updated_at: '2026-12-07 09:20:00',
              slot_id: 501,
              slot_date: '2026-12-07',
              start_time: '09:00:00',
              end_time: '09:15:00',
              service_id: 3,
              service_name: 'General Consultation',
            },
          ],
        ]);

      const res = await request(app)
        .get('/api/v1/provider/appointments?page=0&limit=100')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.pagination).toEqual({
        page: 1,
        limit: 50,
        total: 2,
        totalPages: 1,
      });
      expect(res.body.data.appointments[0].allowedStatusChanges).toEqual([
        'completed',
        'no_show',
        'cancelled',
      ]);
      expect(res.body.data.appointments[1].allowedStatusChanges).toEqual([]);
      expect(res.body.data.appointments[0].slot.startTime).toBe('09:00');
    });

    it('rejects invalid status filter with 400 and checks slot_id ownership (404)', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);

      const resInvalidStatus = await request(app)
        .get('/api/v1/provider/appointments?status=pending')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(resInvalidStatus.status).toBe(400);
      expect(resInvalidStatus.body.errors[0].message).toBe(
        'Invalid status filter. Must be one of: booked, completed, cancelled, no_show'
      );

      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[]]);

      const resForeignSlot = await request(app)
        .get('/api/v1/provider/appointments?slot_id=999')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(resForeignSlot.status).toBe(404);
      expect(resForeignSlot.body.message).toBe('Slot not found');
    });
  });
});
