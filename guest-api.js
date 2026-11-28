// Guest flow behind the apartment QR code, for the local server (node server.js).
// /reservation/{apartment id}  -> redirect to /reservation/{booking id} or "no reservation"
// /reservation/{booking id}    -> stay page: access & map, FAQ, problem report
// All lookups and the choice of guest-safe fields live in the database:
// supabase/migrations/20261128210000_guest_reservation_flow.sql. The static site calls the same
// functions directly with the publishable key (see guest/app.js).

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF = /^[A-Za-z0-9._:-]{1,200}$/;
// Sample identifiers handled entirely by the guest page (no database).
const DEMO_REFS = new Set(['apart-101', 'apart-102', 'booking-2026-101']);
const CATEGORIES = new Set(['access', 'broken', 'cleanliness', 'noise', 'other']);
// Known database errors that are safe to show to the guest.
const REPORT_ERRORS = [
  ['booking is not active', 409, 'This reservation is no longer active, so a report cannot be sent from this page.'],
  ['description must be', 400, 'Please describe the problem in 3 to 2000 characters.'],
  ['too many reports', 429, 'We already received several reports from this stay. Please wait a little before sending another one.'],
];

class GuestError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function createGuestApi({ projectUrl, publishableKey, env = process.env, fetchImpl = (...a) => fetch(...a) }) {
  const literal = value => value === undefined || value === null ? 'null' : `'${String(value).replace(/'/g, "''")}'`;

  // Calls a guest_* database function through the same connection modes as /api/overview;
  // with neither SUPABASE_ACCESS_TOKEN nor SUPABASE_SERVICE_ROLE_KEY it uses the publishable key,
  // which is enough because the guest functions are public.
  async function callFunction(name, args, { write = false } = {}) {
    const url = new URL(projectUrl);
    if (url.protocol !== 'https:') throw new Error('SUPABASE_URL must use HTTPS');
    if (env.SUPABASE_ACCESS_TOKEN && url.hostname.endsWith('.supabase.co')) {
      const ref = url.hostname.split('.')[0];
      const query = `select public.${name}(${Object.entries(args).map(([key, value]) => `${key} => ${literal(value)}`).join(', ')})::text as result`;
      const response = await fetchImpl(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, read_only: !write }),
      });
      if (!response.ok) throw await databaseError(response);
      const rows = await response.json();
      if (!Array.isArray(rows) || !rows[0]) throw new Error('Supabase returned an unexpected response');
      return JSON.parse(rows[0].result);
    }
    const key = env.SUPABASE_SERVICE_ROLE_KEY || publishableKey;
    const response = await fetchImpl(new URL(`/rest/v1/rpc/${name}`, url), {
      method: 'POST',
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
    if (!response.ok) throw await databaseError(response);
    return response.json();
  }

  async function databaseError(response) {
    const text = await response.text().catch(() => '');
    for (const [marker, status, message] of REPORT_ERRORS) if (text.includes(marker)) return new GuestError(status, message);
    if (/guest_(resolve|stay|report_issue)/.test(text) && /does not exist|could not find/i.test(text)) {
      return new Error('Guest functions are missing: apply supabase/migrations/20261128210000_guest_reservation_flow.sql');
    }
    // Do not forward database error bodies: they may echo stored records.
    return new Error(`Supabase returned ${response.status}`);
  }

  async function resolve(ref) {
    if (!REF.test(ref)) return { kind: 'unknown' };
    return callFunction('guest_resolve', { p_ref: ref });
  }

  // Same answer shapes as the static site gets from the database.
  async function reservation(ref) {
    const found = await resolve(ref);
    if (found.kind === 'apartment') return { kind: 'apartment', booking_id: found.booking_id || null };
    if (found.kind !== 'booking') return { kind: 'unknown' };
    return callFunction('guest_stay', { p_booking: found.booking_id });
  }

  async function reportIssue(bookingId, body) {
    if (!UUID.test(bookingId)) throw new GuestError(404, 'Reservation not found.');
    const description = typeof body?.description === 'string' ? body.description.trim() : '';
    if (description.length < 3 || description.length > 2000) throw new GuestError(400, REPORT_ERRORS[1][2]);
    const category = CATEGORIES.has(body?.category) ? body.category : 'other';
    const result = await callFunction('guest_report_issue', { p_booking: bookingId.toLowerCase(), p_category: category, p_description: description }, { write: true });
    return { ok: true, reference: String(result.case_id).slice(0, 8).toUpperCase(), priority: result.priority };
  }

  return { resolve, reservation, reportIssue };
}

module.exports = { createGuestApi, GuestError, DEMO_REFS, UUID };
