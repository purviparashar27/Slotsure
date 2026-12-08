# SlotSure — Testing (Jest), CI/CD & API Design Guide

> **Purpose of this guide:** Explain how automated testing with **Jest + Supertest** works in SlotSure, how it powers **CI/CD** (GitHub Actions) later, and the **API design patterns** used across the backend.

---

## 1. Automated Testing with Jest & Supertest

### 1.1 What are Jest and Supertest?

- **Jest** is the test runner and assertion library (`describe`, `it`, `expect`, `jest.mock`).
- **Supertest** (`request(app)`) sends real HTTP requests (`GET`, `POST`, `PUT`, `PATCH`) directly to your Express app in memory—without needing you to start `server.js` manually or click through Postman.

This is why `app.js` and `server.js` are split:

- [`backend/src/app.js`](../backend/src/app.js) builds and exports the Express app (used by both `server.js` and Jest tests).
- [`backend/src/server.js`](../backend/src/server.js) connects to MySQL and calls `app.listen(PORT)`.

---

### 1.2 Anatomy of a Simple Jest Test

Here is the simplest test in [`backend/tests/auth.test.js`](../backend/tests/auth.test.js):

```js
describe('Health Check', () => {
  it('GET /api/health returns 200 OK', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, message: 'OK' });
  });
});
```

**What happens step by step:**
1. `describe(...)` groups related tests together.
2. `it(...)` defines one test case.
3. `request(app).get('/api/health')` sends a `GET` request through your Express middleware and routes.
4. `expect(res.status).toBe(200)` checks the HTTP status code.
5. `expect(res.body).toEqual(...)` checks the exact JSON response.

---

### 1.3 How Database Mocking Works (and Why Jest Doesn't Create Mock Tables)

A common question is: *"Does Jest create fake MySQL tables in memory?"* **No.** In our mocked tests, Jest does **not** run SQL or create any SQL tables.

Instead, `jest.mock('../src/config/db', ...)` replaces `pool.query` and `pool.getConnection` with plain JavaScript stub functions (`jest.fn()`):

```js
jest.mock('../src/config/db', () => ({
  query: jest.fn(),
  getConnection: jest.fn(),
}));

const pool = require('../src/config/db');
```

When a service runs `await pool.query('SELECT ...', [id])`, MySQL is never called. Instead, our test pre-loads what `pool.query` should return for that call using `mockResolvedValueOnce(...)`:

**Example — Testing `GET /api/v1/provider/profile` without touching MySQL:**

```js
it('returns formatted provider profile and owner details', async () => {
  // 1. authenticateJWT queries the user
  pool.query.mockResolvedValueOnce([[activeUserRow]]);
  // 2. attachProvider queries the provider
  pool.query.mockResolvedValueOnce([[activeProviderRow]]);
  // 3. providerService.getProfile queries the joined profile
  pool.query.mockResolvedValueOnce([[profileRow]]);

  const res = await request(app)
    .get('/api/v1/provider/profile')
    .set('Authorization', `Bearer ${providerToken}`);

  expect(res.status).toBe(200);
  expect(res.body.data.isActive).toBe(true);
});
```

**Why mocking is also great for edge cases:**
- You can simulate a crash mid-transaction (`conn.query.mockRejectedValueOnce(new Error('DB failure'))`) and verify `conn.rollback()` was called.
- You can simulate MySQL's `ER_DUP_ENTRY` race condition without having to time two parallel requests manually.
- Note: `clearMocks: true` in [`backend/jest.config.js`](../backend/jest.config.js) resets mock call counts before every test so tests never leak state.

---

### 1.4 If Mocked Tests Don't Use Real Tables, Why Trust Them? Is Manual Testing Still Needed?

**What mocked Jest tests DO prove (100% real):**
- Your **actual** Express routes, auth middleware, JWT verification, Zod validation, `AppError` handling, response formatting (`camelCase`, booleans, `HH:MM`), slot math, and transaction `commit`/`rollback` flow.
- We also assert the exact SQL parameters passed to `pool.query` (e.g., verifying `req.providerId` was used and unknown fields were stripped).

**What mocked Jest tests do NOT prove:**
- Whether a SQL query has a syntax typo, a misspelled column name, or violates a MySQL `CHECK` / `FOREIGN KEY` constraint.
- Whether `SELECT ... FOR UPDATE` row locking actually blocks concurrent requests under load.

**So is manual testing still necessary?**
- **During development:** Do **one quick Postman smoke test** per new endpoint (happy path) to confirm your live MySQL database and SQL queries match. You do **not** need to manually repeat every validation or edge case in Postman because Jest already verified those.
- **In CI/CD & Concurrency Testing (later):** You run Jest against a **real temporary MySQL database** built from [`backend/database/schema.sql`](../backend/database/schema.sql). That tests both your JS code *and* your real SQL tables automatically, so no manual testing is needed before deploying.

