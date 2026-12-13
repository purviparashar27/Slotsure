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
const { generateBookingRef } = require('../src/utils/bookingRef');
const { createAppointment } = require('../src/modules/appointments/appointments.service');

function createMockConn() {
  return {
    beginTransaction: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
  };
}

describe('bookingRef utility', () => {
  it('generates SS- followed by 6 valid characters excluding 0, O, 1, I', () => {
    for (let i = 0; i < 20; i += 1) {
      const ref = generateBookingRef();
      expect(ref).toMatch(/^SS-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
    }
  });
});

describe('Appointments APIs 18-19', () => {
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

  const baseSlotRow = {
    id: 501,
    service_id: 3,
    slot_date: '2026-12-07',
    start_time: '11:00:00',
    end_time: '11:15:00',
    capacity: 2,
    booked_count: 1,
    status: 'open',
    provider_id: 1,
    service_name: 'General Consultation',
    service_active: 1,
    provider_active: 1,
    advance_booking_days: 7,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('API 18: POST /api/v1/provider/appointments (Walk-in)', () => {
    it('adds a walk-in, generates bookingRef and tokenNumber, and increments booked_count', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query
        .mockResolvedValueOnce([[baseSlotRow]]) // SELECT slot FOR UPDATE
        .mockResolvedValueOnce([[{ next_token: 3 }]]) // MAX(token_number) + 1
        .mockResolvedValueOnce([{ insertId: 88 }]) // INSERT INTO appointments
        .mockResolvedValueOnce([{ affectedRows: 1 }]); // UPDATE slots

      const res = await request(app)
        .post('/api/v1/provider/appointments')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({
          slot_id: 501,
          visitor_name: '  Ramesh Gupta  ',
          visitor_phone: '9812345678',
          extra_field: 'ignored',
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.message).toBe('Walk-in added. Token 3.');
      expect(res.body.data).toMatchObject({
        appointmentId: 88,
        tokenNumber: 3,
        visitorName: 'Ramesh Gupta',
        visitorPhone: '9812345678',
        source: 'walk_in',
        status: 'booked',
        slot: {
          id: 501,
          slotDate: '2026-12-07',
          startTime: '11:00',
          endTime: '11:15',
          capacity: 2,
          bookedCount: 2,
        },
        service: { id: 3, name: 'General Consultation' },
      });
      expect(res.body.data.bookingRef).toMatch(/^SS-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/);
      expect(conn.commit).toHaveBeenCalledTimes(1);
      expect(conn.release).toHaveBeenCalledTimes(1);
    });

    it('allows walk-in into a currently running slot', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query
        .mockResolvedValueOnce([
          [{ ...baseSlotRow, start_time: '10:00:00', end_time: '10:15:00' }],
        ])
        .mockResolvedValueOnce([[{ next_token: 1 }]])
        .mockResolvedValueOnce([{ insertId: 89 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .post('/api/v1/provider/appointments')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ slot_id: 501, visitor_name: 'Sita Sharma' });

      expect(res.status).toBe(201);
      expect(res.body.data.visitorPhone).toBeNull();
    });

    it('returns 404 when slot belongs to another provider (Edge Case 6)', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query.mockResolvedValueOnce([[{ ...baseSlotRow, provider_id: 99 }]]);

      const res = await request(app)
        .post('/api/v1/provider/appointments')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ slot_id: 501, visitor_name: 'Ramesh Gupta' });

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ success: false, message: 'Slot not found' });
      expect(conn.rollback).toHaveBeenCalledTimes(1);
    });

    it('returns 409 when service is inactive (Edge Case 5)', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query.mockResolvedValueOnce([[{ ...baseSlotRow, service_active: 0 }]]);

      const res = await request(app)
        .post('/api/v1/provider/appointments')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ slot_id: 501, visitor_name: 'Ramesh Gupta' });

      expect(res.status).toBe(409);
      expect(res.body.message).toBe('This service is not accepting bookings');
    });

    it('returns 409 when slot is closed (Edge Case 2)', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query.mockResolvedValueOnce([[{ ...baseSlotRow, status: 'closed' }]]);

      const res = await request(app)
        .post('/api/v1/provider/appointments')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ slot_id: 501, visitor_name: 'Ramesh Gupta' });

      expect(res.status).toBe(409);
      expect(res.body.message).toBe('This slot is closed');
    });

    it('returns 400 when slot has already ended (Edge Case 3)', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query.mockResolvedValueOnce([
        [{ ...baseSlotRow, start_time: '09:00:00', end_time: '09:15:00' }],
      ]);

      const res = await request(app)
        .post('/api/v1/provider/appointments')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ slot_id: 501, visitor_name: 'Ramesh Gupta' });

      expect(res.status).toBe(400);
      expect(res.body.message).toBe('This slot has already ended');
    });

    it('returns 400 when slot date is outside booking window (Edge Case 4)', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query.mockResolvedValueOnce([
        [{ ...baseSlotRow, slot_date: '2026-12-20', advance_booking_days: 7 }],
      ]);

      const res = await request(app)
        .post('/api/v1/provider/appointments')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ slot_id: 501, visitor_name: 'Ramesh Gupta' });

      expect(res.status).toBe(400);
      expect(res.body.message).toBe('This date is outside the booking window');
    });

    it('returns 409 when slot is full (Edge Case 1)', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query.mockResolvedValueOnce([[{ ...baseSlotRow, booked_count: 2, capacity: 2 }]]);

      const res = await request(app)
        .post('/api/v1/provider/appointments')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ slot_id: 501, visitor_name: 'Ramesh Gupta' });

      expect(res.status).toBe(409);
      expect(res.body.message).toBe('This slot is full');
    });

    it('retries on deadlock 1213 and on duplicate uq_appt_ref', async () => {
      const conn1 = createMockConn();
      const conn2 = createMockConn();
      pool.getConnection.mockResolvedValueOnce(conn1).mockResolvedValueOnce(conn2);

      const deadlockErr = new Error('Deadlock found');
      deadlockErr.errno = 1213;
      conn1.query.mockRejectedValueOnce(deadlockErr);

      const dupRefErr = new Error("Duplicate entry 'SS-AAAAAA' for key 'uq_appt_ref'");
      dupRefErr.code = 'ER_DUP_ENTRY';
      dupRefErr.sqlMessage = "Duplicate entry 'SS-AAAAAA' for key 'uq_appt_ref'";

      conn2.query
        .mockResolvedValueOnce([[baseSlotRow]])
        .mockResolvedValueOnce([[{ next_token: 2 }]])
        .mockRejectedValueOnce(dupRefErr) // first bookingRef collision
        .mockResolvedValueOnce([{ insertId: 90 }]) // second bookingRef succeeds
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const result = await createAppointment({
        providerId: 1,
        slotId: 501,
        userId: null,
        visitorName: 'Retry Visitor',
        visitorPhone: null,
        source: 'walk_in',
      });

      expect(result.appointmentId).toBe(90);
      expect(conn1.rollback).toHaveBeenCalledTimes(1);
      expect(conn2.commit).toHaveBeenCalledTimes(1);
    });
  });

  describe('API 19: PATCH /api/v1/provider/appointments/:id/status', () => {
    it('marks appointment as cancelled, sets cancelled_by and reason, and decrements booked_count', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[{ id: 88, slot_id: 501 }]]); // ownership check
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query
        .mockResolvedValueOnce([
          [{ id: 501, slot_date: '2026-12-07', start_time: '11:00:00', end_time: '11:15:00', booked_count: 2 }],
        ])
        .mockResolvedValueOnce([[{ id: 88, booking_ref: 'SS-4F7K2M', status: 'booked' }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .patch('/api/v1/provider/appointments/88/status')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ status: 'cancelled', reason: 'Doctor unavailable' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        message: 'Appointment marked as cancelled.',
        data: {
          id: 88,
          bookingRef: 'SS-4F7K2M',
          status: 'cancelled',
          cancelledBy: 'provider',
          cancelReason: 'Doctor unavailable',
          slot: { id: 501, bookedCount: 1 },
        },
      });
      expect(conn.commit).toHaveBeenCalledTimes(1);
    });

    it('marks appointment as completed and ignores reason (no booked_count change)', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[{ id: 88, slot_id: 501 }]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query
        .mockResolvedValueOnce([
          [{ id: 501, slot_date: '2026-12-07', start_time: '09:00:00', end_time: '09:15:00', booked_count: 2 }],
        ])
        .mockResolvedValueOnce([[{ id: 88, booking_ref: 'SS-4F7K2M', status: 'booked' }]])
        .mockResolvedValueOnce([{ affectedRows: 1 }]);

      const res = await request(app)
        .patch('/api/v1/provider/appointments/88/status')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ status: 'completed', reason: 'Should be ignored' });

      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        id: 88,
        bookingRef: 'SS-4F7K2M',
        status: 'completed',
        cancelledBy: null,
        cancelReason: null,
        slot: { id: 501, bookedCount: 2 },
      });
    });

    it('rejects changing an appointment that is already final (Edge Case 23)', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[{ id: 88, slot_id: 501 }]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query
        .mockResolvedValueOnce([
          [{ id: 501, slot_date: '2026-12-07', start_time: '09:00:00', end_time: '09:15:00', booked_count: 1 }],
        ])
        .mockResolvedValueOnce([[{ id: 88, booking_ref: 'SS-4F7K2M', status: 'completed' }]]);

      const res = await request(app)
        .patch('/api/v1/provider/appointments/88/status')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ status: 'cancelled' });

      expect(res.status).toBe(400);
      expect(res.body.message).toBe('Cannot change an appointment that is already completed');
      expect(conn.rollback).toHaveBeenCalledTimes(1);
    });

    it('rejects completed for future date and no_show before slot starts (Edge Case 24)', async () => {
      const conn1 = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[{ id: 88, slot_id: 501 }]]);
      pool.getConnection.mockResolvedValueOnce(conn1);

      conn1.query
        .mockResolvedValueOnce([
          [{ id: 501, slot_date: '2026-12-09', start_time: '09:00:00', end_time: '09:15:00', booked_count: 1 }],
        ])
        .mockResolvedValueOnce([[{ id: 88, booking_ref: 'SS-4F7K2M', status: 'booked' }]]);

      const resFutureComplete = await request(app)
        .patch('/api/v1/provider/appointments/88/status')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ status: 'completed' });

      expect(resFutureComplete.status).toBe(400);
      expect(resFutureComplete.body.message).toBe(
        'Cannot complete an appointment for a future date'
      );

      const conn2 = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[{ id: 88, slot_id: 501 }]]);
      pool.getConnection.mockResolvedValueOnce(conn2);

      conn2.query
        .mockResolvedValueOnce([
          [{ id: 501, slot_date: '2026-12-07', start_time: '11:00:00', end_time: '11:15:00', booked_count: 1 }],
        ])
        .mockResolvedValueOnce([[{ id: 88, booking_ref: 'SS-4F7K2M', status: 'booked' }]]);

      const resEarlyNoShow = await request(app)
        .patch('/api/v1/provider/appointments/88/status')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ status: 'no_show' });

      expect(resEarlyNoShow.status).toBe(400);
      expect(resEarlyNoShow.body.message).toBe('Cannot mark no-show before the slot starts');
    });

    it('rejects cancelling a past-date appointment and returns 404 for other provider', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[{ id: 88, slot_id: 501 }]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query
        .mockResolvedValueOnce([
          [{ id: 501, slot_date: '2026-12-06', start_time: '09:00:00', end_time: '09:15:00', booked_count: 1 }],
        ])
        .mockResolvedValueOnce([[{ id: 88, booking_ref: 'SS-4F7K2M', status: 'booked' }]]);

      const resPastCancel = await request(app)
        .patch('/api/v1/provider/appointments/88/status')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ status: 'cancelled' });

      expect(resPastCancel.status).toBe(400);
      expect(resPastCancel.body.message).toBe(
        'Cannot cancel an appointment whose date has passed. Mark it as completed or no_show instead'
      );

      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[]]);

      const resNotOwned = await request(app)
        .patch('/api/v1/provider/appointments/999/status')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ status: 'completed' });

      expect(resNotOwned.status).toBe(404);
      expect(resNotOwned.body).toEqual({ success: false, message: 'Appointment not found' });
    });
  });
});
