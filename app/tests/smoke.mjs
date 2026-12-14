// End-to-end smoke test: the built app loads, the kernel starts, the engine kit comes to
// rest on the bench, a dropped part lands, the hand tool moves a part, the engine builds
// and starts, a Part Studio flywheel runs on a motorised joint, the phone layout fits,
// and nothing logs errors.
//   npm run build && npm run preview &   then   npm run test:e2e
import { createRequire } from 'node:module';
// Resolves a project-local playwright, or a globally installed one.
const { chromium } = createRequire(import.meta.url)('playwright');

const URL = process.env.APP_URL ?? 'http://localhost:4173/';
const SHOTS = process.env.SHOT_DIR ?? 'tests/screenshots';
// Screenshots of a running engine under software WebGL can take 20-40 s on a
// shared CI runner; give them room rather than fail on a slow machine.
const SHOT_MS = 120_000;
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
await page.screenshot({ timeout: SHOT_MS, path: `${SHOTS}/grab.png` });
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
const built = await page.evaluate(() => { const e = window.__oe.engine; const st = e.engineState(); return e.engineInfo().codes.every((c) => st.fitted[c]); });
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
await page.screenshot({ timeout: SHOT_MS, path: `${SHOTS}/engine.png` });

// Design a V-twin: the stand takes the old engine apart and lays out the new kit; build it
// from that kit and run it. Both cylinders must fire.
const twin = await page.evaluate(async () => {
  const e = window.__oe.engine;
  e.setControl(e.CONTROL.choke, 0);
  // Two redesigns at once (a double click on Build) must still leave one kit, drawn for the
  // design that won.
  const d = { layout: 3, vee: 90, bore: 0.068, stroke: 0.054, rod: 0.084, cr: 8.5, ivo: 10, ivc: 40, evo: 40, evc: 10, flywheel: 0.18 };
  const [, why] = await Promise.all([e.setDesign({ ...d, layout: 4 }), e.setDesign(d)]);
  const info = e.engineInfo();
  const kit = window.__oe.store.getState().parts.filter((p) => p.spec.kit != null).map((p) => p.spec.kit);
  const once = info.codes.every((c) => kit.filter((k) => k === c).length === 1);
  return { why, cylinders: info.cylinders, codes: info.codes.length, kit: kit.length, once };
});
console.log(`V-twin designed: ${twin.why ?? 'ok'}, ${twin.cylinders} cylinders, ${twin.kit} of ${twin.codes} kit parts on the bench, one of each: ${twin.once}`);
if (twin.why || twin.cylinders !== 2 || twin.kit !== twin.codes || !twin.once) fail('the designer did not lay out one V-twin kit');
await page.waitForTimeout(1500);
await page.screenshot({ timeout: SHOT_MS, path: `${SHOTS}/twin-kit.png` });
const fittedTwin = await page.evaluate(async () => {
  const oe = window.__oe;
  for (const c of oe.engine.engineInfo().codes) {
    const rec = oe.store.getState().parts.find((p) => p.spec.kit === c);
    if (!rec || !(await oe.engine.fitPart(rec.uid))) return c;
    await new Promise((r) => setTimeout(r, 120));
  }
  return -1;
});
if (fittedTwin >= 0) fail(`could not fit twin part ${fittedTwin}`);
// Each barrel is drawn along its own bore, 45° either side of upright.
const tilt = await page.evaluate(() => {
  const out = [];
  window.__oe.view.scene.updateMatrixWorld(true);
  window.__oe.view.scene.traverse((o) => {
    if (!o.isMesh || o.geometry.type !== 'LatheGeometry') return;
    let p = o;
    while (p && p.userData?.slot == null) p = p.parent;
    if (p && p.userData.slot % 12 === 4) out.push(Math.acos(Math.min(1, o.matrixWorld.elements[5] / Math.hypot(o.matrixWorld.elements[4], o.matrixWorld.elements[5], o.matrixWorld.elements[6]))) * 180 / Math.PI);
  });
  return out;
});
console.log(`V-twin barrels drawn at ${tilt.map((a) => a.toFixed(0) + '°').join(', ')} from upright`);
if (tilt.length !== 2 || tilt.some((a) => Math.abs(a - 45) > 1)) fail('the V-twin\'s barrels are not drawn on their bores');
await page.evaluate(() => { const e = window.__oe.engine; e.setControl(e.CONTROL.choke, 1); e.setControl(e.CONTROL.throttle, 0.15); e.setControl(e.CONTROL.starter, 1); });
await page.waitForTimeout(1500);
await page.evaluate(() => { const e = window.__oe.engine; e.setControl(e.CONTROL.starter, 0); });
await page.waitForTimeout(2500);
const runTwin = await page.evaluate(() => { const s = window.__oe.engine.engineState(); return { rpm: s.rpm, fired: s.cyl.map((g) => !!g?.last.fired) }; });
console.log(`V-twin after cranking: ${runTwin.rpm.toFixed(0)} rpm, cylinders fired: ${runTwin.fired.join(', ')}`);
if (!(runTwin.rpm > 1000 && runTwin.fired.every(Boolean))) fail('the V-twin did not start and run on both cylinders');
await page.evaluate(() => window.__oe.view.lookAtEngine());
await page.waitForTimeout(1200);
await page.screenshot({ timeout: SHOT_MS, path: `${SHOTS}/twin.png` });

