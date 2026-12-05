# SlotSure — Phase 1 API Specification (Provider Side)

> **For the developer (Purvi) and the AI coding assistant (Antigravity):** This document specifies every API needed for Phase 1 of the project, the provider side. For each endpoint it gives the purpose, access rules, request body, validation, business logic with SQL, success response and error cases. **Project name:** SlotSure (the Phase 1 Design doc calls the same project QueueLess). **Not in this doc:** the database design. Table and column names used here come from the Phase 1 Design doc (section 3) and `database/schema.sql`. Do not rename or change them. **If this doc and the Phase 1 Design doc differ, this doc wins** (see section 12). **Out of scope (later docs):** visitor-side APIs, caching, CI/CD, notifications, cron jobs.
>
> **Patterns every endpoint follows:**
>
> - Controller → Service → raw SQL (mysql2 pool, parameterized `?` placeholders only)
> - `sendSuccess()` / `sendError()` helpers in `utils/response.js`
> - Middleware: `authenticateJWT` → `authorizeRoles('provider')` → `attachProvider`
> - Transactions for every multi-table write: `pool.getConnection()` → `beginTransaction` → `commit` / `rollback` → `release` in `finally`

---

## 1. Quick Reference — All Phase 1 Endpoints

| # | Method | Endpoint | Access | Module | Purpose |
| --- | --- | --- | --- | --- | --- |
| 1 | `POST` | `/api/v1/auth/register-provider` | Public | `auth` | Register a provider account with its provider profile |
| 2 | `POST` | `/api/v1/auth/login` | Public | `auth` | Login and receive the JWT cookie |
| 3 | `POST` | `/api/v1/auth/logout` | Public | `auth` | Clear the login cookie |
| 4 | `GET` | `/api/v1/auth/me` | Any logged-in user | `auth` | Current user and provider |
| 5 | `GET` | `/api/v1/provider/profile` | `provider` | `provider` | View profile and booking settings |
| 6 | `PUT` | `/api/v1/provider/profile` | `provider` | `provider` | Edit profile and booking settings |
| 7 | `GET` | `/api/v1/provider/services` | `provider` | `services` | List own services |
| 8 | `POST` | `/api/v1/provider/services` | `provider` | `services` | Create a service |
| 9 | `PUT` | `/api/v1/provider/services/:id` | `provider` | `services` | Edit a service |
| 10 | `PATCH` | `/api/v1/provider/services/:id/active` | `provider` | `services` | Activate or deactivate a service |
| 11 | `GET` | `/api/v1/provider/services/:id/schedule` | `provider` | `services` | View the weekly schedule |
| 12 | `PUT` | `/api/v1/provider/services/:id/schedule` | `provider` | `services` | Replace the weekly schedule and generate slots |
| 13 | `GET` | `/api/v1/provider/slots` | `provider` | `slots` | List the slots of a service for one date |
| 14 | `PATCH` | `/api/v1/provider/slots/:id/close` | `provider` | `slots` | Close one slot |
| 15 | `POST` | `/api/v1/provider/services/:id/close-day` | `provider` | `slots` | Close all slots of a date |
| 16 | `GET` | `/api/v1/provider/dashboard` | `provider` | `provider` | Dashboard statistics for a date |
| 17 | `GET` | `/api/v1/provider/appointments` | `provider` | `appointments` | List appointments in queue order |
| 18 | `POST` | `/api/v1/provider/appointments` | `provider` | `appointments` | Add a walk-in appointment |
| 19 | `PATCH` | `/api/v1/provider/appointments/:id/status` | `provider` | `appointments` | Mark completed, no\_show or cancelled |

Also required: `GET /api/health` (public) returns `{ "success": true, "message": "OK" }`.

---

## 2. Global Conventions

### 2.1 Base URL and authentication

- Base path: `/api/v1`.
- The JWT is sent in an httpOnly cookie named `token` (for the EJS pages) **or** in the header `Authorization: Bearer <token>` (for Postman). The middleware accepts either.
- JWT payload: `{ id, role }`. Lifetime from `JWT_EXPIRES_IN` (default `1d`).

### 2.2 Response envelope

Success:

```json
{ "success": true, "message": "Human readable message", "data": { } }
```

Error:

```json
{ "success": false, "message": "Reason for the failure" }
```

Validation errors (`400`) also include the failing fields:

```json
{
  "success": false,
  "message": "Validation failed",
  "errors": [
    { "field": "phone", "message": "Phone must be a valid 10-digit Indian mobile number" }
  ]
}
```

### 2.3 Field naming and formats

- **Request bodies and query params:** `snake_case`. **Response fields:** `camelCase`.
- **Date:** `YYYY-MM-DD`. **Time:** `HH:MM` in 24-hour format (the database returns `HH:MM:SS`; cut the seconds in the response).
- **Date-time fields** (`createdAt`, `updatedAt`) are returned as `YYYY-MM-DD HH:MM:SS` strings in IST. Create the mysql2 pool with `dateStrings: true` and `timezone: '+05:30'` so dates are never shifted by time zones.
- **Booleans** are `true` / `false` in JSON (convert MySQL `0` / `1`).
- **Ids** are integers.

### 2.4 Status codes

| Code | Meaning |
| --- | --- |
| `200` | OK |
| `201` | Created |
| `400` | Validation failed, or the action is not allowed in the current state |
| `401` | Not logged in, or token invalid or expired |
| `403` | Wrong role, or user or provider account deactivated |
| `404` | Not found, **also used when the record belongs to another provider** |
| `409` | Conflict (duplicate, slot full or closed, confirmation needed) |
| `429` | Too many requests (rate limit) |
| `500` | Unexpected server error (never expose internal details) |

### 2.5 Pagination

List endpoints that paginate accept `page` (default `1`) and `limit` (default `10`, maximum `50`), and return:

```json
"pagination": { "page": 1, "limit": 10, "total": 25, "totalPages": 3 }
```

### 2.6 Middleware chain

