# Arbio guest flow — local prototype

Run `npm start` and open http://localhost:3000 for the operations dashboard. The guest prototype is at http://localhost:3000/guest.

The supplied demo project URL and publishable key are configured. If `SUPABASE_ACCESS_TOKEN` is set in the server's environment, the local server reads the dashboard tables through the Supabase Management API. Otherwise it uses `SUPABASE_SERVICE_ROLE_KEY`, if present, or the publishable key, which requires appropriate database grants. Override the project via `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` if needed. The server listens only on localhost and keeps privileged credentials server-side; never commit them. The existing database RLS configuration is not changed. The dashboard reads locations, units, cases and case-to-unit links and refreshes every 15 seconds; this is polling, not a realtime subscription. It displays available coordinates from location data and never fabricates missing coordinates or cases. The interactive globe requires WebGL and an internet connection for map tiles. The dashboard requests up to 10,000 rows per table. MapLibre GL JS 6.20.0 is bundled (BSD-3-Clause).

## Guest flow (apartment QR code)

Each apartment gets a QR code with the apartment's `units.external_id` (`unt-...`; `units.id` also works):

- published static site: `https://<site>/guest/#/reservation/{apartment id}`, or `https://<site>/reservation/{apartment id}` if the bucket's website error document is set to `guest/index.html`;
- local server: `http://localhost:3000/reservation/{apartment id}`.

How it works:

- The id is looked up among apartments first. If the apartment has a current booking, the page moves to `/reservation/{booking id}` (`bookings.id`, UUID; the local server answers with a `302`). Otherwise the page says there is no active reservation.
- Apartment and booking UUIDs never collide, so one route serves both. A booking page opens only by its UUID, never by the guessable `external_id`.
- A booking counts as current from 12 hours before check-in to 3 hours after check-out, unless its `lifecycle_state` looks cancelled, declined or no-show. Outside that window the booking page shows "see you soon" or "this stay has ended".
- The booking page shows the apartment, the dates (Europe/Vienna for Austrian properties, otherwise Europe/Berlin), **Access & map** (address, OpenStreetMap map, Google/Apple Maps links, check-in steps), **FAQ** and **Report a problem**.
- Page content comes from the apartment's own data and the levels above it (building, property, city; the apartment's values win), as in the Arbio starter pack:
  - address and map: `profile.address.fullAddress` and `profile.address.geoLocation` (property level);
  - **Access**: `accessInfo.checkInSteps` from all levels, in `order` (gate, building door, apartment door), using only `accessMethods[].instructions` and `description`; steps whose lock has `isVisible: false` are skipped; plus `profile.locationInBuilding`, parking and elevator instructions;
  - **FAQ**: `operationalInfo.faqs` entries with `category: "guest"`, Wi-Fi network name and router location, `houseRules` (check-out, rubbish, fire safety, first aid), `profile.facilities` and the fuse box location.
- Never shown to guests: team notes (`operationalInfo.notes`, `checkInHints`), lock codes (`lock.defaultCode`), step `additionalInfo` (maintenance notes), the Wi-Fi password, contacts, fees and `knowledge_entries` (informal team notes, sometimes outdated). Personal access codes are expected to reach the guest through booking messages.
- A problem report creates a `cases` row (status `new`; priority `high` for "I can't get in", otherwise `medium`), links it to the apartment and booking (`case_units`, `case_bookings`) and stores the guest's text as the first `case_events` entry (`source_type = guest`, `evidence_status = reported`). It then appears on the operations dashboard. At most 10 reports per booking per hour are accepted.

Setup: apply `supabase/migrations/20261128210000_guest_reservation_flow.sql` (after `20261128200000_dashboard_geolocation.sql`). Like `arbio_dashboard_overview`, it adds public database functions callable with the publishable key: `guest_resolve`, `guest_stay` (builds the guest-safe page data in SQL, so `raw_data` never leaves the database) and `guest_report_issue`. Tables stay closed to `anon`/`authenticated`. The static site (`guest/app.js`) calls them directly; the local server calls the same functions (`guest-api.js`) and needs no secret key for them.

Demo time: to replay the source snapshot, run once in the Supabase SQL editor `alter database postgres set arbio.now = '2026-11-28T10:00:00+01:00';` so snapshot bookings count as current; undo with `alter database postgres reset arbio.now;`. Without it the real current time is used.

The sample links `/reservation/apart-101` (moves to `/reservation/booking-2026-101`) and `/reservation/apart-102` (no reservation) work without a database; reports there stay in the browser.

There is no guest login: anyone who scans the apartment QR code during a stay can open that stay's page (guest first name, dates, instructions) and send reports for it. Access codes are not shown; `smart_locks` data is not imported.

The guest visual baseline is the reservation HTML provided by the Arbio team. The operations dashboard follows the supplied Arbio design-system and token references. Both use local font fallbacks; the commercial brand fonts are not bundled.

If the dashboard shows NOT CONNECTED and the Management API returns 401, configure a valid `SUPABASE_ACCESS_TOKEN` for the project in the server environment and restart the server. Alternatively, remove that variable and provide a `SUPABASE_SERVICE_ROLE_KEY` in the server environment. Do not place credentials in source files or send them to the browser. A publishable key works only if the database grants and RLS policies allow the necessary reads. No permissions are changed by this prototype.

The published static dashboard queries the read-only `arbio_dashboard_overview` Supabase RPC directly with the publishable key. Migration `20261128190000_public_dashboard.sql` exposes only dashboard fields to anonymous visitors, including property names and case titles/statuses; raw location payloads and underlying tables remain protected. The dashboard is public.
