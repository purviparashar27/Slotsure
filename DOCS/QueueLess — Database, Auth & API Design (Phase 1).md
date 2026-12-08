# QueueLess — Phase 1 Design (Provider Side)

> Working name: **QueueLess**, an appointment and queue system for clinics, labs and small offices. Stack: Node.js, Express, MySQL, JWT + bcrypt, EJS. Pattern: Controller → Service → raw SQL, transactions for multi-table writes (same as Sahayak). Phase 1 builds the provider side only. The visitor APIs, caching and CI/CD each get their own doc (see section 9).

---

## 1. Scope of Phase 1

Phase 1 delivers the provider's backend APIs and EJS pages. All 6 database tables are created now, so later docs add code but no schema changes.

| Area | In Phase 1 | In later docs |
| --- | --- | --- |
| Provider page (EJS) | Register, login, dashboard with today's appointments, services, weekly schedule, slots (close a slot or a day), walk-ins, mark completed / no-show / cancelled, profile and settings | Analytics charts |
| Booking logic | One reusable booking function, used for provider walk-ins | The same function exposed to visitors |
| Visitor side | Nothing yet (the `visitor` role and tables exist) | Visitor registration, provider search, slot browsing, book, cancel, my appointments, queue position |
| Engineering add-ons | Project setup checklist (section 7) and a concurrency test | GitHub Actions CI/CD, Docker, Redis caching, optional extras |

---

## 2. Roles and Core Rules

| Role | Phase 1 status | Can do |
| --- | --- | --- |
| `provider` | Active | Manage own profile, services, schedule and slots; see and update all appointments of own provider; add walk-ins |
| `visitor` | In the schema, APIs come later | Search, book, cancel and view own appointments |

**Rules the design follows from:**

1. A slot never holds more bookings than its capacity, even when requests arrive at the same moment.
2. A visitor cannot hold two active bookings in the same slot (enforced when visitor booking is added).
3. Token numbers are unique inside a slot.
4. Every provider-side query is filtered by the provider id found from the login, never from the request.
5. Nothing important is hard-deleted. Use statuses (`cancelled`, `closed`, `is_active = FALSE`).
6. All times are IST. The server decides what 'now' is, never the client.

---

## 3. Database Design (6 tables)

Relationships: `users` 1–1 `providers` (for provider users); `providers` 1—N `services`; `services` 1—N `schedules`; `services` 1—N `slots`; `slots` 1—N `appointments`; `users` 1—N `appointments`.

Create in this order: users, providers, services, schedules, slots, appointments.

### Table 1 — `users`

```sql
CREATE TABLE users (
    id            INT          NOT NULL AUTO_INCREMENT,
    full_name     VARCHAR(100) NOT NULL,
    email         VARCHAR(150) NOT NULL,
    phone         VARCHAR(15)  NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role          ENUM('visitor','provider') NOT NULL DEFAULT 'visitor',
    is_active     BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_users_email (email),
    UNIQUE KEY uq_users_phone (phone),
    CONSTRAINT chk_users_phone CHECK (phone REGEXP '^[6-9][0-9]{9}$')
);
```

- `email` is stored lowercase and trimmed so two spellings cannot become two accounts.
- `phone` is a 10-digit Indian mobile number, stored as text because it is an identifier.
- `password_hash` is the bcrypt hash. The plain password is never stored or logged.
- `is_active = FALSE` blocks login without deleting history.

### Table 2 — `providers`

```sql
CREATE TABLE providers (
    id                    INT          NOT NULL AUTO_INCREMENT,
    user_id               INT          NOT NULL,
    name                  VARCHAR(150) NOT NULL,
    provider_type         ENUM('clinic','diagnostic_lab','government_office','other') NOT NULL,
    address               TEXT         NOT NULL,
    city                  VARCHAR(100) NOT NULL,
    pincode               VARCHAR(10)  NOT NULL,
    contact_phone         VARCHAR(15)  NULL,
    advance_booking_days  TINYINT UNSIGNED  NOT NULL DEFAULT 7,
    cancel_cutoff_minutes SMALLINT UNSIGNED NOT NULL DEFAULT 60,
    is_active             BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at            DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_providers_user (user_id),
    INDEX idx_providers_search (is_active, city, provider_type),
    CONSTRAINT fk_providers_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
);
```