1. `authenticateJWT`: read the token (cookie or Bearer header). No token → `401 Authentication required`. Invalid or expired → `401 Invalid or expired token`. Then load the user by id from the database (**do not trust the token's copy**). If the user does not exist or `is_active = 0` → `403 Account is deactivated`. Set `req.user = { userId, role, fullName, email }`.
2. `authorizeRoles('provider')`: wrong role → `403 Access denied`.
3. `attachProvider`: `SELECT id, is_active FROM providers WHERE user_id = ?`. Not found → `403 Provider profile not found`. `is_active = 0` → `403 Provider account is deactivated`. Set `req.providerId`.

### 2.7 Ownership rule (applies to every `:id` and every id in a body or query)

The provider id **always** comes from `req.providerId`, never from the request. A service, slot or appointment that does not belong to `req.providerId` returns `404`, the same as a record that does not exist. Ownership is checked by joining back to `services.provider_id`.

### 2.8 Time rules

- Create a helper `getNowIST()` returning `{ date: 'YYYY-MM-DD', time: 'HH:MM:SS' }`. Every 'today' and 'now' comparison uses it. Never use a date or time sent by the client.
- Set `TZ=Asia/Kolkata` in the environment.

---

## 3. Shared Logic (used by several endpoints)

### 3.1 `generateSlotsForService(conn, service, fromDate, toDate)`

Creates slots from the weekly schedule. Used by endpoints 12 and 13.

1. Input: the service row (`id`, `slot_duration_min`, `capacity_per_slot`) and a date range.
2. Only dates from today up to today + `providers.advance_booking_days` (inclusive) are allowed. Clamp the range to this window.
3. For each date, take its weekday (`0` = Sunday ... `6` = Saturday) and read the matching `schedules` rows for the service.
4. For each session, step from `open_time` in increments of `slot_duration_min`. A slot is `[t, t + duration)`. Stop when `t + duration > close_time` (the last partial slot is dropped).
5. For today's date, skip any slot whose `end_time` has already passed (the slot running right now is still created).
6. Insert with `INSERT IGNORE INTO slots (service_id, slot_date, start_time, end_time, capacity, booked_count, status) VALUES (?, ?, ?, ?, ?, 0, 'open')`, where `capacity` is the service's `capacity_per_slot`. Use one multi-row insert per call.
7. The unique key `(service_id, slot_date, start_time)` makes this safe to run repeatedly and from two requests at once. Existing slots are never changed.

### 3.2 `createAppointment({ providerId, slotId, userId, visitorName, visitorPhone, source })`

The single booking function. Endpoint 18 uses it now. The visitor booking endpoint in a later doc will call the same function, so **all booking rules live here and nowhere else**. `providerId` is passed by provider endpoints and is `null` for visitor calls.

1. Get a connection and begin a transaction. Retry the whole transaction up to 3 times if MySQL throws deadlock error `1213`.
2. Lock the slot and read its context:

   ```sql
   SELECT s.id, s.service_id, s.slot_date, s.start_time, s.end_time, s.capacity,
          s.booked_count, s.status, sv.provider_id, sv.name AS service_name,
          sv.is_active AS service_active, p.is_active AS provider_active,
          p.advance_booking_days
   FROM slots s
   JOIN services sv ON sv.id = s.service_id
   JOIN providers p ON p.id = sv.provider_id
   WHERE s.id = ?
   FOR UPDATE OF s;
   ```
3. Guards, in this order:
   - No row, or `providerId` given and `provider_id !== providerId` → `404 Slot not found`
   - `service_active` or `provider_active` is false → `409 This service is not accepting bookings`
   - `status !== 'open'` → `409 This slot is closed`
   - Slot already ended (date before today, or today and `end_time <= now`) → `400 This slot has already ended`
   - `slot_date` later than today + `advance_booking_days` → `400 This date is outside the booking window`
   - `booked_count >= capacity` → `409 This slot is full`
   - If `userId` is not null and that user already has a `booked` appointment in this slot → `409 You already have a booking in this slot`
4. Next token (safe because the slot row is locked):

   ```sql
   SELECT COALESCE(MAX(token_number), 0) + 1 AS next_token FROM appointments WHERE slot_id = ?;
   ```
5. Generate `booking_ref` (3.3) and insert the appointment with `status = 'booked'`. If MySQL reports a duplicate on `uq_appt_ref`, generate a new reference and retry (max 5 times).
6. `UPDATE slots SET booked_count = booked_count + 1 WHERE id = ?;`
7. `COMMIT`, release the connection, return the new appointment with its slot and service.

### 3.3 `generateBookingRef()`

`SS-` followed by 6 random characters from `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` (no `0`, `O`, `1`, `I`), using `crypto.randomInt`. Example: `SS-4F7K2M`.

### 3.4 Appointment status rules

Only `booked` appointments can change. `completed`, `no_show` and `cancelled` are final.

| Change | Time condition (IST) | Effect on `slots.booked_count` |
| --- | --- | --- |
| `booked` → `completed` | slot date is today or earlier | none |
| `booked` → `no_show` | slot has started (date earlier than today, or today and now at or after `start_time`) | none |
| `booked` → `cancelled` | slot date is today or later | decrease by 1 |

---

## 4. Auth APIs

### API 1: Register Provider

> **Why:** A clinic or office owner creates an account and the provider profile in one step, then starts setting up services.

- **Endpoint:** `POST /api/v1/auth/register-provider`
- **Access:** Public (rate limited: 10 requests per 15 minutes per IP)
- **Request Body:**

  ```json
  {
    "full_name": "Dr. Anita Verma",
    "email": "anita@citycareclinic.in",
    "phone": "9876543210",
    "password": "Clinic@123",
    "provider_name": "City Care Clinic",
    "provider_type": "clinic",
    "address": "12, MG Road, Vijay Nagar",
    "city": "Indore",
    "pincode": "452010",
    "contact_phone": "7312345678"
  }
  ```
- **Validation:**
  - `full_name`: required, trimmed, 2 to 100 characters.
  - `email`: required, valid format, max 150, trimmed and converted to lowercase.
  - `phone`: required, must match `^[6-9][0-9]{9}$`.
  - `password`: required, 8 to 72 characters (bcrypt limit), at least one letter and one digit.
  - `provider_name`: required, trimmed, 2 to 150 characters.
  - `provider_type`: required, one of `clinic`, `diagnostic_lab`, `government_office`, `other`.
  - `address`: required, trimmed, 5 to 500 characters.
  - `city`: required, trimmed, 2 to 100 characters.
  - `pincode`: required, must match `^[1-9][0-9]{5}$`.
  - `contact_phone`: optional, 10 to 15 digits only.
- **Business Logic:**
  1. Validate and normalize the email.
  2. Pre-check: `SELECT email, phone FROM users WHERE email = ? OR phone = ?`. A match returns `409` with a specific message (`Email is already registered` or `Phone number is already registered`).
  3. `bcrypt.hash(password, 10)`.
  4. Start a transaction:

     ```sql
     INSERT INTO users (full_name, email, phone, password_hash, role)
     VALUES (?, ?, ?, ?, 'provider');
     
     INSERT INTO providers (user_id, name, provider_type, address, city, pincode, contact_phone)
     VALUES (?, ?, ?, ?, ?, ?, ?);
     ```

     The other `providers` columns use their defaults (`advance_booking_days = 7`, `cancel_cutoff_minutes = 60`, `is_active = TRUE`).
  5. `COMMIT`. If any step fails, `ROLLBACK` so no user exists without a provider.
  6. Two simultaneous registrations can both pass the pre-check, so also catch MySQL `ER_DUP_ENTRY`. Read the key name in the error: `uq_users_email` → `409 Email is already registered`, `uq_users_phone` → `409 Phone number is already registered`.
  7. The user is **not** logged in automatically. The page sends them to the login screen.
- **Response (`201 Created`):**

  ```json
  {
    "success": true,
    "message": "Provider registered successfully. Please log in.",
    "data": {
      "userId": 1,
      "providerId": 1,
      "fullName": "Dr. Anita Verma",
      "email": "anita@citycareclinic.in",
      "role": "provider",
      "providerName": "City Care Clinic"
    }
  }
  ```
- **Error Cases:** `400` validation failed; `409` email or phone already registered; `429` rate limit.

---

### API 2: Login

> **Why:** Authenticate and start a session. This endpoint is written once and reused for visitors later.

- **Endpoint:** `POST /api/v1/auth/login`
- **Access:** Public (rate limited: 10 requests per 15 minutes per IP)
- **Request Body:**

  ```json
  {
    "email": "anita@citycareclinic.in",
    "password": "Clinic@123"
  }
  ```
- **Validation:** both fields required, `email` trimmed and lowercased.
- **Business Logic:**
  1. `SELECT id, full_name, email, phone, password_hash, role, is_active FROM users WHERE email = ?`.
  2. If no user is found, still run `bcrypt.compare` against a fixed dummy hash, so the response time does not reveal which emails exist.
  3. Wrong email **or** wrong password: the same `401 Invalid email or password`.
  4. `is_active = 0` → `403 Account is deactivated`.
  5. If the role is `provider`, load the provider: `SELECT id, name, provider_type, city, is_active FROM providers WHERE user_id = ?`. If `is_active = 0` → `403 Provider account is deactivated`.
  6. Sign the JWT with payload `{ id, role }` and the secret `JWT_SECRET`.
  7. Set the cookie: `res.cookie('token', jwt, { httpOnly: true, sameSite: 'lax', secure: NODE_ENV === 'production', maxAge: 24 * 60 * 60 * 1000 })`.
  8. Also return the token in the body (used by Postman and API clients).
- **Response (`200 OK`):**

  ```json
  {
    "success": true,
    "message": "Login successful.",
    "data": {
      "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
      "user": {
        "userId": 1,
        "fullName": "Dr. Anita Verma",
        "email": "anita@citycareclinic.in",
        "phone": "9876543210",
        "role": "provider"
      },
      "provider": {
        "id": 1,
        "name": "City Care Clinic",
        "providerType": "clinic",
        "city": "Indore"
      }
    }
  }
  ```

  For a user without a provider (visitors, later), `provider` is `null`.
- **Error Cases:** `400` missing fields; `401` invalid credentials; `403` account or provider deactivated; `429` rate limit.

---

### API 3: Logout

- **Endpoint:** `POST /api/v1/auth/logout`
- **Access:** Public (it only clears the cookie, so it works even with an expired token)
- **Request Body:** None
- **Logic:** `res.clearCookie('token', { httpOnly: true, sameSite: 'lax', secure: NODE_ENV === 'production' })`.
- **Response (`200 OK`):**

  ```json
  { "success": true, "message": "Logged out successfully." }
  ```

---

### API 4: Get Current User

- **Endpoint:** `GET /api/v1/auth/me`
- **Access:** Private (any logged-in user, `authenticateJWT` only)
- **Request Body:** None
- **Logic:** Read the user from `req.user`. If the role is `provider`, load the provider row by `user_id`.
- **Response (`200 OK`):**

  ```json
  {
    "success": true,
    "message": "User retrieved.",
    "data": {
      "user": {
        "userId": 1,
        "fullName": "Dr. Anita Verma",
        "email": "anita@citycareclinic.in",
        "phone": "9876543210",
        "role": "provider"
      },
      "provider": {
        "id": 1,
        "name": "City Care Clinic",
        "providerType": "clinic",
        "city": "Indore",
        "advanceBookingDays": 7,
        "cancelCutoffMinutes": 60
      }
    }
  }
  ```
- **Error Cases:** `401` not logged in; `403` account deactivated.

---

## 5. Provider Profile APIs

### API 5: Get Provider Profile

- **Endpoint:** `GET /api/v1/provider/profile`
- **Access:** Private (Role: `provider`)
- **Request Body:** None
- **Query:**

  ```sql
  SELECT p.id, p.name, p.provider_type, p.address, p.city, p.pincode, p.contact_phone,
         p.advance_booking_days, p.cancel_cutoff_minutes, p.is_active, p.created_at,
         u.id AS user_id, u.full_name, u.email, u.phone
  FROM providers p JOIN users u ON u.id = p.user_id
  WHERE p.id = ?;   -- req.providerId
  ```
- **Response (`200 OK`):**

  ```json
  {
    "success": true,
    "message": "Profile retrieved.",
    "data": {
      "id": 1,
      "name": "City Care Clinic",
      "providerType": "clinic",
      "address": "12, MG Road, Vijay Nagar",
      "city": "Indore",
      "pincode": "452010",
      "contactPhone": "7312345678",
      "advanceBookingDays": 7,
      "cancelCutoffMinutes": 60,
      "isActive": true,
      "createdAt": "2026-12-05 10:15:00",
      "owner": {
        "userId": 1,
        "fullName": "Dr. Anita Verma",
        "email": "anita@citycareclinic.in",
        "phone": "9876543210"
      }
    }
  }
  ```

---

### API 6: Update Provider Profile

> **Why:** Edit the clinic details and the booking rules that control how far ahead visitors can book and how late they can cancel.

- **Endpoint:** `PUT /api/v1/provider/profile`
- **Access:** Private (Role: `provider`)
- **Request Body** (every field optional, but at least one is required):

  ```json
  {
    "name": "City Care Multispeciality Clinic",
    "provider_type": "clinic",
    "address": "12, MG Road, Vijay Nagar",
    "city": "Indore",
    "pincode": "452010",
    "contact_phone": "7312345678",
    "advance_booking_days": 14,
    "cancel_cutoff_minutes": 120
  }
  ```
- **Validation:**
  - Same rules as registration for `name` (2 to 150), `provider_type`, `address`, `city`, `pincode`, `contact_phone`.
  - `advance_booking_days`: integer, 1 to 60.
  - `cancel_cutoff_minutes`: integer, 0 to 1440.
  - No field supplied → `400 At least one field is required`.
  - Unknown fields are ignored (never update columns that are not listed here).
- **Business Logic:** Build the `UPDATE providers SET ... WHERE id = ?` dynamically from the supplied fields only. Then return the updated profile (same shape as API 5).
- **Notes:**
  - Changing `advance_booking_days` affects slot generation from now on. Existing slots are **not** deleted when the window is reduced.
  - Changing `cancel_cutoff_minutes` applies to every future visitor cancellation.
- **Response (`200 OK`):** same `data` shape as API 5, with `"message": "Profile updated."`.
- **Error Cases:** `400` validation failed.

---

## 6. Services APIs

### API 7: List Services

- **Endpoint:** `GET /api/v1/provider/services`
- **Access:** Private (Role: `provider`)
- **Query Parameters:**

  | Param | Type | Required | Description |
  | --- | --- | --- | --- |
  | `is_active` | boolean | Optional | `true` or `false` to filter. Omit for all |
- **Query:**

  ```sql
  SELECT sv.id, sv.name, sv.description, sv.slot_duration_min, sv.capacity_per_slot,
         sv.is_active, sv.created_at,
         (SELECT COUNT(*) FROM schedules sc WHERE sc.service_id = sv.id) AS session_count
  FROM services sv
  WHERE sv.provider_id = ?
  ORDER BY sv.name ASC;
  ```

  (Add `AND sv.is_active = ?` when the filter is given.) The list is small, so it is not paginated.
- **Response (`200 OK`):**

  ```json
  {
    "success": true,
    "message": "Services retrieved.",
    "data": {
      "services": [
        {
          "id": 3,
          "name": "General Consultation",
          "description": "Walk-in and booked OPD consultation",
          "slotDurationMin": 15,
          "capacityPerSlot": 2,
          "isActive": true,
          "sessionCount": 6,
          "createdAt": "2026-12-05 10:20:00"
        }
      ]
    }
  }
  ```

  `sessionCount` of `0` means no schedule is set yet. The page should prompt the provider to add one.

---

### API 8: Create Service

- **Endpoint:** `POST /api/v1/provider/services`
- **Access:** Private (Role: `provider`)
- **Request Body:**

  ```json
  {
    "name": "General Consultation",
    "description": "Walk-in and booked OPD consultation",
    "slot_duration_min": 15,
    "capacity_per_slot": 2
  }
  ```
- **Validation:**
  - `name`: required, trimmed, 2 to 120 characters.
  - `description`: optional, trimmed, max 1000 characters.
  - `slot_duration_min`: required, integer, 5 to 240.
  - `capacity_per_slot`: optional, integer, 1 to 50 (default `1`).
- **Business Logic:** `INSERT INTO services (provider_id, name, description, slot_duration_min, capacity_per_slot) VALUES (req.providerId, ...)`. A duplicate name for the same provider hits `uq_service_name` → `409 A service with this name already exists`.
- **Response (`201 Created`):**

  ```json
  {
    "success": true,
    "message": "Service created.",
    "data": {
      "id": 3,
      "name": "General Consultation",
      "description": "Walk-in and booked OPD consultation",
      "slotDurationMin": 15,
      "capacityPerSlot": 2,
      "isActive": true,
      "createdAt": "2026-12-05 10:20:00"
    }
  }
  ```
- **Error Cases:** `400` validation failed; `409` duplicate name.

---

### API 9: Update Service

- **Endpoint:** `PUT /api/v1/provider/services/:id`
- **Access:** Private (Role: `provider`)
- **Request Body** (every field optional, at least one required):

  ```json
  {
    "name": "General OPD Consultation",
    "description": "Updated description",
    "slot_duration_min": 20,
    "capacity_per_slot": 3
  }
  ```
- **Validation:** same rules as API 8, and at least one field.
- **Business Logic:**
  1. Find the service with `WHERE id = ? AND provider_id = ?`. Not found → `404 Service not found`.
  2. Dynamic `UPDATE` of the supplied fields. Duplicate name → `409`.
  3. **Existing slots are never changed.** New values of `slot_duration_min` and `capacity_per_slot` apply only to slots generated afterwards (each slot stores its own `capacity`).
- **Response (`200 OK`):** same `data` shape as API 8, with `"message": "Service updated. Changes apply to slots generated from now on."`.
- **Error Cases:** `400` validation failed; `404` service not found; `409` duplicate name.

---

### API 10: Activate or Deactivate a Service

> **Why:** Stop taking new bookings for a service without losing its history.

- **Endpoint:** `PATCH /api/v1/provider/services/:id/active`
- **Access:** Private (Role: `provider`)
- **Request Body:**

  ```json
  { "is_active": false }
  ```
- **Validation:** `is_active` is required and must be a boolean.
- **Business Logic:**
  1. Ownership check (`404` if not found).
  2. `UPDATE services SET is_active = ? WHERE id = ?`.
  3. Deactivating is allowed even when future bookings exist. Those bookings stay `booked` and can still be completed or cancelled by the provider. New bookings are refused (`createAppointment` guard).
  4. Count the future bookings to show a warning:

     ```sql
     SELECT COUNT(*) AS upcoming
     FROM appointments a JOIN slots s ON s.id = a.slot_id
     WHERE s.service_id = ? AND a.status = 'booked' AND s.slot_date >= ?;   -- today IST
     ```
- **Response (`200 OK`):**

  ```json
  {
    "success": true,
    "message": "Service deactivated. 4 upcoming booking(s) remain active.",
    "data": { "id": 3, "isActive": false, "upcomingBookedCount": 4 }
  }
  ```
- **Error Cases:** `400` `is_active` missing or not a boolean; `404` service not found.

---

## 7. Schedule APIs

### API 11: Get Weekly Schedule

- **Endpoint:** `GET /api/v1/provider/services/:id/schedule`
- **Access:** Private (Role: `provider`)
- **Business Logic:** Ownership check, then `SELECT id, day_of_week, open_time, close_time FROM schedules WHERE service_id = ? ORDER BY day_of_week, open_time`.
- **Response (`200 OK`):**

  ```json
  {
    "success": true,
    "message": "Schedule retrieved.",
    "data": {
      "serviceId": 3,
      "serviceName": "General Consultation",
      "slotDurationMin": 15,
      "sessions": [
        { "id": 11, "dayOfWeek": 1, "dayName": "Monday", "openTime": "09:00", "closeTime": "13:00" },
        { "id": 12, "dayOfWeek": 1, "dayName": "Monday", "openTime": "16:00", "closeTime": "19:00" }
      ]
    }
  }
  ```

  An empty `sessions` array means no schedule is set.
- **Error Cases:** `404` service not found.

---

### API 12: Replace Weekly Schedule and Generate Slots

> **Why:** The provider edits the whole weekly pattern in one screen. Saving replaces the old pattern and creates bookable slots for the booking window. A lunch break is simply two sessions on the same day.

- **Endpoint:** `PUT /api/v1/provider/services/:id/schedule`
- **Access:** Private (Role: `provider`)
- **Request Body:**

  ```json
  {
    "sessions": [
      { "day_of_week": 1, "open_time": "09:00", "close_time": "13:00" },
      { "day_of_week": 1, "open_time": "16:00", "close_time": "19:00" },
      { "day_of_week": 2, "open_time": "09:00", "close_time": "13:00" }
    ]
  }
  ```

  `sessions` may be an empty array (clears the schedule).
- **Validation:**
  - `sessions`: required array, at most 28 items.
  - `day_of_week`: integer 0 to 6 (`0` = Sunday).
  - `open_time` and `close_time`: strings matching `^([01][0-9]|2[0-3]):[0-5][0-9]$`.
  - `open_time` must be earlier than `close_time`.
  - Each session must be at least `slot_duration_min` long, else `400` (`Session 09:00-09:10 is shorter than the 15 minute slot duration`).
  - Sessions on the same day must not overlap (sort by `open_time` and compare neighbours). Touching sessions (13:00 end, 13:00 start) are allowed.
  - Error messages should name the offending day and time.
- **Transaction Business Logic:**
  1. Ownership check and load the service plus `advance_booking_days`.
  2. Start a transaction.
  3. Replace the pattern: `DELETE FROM schedules WHERE service_id = ?;` then insert the new sessions.
  4. Remove future slots that are open, empty and untouched, so times that were removed from the schedule stop appearing:

     ```sql
     DELETE FROM slots
     WHERE service_id = ?
       AND status = 'open'
       AND booked_count = 0
       AND (slot_date > ? OR (slot_date = ? AND start_time > ?))   -- today, today, now (IST)
       AND NOT EXISTS (SELECT 1 FROM appointments a WHERE a.slot_id = slots.id);
     ```

     Slots that have or ever had appointments, and slots the provider closed, are kept as they are.
  5. Call `generateSlotsForService` (3.1) for today up to today + `advance_booking_days`.
  6. `COMMIT`.
- **Response (`200 OK`):**

  ```json
  {
    "success": true,
    "message": "Schedule saved and slots generated.",
    "data": {
      "serviceId": 3,
      "sessionsSaved": 3,
      "slotsCreated": 96,
      "generatedFrom": "2026-12-05",
      "generatedTo": "2026-12-12"
    }
  }
  ```

  `slotsCreated` is the number of rows actually inserted (use the result's `affectedRows`).
- **Error Cases:** `400` validation failed (overlap, too short, bad time); `404` service not found.

---

## 8. Slots APIs

### API 13: List Slots of a Service for a Date

> **Why:** The slots screen and the walk-in dialog need the slots of one day with their seat counts and state.

- **Endpoint:** `GET /api/v1/provider/slots`
- **Access:** Private (Role: `provider`)
- **Query Parameters:**

  | Param | Type | Required | Description |
  | --- | --- | --- | --- |
  | `service_id` | integer | Required | One of the provider's services |
  | `date` | string | Required | `YYYY-MM-DD` |
- **Validation:** both are required. `date` must be a real calendar date (reject `2026-02-30`). Otherwise `400`.
- **Business Logic:**
  1. Ownership: `SELECT id, name, slot_duration_min, capacity_per_slot, is_active FROM services WHERE id = ? AND provider_id = ?`. Not found → `404 Service not found`.
  2. Load `advance_booking_days`. If the date is inside the window (today up to today + `advance_booking_days`) **and** the service is active, call `generateSlotsForService` (3.1) for that single date, so missing slots are created on demand.
  3. A past date is read-only: no generation, only slots that already exist. A date beyond the window also generates nothing and usually returns an empty list.
  4. Read the slots:

     ```sql
     SELECT id, start_time, end_time, capacity, booked_count, status
     FROM slots WHERE service_id = ? AND slot_date = ? ORDER BY start_time ASC;
     ```
  5. Compute for each slot:
     - `availableSeats` = `capacity - booked_count` when `status = 'open'`, otherwise `0`.
     - `timeState`: `ended` (date before today, or today and `end_time <= now`), `running` (today and `start_time <= now < end_time`), otherwise `upcoming`.
     - `canAddWalkIn` = `status = 'open'` and `timeState !== 'ended'` and `availableSeats > 0`.
- **Response (`200 OK`):**

  ```json
  {
    "success": true,
    "message": "Slots retrieved.",
    "data": {
      "service": { "id": 3, "name": "General Consultation", "slotDurationMin": 15, "capacityPerSlot": 2, "isActive": true },
      "date": "2026-12-07",
      "slots": [
        {
          "id": 501,
          "startTime": "09:00",
          "endTime": "09:15",
          "capacity": 2,
          "bookedCount": 1,
          "availableSeats": 1,
          "status": "open",
          "timeState": "upcoming",
          "canAddWalkIn": true
        }
      ]
    }
  }
  ```
- **Error Cases:** `400` missing or invalid `service_id` or `date`; `404` service not found.

---

### API 14: Close One Slot

> **Why:** The doctor is unavailable for one slot. Closing stops new bookings and cancels the existing ones.

- **Endpoint:** `PATCH /api/v1/provider/slots/:id/close`
- **Access:** Private (Role: `provider`)
- **Request Body** (both fields optional):

  ```json
  {
    "confirm": true,
    "reason": "Doctor on emergency leave"
  }
  ```
- **Validation:** `confirm` is a boolean (default `false`). `reason` is a trimmed string of at most 255 characters (default `Slot closed by provider`).
- **Transaction Business Logic:**
  1. Start a transaction. Lock the slot with ownership:

     ```sql
     SELECT s.id, s.slot_date, s.end_time, s.status, s.booked_count
     FROM slots s JOIN services sv ON sv.id = s.service_id
     WHERE s.id = ? AND sv.provider_id = ?
     FOR UPDATE OF s;
     ```
  2. Not found → `404 Slot not found`. `status = 'closed'` → `400 This slot is already closed`. Slot already ended → `400 Cannot close a slot that has already ended`.
  3. Count `booked` appointments (`booked_count`). If the count is above `0` and `confirm !== true`, `ROLLBACK` and return `409` with `data.bookedCount` (see the error example below). Nothing is changed.
  4. Cancel the bookings, then close the slot:

     ```sql
     UPDATE appointments SET status = 'cancelled', cancelled_by = 'provider', cancel_reason = ?
     WHERE slot_id = ? AND status = 'booked';
     
     UPDATE slots SET status = 'closed', booked_count = 0 WHERE id = ?;
     ```
  5. `COMMIT`.
- **Response (`200 OK`):**

  ```json
  {
    "success": true,
    "message": "Slot closed. 2 appointment(s) cancelled.",
    "data": { "slotId": 501, "status": "closed", "appointmentsCancelled": 2 }
  }
  ```
- **Confirmation needed (`409 Conflict`)** (the one error that also carries `data`):

  ```json
  {
    "success": false,
    "message": "This slot has 2 booked appointment(s). Send confirm: true to cancel them and close the slot.",
    "data": { "bookedCount": 2 }
  }
  ```
- **Note:** Re-opening a closed slot is not part of Phase 1.

---

### API 15: Close All Slots of a Date

> **Why:** A holiday or emergency closes the whole day for one service.

- **Endpoint:** `POST /api/v1/provider/services/:id/close-day`
- **Access:** Private (Role: `provider`)
- **Request Body:**

  ```json
  {
    "date": "2026-12-25",
    "confirm": true,
    "reason": "Public holiday"
  }
  ```
- **Validation:** `date` is required, a real calendar date, today or later (else `400 Date cannot be in the past`). `confirm` and `reason` as in API 14.
- **Transaction Business Logic:**
  1. Ownership check on the service (`404` if not found). Start a transaction.
  2. Lock every slot of that day **in ascending id order** (prevents deadlocks):

     ```sql
     SELECT id, status, booked_count, end_time FROM slots
     WHERE service_id = ? AND slot_date = ? ORDER BY id ASC FOR UPDATE;
     ```
  3. No rows → `404 No slots found for this date`.
  4. Slots to close = `status = 'open'` and not yet ended. Everything else is skipped (already closed, or already ended today).
  5. `bookedTotal` = sum of `booked_count` of the slots to close. If `bookedTotal > 0` and `confirm !== true` → `ROLLBACK`, `409` with `data: { slotsToClose, bookedCount }`.
  6. `UPDATE appointments SET status = 'cancelled', cancelled_by = 'provider', cancel_reason = ? WHERE slot_id IN (?) AND status = 'booked'`, then `UPDATE slots SET status = 'closed', booked_count = 0 WHERE id IN (?)`.
  7. `COMMIT`.
- **Response (`200 OK`):**

  ```json
  {
    "success": true,
    "message": "Day closed. 12 slot(s) closed, 5 appointment(s) cancelled.",
    "data": {
      "serviceId": 3,
      "date": "2026-12-25",
      "slotsClosed": 12,
      "appointmentsCancelled": 5,
      "slotsSkipped": 0
    }
  }
  ```
- **Error Cases:** `400` validation failed or past date; `404` service not found or no slots; `409` confirmation needed.

---

## 9. Dashboard API

### API 16: Dashboard Statistics

> **Why:** The provider's home screen shows the day at a glance: how many appointments, how full the slots are, and who is next.

- **Endpoint:** `GET /api/v1/provider/dashboard`
- **Access:** Private (Role: `provider`)
- **Query Parameters** (all optional):

  | Param | Type | Description |
  | --- | --- | --- |
  | `date` | string | `YYYY-MM-DD`. Default: today (IST) |
  | `service_id` | integer | Limit the statistics to one service (ownership checked, `404` otherwise) |
- **Queries** (every query filters `sv.provider_id = req.providerId`, `s.slot_date = ?`, and `AND sv.id = ?` when `service_id` is given):
  1. Counts by status and source:

     ```sql
     SELECT a.status, a.source, COUNT(*) AS cnt
     FROM appointments a
     JOIN slots s ON s.id = a.slot_id
     JOIN services sv ON sv.id = s.service_id
     WHERE sv.provider_id = ? AND s.slot_date = ?
     GROUP BY a.status, a.source;
     ```
  2. Seats (open slots only):

     ```sql
     SELECT COALESCE(SUM(s.capacity), 0) AS total_seats, COALESCE(SUM(s.booked_count), 0) AS booked_seats
     FROM slots s JOIN services sv ON sv.id = s.service_id
     WHERE sv.provider_id = ? AND s.slot_date = ? AND s.status = 'open';
     ```
  3. Per service:

     ```sql
     SELECT sv.id AS service_id, sv.name,
            COALESCE(SUM(a.status = 'booked'), 0) AS booked,
            COALESCE(SUM(a.status = 'completed'), 0) AS completed,
            COALESCE(SUM(a.status = 'cancelled'), 0) AS cancelled,
            COALESCE(SUM(a.status = 'no_show'), 0) AS no_show
     FROM services sv
     LEFT JOIN slots s ON s.service_id = sv.id AND s.slot_date = ?
     LEFT JOIN appointments a ON a.slot_id = s.id
     WHERE sv.provider_id = ?
     GROUP BY sv.id, sv.name ORDER BY sv.name;
     ```
  4. Next three appointments:

     ```sql
     SELECT a.id, a.booking_ref, a.token_number, a.visitor_name, a.source,
            s.start_time, s.end_time, sv.name AS service_name
     FROM appointments a
     JOIN slots s ON s.id = a.slot_id
     JOIN services sv ON sv.id = s.service_id
     WHERE sv.provider_id = ? AND s.slot_date = ? AND a.status = 'booked'
       AND (s.slot_date <> ? OR s.end_time > ?)        -- today IST, now IST
     ORDER BY s.start_time ASC, a.token_number ASC LIMIT 3;
     ```
- **Calculations:**
  - `totalAppointments` = sum of all counts. `walkIns` = rows with `source = 'walk_in'`. `onlineBookings` = rows with `source = 'online'` (always `0` until the visitor side exists).
  - `utilizationPercent` = `totalSeats > 0 ? Math.round(bookedSeats / totalSeats * 100) : 0` (**guard against division by zero**).
  - With no data, return zeros and empty arrays, never an error.
- **Response (`200 OK`):**

  ```json
  {
    "success": true,
    "message": "Dashboard retrieved.",
    "data": {
      "date": "2026-12-07",
      "summary": {
        "totalAppointments": 14,
        "booked": 6,
        "completed": 5,
        "cancelled": 2,
        "noShow": 1,
        "walkIns": 4,
        "onlineBookings": 0
      },
      "seats": { "totalSeats": 48, "bookedSeats": 11, "utilizationPercent": 23 },
      "services": [
        { "serviceId": 3, "name": "General Consultation", "booked": 6, "completed": 5, "cancelled": 2, "noShow": 1 }
      ],
      "upcoming": [
        {
          "id": 88,
          "bookingRef": "SS-4F7K2M",
          "tokenNumber": 3,
          "visitorName": "Ramesh Gupta",
          "source": "walk_in",
          "startTime": "11:15",
          "endTime": "11:30",
          "serviceName": "General Consultation"
        }
      ]
    }
  }
  ```
- **Error Cases:** `400` invalid `date` or `service_id`; `404` service not found.

---

## 10. Appointment APIs

### API 17: List Appointments

> **Why:** The main working screen. The provider sees the day's queue in order and acts on each appointment.

- **Endpoint:** `GET /api/v1/provider/appointments`
- **Access:** Private (Role: `provider`)
- **Query Parameters** (all optional):

  | Param | Type | Description |
  | --- | --- | --- |
  | `date` | string | `YYYY-MM-DD`. Default: today (IST) |
  | `service_id` | integer | Filter by service (ownership checked, `404` otherwise) |
  | `slot_id` | integer | Filter by slot (ownership checked, `404` otherwise) |
  | `status` | string | `booked`, `completed`, `cancelled` or `no_show` |
  | `source` | string | `online` or `walk_in` |
  | `page` | integer | Default `1` |
  | `limit` | integer | Default `10`, maximum `50` |
- **Validation:** an invalid `status` returns `400 Invalid status filter. Must be one of: booked, completed, cancelled, no_show`. An invalid `source` or `date` returns `400`.
- **Query:**

  ```sql
  SELECT a.id, a.booking_ref, a.token_number, a.visitor_name, a.visitor_phone, a.source,
         a.status, a.cancelled_by, a.cancel_reason, a.created_at, a.updated_at,
         s.id AS slot_id, s.slot_date, s.start_time, s.end_time,
         sv.id AS service_id, sv.name AS service_name
  FROM appointments a
  JOIN slots s ON s.id = a.slot_id
  JOIN services sv ON sv.id = s.service_id
  WHERE sv.provider_id = ? AND s.slot_date = ?
  ORDER BY s.start_time ASC, a.token_number ASC
  LIMIT ? OFFSET ?;
  ```

  (Add the optional filters dynamically. Run a matching `COUNT(*)` for `pagination.total`.)
- **Computed field `allowedStatusChanges`:** apply the rules in 3.4 using the current IST date and time. Only `booked` appointments can have entries. This lets the page show only valid buttons.
- **Response (`200 OK`):**

  ```json
  {
    "success": true,
    "message": "Appointments retrieved.",
    "data": {
      "appointments": [
        {
          "id": 88,
          "bookingRef": "SS-4F7K2M",
          "tokenNumber": 3,
          "visitorName": "Ramesh Gupta",
          "visitorPhone": "9812345678",
          "source": "walk_in",
          "status": "booked",
          "cancelledBy": null,
          "cancelReason": null,
          "allowedStatusChanges": ["completed", "no_show", "cancelled"],
          "slot": { "id": 501, "slotDate": "2026-12-07", "startTime": "09:00", "endTime": "09:15" },
          "service": { "id": 3, "name": "General Consultation" },
          "createdAt": "2026-12-07 08:55:10",
          "updatedAt": "2026-12-07 08:55:10"
        }
      ],
      "pagination": { "page": 1, "limit": 10, "total": 1, "totalPages": 1 }
    }
  }
  ```

---

### API 18: Add a Walk-in Appointment

> **Why:** A person arrives without an account, or books by phone. The provider adds them to a slot and gives them a token. This uses the same booking function the visitor side will use later.

- **Endpoint:** `POST /api/v1/provider/appointments`
- **Access:** Private (Role: `provider`)
- **Request Body:**

  ```json
  {
    "slot_id": 501,
    "visitor_name": "Ramesh Gupta",
    "visitor_phone": "9812345678"
  }
  ```
- **Validation:**
  - `slot_id`: required, positive integer.
  - `visitor_name`: required, trimmed, 2 to 100 characters.
  - `visitor_phone`: optional, must match `^[6-9][0-9]{9}$` when given.
- **Business Logic:** Call `createAppointment({ providerId: req.providerId, slotId, userId: null, visitorName, visitorPhone, source: 'walk_in' })` (3.2). All checks, locking, token generation and the `booked_count` update happen there. There is no duplicate check for walk-ins, since they have no account.
- **Response (`201 Created`):**

  ```json
  {
    "success": true,
    "message": "Walk-in added. Token 3.",
    "data": {
      "appointmentId": 88,
      "bookingRef": "SS-4F7K2M",
      "tokenNumber": 3,
      "visitorName": "Ramesh Gupta",
      "visitorPhone": "9812345678",
      "source": "walk_in",
      "status": "booked",
      "slot": { "id": 501, "slotDate": "2026-12-07", "startTime": "09:00", "endTime": "09:15", "capacity": 2, "bookedCount": 2 },
      "service": { "id": 3, "name": "General Consultation" }
    }
  }
  ```
- **Error Cases:**

  | Code | When |
  | --- | --- |
  | `400` | Validation failed, slot already ended, date outside the booking window |
  | `404` | Slot not found or belongs to another provider |
  | `409` | Slot full, slot closed, or service not accepting bookings |

---

### API 19: Change Appointment Status

> **Why:** The provider marks the outcome of each visit, or cancels a booking.

- **Endpoint:** `PATCH /api/v1/provider/appointments/:id/status`
- **Access:** Private (Role: `provider`)
- **Request Body:**

  ```json
  {
    "status": "cancelled",
    "reason": "Doctor unavailable"
  }
  ```
- **Validation:**
  - `status`: required, one of `completed`, `no_show`, `cancelled`, else `400 Status must be one of: completed, no_show, cancelled`.
  - `reason`: optional, trimmed, at most 255 characters. Used only when `status = 'cancelled'` (default `Cancelled by provider`) and ignored otherwise.
- **Transaction Business Logic:**
  1. Ownership and slot id:

     ```sql
     SELECT a.id, a.slot_id
     FROM appointments a
     JOIN slots s ON s.id = a.slot_id
     JOIN services sv ON sv.id = s.service_id
     WHERE a.id = ? AND sv.provider_id = ?;
     ```

     Not found → `404 Appointment not found`.
  2. Start a transaction. **Lock the slot first, then the appointment** (same lock order as booking):

     ```sql
     SELECT id, slot_date, start_time, end_time FROM slots WHERE id = ? FOR UPDATE;
     SELECT id, status FROM appointments WHERE id = ? FOR UPDATE;
     ```
  3. `status !== 'booked'` → `400 Cannot change an appointment that is already ${status}`.
  4. Check the time rules (3.4) using the IST date and time:
     - `completed` for a future date → `400 Cannot complete an appointment for a future date`
     - `no_show` before the slot starts → `400 Cannot mark no-show before the slot starts`
     - `cancelled` for a date that has passed → `400 Cannot cancel an appointment whose date has passed. Mark it as completed or no_show instead`
  5. Update:

     ```sql
     UPDATE appointments
     SET status = ?, cancelled_by = ?, cancel_reason = ?    -- 'provider' and the reason only when cancelled, otherwise NULL, NULL
     WHERE id = ?;
     ```
  6. When the new status is `cancelled`: `UPDATE slots SET booked_count = GREATEST(booked_count - 1, 0) WHERE id = ?;`
  7. `COMMIT`.
- **Response (`200 OK`):**

  ```json
  {
    "success": true,
    "message": "Appointment marked as cancelled.",
    "data": {
      "id": 88,
      "bookingRef": "SS-4F7K2M",
      "status": "cancelled",
      "cancelledBy": "provider",
      "cancelReason": "Doctor unavailable",
      "slot": { "id": 501, "bookedCount": 1 }
    }
  }
  ```
- **Error Cases:** `400` validation failed, invalid transition or time rule; `404` appointment not found.

---

## 11. Edge Cases and Testing Checklist

| # | Edge Case | Expected System Behavior |
| --- | --- | --- |
| 1 | 50 to 100 parallel walk-in requests on a slot with capacity 5 | Exactly 5 succeed (`201`), the rest get `409 This slot is full`. Tokens are unique. `booked_count` is never above `capacity`. |
| 2 | Walk-in on a closed slot | `409 This slot is closed` |
| 3 | Walk-in on a slot that has ended | `400 This slot has already ended` |
| 4 | Walk-in on a date beyond the booking window | `400 This date is outside the booking window` |
| 5 | Walk-in on an inactive service | `409 This service is not accepting bookings` |
| 6 | Any id (service, slot, appointment) from another provider | `404`, same as a missing record |
| 7 | Two simultaneous registrations with the same email or phone | One `201`, the other `409` through `ER_DUP_ENTRY` handling |
| 8 | Registration fails while inserting the provider row | Transaction rolls back, no user row remains |
| 9 | Login with a wrong email and with a wrong password | Identical `401 Invalid email or password` |
| 10 | Deactivated user with a still-valid token | `403 Account is deactivated` on the next request |
| 11 | Password longer than 72 characters | `400` (bcrypt truncates silently, so reject it) |
| 12 | Create or rename a service to an existing name | `409` |
| 13 | Schedule sessions that overlap on the same day | `400`, message names the day and times |
| 14 | Schedule session shorter than the slot duration | `400` |
| 15 | Save the same schedule twice | No duplicate slots; the second save reports `slotsCreated: 0` |
| 16 | Save a schedule that removes a time which has bookings | Slots with bookings stay; empty open slots for that time are removed |
| 17 | Lower `capacity_per_slot` on a service | Existing slots keep their capacity; only new slots use the new value |
| 18 | Close a slot with bookings, `confirm` missing | `409` with `data.bookedCount`; nothing changes |
| 19 | Close a slot with `confirm: true` | Bookings become `cancelled` with `cancelled_by = 'provider'`, `booked_count = 0` |
| 20 | Close a slot that is already closed or ended | `400` |
| 21 | Close a day with no slots, or with a past date | `404`, or `400` for a past date |
| 22 | Close a day that includes a slot that already ended today | That slot is skipped and counted in `slotsSkipped` |
| 23 | Change the status of an appointment that is already final | `400` |
| 24 | Mark `no_show` before the slot starts, or `completed` for a future date | `400` with the specific message |
| 25 | Cancel an appointment, then add a walk-in to the same slot | `booked_count` went down, so the seat is available again |
| 26 | Dashboard for a day with no data | Zeros, `utilizationPercent: 0`, empty arrays |
| 27 | Invalid or impossible `date` (`2026-02-30`, `07-12-2026`) | `400` |
| 28 | `limit` above 50 or `page` below 1 | Cap `limit` at 50 and use `page = 1` |
| 29 | Unknown fields in a request body | Ignored, never written to the database |
| 30 | A request without a token, or with an expired token | `401` |

---

## 12. Refinements to the Phase 1 Design Doc

Where the two docs differ, this one is the source of truth.

- **Status change timing:** the design doc allows `completed` and `no_show` only on the slot's date. Here `completed` is allowed for today or earlier, and `no_show` once the slot has started (including past days), so old unmarked bookings can be cleaned up. `cancelled` needs a slot date of today or later.
- **Walk-ins** may be added to any open slot that has not ended and is inside the booking window, not only today's.
- **Saving a schedule** deletes open, empty, untouched future slots before regenerating, so times removed from the schedule disappear. Closed slots and slots with appointments are kept.
- **Booking window:** today up to today + `advance_booking_days`, inclusive.
- **Past dates** in API 13 are read-only history. No slots are generated.
- **Dashboard seat counts** include open slots only.
- **Login and logout** are written once here and reused by the visitor side later.

---

## 13. Screen to Endpoint Map

| Screen | Endpoints used |
| --- | --- |
| Register | 1 |
| Login, logout | 2, 3, 4 |
| Dashboard | 16, 17, 19 |
| Profile and settings | 5, 6 |
| Services list and form | 7, 8, 9, 10 |
| Schedule editor (per service) | 11, 12 |
| Slots view with close actions | 13, 14, 15 |
| Add walk-in dialog | 13, 18 |
| Appointments queue (actions) | 17, 19 |

---

## 14. Implementation Checklist

### Files

| Module | Files | Endpoints |
| --- | --- | --- |
| `auth` | `auth.routes.js`, `auth.controller.js`, `auth.service.js`, `auth.validation.js` | 1 to 4 |
| `provider` | `provider.routes.js`, `provider.controller.js`, `provider.service.js` | 5, 6, 16 |
| `services` | `services.routes.js`, `services.controller.js`, `services.service.js` | 7 to 12 |
| `slots` | `slots.routes.js`, `slots.controller.js`, `slots.service.js` | 13 to 15 |
| `appointments` | `appointments.routes.js`, `appointments.controller.js`, `appointments.service.js` (contains `createAppointment`) | 17 to 19 |
| `middleware` | `auth.js`, `validate.js`, `rateLimiter.js`, `errorHandler.js` | all |
| `utils` | `response.js`, `time.js` (`getNowIST`), `bookingRef.js`, `slotGenerator.js`, `AppError.js` | all |

### Build order

- [ ] Setup: `app.js` and `server.js` split, `.env`, DB pool (`dateStrings: true`, timezone `+05:30`), response helpers, error handler, `GET /api/health`
- [ ] Middleware chain: `authenticateJWT`, `authorizeRoles`, `attachProvider`
- [ ] **APIs 1 to 4**: register, login, logout, me
- [ ] **APIs 5 and 6**: profile
- [ ] **APIs 7 to 10**: services
- [ ] **`slotGenerator.js`** (3.1) then **APIs 11 and 12**: schedule and slot generation
- [ ] **API 13**: list slots
- [ ] **`createAppointment`** (3.2) then **API 18**: walk-in, then the concurrency test (item 1 of section 11)
- [ ] **API 19**: status change
- [ ] **APIs 14 and 15**: close slot and close day
- [ ] **API 17**: list appointments
- [ ] **API 16**: dashboard
- [ ] Tests for every row of section 11

> **Ready for implementation.** Implement endpoint by endpoint in the order above. Do not change table or column names, and keep every booking rule inside `createAppointment`.
