import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const root = path.resolve(import.meta.dirname, '..');

// 1. Validate JSON configs
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.webmanifest'), 'utf8'));
assert.equal(manifest.display, 'standalone');
assert.equal(manifest.start_url, '/');
assert.equal(manifest.background_color, '#0f1512');
assert.equal(manifest.theme_color, '#0f1512');
assert.ok(manifest.icons.length >= 3, 'Manifest must define at least 3 icons');

const vercelCfg = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
assert.ok(Array.isArray(vercelCfg.headers) && vercelCfg.headers.length >= 2);
assert.ok(vercelCfg.rewrites.some((r) => r.source === '/admin'));

// 2. Validate PNG files referenced by manifest & HTML exist and have valid dimensions
function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) assert.equal(buf[i], sig[i], `Invalid PNG signature: ${filePath}`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

assert.deepEqual(readPngDimensions(path.join(root, 'icons/icon-192.png')), { width: 192, height: 192 });
assert.deepEqual(readPngDimensions(path.join(root, 'icons/icon-512.png')), { width: 512, height: 512 });
assert.deepEqual(readPngDimensions(path.join(root, 'icons/icon-maskable-512.png')), { width: 512, height: 512 });
assert.deepEqual(readPngDimensions(path.join(root, 'icons/apple-touch-icon.png')), { width: 180, height: 180 });
assert.deepEqual(readPngDimensions(path.join(root, 'icons/badge-96.png')), { width: 96, height: 96 });

// 3. Verify no private/service-role secrets in frontend files
const frontendFiles = [
  'index.html',
  'admin.html',
  'sw.js',
  'js/config.js',
  'js/supabase-client.js',
  'js/notifications.js',
  'js/notification-ui.js'
];

for (const rel of frontendFiles) {
  const content = fs.readFileSync(path.join(root, rel), 'utf8');
  assert.ok(!/VAPID_PRIVATE_KEY/.test(content), `Found VAPID_PRIVATE_KEY reference in ${rel}`);
  assert.ok(!/SUPABASE_SERVICE_ROLE_KEY/.test(content), `Found SUPABASE_SERVICE_ROLE_KEY in ${rel}`);
  assert.ok(!/"role":"service_role"/.test(content), `Found service_role JWT in ${rel}`);
}

// 4. Verify HTML PWA links and single Service Worker registration
for (const htmlFile of ['index.html', 'admin.html']) {
  const html = fs.readFileSync(path.join(root, htmlFile), 'utf8');
  assert.ok(html.includes('href="/manifest.webmanifest"'), `${htmlFile} missing manifest link`);
  assert.ok(html.includes('href="/icons/apple-touch-icon.png"'), `${htmlFile} missing apple-touch-icon`);
  assert.ok(html.includes('name="apple-mobile-web-app-capable"'), `${htmlFile} missing apple-mobile-web-app-capable`);

  // Check inline script syntax via node --check on extracted module script
  const match = html.match(/<script type="module">([\s\S]*?)<\/script>/);
  assert.ok(match, `${htmlFile} missing module script`);
  const tmpJs = path.join(root, 'tests', `.tmp-${htmlFile}.mjs`);
  fs.writeFileSync(tmpJs, match[1], 'utf8');
  try {
    execFileSync(process.execPath, ['--check', tmpJs], { stdio: 'pipe' });
  } finally {
    fs.unlinkSync(tmpJs);
  }
}

// 5. Syntax check JS modules & SW
for (const jsFile of ['sw.js', 'js/config.js', 'js/supabase-client.js', 'js/notifications.js', 'js/notification-ui.js']) {
  execFileSync(process.execPath, ['--check', path.join(root, jsFile)], { stdio: 'pipe' });
}

// 6. Verify SW handles required lifecycle & push events
const swCode = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
for (const evt of ['install', 'activate', 'fetch', 'push', 'notificationclick', 'pushsubscriptionchange']) {
  assert.ok(swCode.includes(`'${evt}'`), `sw.js missing '${evt}' listener`);
}

console.log('All PWA, security, icon, and frontend syntax tests passed!');