- `UNIQUE (user_id)`: one provider user owns exactly one provider.
- `advance_booking_days`: how many days ahead visitors may book. It also limits how far slots are generated.
- `cancel_cutoff_minutes`: visitors cannot cancel closer than this to the slot start.
- The search index is for the visitor search in a later doc.

### Table 3 — `services`

```sql
CREATE TABLE services (
    id                INT          NOT NULL AUTO_INCREMENT,
    provider_id       INT          NOT NULL,
    name              VARCHAR(120) NOT NULL,
    description       TEXT         NULL,
    slot_duration_min SMALLINT UNSIGNED NOT NULL,
    capacity_per_slot SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    is_active         BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_service_name (provider_id, name),
    CONSTRAINT chk_service_duration CHECK (slot_duration_min BETWEEN 5 AND 240),
    CONSTRAINT chk_service_capacity CHECK (capacity_per_slot BETWEEN 1 AND 50),
    CONSTRAINT fk_services_provider FOREIGN KEY (provider_id) REFERENCES providers(id) ON DELETE RESTRICT
);
```

A service is what a visitor books: 'General Consultation', 'Blood Test', 'Licence Counter'. A service that is deactivated stops taking new bookings but keeps its history.

### Table 4 — `schedules` (weekly pattern)

```sql
CREATE TABLE schedules (
    id          INT      NOT NULL AUTO_INCREMENT,
    service_id  INT      NOT NULL,
    day_of_week TINYINT  NOT NULL,
    open_time   TIME     NOT NULL,
    close_time  TIME     NOT NULL,

    PRIMARY KEY (id),
    UNIQUE KEY uq_schedule_session (service_id, day_of_week, open_time),
    CONSTRAINT chk_schedule_day  CHECK (day_of_week BETWEEN 0 AND 6),
    CONSTRAINT chk_schedule_time CHECK (open_time < close_time),
    CONSTRAINT fk_schedules_service FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE CASCADE
);
```

- `day_of_week`: 0 = Sunday to 6 = Saturday.
- A lunch break is two rows for the same day (for example 9:00–13:00 and 14:00–17:00). No break columns are needed.
- Overlapping sessions on one day are rejected in the service layer.
- Saving a schedule replaces the old rows for that service in one transaction.

### Table 5 — `slots` (generated per date)

```sql
CREATE TABLE slots (
    id           INT      NOT NULL AUTO_INCREMENT,
    service_id   INT      NOT NULL,
    slot_date    DATE     NOT NULL,
    start_time   TIME     NOT NULL,
    end_time     TIME     NOT NULL,
    capacity     SMALLINT UNSIGNED NOT NULL,
    booked_count SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    status       ENUM('open','closed') NOT NULL DEFAULT 'open',

    PRIMARY KEY (id),
    UNIQUE KEY uq_slot (service_id, slot_date, start_time),
    INDEX idx_slot_lookup (service_id, slot_date, status),
    CONSTRAINT chk_slot_count CHECK (booked_count <= capacity),
    CONSTRAINT fk_slots_service FOREIGN KEY (service_id) REFERENCES services(id) ON DELETE RESTRICT
);
```

- **Slots are generated on demand, with no cron job.** Two triggers: when the provider saves a schedule (generate the next `advance_booking_days`), and when the provider opens the slots of a date inside the booking window (generate that date if missing).
- Generation uses `INSERT IGNORE`. The unique key `(service_id, slot_date, start_time)` makes it safe to run twice or from two requests at once.
- `capacity` is copied from the service when the slot is created, so editing the service later does not change existing slots.
- `CHECK (booked_count <= capacity)` is the database's last line of defence against overbooking.
- `closed` means no new bookings. Closing a slot that has bookings also cancels them (see section 5).

