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
const { generateSlotsForService } = require('../src/utils/slotGenerator');

function createMockConn() {
  return {
    beginTransaction: jest.fn().mockResolvedValue(undefined),
    query: jest.fn(),
    commit: jest.fn().mockResolvedValue(undefined),
    rollback: jest.fn().mockResolvedValue(undefined),
    release: jest.fn(),
  };
}

describe('slotGenerator utility', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('drops partial last slot, skips ended slots today, keeps running slot, and uses INSERT IGNORE', async () => {
    const conn = createMockConn();
    // 2026-12-07 is Monday (day_of_week = 1)
    conn.query
      .mockResolvedValueOnce([
        [
          {
            day_of_week: 1,
            open_time: '09:45:00',
            close_time: '10:40:00', // 09:45-10:00 (ended), 10:00-10:15 (running!), 10:15-10:30 (upcoming), 10:30-10:45 dropped
          },
        ],
      ])
      .mockResolvedValueOnce([{ affectedRows: 2 }]);

    const created = await generateSlotsForService(
      conn,
      { id: 3, slot_duration_min: 15, capacity_per_slot: 2, advance_booking_days: 7 },
      '2026-12-06', // past date clamped to today 2026-12-07
      '2026-12-07'
    );

    expect(created).toBe(2);
    const [insertSql, insertParams] = conn.query.mock.calls[1];
    expect(insertSql).toContain('INSERT IGNORE INTO slots');
    // Only 10:00-10:15 and 10:15-10:30 should be inserted
    expect(insertParams).toEqual([
      3, '2026-12-07', '10:00:00', '10:15:00', 2,
      3, '2026-12-07', '10:15:00', '10:30:00', 2,
    ]);
  });

  it('returns 0 when date range is entirely outside booking window', async () => {
    const conn = createMockConn();
    const created = await generateSlotsForService(
      conn,
      { id: 3, slot_duration_min: 15, capacity_per_slot: 2, advance_booking_days: 7 },
      '2026-12-20',
      '2026-12-25'
    );
    expect(created).toBe(0);
    expect(conn.query).not.toHaveBeenCalled();
  });
});

