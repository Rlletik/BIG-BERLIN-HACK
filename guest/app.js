// Guest page behind the apartment QR code.
// Published static site: calls the public guest_* database functions with the publishable key
//   (supabase/migrations/20261128210000_guest_reservation_flow.sql), like the dashboard does.
// Local server (node server.js): the same data through /api/reservation/{id}.
// Sample ids below (apart-101, apart-102, booking-2026-101): demo data, reports stay in this browser.
const app = document.querySelector('#app');
const SUPABASE_URL = 'https://hvrboshfauudrdhuewic.supabase.co';
const SUPABASE_KEY = 'sb_publishable_HRaOjXBMLm7j1lM3Ce_D8Q_t8iuK-qU';
// Static hosting serves this page at /guest/ with #/reservation/{id}, or at /reservation/{id}
// when the bucket's error document points here; the server always uses real paths.
const PATH_ROUTES = !window.ARBIO_STATIC || location.pathname.startsWith('/reservation/');
const REPORT_ERRORS = [
  ['booking is not active', 'This reservation is no longer active, so a report cannot be sent from this page.'],
  ['description must be', 'Please describe the problem in 3 to 2000 characters.'],
  ['too many reports', 'We already received several reports from this stay. Please wait a little before sending another one.'],
];
const REPORT_FAILED = 'We could not send your report right now. Please try again in a moment.';

async function rpc(name, args) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST', cache: 'no-store',
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const text = String(body?.message || '');
    const known = REPORT_ERRORS.find(([marker]) => text.includes(marker));
    throw new Error(known ? known[1] : `Request failed (${response.status})`);
  }
  return body;
}

// Same answer shapes in both modes: apartment / booking / not_started / expired / unknown.
async function fetchReservation(ref) {
  if (!window.ARBIO_STATIC) {
    const response = await fetch(`/api/reservation/${encodeURIComponent(ref)}`, { headers: { Accept: 'application/json' } });
    return response.json();
  }
  if (!/^[A-Za-z0-9._:-]{1,200}$/.test(ref)) return { kind: 'unknown' };
  const found = await rpc('guest_resolve', { p_ref: ref });
  if (found.kind !== 'booking') return found;
  return rpc('guest_stay', { p_booking: found.booking_id });
}

async function sendReport(bookingId, category, description) {
  if (window.ARBIO_STATIC) {
    const result = await rpc('guest_report_issue', { p_booking: bookingId, p_category: category, p_description: description });
    return { reference: String(result.case_id).slice(0, 8).toUpperCase(), priority: result.priority };
  }
  const response = await fetch(`/api/reservation/${encodeURIComponent(bookingId)}/issues`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ category, description }) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || REPORT_FAILED);
  return result;
}

const theme = document.querySelector('#theme');

const DEMO = {
  apartmentId: 'apart-101',
  noBookingId: 'apart-102',
  stay: {
    demo: true,
    booking: { id: 'booking-2026-101', check_in_at: '2026-12-11T15:00:00+01:00', check_out_at: '2026-12-14T11:00:00+01:00', guest_first_name: null },
    apartment: { name: 'Kastanienallee Apartment', property: 'Sample apartment', city: 'Berlin', address: 'Kastanienallee 40, Berlin', coordinates: null, time_zone: 'Europe/Berlin' },
    check_in_steps: [],
    access: [],
    faq: [
      { title: 'How do I connect to Wi-Fi?', body: 'The Wi-Fi details are available inside the apartment. This is sample information for the prototype.' },
      { title: 'What are the check-in and check-out times?', body: 'Check-in is from 3:00 PM and check-out is by 11:00 AM in this example.' },
      { title: 'What if something is not working?', body: 'Use “Report a problem” to describe what happened.' },
    ],
  },
};
const DEMO_IDS = new Set([DEMO.apartmentId, DEMO.noBookingId, DEMO.stay.booking.id]);
const CATEGORIES = [
  ['access', 'I can’t get in'],
  ['broken', 'Something is broken'],
  ['cleanliness', 'Cleanliness'],
  ['noise', 'Noise or neighbours'],
  ['other', 'Something else'],
];