### Table 6 — `appointments`

```sql
CREATE TABLE appointments (
    id            INT          NOT NULL AUTO_INCREMENT,
    booking_ref   VARCHAR(20)  NOT NULL,
    slot_id       INT          NOT NULL,
    user_id       INT          NULL,
    visitor_name  VARCHAR(100) NOT NULL,
    visitor_phone VARCHAR(15)  NULL,
    token_number  INT UNSIGNED NOT NULL,
    source        ENUM('online','walk_in') NOT NULL DEFAULT 'online',
    status        ENUM('booked','completed','cancelled','no_show') NOT NULL DEFAULT 'booked',
    cancelled_by  ENUM('visitor','provider') NULL,
    cancel_reason VARCHAR(255) NULL,
    created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (id),
    UNIQUE KEY uq_appt_ref (booking_ref),
    UNIQUE KEY uq_appt_token (slot_id, token_number),
    INDEX idx_appt_slot_status (slot_id, status),
    INDEX idx_appt_user (user_id, created_at),
    CONSTRAINT chk_appt_owner CHECK (user_id IS NOT NULL OR source = 'walk_in'),
    CONSTRAINT fk_appt_slot FOREIGN KEY (slot_id) REFERENCES slots(id) ON DELETE RESTRICT,
    CONSTRAINT fk_appt_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
);
```

- `booking_ref` is the short public code (for example `QL-4F7K2M`). The numeric `id` is never shown to visitors.
- `user_id` is NULL for walk-ins, who have no account. `visitor_name` also lets a visitor book for a parent or child.
- `token_number` is unique inside a slot. It is computed inside the booking transaction while the slot row is locked, so it cannot collide: `SELECT COALESCE(MAX(token_number), 0) + 1 FROM appointments WHERE slot_id = ?`. The unique key is the backup.
- **Why there is no unique key to stop a visitor booking the same slot twice:** the booking transaction already holds a lock on the slot row, so the 'does this visitor already have an active booking here?' check cannot race with another request. This keeps the table simple.
- Status flow: `booked` → `completed`, `no_show` or `cancelled`. Those three are final.
- Queue order is `ORDER BY slot start_time, token_number`.

---

## 4. Provider Registration and Login

### Registration — `POST /api/v1/auth/register-provider`

- Body: `full_name`, `email`, `phone`, `password`, `provider_name`, `provider_type`, `address`, `city`, `pincode`, `contact_phone`.
- Validate with Joi or Zod: name 2–100 characters; valid email (lowercased, trimmed); phone matches `^[6-9][0-9]{9}$`; password at least 8 characters with a letter and a digit; `provider_type` is one of the allowed values; pincode is 6 digits.
- One transaction: insert the user (role `provider`), then insert the provider row, then commit. If either step fails, roll back so there is no user without a provider.
- Hash the password with bcrypt (cost 10). Return `201` without the hash.
- Duplicate email or phone returns `409`. Also catch MySQL `ER_DUP_ENTRY`, because two simultaneous requests can both pass a pre-check.
- The provider can log in and start setting up immediately. There is no approval step.

### Login — `POST /api/v1/auth/login`

1. Lowercase and trim the email, then find the user.
2. If no user is found, still run `bcrypt.compare` against a dummy hash so response time does not reveal which emails exist.
3. Wrong email and wrong password return the same `401` message: `Invalid email or password`.
4. If `is_active` is FALSE, return `403`.
5. On success, sign a JWT with payload `{ id, role }`, expiry 1 day. Send it as an httpOnly, sameSite cookie for the EJS pages. Postman can use the `Authorization: Bearer` header instead.
6. Rate limit the login and register routes (for example 10 requests per 15 minutes per IP) with `express-rate-limit`.

Login and logout are written once and reused when visitors are added.

### Middleware chain