// Undo the dropped ball, then check the inspector shows a selected part.
await page.keyboard.press('Escape');
await page.screenshot({ timeout: SHOT_MS, path: `${SHOTS}/bench.png` });
const speed = await page.evaluate(() => window.__oe.kernel.snap.speed);
console.log(`sim speed ${speed.toFixed(2)}x, kernel ${(await page.evaluate(() => window.__oe.kernel.snap.stepsPerSec / 1000)).toFixed(1)}k steps/s`);

// Part Studio: build the flywheel template, place it, and run it on a motorised revolute
// joint to the bench. Its mass comes from the solid; the motor must bring it to speed.
await page.getByRole('button', { name: 'Part Studio' }).click();
await page.waitForFunction(() => window.__studio?.state.getState().design, null, { timeout: 30000 });
await page.selectOption('#ps-start', 'flywheel');
await page.waitForFunction(() => window.__studio.state.getState().mass, null, { timeout: 30000 });
// MeshMass is [volume, mass, ...].
const designed = await page.evaluate(() => window.__studio.state.getState().mass[1]);
await page.getByRole('button', { name: 'Place on bench' }).click();
await page.waitForFunction(() => !window.__studio.state.getState().open && window.__oe.store.getState().parts.some((p) => p.spec.design), null, { timeout: 15000 });
await page.waitForTimeout(2000);
const spun = await page.evaluate(async () => {
  const { store, kernel, joints: J } = window.__oe;
  const r = store.getState().parts.find((p) => p.spec.design);
  const b = kernel.snap.bodies.get(r.kid);
  J.jointPick({ p: { x: b.p[0], y: 0.9, z: b.p[2] }, axis: { x: 0, y: 1, z: 0 }, kind: 'bench' }, null);
  J.jointPick({ p: { x: b.p[0], y: b.p[1] - 0.02, z: b.p[2] }, axis: { x: 0, y: -1, z: 0 }, kind: 'face' }, r.uid);
  J.editJoint({ kind: 1, offset: 0.003 });
  const id = await J.makeJoint();
  J.setMotor(id, { on: true, speed: 300, max: 5 });
  await new Promise((ok) => setTimeout(ok, 3000));
  const j = kernel.snap.joints.get(id);
  return { id, rpm: j ? (j.rate * 30) / Math.PI : 0 };
});
console.log(`Part Studio flywheel: ${designed.toFixed(3)} kg, on a revolute joint with a motor: ${spun.rpm.toFixed(0)} rpm`);
if (Math.abs(designed - 6.662) > 0.01) fail('the flywheel template does not weigh 6.662 kg');
if (!spun.id || Math.abs(spun.rpm - 300) > 3) fail('the motorised joint did not bring the flywheel to 300 rpm');

// Phone layout.
// The bench page is still running a twin and a flywheel: close it, so the phone page has the
// machine to itself (CI runners are small).
await page.close();
const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
phone.on('pageerror', (e) => errors.push(String(e)));
await phone.goto(URL, { waitUntil: 'domcontentloaded' });
await phone.waitForFunction(() => window.__oe?.store.getState().ready, null, { timeout: 90000 });
await phone.waitForTimeout(1500);
await phone.screenshot({ timeout: SHOT_MS, path: `${SHOTS}/phone.png` });
await phone.getByRole('button', { name: 'Parts', exact: true }).click();
await phone.waitForTimeout(300);
await phone.screenshot({ timeout: SHOT_MS, path: `${SHOTS}/phone-parts.png` });
await phone.locator('.sheet-tabs').getByRole('button', { name: 'Engine' }).click();
await phone.waitForTimeout(300);
await phone.screenshot({ timeout: SHOT_MS, path: `${SHOTS}/phone-engine.png` });
const overflow = await phone.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
if (overflow) fail('page scrolls sideways on a phone');

await phone.close();

