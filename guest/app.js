const app = document.querySelector('#app');
const theme = document.querySelector('#theme');
const apartment = { id: 'apart-101', bookingId: 'booking-2026-101', property: 'Kastanienallee Apartment', address: 'Kastanienallee 40, Berlin', checkIn: '11 Dec 2026', checkOut: '14 Dec 2026' };
const noBookingId = 'apart-102';
const faq = [
  ['How do I connect to Wi-Fi?', 'The Wi-Fi details are available inside the apartment. This is sample information for the prototype.'],
  ['What are the check-in and check-out times?', 'Check-in is from 3:00 PM and check-out is by 11:00 AM in this example.'],
  ['What if something is not working?', 'Use “Report a problem” to describe what happened.']
];

function escapeHTML(value) { return value.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function navigate(path, replace = false) { const destination = window.ARBIO_STATIC ? `#${path}` : path; history[replace ? 'replaceState' : 'pushState']({}, '', destination); render(); window.scrollTo(0, 0); }
function base() { return `/reservation/${apartment.bookingId}`; }
function shell(title, subtitle, body, eyebrow = 'YOUR STAY') {
  return `<div class="panel"><button class="back" data-nav="${base()}">← Back to your stay</button><br><span class="eyebrow">${eyebrow}</span><h1>${title}</h1><p class="lead">${subtitle}</p>${body}</div>`;
}
function home() {
  return `<div class="panel"><span class="eyebrow">LOCAL DEMO</span><h1 style="margin:24px 0">Your stay starts here.</h1><p class="lead">Explore the guest journey from an apartment QR code to a reservation.</p><div class="demo-links"><a class="button" href="/reservation/${apartment.id}" data-nav="/reservation/${apartment.id}">Open active apartment ↗</a><a class="button secondary" href="/reservation/${noBookingId}" data-nav="/reservation/${noBookingId}">No active reservation ↗</a></div><p class="notice">All reservation and apartment information shown is sample data.</p></div>`;
}
function reservation() {
  return `<span class="eyebrow">YOUR RESERVATION</span><div class="intro"><h1>Make yourself<br>at home.</h1><p class="muted">Everything you need for your stay, all in one place.</p></div><section class="stay-hero" aria-label="Reservation details"><div class="property"><span>SAMPLE APARTMENT · BERLIN</span></div><div class="stay-details"><div><span class="label">YOUR APARTMENT</span><h2>${apartment.property}</h2><p class="muted" style="margin-top:10px">${apartment.address}</p></div><div class="dates"><div><span class="label">CHECK-IN</span><span class="date">${apartment.checkIn}</span><p class="notice">From 3:00 PM</p></div><div><span class="label">CHECK-OUT</span><span class="date">${apartment.checkOut}</span><p class="notice">By 11:00 AM</p></div></div></div></section><div class="section-head"><div><span class="label">HERE FOR YOU</span><h2>Everything for your stay.</h2></div></div><div class="cards"><button class="card" data-view="access"><span class="card-icon">⌁</span><h3>Access & directions</h3><p>Find your apartment and learn how to get in.</p><span class="arrow">↗</span></button><button class="card" data-view="faq"><span class="card-icon">?</span><h3>Frequently asked questions</h3><p>Find answers about your stay.</p><span class="arrow">↗</span></button><button class="card" data-view="issue"><span class="card-icon">✳</span><h3>Report a problem</h3><p>Tell us what’s not working as expected.</p><span class="arrow">↗</span></button></div><p class="notice">This is a local prototype using sample reservation data.</p>`;
}
function render() {
  const route = window.ARBIO_STATIC ? (location.hash.slice(1) || '/guest') : `${location.pathname}${location.search}`;
  const url = new URL(route, location.origin);
  const pathname = decodeURIComponent(url.pathname).replace(/\/$/, '') || '/';
  const params = url.searchParams;
  if (pathname === `/reservation/${apartment.id}`) return navigate(base(), true);
  if (pathname === '/' || pathname === '/guest') app.innerHTML = home();
  else if (pathname === `/reservation/${noBookingId}`) app.innerHTML = `<div class="panel"><span class="eyebrow">RESERVATION</span><h1 style="margin:24px 0">No active reservation.</h1><p class="lead">There is no active reservation for this apartment in the demo. If you believe this is a mistake, please contact your host.</p><a class="button secondary" href="/" data-nav="/">Back to demo</a></div>`;
  else if (pathname === base()) {
    const view = params.get('view');
    if (view === 'access') app.innerHTML = shell('Find your way in.', 'Your address and access instructions for a smooth arrival.', `<div class="block"><span class="label">APARTMENT ADDRESS · SAMPLE</span><h3>${apartment.address}</h3><p class="muted">${apartment.property}</p><p class="notice">Choose where to open the address:</p><div class="demo-links"><a class="button secondary" href="https://www.google.com/maps/search/?api=1&amp;query=${encodeURIComponent(apartment.address)}" target="_blank" rel="noopener noreferrer">Google Maps ↗</a><a class="button secondary" href="https://maps.apple.com/?q=${encodeURIComponent(apartment.address)}" target="_blank" rel="noopener noreferrer">Apple Maps ↗</a></div><p class="notice">Sample address: confirm the exact location before using directions.</p></div><div class="block"><span class="label">ACCESS GUIDE</span><h3>How to get in</h3><ol class="steps"><li><span class="num">01</span><span>Go to the apartment address shown above.</span></li><li><span class="num">02</span><span>Follow the access instructions provided with your reservation.</span></li><li><span class="num">03</span><span>Need help? Report a problem from your stay page.</span></li></ol><p class="notice">Illustrative instructions. Access codes and real entry details are not connected.</p></div>`, 'ACCESS & DIRECTIONS');
    else if (view === 'faq') app.innerHTML = shell('Good to know.', 'A few answers to help you feel at home.', `<div class="faq">${faq.map(([q,a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}</div>`, 'FAQ');
    else if (view === 'issue') app.innerHTML = shell('How can we help?', 'Tell us what is happening in your apartment.', `<form id="issue-form"><label for="description">Describe the problem</label><textarea id="description" name="description" required minlength="3" placeholder="For example: The air conditioning isn’t working."></textarea><p class="notice">Demo only: your message stays in this browser and is not sent to Arbio.</p><button class="button" type="submit">Submit problem ↗</button></form>`, 'REPORT A PROBLEM');
    else if (view === 'submitted') app.innerHTML = shell('Your report is saved.', 'Your problem has been recorded in this browser for the demo.', `<div class="success"><span class="label" style="color:#3a452b">DEMO REPORT</span><p>${escapeHTML(sessionStorage.getItem('arbio-issue') || '')}</p><p>This report has not been sent to Arbio.</p></div><button class="button" data-nav="${base()}">Back to your stay</button>`, 'REPORT A PROBLEM');
    else app.innerHTML = reservation();
  } else app.innerHTML = `<div class="panel"><span class="eyebrow">NOT FOUND</span><h1 style="margin:24px 0">We couldn’t find this reservation.</h1><p class="lead">Check the link or return to the demo.</p><a class="button secondary" href="/" data-nav="/">Back to demo</a></div>`;
}
document.addEventListener('click', event => { const nav = event.target.closest('[data-nav]'); if (nav) { event.preventDefault(); navigate(nav.dataset.nav); return; } const view = event.target.closest('[data-view]'); if (view) navigate(`${base()}?view=${view.dataset.view}`); });
document.addEventListener('submit', event => { if (event.target.id !== 'issue-form') return; event.preventDefault(); const value = document.querySelector('#description').value.trim(); if (value.length < 3) { document.querySelector('#description').setCustomValidity('Please enter at least three characters.'); document.querySelector('#description').reportValidity(); return; } sessionStorage.setItem('arbio-issue', value); navigate(`${base()}?view=submitted`); });
document.addEventListener('input', event => { if (event.target.id === 'description') event.target.setCustomValidity(''); });
theme.addEventListener('click', () => { document.documentElement.classList.toggle('dark'); localStorage.setItem('arbio-theme', document.documentElement.classList.contains('dark') ? 'dark' : 'light'); });
if (localStorage.getItem('arbio-theme') === 'dark') document.documentElement.classList.add('dark');
window.addEventListener('popstate', render);
if (window.ARBIO_STATIC) window.addEventListener('hashchange', render);
render();