`authenticateJWT` (also re-reads `is_active` from the database, as Sahayak does) → `authorizeRoles('provider')` → `attachProvider` (looks up the provider by `user_id` and sets `req.providerId`).

---

## 5. API Design (Phase 1)

Base path `/api/v1`. Every response uses `{ success, message, data }`. Lists return `{ items, page, limit, total }`. Status codes: `201` created, `400` bad input or invalid state, `401` not logged in, `403` wrong role, `404` not found (also used when a record belongs to another provider), `409` conflict.

### 5.1 Endpoints

| # | Method | Endpoint | Role | Purpose |
| --- | --- | --- | --- | --- |
| 1 | POST | `/auth/register-provider` | public | Register provider user and provider profile |
| 2 | POST | `/auth/login` | public | Login |
| 3 | POST | `/auth/logout` | any | Clear the cookie |
| 4 | GET | `/auth/me` | any | Current user and provider |
| 5 | GET | `/provider/profile` | provider | View profile and settings |
| 6 | PUT | `/provider/profile` | provider | Edit profile, booking window, cancel cutoff |
| 7 | GET | `/provider/services` | provider | List own services |
| 8 | POST | `/provider/services` | provider | Create a service |
| 9 | PUT | `/provider/services/:id` | provider | Edit a service |
| 10 | PATCH | `/provider/services/:id/active` | provider | Activate or deactivate |
| 11 | GET | `/provider/services/:id/schedule` | provider | View weekly schedule |
| 12 | PUT | `/provider/services/:id/schedule` | provider | Replace weekly schedule and generate slots |
| 13 | GET | `/provider/slots?service_id=&date=` | provider | Slots of a day with booked counts |
| 14 | PATCH | `/provider/slots/:id/close` | provider | Close one slot (cancels its bookings) |
| 15 | POST | `/provider/services/:id/close-day` | provider | Close all slots of a date |
| 16 | GET | `/provider/dashboard?date=` | provider | Counts by status and next appointments for a date |
| 17 | GET | `/provider/appointments?date=&service_id=&status=&page=` | provider | Appointment list in queue order |
| 18 | POST | `/provider/appointments` | provider | Add a walk-in to a slot |
| 19 | PATCH | `/provider/appointments/:id/status` | provider | Mark completed, no\_show or cancelled |

Every `:id` is checked against the logged-in provider by joining back to `services.provider_id`. A record that belongs to another provider returns `404`.

### 5.2 Walk-in booking — `POST /provider/appointments`

Body: `slot_id`, `visitor_name`, optional `visitor_phone`. The slot must belong to one of the provider's services. The appointment is saved with `user_id = NULL` and `source = 'walk_in'`.

Write the logic as a reusable function, `createAppointment({ slotId, userId, visitorName, visitorPhone, source })`. The visitor booking endpoint in the next doc will call the same function, so every booking rule lives in one place.

```sql
BEGIN;

-- 1. Lock the slot. Everyone booking this slot waits here, one at a time.
SELECT id, service_id, slot_date, start_time, end_time, capacity, booked_count, status
FROM slots WHERE id = ? FOR UPDATE;

-- 2. Checks in code: slot exists and belongs to this provider; status = 'open';
--    service and provider active; slot has not ended; date is inside advance_booking_days;
--    booked_count < capacity.

-- 3. Next token (safe because the slot is locked)
SELECT COALESCE(MAX(token_number), 0) + 1 AS next_token FROM appointments WHERE slot_id = ?;

-- 4. INSERT INTO appointments (...) with status 'booked'
-- 5. UPDATE slots SET booked_count = booked_count + 1 WHERE id = ?;

COMMIT;
```

Responses: `201` with `{ booking_ref, token_number, slot, status }`; `409` slot full or closed; `400` slot already ended or outside the booking window; `404` slot not found for this provider.

**Lock order rule:** always lock the slot first, then touch appointments. Booking, cancelling and closing slots all follow this order, which prevents deadlocks. Retry the transaction up to 3 times on MySQL deadlock error 1213.

