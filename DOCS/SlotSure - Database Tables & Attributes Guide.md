# SlotSure — Database Tables & Attributes Guide

> **Purpose:** Plain-English guide to every table and key attribute in [`backend/database/schema.sql`](../backend/database/schema.sql), showing what each setting means for the **Provider** (clinic/office owner) and the **Visitor / Customer** (person booking an appointment).

---

## 1. How the 6 Tables Connect

```text
users (1) ──────► (1) providers          (provider login → clinic/office profile)
  │                    │
  │                    ▼ (1 to many)
  │                 services             (e.g. "General Consultation", "Blood Test")
  │                    │
  │         ┌──────────┴──────────┐
  │         ▼ (1 to many)         ▼ (1 to many)
  │     schedules               slots    (schedules = weekly template; slots = real dates)
  │                               │
  └─────────► appointments ◄──────┘      (each booking links a slot + optional user)
```

---

## 2. Table-by-Table Breakdown

### Table 1: `users` — Accounts & Login Identity

Stores everyone who can log in (both `provider` owners and `visitor` customers).

| Attribute | Meaning | Impact on Provider | Impact on Visitor / Customer |
| --- | --- | --- | --- |
| `full_name`, `email`, `phone` | Identity fields. `email` is lowercased; `phone` is 10-digit Indian mobile (`^[6-9][0-9]{9}$`). | Used for login and shown as the clinic owner's contact details in `GET /profile`. | Used for login and pre-filling/identifying online bookings. |
| `password_hash` | Bcrypt hash (cost 10). Plain password is never stored. | Secures provider login. | Secures visitor login. |
| `role` | `'visitor'` or `'provider'`. | Unlocks provider endpoints (`/api/v1/provider/*`). | Restricts access to visitor endpoints only (`403` on provider routes). |
| `is_active` | `TRUE` / `FALSE` soft-disable flag. | If `FALSE`, even an existing valid JWT is blocked (`403 Account is deactivated`) on the next request. | Same—blocks login/bookings without deleting appointment history. |

---

### Table 2: `providers` — Clinic / Lab / Office Profile & Rules

Each `provider` user owns exactly one row here (`uq_providers_user`).

| Attribute | Meaning | Impact on Provider | Impact on Visitor / Customer |
| --- | --- | --- | --- |
| `name`, `provider_type` | Business name and category (`clinic`, `diagnostic_lab`, `government_office`, `other`). | Displayed on dashboard and profile. | Appears in search/browse results so customers find the right place. |
| `address`, `city`, `pincode`, `contact_phone` | Location and optional public phone. | Editable anytime via `PUT /api/v1/provider/profile`. | Helps customers locate and contact the clinic/office. |
| `advance_booking_days` | Integer `1–60` (default `7`). How many days ahead slots exist. | Controls how many days of slots are generated when saving a schedule or viewing slots. Reducing it does **not** delete already-generated future slots. | Customers can only see and book slots from **today** up to **today + `advance_booking_days`**. |
| `cancel_cutoff_minutes` | Integer `0–1440` (default `60`). Minimum minutes before slot start a visitor can cancel. | Protects against last-minute empty chairs. Providers themselves can still cancel anytime. | If a slot starts in 30 mins and cutoff is `60`, the customer cannot cancel online. |
| `is_active` | `TRUE` / `FALSE`. | If `FALSE`, provider login and all `/provider/*` APIs are blocked (`403`). | Hidden from active booking. |

---

### Table 3: `services` — What Can Be Booked

A provider can offer multiple services (e.g., *General Consultation*, *Blood Test*, *X-Ray*).

| Attribute | Meaning | Impact on Provider | Impact on Visitor / Customer |
| --- | --- | --- | --- |
| `name`, `description` | Unique per provider (`uq_service_name`). | Must be unique within the same clinic (`409` on duplicate). | Shown as the selectable service list on the provider's page. |
| `slot_duration_min` | Integer `5–240` minutes (e.g., `15`). Length of each time slot. | Splits weekly sessions into chunks of this size. Updating it only affects **newly generated** slots, never existing slots. | Determines the appointment time windows customers see (e.g., `09:00–09:15`, `09:15–09:30`). |
| `capacity_per_slot` | Integer `1–50` (default `1`). How many people can book the **same** time slot. | `1` = strict 1-on-1 appointment; `> 1` = parallel counters/doctors or batch intake (e.g., `2` doctors or `5` lab samples per 15 mins). Changing it only affects **future** generated slots. | Determines how many seats are available in a slot before it shows as **Full**. |
| `is_active` | `TRUE` / `FALSE`. | Lets a provider pause a service without deleting history. Existing `booked` appointments remain active and can still be completed/cancelled. | Customers cannot book new appointments on an inactive service (`409`). |

---

### Table 4: `schedules` — Weekly Working Pattern (Template)