let stay = null;          // stay currently shown (live or demo)
let lastReport = null;    // reference of the last report sent from this page
let loadingRef = null;

function escapeHTML(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

// Minimal, safe markdown for knowledge-base texts: paragraphs, lists, bold, italics, code, http(s) links.
function markdown(text) {
  const inline = s => escapeHTML(s)
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
  return String(text).replace(/\r\n/g, '\n').split(/\n{2,}/).map(block => {
    const lines = block.split('\n').filter(line => line.trim());
    if (!lines.length) return '';
    if (lines.every(line => /^\s*[-*•]\s+/.test(line))) return `<ul>${lines.map(line => `<li>${inline(line.replace(/^\s*[-*•]\s+/, ''))}</li>`).join('')}</ul>`;
    if (lines.every(line => /^\s*\d+[.)]\s+/.test(line))) return `<ol>${lines.map(line => `<li>${inline(line.replace(/^\s*\d+[.)]\s+/, ''))}</li>`).join('')}</ol>`;
    const heading = lines[0].match(/^#{1,6}\s+(.*)$/);
    if (heading && lines.length === 1) return `<p><strong>${inline(heading[1])}</strong></p>`;
    return `<p>${lines.map(line => inline(line.replace(/^#{1,6}\s+/, ''))).join('<br>')}</p>`;
  }).join('');
}

function formatDate(iso, zone) {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: zone }).format(new Date(iso));
}
function formatTime(iso, zone) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: zone }).format(new Date(iso));
}

function navigate(path, replace = false) {
  const destination = PATH_ROUTES ? path : `#${path}`;
  history[replace ? 'replaceState' : 'pushState']({}, '', destination);
  render();
  window.scrollTo(0, 0);
}
function base() { return `/reservation/${stay.booking.id}`; }
function shell(title, subtitle, body, eyebrow = 'YOUR STAY') {
  return `<div class="panel"><button class="back" data-nav="${base()}">← Back to your stay</button><br><span class="eyebrow">${eyebrow}</span><h1>${title}</h1><p class="lead">${subtitle}</p>${body}</div>`;
}
function message(eyebrow, title, text, action = '') {
  return `<div class="panel"><span class="eyebrow">${eyebrow}</span><h1 style="margin:24px 0">${title}</h1><p class="lead">${text}</p>${action}</div>`;
}

// ---- Pages ----

function home() {
  return `<div class="panel"><span class="eyebrow">LOCAL DEMO</span><h1 style="margin:24px 0">Your stay starts here.</h1><p class="lead">Explore the guest journey from an apartment QR code to a reservation.</p><div class="demo-links"><a class="button" href="/reservation/${DEMO.apartmentId}" data-nav="/reservation/${DEMO.apartmentId}">Open active apartment ↗</a><a class="button secondary" href="/reservation/${DEMO.noBookingId}" data-nav="/reservation/${DEMO.noBookingId}">No active reservation ↗</a></div><p class="notice">These two links use sample data. A real apartment QR code opens /reservation/{apartment id}.</p></div>`;
}

