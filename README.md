# Arbio guest flow — local prototype

Run `npm start` and open http://localhost:3000 for the operations dashboard. The guest prototype is at http://localhost:3000/guest.

The supplied demo project URL and publishable key are configured. If `SUPABASE_ACCESS_TOKEN` is set in the server's environment, the local server reads the dashboard tables through the Supabase Management API. Otherwise it uses `SUPABASE_SERVICE_ROLE_KEY`, if present, or the publishable key, which requires appropriate database grants. Override the project via `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` if needed. The server listens only on localhost and keeps privileged credentials server-side; never commit them. The existing database RLS configuration is not changed. The dashboard reads locations, units, cases and case-to-unit links and refreshes every 15 seconds; this is polling, not a realtime subscription. It displays available coordinates from location data and never fabricates missing coordinates or cases. The interactive globe requires WebGL and an internet connection for map tiles. The dashboard requests up to 10,000 rows per table. MapLibre GL JS 6.20.0 is bundled (BSD-3-Clause).

- `/reservation/apart-101` simulates a QR for an apartment with an active booking and redirects in the browser to `/reservation/booking-2026-101`.
- `/reservation/apart-102` simulates an apartment with no current reservation.
- The booking page contains directions, FAQ and a problem report. Reports are stored only in the current browser session and are not sent anywhere.

Guest details are illustrative. The guest flow has no Supabase connection, real booking lookup, authentication, messaging, or access-code handling. The example apartment and booking identifiers are intentionally different to avoid ambiguity within the shared route namespace. A production implementation must verify guest authorization before revealing booking details and implement server-side lookup and redirects.

The guest visual baseline is the reservation HTML provided by the Arbio team. The operations dashboard follows the supplied Arbio design-system and token references. Both use local font fallbacks; the commercial brand fonts are not bundled.

If the dashboard shows NOT CONNECTED and the Management API returns 401, configure a valid `SUPABASE_ACCESS_TOKEN` for the project in the server environment and restart the server. Alternatively, remove that variable and provide a `SUPABASE_SERVICE_ROLE_KEY` in the server environment. Do not place credentials in source files or send them to the browser. A publishable key works only if the database grants and RLS policies allow the necessary reads. No permissions are changed by this prototype.

The published static dashboard queries the read-only `arbio_dashboard_overview` Supabase RPC directly with the publishable key. Migration `20261128190000_public_dashboard.sql` exposes only dashboard fields to anonymous visitors, including property names and case titles/statuses; raw location payloads and underlying tables remain protected. The dashboard is public.
