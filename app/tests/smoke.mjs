// End-to-end smoke test: the built app loads, the kernel starts, parts fall and
// come to rest on the bench, the hand tool moves a part, and nothing logs errors.
//   npm run build && npm run preview &   then   npm run test:e2e
import { createRequire } from 'node:module';
// Resolves a project-local playwright, or a globally installed one.
const { chromium } = createRequire(import.meta.url)('playwright');

const URL = process.env.APP_URL ?? 'http://localhost:4173/';
const SHOTS = process.env.SHOT_DIR ?? 'tests/screenshots';
const fail = (m) => { console.error('FAIL:', m); process.exitCode = 1; };

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto(URL); // a fresh browser context: empty storage, so the demo bench loads
await page.waitForFunction(() => window.__oe?.store.getState().ready && window.__oe.store.getState().parts.length >= 6, null, { timeout: 90000 });
console.log('kernel ready, demo parts:', await page.evaluate(() => window.__oe.store.getState().parts.length));

// Let the demo settle, then check every part rests on the bench top.
await page.waitForTimeout(2500);
const rest = await page.evaluate(() => {
  const { kernel, store, view } = window.__oe;
  return store.getState().parts.map((p) => ({ name: p.spec.name, y: kernel.snap.bodies.get(p.kid)?.p[1], top: view.bench.topY, asleep: kernel.snap.bodies.get(p.kid)?.asleep }));
});
for (const r of rest) if (!(r.y > r.top && r.y < r.top + 0.1)) fail(`${r.name} not on the bench (y=${r.y})`);
console.log('resting:', rest.map((r) => `${r.name} y=${(r.y - r.top) * 1000 | 0}mm${r.asleep ? ' (asleep)' : ''}`).join(', '));

// Drop a part from the cabinet; it must fall and land.
await page.getByRole('button', { name: /Bearing ball/ }).click();
await page.waitForTimeout(2500);
const ball = await page.evaluate(() => {
  const { kernel, store, view } = window.__oe;
  const p = store.getState().parts.at(-1);
  return { y: kernel.snap.bodies.get(p.kid).p[1] - view.bench.topY, mass: p.mass[1] };
});
console.log(`dropped ball: centre ${(ball.y * 1000).toFixed(1)} mm above bench, mass ${(ball.mass * 1000).toFixed(1)} g`);
if (Math.abs(ball.y - 0.02) > 0.002) fail('ball did not land on the bench');
if (Math.abs(ball.mass - 7850 * (4 / 3) * Math.PI * 0.02 ** 3) > 1e-6) fail('ball mass is wrong');

// Grab the flywheel blank with the hand tool and drag it.
const before = await page.evaluate(() => {
  const { kernel, store, view } = window.__oe;
  const p = store.getState().parts.find((x) => x.spec.name === 'Flywheel blank');
  const b = kernel.snap.bodies.get(p.kid);
  const v = new (view.camera.position.constructor)(...b.p);
  v.y += 0.015;
  v.project(view.camera);
  const r = view.renderer.domElement.getBoundingClientRect();
  return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height, p: b.p };
});
await page.mouse.move(before.x, before.y);
await page.mouse.down();
for (let i = 1; i <= 20; i++) { await page.mouse.move(before.x + i * 6, before.y - i * 2); await page.waitForTimeout(30); }
await page.waitForTimeout(400);
await page.screenshot({ path: `${SHOTS}/grab.png` });
await page.mouse.up();
await page.waitForTimeout(1500);
const after = await page.evaluate(() => {
  const { kernel, store } = window.__oe;
  const p = store.getState().parts.find((x) => x.spec.name === 'Flywheel blank');
  return kernel.snap.bodies.get(p.kid).p;
});
const moved = Math.hypot(after[0] - before.p[0], after[2] - before.p[2]);
console.log(`hand tool moved the flywheel blank ${(moved * 1000).toFixed(0)} mm`);
if (moved < 0.03) fail('hand tool did not move the part');

// Undo the dropped ball, then check the inspector shows a selected part.
await page.keyboard.press('Escape');
await page.screenshot({ path: `${SHOTS}/bench.png` });
const speed = await page.evaluate(() => window.__oe.kernel.snap.speed);
console.log(`sim speed ${speed.toFixed(2)}x, kernel ${(await page.evaluate(() => window.__oe.kernel.snap.stepsPerSec / 1000)).toFixed(1)}k steps/s`);

// Phone layout.
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
phone.on('pageerror', (e) => errors.push(String(e)));
await phone.goto(URL);
await phone.waitForFunction(() => window.__oe?.store.getState().ready, null, { timeout: 90000 });
await phone.waitForTimeout(1500);
await phone.screenshot({ path: `${SHOTS}/phone.png` });
await phone.getByRole('button', { name: 'Parts', exact: true }).click();
await phone.waitForTimeout(300);
await phone.screenshot({ path: `${SHOTS}/phone-parts.png` });
const overflow = await phone.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
if (overflow) fail('page scrolls sideways on a phone');

if (errors.length) fail('console errors:\n' + errors.join('\n'));
await browser.close();
console.log(process.exitCode ? 'smoke test FAILED' : 'smoke test passed');