---

### 1.4 Mocked Tests vs. Real-DB Tests (Concurrency)

| Test Type | Database Used | Speed | Best For |
| --- | --- | --- | --- |
| **Mocked API Tests** (current `tests/*.test.js`) | Fake `pool` (`jest.mock`) | ~2 sec total | Validation, status codes, JWT/cookies, response shapes, rollback logic |
| **Real-DB Tests** (later, e.g., walk-in concurrency) | Separate test MySQL DB | Slower | Real SQL syntax, `CHECK` constraints, `SELECT ... FOR UPDATE` row locking |

When we implement **API 18 (Walk-in Appointment)**, the spec requires firing 50–100 parallel booking requests at a slot with capacity 5. That test will use a **real MySQL test database** because only real InnoDB row locks can prove no overbooking occurs.

---

### 1.5 Running Jest Commands

From `backend/`:

```powershell
# Run all tests once
npm test

# Run a single test file
npx jest tests/provider.test.js

# Watch mode while coding (re-runs on file save)
npx jest --watch
```

---

## 2. How Jest Powers CI/CD (Future Phase)

**CI/CD** stands for **Continuous Integration / Continuous Deployment**. When you connect this repository to **GitHub Actions**, Jest becomes an automated gatekeeper.

### 2.1 The CI/CD Pipeline Flow

```text
You run: git push origin main (or open a Pull Request)
        │
        ▼
GitHub Actions starts a fresh Ubuntu container
        │
        ├─► 1. Checkout your code
        ├─► 2. Install Node.js & run `npm ci`
        ├─► 3. (Optional) Start a fresh MySQL 8 container & load `database/schema.sql`
        ├─► 4. Run `npm test` (Jest + Supertest)
        │
        ├── If ANY test fails ──► ❌ Pipeline stops. PR blocked / Deploy cancelled.
        └── If ALL tests pass ──► ✅ Pipeline green. Safe to merge or auto-deploy!
```

### 2.2 Example GitHub Actions Workflow (for later)

When you are ready to add CI/CD, you create `.github/workflows/ci.yml`:

```yaml
name: Backend CI

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

jobs:
  test:
    runs-on: ubuntu-latest

    steps:
      - uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: 'npm'
          cache-dependency-path: backend/package-lock.json

      - name: Install dependencies
        working-directory: backend
        run: npm ci

      - name: Run Jest tests
        working-directory: backend
        run: npm test
```

> **Why we already created `backend/database/schema.sql`:** Later, when you add real-DB tests to CI, GitHub Actions can spin up a temporary MySQL 8 service container, run `schema.sql` to create all 6 tables cleanly, run your tests, and tear it down—without ever touching your production AlwaysData database.

---

## 3. API Design Patterns Used in SlotSure

Every endpoint in SlotSure follows a strict, predictable architecture so the codebase stays easy to maintain and scale.

### 3.1 Layered Architecture (Controller → Service → SQL)

```text
HTTP Request
   │
   ▼
Routes (auth.routes.js / provider.routes.js)
   │  Runs middleware: rateLimiter → auth → validate(schema)
   ▼
Controller (auth.controller.js / provider.controller.js)
   │  Reads req.body / req.params / req.providerId
   │  Calls service, sends formatted response via sendSuccess()
   ▼
Service (auth.service.js / provider.service.js)
   │  All business logic, transactions, and parameterized SQL (?)
   ▼
MySQL Pool (config/db.js)
```

- **Routes** only wire URLs, middleware, and controllers.
- **Controllers** never contain SQL or business rules; they only pass data to services and format HTTP responses.
- **Services** never touch `req` or `res`; they accept plain JS arguments, throw `AppError` on failures, and return clean data.

---

### 3.2 Request Security & Ownership Chain

Every protected provider route runs three middlewares in order ([`backend/src/middleware/auth.js`](../backend/src/middleware/auth.js)):

1. `authenticateJWT`: Reads the `Authorization: Bearer` header or `token` cookie, verifies the JWT, and **re-queries `users` in MySQL** to ensure `is_active = 1`.
2. `authorizeRoles('provider')`: Ensures `req.user.role === 'provider'`.
3. `attachProvider`: Looks up `providers` by `req.user.userId`, ensures the provider is active, and sets `req.providerId`.

**Golden rule:** `provider_id` is **never** accepted from `req.body`, `req.query`, or `req.params`. It always comes from `req.providerId` derived from the verified JWT.

---

### 3.3 How Zod Validation Works (`validate.js`)

Every endpoint validates incoming `req.body`, `req.query`, or `req.params` using **Zod** before the controller runs ([`backend/src/middleware/validate.js`](../backend/src/middleware/validate.js)):

```text
Incoming req.body / req.query / req.params
   │
   ▼
schema.safeParse(input)
   ├── Invalid ──► AppError(400, "Validation failed", { errors: [...] })
   └── Valid   ──► req[source] = result.data  (cleaned + unknown fields removed!)
```

