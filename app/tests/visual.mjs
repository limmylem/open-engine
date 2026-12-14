// Screenshot baselines: fixed scenes of the bench and engines, rendered with the physics
// paused and the camera fixed, compared pixel by pixel with the images in tests/baselines.
//
//   npm run test:visual                       compare (the preview server must be running)
//   UPDATE_BASELINES=1 npm run test:visual    write new baselines after a deliberate change
//
// A scene fails when more than TOLERANCE of its pixels differ beyond pixelmatch's colour
// threshold; the diff image goes to SHOT_DIR for a look.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import pixelmatch from 'pixelmatch';
import { PNG } from 'pngjs';

// Resolves a project-local playwright, or a globally installed one (as the smoke test does).
const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const URL = process.env.APP_URL ?? 'http://localhost:4173/';
const SHOTS = process.env.SHOT_DIR ?? path.join(here, 'screenshots');
const BASE = path.join(here, 'baselines');
const UPDATE = !!process.env.UPDATE_BASELINES;
const TOLERANCE = 0.02;
fs.mkdirSync(SHOTS, { recursive: true });
fs.mkdirSync(BASE, { recursive: true });

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 960, height: 640 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(URL);
await page.waitForFunction(() => window.__oe?.store.getState().booted, null, { timeout: 120000 });
await page.evaluate(() => window.__oe.store.setState({ tutorial: null }));
await page.addStyleTag({ content: '.hud, .viewpad, .toolpad, .tag, .tut, .note { display: none !important; }' });

/** Wait for every body to come to rest, then stop the clock. */
async function still() {
  await page.waitForFunction(() => [...window.__oe.kernel.snap.bodies.values()].every((b) => b.asleep || Math.hypot(...b.v) < 1e-3), null, { timeout: 30000 }).catch(() => {});
  await page.evaluate(() => {
    window.__oe.kernel.run(true, 1);
    window.__oe.store.setState({ paused: true });
  });
  await page.waitForTimeout(400);
}

async function camera(cam) {
  await page.evaluate((cam) => {
    const v = window.__oe.view;
    v.cad.set(cam);
    v.cad.cur = structuredClone(v.cad.goal);
    window.__oe.store.getState().selected != null && window.__oe.store.setState({ selected: null });
    v.setSelected(null);
  }, cam);
  await page.waitForTimeout(800);
}

async function fitAll() {
  await page.evaluate(async () => {
    const oe = window.__oe;
    oe.kernel.run(false, 1);
    for (const c of oe.engine.engineInfo().codes) {
      const rec = oe.store.getState().parts.find((p) => p.spec.kit === c);
      if (rec && !rec.fitted) await oe.engine.fitPart(rec.uid);
    }
  });
}

let failed = 0;
async function check(name) {
  const file = path.join(BASE, `${name}.png`);
  const buf = await page.getByLabel('Workbench 3D view').screenshot({ timeout: 120_000 });
  if (UPDATE || !fs.existsSync(file)) {
    fs.writeFileSync(file, buf);
    console.log(`${name}: baseline ${UPDATE ? 'updated' : 'written'}`);
    return;
  }
  const a = PNG.sync.read(fs.readFileSync(file)), b = PNG.sync.read(buf);
  if (a.width !== b.width || a.height !== b.height) {
    failed++;
    console.log(`${name}: FAIL size ${b.width}×${b.height}, baseline ${a.width}×${a.height}`);
    return;
  }
  const diff = new PNG({ width: a.width, height: a.height });
  const n = pixelmatch(a.data, b.data, diff.data, a.width, a.height, { threshold: 0.2 });
  const frac = n / (a.width * a.height);
  const ok = frac <= TOLERANCE;
  if (!ok) failed++;
  fs.writeFileSync(path.join(SHOTS, `visual-${name}.png`), buf);
  fs.writeFileSync(path.join(SHOTS, `visual-${name}-diff.png`), PNG.sync.write(diff));
  console.log(`${name}: ${ok ? 'ok' : 'FAIL'}, ${(frac * 100).toFixed(2)} % of pixels differ (limit ${TOLERANCE * 100} %)`);
}

// 1. The bench with the bench single's kit laid out.
await still();
await camera({ target: [0, 0.92, 0.18], r: 1.45, theta: 0.3, phi: 0.72 });
await check('bench');

// 2. The bench single, built, close up (cut away).
await fitAll();
await still();
await camera({ target: [-0.01, 1.04, -0.15], r: 0.62, theta: 0.42, phi: 0.3 });
await check('engine');

// 3. A V-twin, built.
await page.evaluate(async () => {
  window.__oe.kernel.run(false, 1);
  await window.__oe.engine.setDesign({ layout: 3, vee: 90, bore: 0.068, stroke: 0.054, rod: 0.084, cr: 8.5, ivo: 10, ivc: 40, evo: 40, evc: 10, flywheel: 0.18 });
});
await fitAll();
await still();
await camera({ target: [0, 1.04, -0.15], r: 0.72, theta: 0.42, phi: 0.3 });
await check('vtwin');

await browser.close();
if (errors.length) {
  console.log('page errors:\n' + errors.join('\n'));
  process.exit(1);
}
if (failed) {
  console.log(`${failed} scene(s) differ from their baselines: see ${SHOTS}`);
  process.exit(1);
}
console.log(UPDATE ? 'baselines written' : 'screenshots match their baselines');