### 5.3 Status change — `PATCH /provider/appointments/:id/status`

Body: `status` (`completed`, `no_show` or `cancelled`) and optional `reason`.

- The appointment must belong to a slot of one of the provider's services, else `404`.
- Only `booked` appointments can change. Anything else returns `400` (invalid state change).
- `completed` and `no_show` are allowed only on the slot's date, and `no_show` only after the slot start time.
- `cancelled` sets `cancelled_by = 'provider'` and decrements `booked_count`. Lock the slot first, then the appointment.

### 5.4 Closing slots

- **Close one slot:** lock the slot, set `status = 'closed'`, cancel its `booked` appointments with `cancelled_by = 'provider'`, set `booked_count = 0`, commit.
- **Close day:** the same operation for every slot of the service on that date, in one transaction, locking slots in ascending id order. The page shows how many bookings will be cancelled and asks for confirmation first. The API requires `confirm: true` in the body.

### 5.5 Dashboard — `GET /provider/dashboard?date=`

One aggregate query grouped by status for the date, plus totals: booked, completed, cancelled, no\_show, walk-ins, and the next three upcoming appointments. This is where `GROUP BY` and joins across `slots`, `services` and `appointments` show up in your project.

### 5.6 Slot generation (no cron)

Slots are created on demand from the weekly schedule with `INSERT IGNORE`. The unique key `(service_id, slot_date, start_time)` makes it safe to run twice or from two requests at once.

- When the provider saves a schedule (endpoint 12): generate slots for the next `advance_booking_days`.
- When the provider opens the slots of a date (endpoint 13): generate that date if it is inside the booking window and has no slots yet.
- Skip past dates. Drop a last partial slot that would run past `close_time`.

### 5.7 Provider page screens

| Screen | Uses endpoints |
| --- | --- |
| Register and login | 1, 2, 3, 4 |
| Dashboard (today) | 16, 17, 19 |
| Services list and form | 7, 8, 9, 10 |
| Schedule editor (per service) | 11, 12 |
| Slots view with close actions | 13, 14, 15 |
| Add walk-in dialog | 13, 18 |
| Profile and settings | 5, 6 |

---

## 6. Edge Cases to Keep in Mind

### Booking and concurrency

- Two walk-ins added to the last seat of the same slot at the same moment (two counters or two tabs): the slot lock serializes them; the second gets `409`. Test by calling the booking function 50 to 100 times in parallel.
- Provider double-clicks Add walk-in: disable the button after the first click. Walk-ins have no account, so there is no duplicate check; show the new token on screen so a duplicate is obvious.
- The slot is closed while the add dialog is open: the transaction checks the status again under the lock and returns `409`.
- `booked_count` drifting from the real count after a crash: write a check that compares it with the count of `booked` appointments, and fix any mismatch.
- Deadlocks: consistent lock order (slot first, ascending slot ids for close-day) plus retry on error 1213.

### Date and time

- Walk-in into a slot that has already ended: `400`. The slot that is running right now is allowed.
- Opening slots for a past date or beyond `advance_booking_days`: return an empty list.
- A date with no schedule (for example a Sunday): empty list, not an error.
- Compute 'now' on the server in IST. Set the MySQL session time zone and Node `TZ` to `Asia/Kolkata`.
- A session whose length is not a multiple of the slot duration: drop the last partial slot.

### Schedule and service changes

- Provider changes the weekly schedule: apply to slots that do not exist yet. Slots that already have bookings keep their times.
- Provider lowers `capacity_per_slot` below an existing slot's `booked_count`: it only affects new slots. Never reduce an existing slot below its bookings.
- Provider deactivates a service that has future bookings: allow it (no new bookings), keep the existing ones, and show the count.
- Provider closes a day or slot with bookings: cancel them in one transaction and show the count before confirming.
- Overlapping sessions in the schedule editor, or `open_time` not before `close_time`: reject with a clear message.
- Duplicate service name for the same provider: `409`.