**Key features we use in Zod schemas:**
1. **Type & range enforcement:** e.g., `z.number().int().min(5).max(240)` for `slot_duration_min`, or `z.boolean()` for `is_active` (strict—rejects strings like `"false"` in JSON bodies).
2. **Normalization:** `.trim()` removes leading/trailing spaces before checking `.min()`/`.max()`, `.toLowerCase()` normalizes emails, and `z.preprocess(...)` turns empty optional strings like `contact_phone: ""` into `null`.
3. **Unknown-field stripping:** `z.object(...)` strips extra keys by default, so sending `"role": "admin"` or `"is_active": false` to `register-provider` or `PUT /profile` is silently ignored and never reaches SQL.
4. **Custom cross-field rules:** `.refine(...)` ensures `PUT /profile` and `PUT /services/:id` have at least one field, and `.superRefine(...)` checks `open_time < close_time` in schedule sessions while naming the offending day and time.
5. **Query param transforms:** Query strings like `?service_id=3&is_active=true` arrive as strings in Express, so Zod validates them with regex/enum and transforms them into numbers/booleans (`service_id` → `3`, `is_active` → `true`).

---

### 3.4 Standardized Envelopes & Naming Conventions

- **Inputs (request body / query):** `snake_case` (e.g., `advance_booking_days`).
- **Outputs (JSON response):** `camelCase` (e.g., `advanceBookingDays`).
- **Booleans:** MySQL `0`/`1` is always converted to `false`/`true`.
- **Success shape:** `{ "success": true, "message": "...", "data": { ... } }`
- **Error shape:** `{ "success": false, "message": "..." }` (plus `errors` for `400`, or `data` for `409` confirmation prompts).
- **Centralized Error Handling:** Services throw `new AppError(statusCode, message)` and controllers pass errors to `next(err)`. [`errorHandler.js`](../backend/src/middleware/errorHandler.js) catches everything and ensures internal SQL errors or stack traces are never leaked in `500` responses.

---

### 3.5 Transactions, Date/Time (IST) & Slot Generation

#### Transactions
Any multi-table write (like `register-provider` inserting into `users` and `providers`, or `replaceSchedule` updating `schedules` and regenerating `slots`) uses:
`pool.getConnection()` → `beginTransaction()` → `commit()` / `rollback()` → `release()` in `finally`.

#### How Date & Time Work (`backend/src/utils/time.js`)
Date bugs usually happen when JavaScript converts a `YYYY-MM-DD` string into a local `Date` object and shifts it by UTC (`-05:30`). SlotSure avoids this in three ways:

1. **MySQL Pool Settings ([`backend/src/config/db.js`](../backend/src/config/db.js)):**
   `dateStrings: true` and `timezone: '+05:30'` tell `mysql2` to return dates and times as plain strings (`"2026-12-07"`, `"09:00:00"`) instead of JS `Date` objects.
2. **Server Clock in IST (`getNowIST()`):**
   Uses `Intl.DateTimeFormat` locked to `timeZone: 'Asia/Kolkata'` so `"today"` and `"now"` are always IST—even if the server is hosted in a UTC data center.
3. **UTC Calendar Math (`isValidCalendarDate`, `addDaysToDate`, `getDayOfWeek`):**
   Pure `YYYY-MM-DD` operations use `Date.UTC(year, month - 1, day)` rather than local `new Date(...)`:
   - `isValidCalendarDate("2026-02-30")` catches impossible dates because `Date.UTC(2026, 1, 30)` overflows into March (`getUTCMonth() !== 1`).
   - `addDaysToDate("2026-12-07", 7)` safely steps calendar days without local timezone or daylight-saving shifts.
   - `getDayOfWeek("2026-12-07")` returns `0` (Sunday) through `6` (Saturday) to match `schedules.day_of_week`.

#### How On-Demand Slot Generation Works ([`backend/src/utils/slotGenerator.js`](../backend/src/utils/slotGenerator.js))
SlotSure does **not** use cron jobs to pre-create slots. Instead, `generateSlotsForService(conn, service, fromDate, toDate)` runs in two places (when saving a schedule in API 12, and when listing slots for a date inside the booking window in API 13):
1. Clamps `[fromDate, toDate]` to `[todayIST, todayIST + advance_booking_days]`.
2. Loops through each date, finds matching `schedules` rows for that weekday, and steps from `open_time` in `slot_duration_min` increments (dropping any partial slot at the end).
3. For today's date, skips slots whose `end_time <= nowIST` (currently running slots are still created).
4. Inserts all slots in one multi-row `INSERT IGNORE INTO slots ...` query—the unique key `uq_slot (service_id, slot_date, start_time)` makes it safe to run repeatedly or concurrently without duplicating or overwriting existing slots.