function reservation() {
  const { booking, apartment } = stay;
  const zone = apartment.time_zone;
  const greeting = booking.guest_first_name ? `Welcome, ${escapeHTML(booking.guest_first_name)}.` : 'Make yourself<br>at home.';
  const place = [apartment.property, apartment.city].filter(Boolean).map(escapeHTML).join(' · ').toUpperCase();
  return `<span class="eyebrow">YOUR RESERVATION</span><div class="intro"><h1>${greeting}</h1><p class="muted">Everything you need for your stay, all in one place.</p></div><section class="stay-hero" aria-label="Reservation details"><div class="property"><span>${place || 'YOUR APARTMENT'}</span></div><div class="stay-details"><div><span class="label">YOUR APARTMENT</span><h2>${escapeHTML(apartment.name)}</h2>${apartment.address ? `<p class="muted" style="margin-top:10px">${escapeHTML(apartment.address)}</p>` : ''}</div><div class="dates"><div><span class="label">CHECK-IN</span><span class="date">${formatDate(booking.check_in_at, zone)}</span><p class="notice">From ${formatTime(booking.check_in_at, zone)}</p></div><div><span class="label">CHECK-OUT</span><span class="date">${formatDate(booking.check_out_at, zone)}</span><p class="notice">By ${formatTime(booking.check_out_at, zone)}</p></div></div></div></section><div class="section-head"><div><span class="label">HERE FOR YOU</span><h2>Everything for your stay.</h2></div></div><div class="cards"><button class="card" data-view="access"><span class="card-icon">⌁</span><h3>Access & map</h3><p>Find your apartment and learn how to get in.</p><span class="arrow">↗</span></button><button class="card" data-view="faq"><span class="card-icon">?</span><h3>Frequently asked questions</h3><p>Find answers about your stay.</p><span class="arrow">↗</span></button><button class="card" data-view="issue"><span class="card-icon">✳</span><h3>Report a problem</h3><p>Tell us what’s not working as expected.</p><span class="arrow">↗</span></button></div>${stay.demo ? '<p class="notice">This is a local prototype using sample reservation data.</p>' : ''}`;
}

