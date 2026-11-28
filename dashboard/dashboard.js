import * as maplibregl from '/maplibre-gl.mjs';
const $ = id => document.getElementById(id);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let map, markers = [], lastData, selectedId, mapReady = false;

async function loadLogo() {
  try { const html = await (await fetch('/guest/')).text(); const doc = new DOMParser().parseFromString(html, 'text/html'); $('logo').src = doc.querySelector('.brandmark').src; } catch { $('logo').alt = 'Arbio'; }
}
function coordinates(raw) {
  const options = [raw?.profile?.address?.geoLocation, raw?.coordinates, raw?.location?.coordinates, raw?.address?.coordinates, raw?.profile?.coordinates, raw?.profile?.location?.coordinates, raw?.geo, raw?.location, raw?.address, raw?.profile?.address, raw];
  for (const x of options) {
    let lat, lng;
    if (Array.isArray(x) && x.length === 2) { [lng, lat] = x; }
    else if (x && typeof x === 'object') { lat = x.latitude ?? x.lat; lng = x.longitude ?? x.lng ?? x.lon; }
    lat = Number(lat); lng = Number(lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return [lat,lng];
  }
  return null;
}
function derive(data) {
  const locations = new Map(data.locations.map(x => [x.id,x]));
  const properties = data.locations.filter(x => x.type === 'property').map(x => ({ ...x, cases: [], units: [], coords: coordinates(x.raw_data) }));
  const byId = new Map(properties.map(x => [x.id,x]));
  function propertyFor(id) { const seen = new Set(); while (id && !seen.has(id)) { if (byId.has(id)) return byId.get(id); seen.add(id); id = locations.get(id)?.parent_id; } return null; }
  const units = new Map(data.units.map(u => [u.id,u]));
  data.units.forEach(u => propertyFor(u.location_id)?.units.push(u));
  const linked = new Map();
  data.case_units.forEach(link => { const p = propertyFor(units.get(link.unit_id)?.location_id); if (p) { if (!linked.has(link.case_id)) linked.set(link.case_id, new Set()); linked.get(link.case_id).add(p.id); } });
  const open = data.cases.filter(c => !['resolved','closed'].includes(c.status));
  open.forEach(c => { const targets = new Set(linked.get(c.id) || []); const p = propertyFor(c.location_id); if (p) targets.add(p.id); targets.forEach(id => byId.get(id)?.cases.push(c)); });
  return { properties, open, unassigned: open.filter(c => !propertyFor(c.location_id) && !linked.has(c.id)).length };
}
function initMap() {
  if (map) return;
  try {
    map = new maplibregl.Map({ container:'map', center:[13.405, 43], zoom:0.8, minZoom:0.4, maxZoom:17, style:{version:8, sources:{base:{type:'raster',tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],tileSize:256,attribution:'© OpenStreetMap contributors'}},layers:[{id:'background',type:'background',paint:{'background-color':'#e2e2e2'}},{id:'base',type:'raster',source:'base',paint:{'raster-saturation':-1,'raster-opacity':0.8}}]} });
    map.addControl(new maplibregl.NavigationControl({showCompass:false}),'bottom-right');
    map.on('style.load', () => { map.setProjection({type:'globe'}); mapReady=true; if (lastData) draw(lastData); });
    $('map-note').textContent='DRAG TO ROTATE · SCROLL TO ZOOM';
  } catch { $('map-empty').querySelector('h3').textContent='Globe unavailable'; $('map-empty').querySelector('p').textContent='The globe requires WebGL and an internet connection.'; }
}
function draw(data) {
  const { properties, open, unassigned } = derive(data);
  $('properties').textContent = properties.length; $('units').textContent = data.units.length; $('open').textContent = open.length;
  $('priority').textContent = open.filter(x => ['urgent','high'].includes(x.priority)).length;
  $('list-count').textContent = properties.length; $('case-count').textContent = open.length;
  const sorted = [...properties].sort((a,b) => b.cases.length-a.cases.length || a.name.localeCompare(b.name));
  $('property-list').className = ''; $('property-list').innerHTML = sorted.length ? sorted.map(p => `<button class="row ${p.id === selectedId ? 'selected' : ''}" data-property="${escapeHTML(p.id)}"><span><span class="row-name">${escapeHTML(p.name)}</span><span class="row-meta" style="display:block">${p.units.length} apartments · ${p.coords ? 'On map' : 'No coordinates'}</span></span><span class="row-count"><i class="dot ${p.cases.some(x => ['urgent','high'].includes(x.priority)) ? 'high' : p.cases.length ? 'lime' : 'gray'}"></i>${p.cases.length}</span></button>`).join('') : '<div class="list-empty">No properties found.</div>';
  $('case-list').className = ''; $('case-list').innerHTML = open.length ? open.slice(0,8).map(c => `<div class="row"><span><span class="row-name">${escapeHTML(c.title)}</span><span class="row-meta" style="display:block">${escapeHTML(c.status.replaceAll('_',' '))}</span></span><span class="row-count">${escapeHTML(c.priority.toUpperCase())}</span></div>`).join('') : '<div class="list-empty">No open cases found.</div>';
  const plotted = properties.filter(p => p.coords); initMap();
  $('map-empty').style.display = plotted.length ? 'none' : 'block';
  $('map-empty').querySelector('h3').textContent = 'No mapped properties yet';
  $('map-empty').querySelector('p').textContent = 'Properties with available coordinates will appear here.';
  if (map && mapReady) { markers.forEach(m => m.remove()); markers=[]; plotted.forEach(p => { const state = p.cases.some(x => ['urgent','high'].includes(x.priority)) ? 'high' : p.cases.length ? '' : 'clear'; const el=document.createElement('button'); el.className=`pin ${state}`; el.style.width='14px'; el.style.height='14px'; el.setAttribute('aria-label',p.name); el.addEventListener('click',()=>{selectedId=p.id;draw(data)}); const popup=new maplibregl.Popup({offset:12}).setHTML(`<b>${escapeHTML(p.name)}</b><br>${p.units.length} apartments · ${p.cases.length} open cases`); markers.push(new maplibregl.Marker({element:el}).setLngLat([p.coords[1],p.coords[0]]).setPopup(popup).addTo(map)); }); }
  $('map-note').textContent = `${plotted.length} OF ${properties.length} PROPERTIES MAPPED · DRAG TO ROTATE`;
  $('footnote').textContent = `Demo dashboard · Refreshes every 15 seconds · ${unassigned} open case${unassigned === 1 ? '' : 's'} not linked to a property`;
}
async function refresh() {
  try {
    const key = 'sb_publishable_HRaOjXBMLm7j1lM3Ce_D8Q_t8iuK-qU';
    const endpoint = window.ARBIO_STATIC ? 'https://hvrboshfauudrdhuewic.supabase.co/rest/v1/rpc/arbio_dashboard_overview' : '/api/overview';
    const options = window.ARBIO_STATIC ? {method:'POST', headers:{apikey:key, Authorization:`Bearer ${key}`, 'Content-Type':'application/json'}, body:'{}', cache:'no-store'} : {cache:'no-store'};
    const response = await fetch(endpoint, options); const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load data');
    lastData = data; draw(data); $('connection').innerHTML='<i class="dot lime"></i> CONNECTED'; $('updated').textContent=`Updated ${new Date(data.fetched_at).toLocaleTimeString()}`;
  } catch(error) {
    $('connection').innerHTML='<i class="dot red"></i> NOT CONNECTED';
    $('updated').textContent=lastData ? 'Showing last successful update' : 'No data loaded';
    $('footnote').textContent=`Unable to load portfolio data: ${error.message}. Check the server’s Supabase credentials and access.`;
    if (!lastData) { $('property-list').textContent='Could not load properties.'; $('case-list').textContent='Could not load cases.'; $('map-empty').querySelector('h3').textContent='Portfolio data unavailable'; $('map-empty').querySelector('p').textContent='Check the connection and try again.'; $('map-note').textContent='DATA UNAVAILABLE'; }
  }
}
document.addEventListener('click', event => { const button = event.target.closest('[data-property]'); if (!button || !lastData) return; selectedId = button.dataset.property; const p = derive(lastData).properties.find(x => x.id === selectedId); draw(lastData); if (p?.coords && map) map.flyTo({center:[p.coords[1],p.coords[0]],zoom:14}); });
$('refresh').addEventListener('click', refresh);
loadLogo(); initMap(); refresh(); setInterval(refresh,15000);
