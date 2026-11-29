const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createGuestApi, GuestError, DEMO_REFS } = require('./guest-api');

const root = path.join(__dirname, 'guest');
const dashboardRoot = path.join(__dirname, 'dashboard');
const projectUrl = process.env.SUPABASE_URL || 'https://hvrboshfauudrdhuewic.supabase.co';
const publishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_HRaOjXBMLm7j1lM3Ce_D8Q_t8iuK-qU';
const tables = { locations: 'id,name,type,parent_id,raw_data', units: 'id,name,location_id', cases: 'id,title,priority,status,location_id,updated_at', case_units: 'case_id,unit_id' };
const guestApi = createGuestApi({ projectUrl, publishableKey });
const decode = value => { try { return decodeURIComponent(value); } catch { return ''; } };
const sendJSON = (res, status, body) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
function readJSON(req, limit = 8192) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', chunk => { size += chunk.length; if (size > limit) { reject(new GuestError(413, 'The report is too long.')); req.destroy(); } else chunks.push(chunk); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(new GuestError(400, 'Invalid request.')); } });
    req.on('error', reject);
  });
}
// Guest routes: QR redirect, stay data and problem reports. Returns true when handled.
async function handleGuest(req, res, pathname) {
  const issue = pathname.match(/^\/api\/reservation\/([^/]+)\/issues\/?$/);
  if (issue) {
    if (req.method !== 'POST') { res.writeHead(405, { Allow: 'POST' }); res.end(); return true; }
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) { sendJSON(res, 415, { error: 'Send the report as JSON.' }); return true; }
    try { sendJSON(res, 201, await guestApi.reportIssue(decode(issue[1]), await readJSON(req))); }
    catch (error) { error instanceof GuestError ? sendJSON(res, error.status, { error: error.message }) : (console.error('Problem report failed:', error.message), sendJSON(res, 502, { error: 'We could not send your report right now. Please try again in a moment.' })); }
    return true;
  }
  const api = pathname.match(/^\/api\/reservation\/([^/]+)\/?$/);
  if (api) {
    try { const data = await guestApi.reservation(decode(api[1])); sendJSON(res, data.kind === 'unknown' ? 404 : 200, data); }
    catch (error) { console.error('Reservation lookup failed:', error.message); sendJSON(res, 502, { kind: 'error', error: 'Reservation service unavailable.' }); }
    return true;
  }
  const page = pathname.match(/^\/reservation\/([^/]+)\/?$/);
  if (page && req.method === 'GET') {
    const ref = decode(page[1]);
    // QR code of an apartment with a current booking: redirect on the server.
    if (!DEMO_REFS.has(ref)) {
      try {
        const found = await guestApi.resolve(ref);
        if (found.kind === 'apartment' && found.booking_id) { res.writeHead(302, { Location: `/reservation/${found.booking_id}`, 'Cache-Control': 'no-store' }); res.end(); return true; }
      } catch (error) { console.error('QR lookup failed:', error.message); /* the page shows the error state */ }
    }
  }
  return false;
}
const files = { '/guest/app.js': ['app.js', 'text/javascript; charset=utf-8'], '/guest/styles.css': ['styles.css', 'text/css; charset=utf-8'] };
const server = http.createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/ontology' || pathname === '/ontology/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    return fs.createReadStream(path.join(__dirname, 'ontology', 'index.html')).pipe(res);
  }
  if (await handleGuest(req, res, pathname)) return;
  if (pathname === '/api/overview') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    try {
      const url = new URL(projectUrl);
      if (url.protocol !== 'https:') throw new Error('SUPABASE_URL must use HTTPS');
      const data = {};
      if (process.env.SUPABASE_ACCESS_TOKEN && url.hostname.endsWith('.supabase.co')) {
        const ref = url.hostname.split('.')[0];
        const query = `select ${Object.entries(tables).map(([name, columns]) => `(select coalesce(json_agg(row_to_json(t)), '[]'::json) from (select ${columns} from public.${name} limit 10000) t) as ${name}`).join(', ')}`;
        const response = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, { method: 'POST', headers: { Authorization: `Bearer ${process.env.SUPABASE_ACCESS_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify({query, read_only: true}) });
        if (!response.ok) throw new Error(`Supabase management API returned ${response.status}`);
        const rows = await response.json();
        if (!Array.isArray(rows) || !rows[0]) throw new Error('Supabase returned an unexpected response');
        return res.end(JSON.stringify({ ...rows[0], fetched_at: new Date().toISOString() }));
      }
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY || publishableKey;
      for (const [table, columns] of Object.entries(tables)) {
        const response = await fetch(new URL(`/rest/v1/${table}?select=${columns}&limit=10000`, url), { headers: { apikey: key, Authorization: `Bearer ${key}` } });
        if (!response.ok) throw new Error(`Supabase returned ${response.status} for ${table}`);
        data[table] = await response.json();
      }
      return res.end(JSON.stringify({ ...data, fetched_at: new Date().toISOString() }));
    } catch (error) { res.writeHead(502); return res.end(JSON.stringify({ error: error.message })); }
  }
  const dashboardFiles = { '/': ['index.html', 'text/html; charset=utf-8'], '/dashboard.js': ['dashboard.js', 'text/javascript; charset=utf-8'], '/dashboard.css': ['dashboard.css', 'text/css; charset=utf-8'], '/maplibre-gl.mjs': ['maplibre-gl.mjs', 'text/javascript; charset=utf-8'], '/maplibre-gl.css': ['maplibre-gl.css', 'text/css; charset=utf-8'] };
  const isDashboard = Boolean(dashboardFiles[pathname]);
  const entry = dashboardFiles[pathname] || files[pathname] || ((pathname === '/guest' || pathname === '/guest/') || /^\/reservation\/[^/]+\/?$/.test(pathname) ? ['index.html', 'text/html; charset=utf-8'] : null);
  if (!entry) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': entry[1], 'Cache-Control': 'no-store' });
  fs.createReadStream(path.join(isDashboard ? dashboardRoot : root, entry[0])).pipe(res);
});
server.listen(Number(process.env.PORT) || 3000, '127.0.0.1', () => console.log(`Guest flow: http://localhost:${server.address().port}`));