### Appointment status

- Complete, no-show or cancel on an appointment that is already final: `400`.
- No-show before the slot start time, or completed on a different date: `400`.
- A cancelled seat becomes bookable again right away because `booked_count` decreases.

### Authentication and security

- Email in different case or with spaces: normalize before every lookup and insert.
- Duplicate email or phone during simultaneous registrations: handle `ER_DUP_ENTRY` as `409`.
- Login errors never say whether the email exists; the dummy bcrypt compare keeps timing equal.
- Deactivated user with a still-valid token: blocked on the next request because `is_active` is re-read from the database.
- A provider changes an id in the URL to reach another provider's service, slot or appointment: ownership is checked with a join, response `404`.
- Cookie login with EJS forms can be hit by cross-site requests (CSRF). Use `sameSite` cookies and add a CSRF token to the forms if you can.
- SQL injection: parameterized queries only. Whitelist any sort or filter field names.
- Passwords, hashes and tokens never appear in logs or responses.
- Escape user text in EJS with `<%= %>`, never `<%- %>`.

### Data and validation

- Validate phone and name in the API and with the database `CHECK`.
- Pagination: default page size and a maximum `limit` (for example 50).
- No cascading deletes on users, providers, slots or appointments (`RESTRICT`), so history is never lost.
- Dashboard with no data: return zeros, not errors.

---

## 7. Project Setup Checklist (do this first)

These six small steps make the later docs (tests, CI/CD, Docker, caching) easy to add.

1. **Split `app.js` and `server.js`.** `app.js` builds the Express app; `server.js` starts listening. Tests can then import the app without opening a port.
2. **Read all config from `.env`**, and commit a `.env.example` with fake values: database settings, JWT secret, port.
3. **Keep one `schema.sql` file** with every `CREATE TABLE`, in the order from section 3. CI and Docker will use it to build a fresh database.
4. **Use a separate test database**, with a helper that clears the tables before each test run.
5. **Add a `/health` endpoint** that returns OK. Hosting platforms and Docker use it to check that the app is alive.
6. **Put reads such as 'get slots for a date' in their own service functions.** A cache can later wrap one function without touching the rest.

---

## 8. Build Order

1. Project setup checklist (section 7), folders (`modules/auth`, `provider`, `services`, `slots`, `appointments`, `utils`), DB pool, response helpers, error handler.
2. Tables 1–2, then provider registration, login, logout, `me` and the middleware chain. Test in Postman.
3. Tables 3–5: services, schedule editor, slot generation, slots endpoints.
4. Table 6: `createAppointment`, the walk-in endpoint, and the **concurrency test** (many parallel calls on one slot).
5. Status changes, close slot, close day and the dashboard aggregate.
6. EJS provider pages: login and register, dashboard, services, schedule, slots, walk-in dialog.
7. Rate limiting, remaining tests (Jest + Supertest), deployment.

---

## 9. Coming in Later Docs

| Doc | Covers |
| --- | --- |
| Visitor side | Visitor registration, provider search and details, slots for a date, book, my appointments, cancel, queue position and wait estimate |
| CI/CD and Docker | GitHub Actions to run tests on every push and deploy on merge; Dockerfile and docker-compose |
| Redis caching | Cache-aside for provider search and slot lists, invalidation, before/after load test |
| Optional extras | Background jobs, Redis rate limiting, Swagger docs, structured logging |

All of these can be done with free tools: GitHub Actions on a public repository, Docker Personal, Redis running locally in Docker (hosted free tiers only for a demo, and without adding a payment card).

---

## Decisions to Confirm

| Decision | Suggested default |
| --- | --- |
| Token numbers restart per slot (Slot 10:00, Token 3) rather than counting through the day | Per slot |
| Provider can cancel any booked appointment | Yes, with a reason |
| Walk-ins use a real slot and count against its capacity | Yes |
| Notifications in the first versions | None |