Stores the recurring weekly hours for a service. It does **not** hold dates—just the weekly pattern used to generate `slots`.

| Attribute | Meaning | Impact on Provider | Impact on Visitor / Customer |
| --- | --- | --- | --- |
| `day_of_week` | `0` = Sunday, `1` = Monday, `2` = Tuesday, `3` = Wednesday, `4` = Thursday, `5` = Friday, `6` = Saturday. | Lets the provider set different hours per weekday and leave off-days (e.g., Sunday) unscheduled. | Off-days simply show no available slots. |
| `open_time` | Start of a session (`HH:MM:SS`, 24-hour). | Must be strictly earlier than `close_time`. | Marks the earliest slot start time for that session. |
| `close_time` | End of a session (`HH:MM:SS`, 24-hour). | Session length must be at least `slot_duration_min`. If a session doesn't divide evenly (e.g., `09:00–09:40` with `15`-min slots), the last partial slot (`09:30–09:45`) is dropped. | Marks when the session stops taking slots. |

**How breaks work (e.g., Lunch Break):**
There is no separate `break_start`/`break_end` column. Instead, you create **two rows for the same `day_of_week`**:
- Row 1: `day_of_week = 1`, `open_time = 09:00`, `close_time = 13:00`
- Row 2: `day_of_week = 1`, `open_time = 14:00`, `close_time = 18:00`

Result: Slots are generated for `09:00–13:00` and `14:00–18:00`, leaving `13:00–14:00` free! Overlapping sessions on the same day are rejected (`400`).

---

### Table 5: `slots` — Real Bookable Time Windows for Specific Dates

Generated on demand from `schedules` (when saving a schedule or viewing a date inside `advance_booking_days`).

| Attribute | Meaning | Impact on Provider | Impact on Visitor / Customer |
| --- | --- | --- | --- |
| `slot_date` | Actual calendar date (`YYYY-MM-DD`). | Provider can view past dates (read-only history) or close an entire day. | Customer picks a date to view open slots. |
| `start_time`, `end_time` | Exact time range (`HH:MM:SS`). | Defines when a slot is `upcoming`, `running`, or `ended`. | Customer picks a specific time window. |
| `capacity` | Copied from `services.capacity_per_slot` when the slot is created. | Editing the service later never shrinks an existing slot below its current bookings. | Maximum seats for this specific slot. |
| `booked_count` | Number of active `booked` appointments in this slot (`0 <= booked_count <= capacity` enforced by DB `CHECK`). | Incremented on booking, decremented on cancel, reset to `0` if slot is closed. | `availableSeats = capacity - booked_count`. When `booked_count === capacity`, the customer sees the slot as **Full**. |
| `status` | `'open'` or `'closed'`. | Provider can close one slot or a whole day (cancelling existing `booked` appointments if confirmed). | Closed slots cannot be booked (`409 This slot is closed`). |

---

### Table 6: `appointments` — Actual Bookings & Walk-ins

Stores every online booking and provider walk-in.

| Attribute | Meaning | Impact on Provider | Impact on Visitor / Customer |
| --- | --- | --- | --- |
| `booking_ref` | Short unique public code (e.g., `SS-4F7K2M`). | Easy to look up or read aloud at the reception desk. | Shown to the customer as their booking confirmation code (internal `id` is hidden). |
| `slot_id` | Links to `slots.id` (`ON DELETE RESTRICT` so history is never lost). | Groups the day's queue by slot time. | Ties the booking to a specific date and time window. |
| `user_id` | `INT` for online bookings, `NULL` for walk-ins. | Walk-ins don't require creating a user account first. | Prevents the same logged-in visitor from double-booking the same slot. |
| `visitor_name`, `visitor_phone` | Name (required) and phone (optional for walk-ins). | Provider sees who is in the queue and can call if needed. | Lets a logged-in visitor book for a family member (e.g., parent/child). |
| `token_number` | Sequential integer (`1, 2, 3...`) **per slot** (`uq_appt_token`). | Provider calls visitors in queue order (`start_time ASC, token_number ASC`). | Customer knows their exact turn inside that slot (e.g., Slot `10:00`, Token `#2`). |
| `source` | `'online'` or `'walk_in'`. | Dashboard separates online bookings vs. walk-ins. | Online bookings come from the customer portal; walk-ins are added by reception. |
| `status` | `'booked'`, `'completed'`, `'cancelled'`, or `'no_show'`. | Only `'booked'` can change; the other three are final. Marking `cancelled` frees the seat (`booked_count - 1`). | Customer sees whether their appointment is active, completed, or cancelled. |
| `cancelled_by`, `cancel_reason` | `'visitor'` or `'provider'` + optional note (up to 255 chars). | Records why a slot/appointment was cancelled. | Customer sees if the provider cancelled due to an emergency/holiday. |