describe('Schedule APIs 11-12 & List Slots API 13', () => {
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

  const ownedServiceRow = {
    id: 3,
    name: 'General Consultation',
    description: 'OPD',
    slot_duration_min: 15,
    capacity_per_slot: 2,
    is_active: 1,
    created_at: '2026-12-05 10:20:00',
    advance_booking_days: 7,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('API 11: GET /api/v1/provider/services/:id/schedule', () => {
    it('returns weekly schedule with dayName and HH:MM times', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[ownedServiceRow]])
        .mockResolvedValueOnce([
          [
            { id: 11, day_of_week: 1, open_time: '09:00:00', close_time: '13:00:00' },
            { id: 12, day_of_week: 1, open_time: '16:00:00', close_time: '19:00:00' },
          ],
        ]);

      const res = await request(app)
        .get('/api/v1/provider/services/3/schedule')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        message: 'Schedule retrieved.',
        data: {
          serviceId: 3,
          serviceName: 'General Consultation',
          slotDurationMin: 15,
          sessions: [
            { id: 11, dayOfWeek: 1, dayName: 'Monday', openTime: '09:00', closeTime: '13:00' },
            { id: 12, dayOfWeek: 1, dayName: 'Monday', openTime: '16:00', closeTime: '19:00' },
          ],
        },
      });
    });

    it('returns 404 when service belongs to another provider', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/provider/services/999/schedule')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ success: false, message: 'Service not found' });
    });
  });

  describe('API 12: PUT /api/v1/provider/services/:id/schedule', () => {
    it('replaces schedule, deletes untouched empty future slots, and generates slots in a transaction', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[ownedServiceRow]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query
        .mockResolvedValueOnce([{ affectedRows: 2 }]) // DELETE FROM schedules
        .mockResolvedValueOnce([{ affectedRows: 2 }]) // INSERT INTO schedules
        .mockResolvedValueOnce([{ affectedRows: 5 }]) // DELETE untouched future slots
        .mockResolvedValueOnce([[{ day_of_week: 1, open_time: '09:00:00', close_time: '13:00:00' }]]) // SELECT schedules inside slotGenerator
        .mockResolvedValueOnce([{ affectedRows: 24 }]); // INSERT IGNORE INTO slots

      const res = await request(app)
        .put('/api/v1/provider/services/3/schedule')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({
          sessions: [
            { day_of_week: 1, open_time: '09:00', close_time: '13:00' },
            { day_of_week: 1, open_time: '13:00', close_time: '17:00' }, // touching session allowed
          ],
        });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        success: true,
        message: 'Schedule saved and slots generated.',
        data: {
          serviceId: 3,
          sessionsSaved: 2,
          slotsCreated: 24,
          generatedFrom: '2026-12-07',
          generatedTo: '2026-12-14',
        },
      });
      expect(conn.beginTransaction).toHaveBeenCalledTimes(1);
      expect(conn.commit).toHaveBeenCalledTimes(1);
      expect(conn.rollback).not.toHaveBeenCalled();
      expect(conn.release).toHaveBeenCalledTimes(1);
    });

    it('rejects overlapping sessions on the same day with day and times (Edge Case 13)', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[ownedServiceRow]]);

      const res = await request(app)
        .put('/api/v1/provider/services/3/schedule')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({
          sessions: [
            { day_of_week: 1, open_time: '09:00', close_time: '13:00' },
            { day_of_week: 1, open_time: '12:30', close_time: '15:00' },
          ],
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('Monday');
      expect(res.body.message).toContain('09:00-13:00');
      expect(res.body.message).toContain('12:30-15:00');
    });

    it('rejects session shorter than slot_duration_min (Edge Case 14)', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[ownedServiceRow]]);

      const res = await request(app)
        .put('/api/v1/provider/services/3/schedule')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({
          sessions: [{ day_of_week: 2, open_time: '09:00', close_time: '09:10' }],
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain('Tuesday');
      expect(res.body.message).toContain('09:00-09:10');
      expect(res.body.message).toContain('15');
    });

    it('allows empty sessions array to clear schedule', async () => {
      const conn = createMockConn();
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[ownedServiceRow]]);
      pool.getConnection.mockResolvedValueOnce(conn);

      conn.query
        .mockResolvedValueOnce([{ affectedRows: 2 }]) // DELETE schedules
        .mockResolvedValueOnce([{ affectedRows: 10 }]) // DELETE slots
        .mockResolvedValueOnce([[]]); // SELECT schedules -> empty

      const res = await request(app)
        .put('/api/v1/provider/services/3/schedule')
        .set('Authorization', `Bearer ${providerToken}`)
        .send({ sessions: [] });

      expect(res.status).toBe(200);
      expect(res.body.data.sessionsSaved).toBe(0);
      expect(res.body.data.slotsCreated).toBe(0);
    });
  });

  describe('API 13: GET /api/v1/provider/slots', () => {
    it('generates slots on demand inside booking window and computes availableSeats, timeState, canAddWalkIn', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[ownedServiceRow]])
        .mockResolvedValueOnce([[]]) // SELECT schedules inside generateSlotsForService
        .mockResolvedValueOnce([
          [
            {
              id: 500,
              start_time: '09:00:00',
              end_time: '09:15:00',
              capacity: 2,
              booked_count: 1,
              status: 'open',
            },
            {
              id: 501,
              start_time: '10:00:00',
              end_time: '10:15:00',
              capacity: 2,
              booked_count: 1,
              status: 'open',
            },
            {
              id: 502,
              start_time: '11:00:00',
              end_time: '11:15:00',
              capacity: 2,
              booked_count: 2,
              status: 'open',
            },
            {
              id: 503,
              start_time: '11:15:00',
              end_time: '11:30:00',
              capacity: 2,
              booked_count: 0,
              status: 'closed',
            },
          ],
        ]);

      const res = await request(app)
        .get('/api/v1/provider/slots?service_id=3&date=2026-12-07')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.message).toBe('Slots retrieved.');
      expect(res.body.data.service).toEqual({
        id: 3,
        name: 'General Consultation',
        slotDurationMin: 15,
        capacityPerSlot: 2,
        isActive: true,
      });
      expect(res.body.data.slots).toEqual([
        {
          id: 500,
          startTime: '09:00',
          endTime: '09:15',
          capacity: 2,
          bookedCount: 1,
          availableSeats: 1,
          status: 'open',
          timeState: 'ended',
          canAddWalkIn: false,
        },
        {
          id: 501,
          startTime: '10:00',
          endTime: '10:15',
          capacity: 2,
          bookedCount: 1,
          availableSeats: 1,
          status: 'open',
          timeState: 'running',
          canAddWalkIn: true,
        },
        {
          id: 502,
          startTime: '11:00',
          endTime: '11:15',
          capacity: 2,
          bookedCount: 2,
          availableSeats: 0,
          status: 'open',
          timeState: 'upcoming',
          canAddWalkIn: false,
        },
        {
          id: 503,
          startTime: '11:15',
          endTime: '11:30',
          capacity: 2,
          bookedCount: 0,
          availableSeats: 0,
          status: 'closed',
          timeState: 'upcoming',
          canAddWalkIn: false,
        },
      ]);
    });

    it('does not generate slots for past dates (read-only history)', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[ownedServiceRow]])
        .mockResolvedValueOnce([[]]); // direct SELECT slots without SELECT schedules

      const res = await request(app)
        .get('/api/v1/provider/slots?service_id=3&date=2026-12-01')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(res.status).toBe(200);
      expect(res.body.data.slots).toEqual([]);
      expect(pool.query).toHaveBeenCalledTimes(4);
    });

    it('rejects impossible calendar dates like 2026-02-30 with 400 (Edge Case 27)', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]]);

      const res = await request(app)
        .get('/api/v1/provider/slots?service_id=3&date=2026-02-30')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(res.status).toBe(400);
      expect(res.body.success).toBe(false);
    });

    it('returns 404 when service belongs to another provider (Edge Case 6)', async () => {
      pool.query
        .mockResolvedValueOnce([[activeUserRow]])
        .mockResolvedValueOnce([[activeProviderRow]])
        .mockResolvedValueOnce([[]]);

      const res = await request(app)
        .get('/api/v1/provider/slots?service_id=999&date=2026-12-07')
        .set('Authorization', `Bearer ${providerToken}`);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ success: false, message: 'Service not found' });
    });
  });
});
