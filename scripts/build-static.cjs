const fs = require('node:fs');
const path = require('node:path');
const output = process.argv[2];
if (!output) throw new Error('Provide an output directory');
fs.mkdirSync(output, { recursive: true });
for (const name of ['index.html', 'dashboard.css', 'dashboard.js', 'maplibre-gl.css', 'maplibre-gl.mjs']) {
  fs.copyFileSync(path.join(__dirname, '..', 'dashboard', name), path.join(output, name));
}
const guestDir = path.join(output, 'guest');
fs.mkdirSync(guestDir, { recursive: true });
for (const name of ['app.js', 'styles.css']) fs.copyFileSync(path.join(__dirname, '..', 'guest', name), path.join(guestDir, name));
const guest = fs.readFileSync(path.join(__dirname, '..', 'guest', 'index.html'), 'utf8');
fs.writeFileSync(path.join(guestDir, 'index.html'), guest.replace('<head>', '<head><script>window.ARBIO_STATIC = true;</script>'));