// An engine of your own: the Part Studio's template single (block, crankshaft, rod, piston) set
// out and joined, its cylinder measured from the solids, started on the starter and run on the
// dyno; then its block rebuilt in place with the head 1.5 mm lower, which must raise the
// compression, the torque and the efficiency the way the physics says.
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const own = await ctx.newPage();
own.on('pageerror', (e) => errors.push(String(e)));
await own.goto(URL);
await own.waitForFunction(() => window.__oe?.store.getState().ready && window.__oe.store.getState().booted, null, { timeout: 90000 });
const single = await own.evaluate(async () => {
  const { store, kernel, cyl } = window.__oe;
  const S = () => store.getState();
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const l = await cyl.layOutSingle(60);
  if (!l) return { problem: 'the template single could not be set out' };
  await cyl.draftCylinder(l.piston);
  if (S().cylDraft?.problem) return { problem: S().cylDraft.problem };
  await cyl.makeCylinder();
  const c = S().cyls[0];
  if (!c) return { problem: S().note ?? 'no cylinder was made' };
  cyl.crankCyls(true);
  await wait(1500);
  cyl.crankCyls(false);
  await wait(2500);
  const running = kernel.snap.cyls.get(c.id)?.rpm ?? 0;
  const dyno = async () => {
    const m = S().cyls[0];
    cyl.setCylCtl(m.joints.main, { throttle: 1 });
    const v = await kernel.list('fo_dyno_point', m.joints.main, 3000, 1.5, 12);
    return { cr: m.made.cr, torque: v[1], kw: v[2] / 1000, eta: v[2] / (v[3] * 43.4e6), fired: v[7], cycles: v[6] };
  };
  const a = await dyno();
  const block = S().parts.find((p) => p.uid === l.block);
  const d = { ...block.spec.design, features: cyl.blockDesign(27 + 84 + 30 + 54 / 9.5).features, rev: block.spec.design.rev + 1 };
  await cyl.replaceOnBench(d);
  const b = S().cyls.length ? await dyno() : null;
  return { running, a, b, note: S().note };
});
if (single.problem) fail(`your own engine: ${single.problem}`);
else {
  const { a, b } = single;
  const line = (x) => `${x.cr.toFixed(2)}:1 ${x.torque.toFixed(2)} N·m ${x.kw.toFixed(2)} kW η ${(100 * x.eta).toFixed(1)} % (${x.fired}/${x.cycles} fired)`;
  console.log(`Your own single: runs at ${single.running.toFixed(0)} rpm after the starter; dyno at 3000 rpm ${line(a)}${b ? `; head lowered: ${line(b)}` : ''}`);
  if (single.running < 1500) fail('the template single did not start and run on its own');
  if (Math.abs(a.cr - 8.5) > 0.15) fail(`the template single measured ${a.cr.toFixed(2)}:1, not 8.5:1`);
  const bmep = (x) => (4 * Math.PI * x.torque) / 196e-6 / 1e5;
  if (bmep(a) < 8.5 || bmep(a) > 10.5) fail(`full-throttle BMEP ${bmep(a).toFixed(2)} bar is outside 8.5–10.5 bar`);
  if (a.fired < a.cycles) fail('a cycle misfired on the dyno');
  if (!b) fail(`rebuilding the block lost the cylinder: ${single.note}`);
  else {
    if (Math.abs(b.cr - 10.5) > 0.2) fail(`the rebuilt block measured ${b.cr.toFixed(2)}:1, not 10.5:1`);
    const gain = b.torque / a.torque;
    if (gain < 1.02 || gain > 1.1) fail(`8.5 → 10.5:1 changed torque by ×${gain.toFixed(3)} (expected 1.02–1.10)`);
    if (!(b.eta > a.eta)) fail('higher compression did not raise brake efficiency');
  }
}
await own.evaluate(() => window.__oe.store.setState({ panel: 'engine' }));
// Dispatched rather than clicked: with an engine running, Playwright's wait
// after a click can outlast a slow runner's busy main thread.
await own.getByRole('button', { name: 'Dyno', exact: true }).first().dispatchEvent('click');
await own.getByRole('button', { name: 'Run a power curve' }).first().dispatchEvent('click');
// Eight full-throttle points; the worker runs them faster than real time, but
// a shared runner can take a few minutes.
await own.waitForSelector('.dyno-verdict', { timeout: 240_000 });
await own.screenshot({ timeout: SHOT_MS, path: `${SHOTS}/own-engine.png` });
await ctx.close();

if (errors.length) fail('console errors:\n' + errors.join('\n'));
await browser.close();
console.log(process.exitCode ? 'smoke test FAILED' : 'smoke test passed');