function mapEmbed(coords, address) {
  if (coords) {
    const d = 0.004;
    const bbox = [coords.lng - d, coords.lat - d / 2, coords.lng + d, coords.lat + d / 2].map(n => n.toFixed(6)).join(',');
    return `<iframe class="map" title="Map of the apartment location" loading="lazy" referrerpolicy="no-referrer" src="https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&amp;layer=mapnik&amp;marker=${coords.lat},${coords.lng}"></iframe>`;
  }
  return address ? '' : '<p class="notice">The exact location is not available yet. Please contact your host.</p>';
}
function mapLinks(coords, address) {
  const query = coords ? `${coords.lat},${coords.lng}` : address;
  if (!query) return '';
  const q = encodeURIComponent(query);
  const apple = coords ? `https://maps.apple.com/?ll=${q}&q=${encodeURIComponent(address || 'Apartment')}` : `https://maps.apple.com/?q=${q}`;
  return `<p class="notice">Open directions in:</p><div class="demo-links"><a class="button secondary" href="https://www.google.com/maps/search/?api=1&amp;query=${q}" target="_blank" rel="noopener noreferrer">Google Maps ↗</a><a class="button secondary" href="${apple}" target="_blank" rel="noopener noreferrer">Apple Maps ↗</a></div>`;
}
function accessView() {
  const { apartment, access } = stay;
  const steps = stay.check_in_steps || [];
  const location = `<div class="block"><span class="label">APARTMENT ADDRESS${stay.demo ? ' · SAMPLE' : ''}</span><h3>${escapeHTML(apartment.address || apartment.property || apartment.name)}</h3><p class="muted">${escapeHTML(apartment.name)}</p>${mapEmbed(apartment.coordinates, apartment.address)}${mapLinks(apartment.coordinates, apartment.address)}</div>`;
  const reportLink = `<a href="${base()}?view=issue" data-nav="${base()}?view=issue">Report a problem</a>`;
  const guide = steps.length
    ? `<div class="block"><span class="label">HOW TO GET IN</span><h3>Step by step</h3><ol class="steps">${steps.map((step, i) => `<li><span class="num">${String(i + 1).padStart(2, '0')}</span><span><strong>${escapeHTML(step.name)}</strong>${step.backup && !/backup/i.test(step.name) ? ' <span class="muted">(backup)</span>' : ''}${step.description ? `<br>${escapeHTML(step.description)}` : ''}${step.instructions.map(line => `<br>${escapeHTML(line)}`).join('')}</span></li>`).join('')}</ol><p class="notice">Your personal codes come with your booking messages. Can’t get in? ${reportLink} and we’ll help.</p></div>`
    : `<div class="block"><span class="label">HOW TO GET IN</span><h3>How to get in</h3><ol class="steps"><li><span class="num">01</span><span>Go to the apartment address shown above.</span></li><li><span class="num">02</span><span>Follow the access instructions sent with your reservation.</span></li><li><span class="num">03</span><span>Can’t get in? ${reportLink} and we’ll help.</span></li></ol>${stay.demo ? '<p class="notice">Illustrative instructions. Access codes and real entry details are not connected.</p>' : ''}</div>`;
  const notes = access.map(entry => `<div class="block"><span class="label">GOOD TO KNOW</span><h3>${escapeHTML(entry.title)}</h3><div class="md">${markdown(entry.body)}</div></div>`).join('');
  return shell('Find your way in.', 'Your address, map and access instructions for a smooth arrival.', location + guide + notes, 'ACCESS & MAP');
}
function faqView() {
  const items = stay.faq.length
    ? `<div class="faq">${stay.faq.map(entry => `<details><summary>${escapeHTML(entry.title)}</summary><div class="md">${markdown(entry.body)}</div></details>`).join('')}</div>`
    : '<div class="block"><p>There are no answers for this apartment yet.</p></div>';
  return shell('Good to know.', 'A few answers to help you feel at home.', `${items}<p class="notice">Didn’t find your answer? <a href="${base()}?view=issue" data-nav="${base()}?view=issue">Tell us what you need</a>.</p>`, 'FAQ');
}
function issueView() {
  return shell('How can we help?', 'Tell us what is happening in your apartment.', `<form id="issue-form"><label for="category">What is it about?</label><select id="category" name="category">${CATEGORIES.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select><label for="description">Describe the problem</label><textarea id="description" name="description" required minlength="3" maxlength="2000" placeholder="For example: The air conditioning isn’t working."></textarea>${stay.demo ? '<p class="notice">Demo only: your message stays in this browser and is not sent to Arbio.</p>' : '<p class="notice">Your message goes straight to the Arbio team looking after this apartment.</p>'}<p class="form-error" id="issue-error" role="alert" hidden></p><button class="button" type="submit">Send report ↗</button></form>`, 'REPORT A PROBLEM');
}
function submittedView() {
  if (stay.demo) {
    return shell('Your report is saved.', 'Your problem has been recorded in this browser for the demo.', `<div class="success"><span class="label" style="color:#3a452b">DEMO REPORT</span><p>${escapeHTML(sessionStorage.getItem('arbio-issue') || '')}</p><p>This report has not been sent to Arbio.</p></div><button class="button" data-nav="${base()}">Back to your stay</button>`, 'REPORT A PROBLEM');
  }
  const reference = lastReport ? `<p>Reference: <strong>${escapeHTML(lastReport.reference)}</strong></p>` : '';
  const urgent = lastReport?.priority === 'high' ? '<p>Access problems are handled with high priority.</p>' : '';
  return shell('Thanks, we’re on it.', 'Your report has been sent to the Arbio team.', `<div class="success"><span class="label" style="color:#3a452b">REPORT SENT</span>${reference}${urgent}<p>We’ll get back to you through your usual booking messages.</p></div><button class="button" data-nav="${base()}">Back to your stay</button>`, 'REPORT A PROBLEM');
}

function stayPage(view) {
  if (view === 'access') return accessView();
  if (view === 'faq') return faqView();
  if (view === 'issue') return issueView();
  if (view === 'submitted') return submittedView();
  return reservation();
}

// ---- Routing ----

const noReservation = () => message('RESERVATION', 'No active reservation.', 'There is no current reservation for this apartment. If you are staying here right now, please contact your host.');
const notFound = () => message('NOT FOUND', 'We couldn’t find this reservation.', 'Check the link or scan the QR code in the apartment again.', `<a class="button secondary" href="/" data-nav="/">Back to start</a>`);

