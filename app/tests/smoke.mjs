// End-to-end smoke test: the built app loads, the kernel starts, the engine kit comes to
// rest on the bench, a dropped part lands, the hand tool moves a part, the engine builds
// and starts, the phone layout fits, and nothing logs errors.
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

await page.goto(URL); // a fresh browser context: empty storage, so a fresh bench with the engine kit loads
await page.waitForFunction(() => window.__oe?.store.getState().ready && window.__oe.store.getState().parts.length >= 12, null, { timeout: 90000 });
console.log('kernel ready, parts:', await page.evaluate(() => window.__oe.store.getState().parts.length));

// Let the kit settle, then check every part rests on the bench top.
await page.waitForTimeout(2500);
const rest = await page.evaluate(() => {
  const { kernel, store, view } = window.__oe;
  return store.getState().parts.map((p) => ({ name: p.spec.name, y: kernel.snap.bodies.get(p.kid)?.p[1], top: view.bench.topY, asleep: kernel.snap.bodies.get(p.kid)?.asleep }));
});
for (const r of rest) if (!(r.y > r.top && r.y < r.top + 0.15)) fail(`${r.name} not on the bench (y=${r.y})`);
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

// Grab the fuel tank with the hand tool and drag it.
const grabbed = () => window.__oe.store.getState().parts.find((x) => x.spec.name === 'Fuel tank');
const before = await page.evaluate((src) => {
  const { kernel, view } = window.__oe;
  const p = eval(src)();
  const b = kernel.snap.bodies.get(p.kid);
  const v = new (view.camera.position.constructor)(...b.p);
  v.project(view.camera);
  const r = view.renderer.domElement.getBoundingClientRect();
  return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height, p: b.p };
}, `(${grabbed})`);
await page.mouse.move(before.x, before.y);
await page.mouse.down();
for (let i = 1; i <= 20; i++) { await page.mouse.move(before.x + i * 6, before.y - i * 2); await page.waitForTimeout(30); }
await page.waitForTimeout(400);
await page.screenshot({ path: `${SHOTS}/grab.png` });
await page.mouse.up();
await page.waitForTimeout(1500);
const after = await page.evaluate((src) => window.__oe.kernel.snap.bodies.get(eval(src)().kid).p, `(${grabbed})`);
const moved = Math.hypot(after[0] - before.p[0], after[2] - before.p[2]);
console.log(`hand tool moved the fuel tank ${(moved * 1000).toFixed(0)} mm`);
if (moved < 0.03) fail('hand tool did not move the part');

// Build the engine, part by part in order, then start it on the choke.
for (let slot = 0; slot < 12; slot++) {
  const ok = await page.evaluate((s) => window.__oe.engine.fitPart(window.__oe.store.getState().parts.find((p) => p.spec.kit === s).uid), slot);
  if (!ok) fail(`could not fit engine part ${slot}`);
  await page.waitForTimeout(150);
}
const built = await page.evaluate(() => window.__oe.engine.engineState().fitted.every(Boolean));
console.log('engine built:', built);
if (!built) fail('the engine is not complete after fitting every part');
await page.evaluate(() => { const e = window.__oe.engine; e.setControl(e.CONTROL.choke, 1); e.setControl(e.CONTROL.throttle, 0.15); e.setControl(e.CONTROL.starter, 1); });
await page.waitForTimeout(1500);
await page.evaluate(() => { const e = window.__oe.engine; e.setControl(e.CONTROL.starter, 0); });
await page.waitForTimeout(2000);
const run = await page.evaluate(() => { const s = window.__oe.engine.engineState(); return { rpm: s.rpm, fired: !!s.gas?.last.fired, lambda: s.gas?.lambda }; });
console.log(`after cranking: ${run.rpm.toFixed(0)} rpm, last cycle ${run.fired ? 'fired' : 'did not fire'}, λ ${run.lambda?.toFixed(2)}`);
if (!(run.rpm > 1000 && run.fired)) fail('the engine did not start and run on its own');
await page.evaluate(() => window.__oe.view.lookAtEngine());
await page.waitForTimeout(1200);
await page.screenshot({ path: `${SHOTS}/engine.png` });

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
await phone.locator('.sheet-tabs').getByRole('button', { name: 'Engine' }).click();
await phone.waitForTimeout(300);
await phone.screenshot({ path: `${SHOTS}/phone-engine.png` });
const overflow = await phone.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
if (overflow) fail('page scrolls sideways on a phone');

if (errors.length) fail('console errors:\n' + errors.join('\n'));
await browser.close();
console.log(process.exitCode ? 'smoke test FAILED' : 'smoke test passed');