async function loadLive(ref, view) {
  loadingRef = ref;
  app.innerHTML = message('YOUR STAY', 'One moment…', 'Looking up your reservation.');
  let data;
  try { data = await fetchReservation(ref); } catch { data = { kind: 'error' }; }
  if (loadingRef !== ref) return; // the guest navigated elsewhere meanwhile
  loadingRef = null;
  if (data.kind === 'apartment') return data.booking_id ? navigate(`/reservation/${data.booking_id}`, true) : (app.innerHTML = noReservation());
  if (data.kind === 'booking') { stay = data; app.innerHTML = stayPage(view); return; }
  if (data.kind === 'not_started') app.innerHTML = message('YOUR STAY', 'See you soon.', `This page opens shortly before your check-in${data.check_in_at ? ` on ${formatDate(data.check_in_at, 'Europe/Berlin')}` : ''}.`);
  else if (data.kind === 'expired') app.innerHTML = message('YOUR STAY', 'This stay has ended.', 'Thank you for staying with Arbio. This page is no longer available.');
  else if (data.kind === 'unknown') app.innerHTML = notFound();
  else app.innerHTML = message('YOUR STAY', 'Something went wrong.', 'We couldn’t load your reservation right now. Please try again in a moment.', `<button class="button secondary" data-reload>Try again</button>`);
}

function render() {
  const route = PATH_ROUTES ? `${location.pathname}${location.search}` : (location.hash.slice(1) || '/guest');
  const url = new URL(route, location.origin);
  const pathname = decodeURIComponent(url.pathname).replace(/\/$/, '') || '/';
  const view = url.searchParams.get('view');
  if (pathname === '/' || pathname === '/guest') { app.innerHTML = home(); return; }
  const match = pathname.match(/^\/reservation\/([^/]+)$/);
  if (!match) { app.innerHTML = notFound(); return; }
  const ref = match[1];
  if (DEMO_IDS.has(ref)) {
    if (ref === DEMO.apartmentId) return navigate(`/reservation/${DEMO.stay.booking.id}`, true);
    if (ref === DEMO.noBookingId) { app.innerHTML = noReservation(); return; }
    if (ref === DEMO.stay.booking.id) { stay = DEMO.stay; app.innerHTML = stayPage(view); return; }
    app.innerHTML = notFound(); return;
  }
  if (stay && !stay.demo && stay.booking.id === ref) { app.innerHTML = stayPage(view); return; }
  loadLive(ref, view);
}

async function submitIssue(form) {
  const field = form.querySelector('#description');
  const error = form.querySelector('#issue-error');
  const value = field.value.trim();
  if (value.length < 3) { field.setCustomValidity('Please enter at least three characters.'); field.reportValidity(); return; }
  const category = form.querySelector('#category').value;
  if (stay.demo) { sessionStorage.setItem('arbio-issue', value); navigate(`${base()}?view=submitted`); return; }
  const button = form.querySelector('button[type=submit]');
  button.disabled = true; button.textContent = 'Sending…'; error.hidden = true;
  try {
    lastReport = await sendReport(stay.booking.id, category, value);
    navigate(`${base()}?view=submitted`);
  } catch (e) {
    error.textContent = e.message && !/^Request failed|Failed to fetch|NetworkError/i.test(e.message) ? e.message : REPORT_FAILED;
    error.hidden = false; button.disabled = false; button.textContent = 'Send report ↗';
  }
}

document.addEventListener('click', event => {
  if (event.target.closest('[data-reload]')) { render(); return; }
  const nav = event.target.closest('[data-nav]');
  if (nav) { event.preventDefault(); navigate(nav.dataset.nav); return; }
  const view = event.target.closest('[data-view]');
  if (view) navigate(`${base()}?view=${view.dataset.view}`);
});
document.addEventListener('submit', event => { if (event.target.id !== 'issue-form') return; event.preventDefault(); submitIssue(event.target); });
document.addEventListener('input', event => { if (event.target.id === 'description') event.target.setCustomValidity(''); });
theme.addEventListener('click', () => { document.documentElement.classList.toggle('dark'); localStorage.setItem('arbio-theme', document.documentElement.classList.contains('dark') ? 'dark' : 'light'); });
if (localStorage.getItem('arbio-theme') === 'dark') document.documentElement.classList.add('dark');
window.addEventListener('popstate', render);
if (!PATH_ROUTES) window.addEventListener('hashchange', render);
render();
