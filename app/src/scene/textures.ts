// Procedural textures drawn on canvases: no image files to load.
import * as THREE from 'three';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!] as const;
}

function tex(c: HTMLCanvasElement, color: boolean) {
  const t = new THREE.CanvasTexture(c);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** Maple butcher-block top: staggered strips along the bench length, grain, wear and stains. */
export function butcherBlock(lengthM: number, depthM: number) {
  const W = 2048;
  const H = Math.round((W * depthM) / lengthM);
  const [c, g] = canvas(W, H);
  const [rc, rg] = canvas(W, H);
  const r = rng(7);
  const strip = 0.045; // board width, m
  const rows = Math.round(depthM / strip);
  const ph = H / rows;
  rg.fillStyle = '#9a9a9a';
  rg.fillRect(0, 0, W, H);
  for (let i = 0; i < rows; i++) {
    let x = -r() * W * 0.4;
    while (x < W) {
      const len = W * (0.25 + r() * 0.35);
      const tone = 0.85 + r() * 0.25;
      const base = [216 * tone, 176 * tone, 124 * tone].map((v) => Math.min(255, v | 0));
      g.fillStyle = `rgb(${base})`;
      g.fillRect(x, i * ph, len, ph);
      // grain lines
      const lines = 9 + ((r() * 8) | 0);
      for (let k = 0; k < lines; k++) {
        const y0 = i * ph + r() * ph;
        const amp = 0.6 + r() * 2.2;
        const freq = 0.002 + r() * 0.006;
        const phase = r() * 6.28;
        g.strokeStyle = `rgba(120,78,40,${0.08 + r() * 0.16})`;
        g.lineWidth = 0.6 + r() * 1.3;
        g.beginPath();
        for (let xx = x; xx <= x + len; xx += 8) {
          const yy = y0 + Math.sin(xx * freq + phase) * amp;
          if (xx === x) g.moveTo(xx, yy);
          else g.lineTo(xx, yy);
        }
        g.stroke();
      }
      // flecks (maple ray fleck)
      for (let k = 0; k < len / 18; k++) {
        g.fillStyle = `rgba(150,100,55,${0.05 + r() * 0.08})`;
        g.fillRect(x + r() * len, i * ph + r() * ph, 2 + r() * 5, 0.8);
      }
      // joint shadow
      g.fillStyle = 'rgba(70,45,20,0.55)';
      g.fillRect(x, i * ph, 1.2, ph);
      const rv = (140 + r() * 40) | 0;
      rg.fillStyle = `rgb(${rv},${rv},${rv})`;
      rg.fillRect(x, i * ph, len, ph);
      x += len;
    }
    g.fillStyle = 'rgba(70,45,20,0.45)';
    g.fillRect(0, i * ph, W, 1);
  }
  // Working area wear: darker, smoother patch in front-centre.
  const grd = g.createRadialGradient(W * 0.45, H * 0.62, 10, W * 0.45, H * 0.62, W * 0.32);
  grd.addColorStop(0, 'rgba(110,70,30,0.16)');
  grd.addColorStop(1, 'rgba(110,70,30,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  const rgrd = rg.createRadialGradient(W * 0.45, H * 0.62, 10, W * 0.45, H * 0.62, W * 0.32);
  rgrd.addColorStop(0, 'rgba(70,70,70,0.6)');
  rgrd.addColorStop(1, 'rgba(70,70,70,0)');
  rg.fillStyle = rgrd;
  rg.fillRect(0, 0, W, H);
  // Oil stains and rings.
  for (let k = 0; k < 9; k++) {
    const x = r() * W, y = r() * H, rad = 12 + r() * 60;
    const s = g.createRadialGradient(x, y, rad * 0.2, x, y, rad);
    s.addColorStop(0, `rgba(60,38,15,${0.1 + r() * 0.15})`);
    s.addColorStop(1, 'rgba(60,38,15,0)');
    g.fillStyle = s;
    g.beginPath();
    g.arc(x, y, rad, 0, 7);
    g.fill();
    rg.fillStyle = 'rgba(40,40,40,0.35)';
    rg.beginPath();
    rg.arc(x, y, rad * 0.7, 0, 7);
    rg.fill();
  }
  for (let k = 0; k < 3; k++) {
    const x = r() * W, y = r() * H, rad = 18 + r() * 14;
    g.strokeStyle = 'rgba(80,50,20,0.22)';
    g.lineWidth = 2.5;
    g.beginPath();
    g.arc(x, y, rad, 0, 7);
    g.stroke();
  }
  // Scratches and dents.
  for (let k = 0; k < 140; k++) {
    const x = r() * W, y = r() * H, a = r() * 6.28, l = 6 + r() * 50;
    g.strokeStyle = `rgba(245,225,190,${0.08 + r() * 0.12})`;
    g.lineWidth = 0.7;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  for (let k = 0; k < 40; k++) {
    g.fillStyle = 'rgba(90,60,30,0.25)';
    g.beginPath();
    g.arc(r() * W, r() * H, 1 + r() * 2.5, 0, 7);
    g.fill();
  }
  return { map: tex(c, true), roughnessMap: tex(rc, false) };
}

/** Side of the bench top: laminated edge strips. */
export function benchEdge() {
  const [c, g] = canvas(1024, 64);
  const r = rng(11);
  for (let x = 0; x < 1024; ) {
    const w = 12 + r() * 6;
    const tone = 0.8 + r() * 0.25;
    g.fillStyle = `rgb(${[200 * tone, 158 * tone, 108 * tone].map((v) => v | 0)})`;
    g.fillRect(x, 0, w, 64);
    g.fillStyle = 'rgba(70,45,20,0.5)';
    g.fillRect(x, 0, 0.8, 64);
    x += w;
  }
  for (let k = 0; k < 60; k++) {
    g.strokeStyle = `rgba(120,78,40,${0.1 + r() * 0.15})`;
    g.beginPath();
    const y = r() * 64;
    g.moveTo(0, y);
    g.lineTo(1024, y + (r() - 0.5) * 8);
    g.stroke();
  }
  const t = tex(c, true);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Painted or oiled softwood for legs and rails. */
export function plainWood(seed: number, tone: [number, number, number]) {
  const [c, g] = canvas(256, 512);
  const r = rng(seed);
  g.fillStyle = `rgb(${tone})`;
  g.fillRect(0, 0, 256, 512);
  for (let k = 0; k < 50; k++) {
    g.strokeStyle = `rgba(80,50,25,${0.06 + r() * 0.12})`;
    g.lineWidth = 0.6 + r();
    const x = r() * 256;
    g.beginPath();
    g.moveTo(x, 0);
    g.bezierCurveTo(x + (r() - 0.5) * 20, 170, x + (r() - 0.5) * 20, 340, x + (r() - 0.5) * 10, 512);
    g.stroke();
  }
  const t = tex(c, true);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Hardboard pegboard with 1-inch hole pitch. */
export function pegboard(wM: number, hM: number) {
  const pitch = 0.0254;
  const pxPerM = 1000;
  const W = Math.round(wM * pxPerM), H = Math.round(hM * pxPerM);
  const [c, g] = canvas(W, H);
  const r = rng(3);
  g.fillStyle = '#8a6a4a';
  g.fillRect(0, 0, W, H);
  for (let k = 0; k < 3000; k++) {
    g.fillStyle = `rgba(${r() < 0.5 ? '60,40,25' : '170,140,110'},0.06)`;
    g.fillRect(r() * W, r() * H, 2 + r() * 8, 1 + r() * 3);
  }
  const p = pitch * pxPerM;
  for (let y = p / 2; y < H; y += p) {
    for (let x = p / 2; x < W; x += p) {
      g.fillStyle = '#2a1d12';
      g.beginPath();
      g.arc(x, y, 3.2, 0, 7);
      g.fill();
      g.fillStyle = 'rgba(255,230,200,0.12)';
      g.beginPath();
      g.arc(x + 0.8, y + 0.8, 3.2, 0, Math.PI);
      g.fill();
    }
  }
  return tex(c, true);
}

export function concrete() {
  const [c, g] = canvas(1024, 1024);
  const r = rng(5);
  g.fillStyle = '#77736d';
  g.fillRect(0, 0, 1024, 1024);
  for (let k = 0; k < 9000; k++) {
    const v = (90 + r() * 70) | 0;
    g.fillStyle = `rgba(${v},${v - 3},${v - 7},${0.08 + r() * 0.12})`;
    g.fillRect(r() * 1024, r() * 1024, 1 + r() * 3, 1 + r() * 3);
  }
  for (let k = 0; k < 12; k++) {
    const x = r() * 1024, y = r() * 1024, rad = 40 + r() * 140;
    const s = g.createRadialGradient(x, y, 0, x, y, rad);
    s.addColorStop(0, 'rgba(50,48,45,0.12)');
    s.addColorStop(1, 'rgba(50,48,45,0)');
    g.fillStyle = s;
    g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  const t = tex(c, true);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function plaster() {
  const [c, g] = canvas(512, 512);
  const r = rng(9);
  g.fillStyle = '#cfc8bb';
  g.fillRect(0, 0, 512, 512);
  for (let k = 0; k < 5000; k++) {
    const v = (180 + r() * 50) | 0;
    g.fillStyle = `rgba(${v},${v - 6},${v - 14},0.12)`;
    g.fillRect(r() * 512, r() * 512, 2, 2);
  }
  const t = tex(c, true);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Engraved steel rule, 1000 mm, millimetre graduations. */
export function steelRule() {
  const pxPerMm = 4;
  const W = 1000 * pxPerMm + 40, H = 120;
  const [c, g] = canvas(W, H);
  const grd = g.createLinearGradient(0, 0, 0, H);
  grd.addColorStop(0, '#d9dcdf');
  grd.addColorStop(0.5, '#c2c6ca');
  grd.addColorStop(1, '#d0d3d6');
  g.fillStyle = grd;
  g.fillRect(0, 0, W, H);
  const r = rng(13);
  for (let k = 0; k < 400; k++) {
    g.strokeStyle = `rgba(255,255,255,${0.05 + r() * 0.08})`;
    g.beginPath();
    const y = r() * H;
    g.moveTo(r() * W, y);
    g.lineTo(r() * W, y);
    g.stroke();
  }
  g.fillStyle = '#16181a';
  g.font = '600 26px "Barlow Semi Condensed", Arial, sans-serif';
  g.textAlign = 'center';
  for (let mm = 0; mm <= 1000; mm++) {
    const x = 20 + mm * pxPerMm;
    const len = mm % 10 === 0 ? 44 : mm % 5 === 0 ? 30 : 18;
    g.fillRect(x - 0.6, 0, 1.2, len);
    if (mm % 10 === 0 && mm > 0 && mm < 1000) g.fillText(String(mm / 10), x, 76);
  }
  g.font = '500 18px "Barlow Semi Condensed", Arial, sans-serif';
  g.textAlign = 'left';
  g.fillText('mm × 10', 24, 106);
  return tex(c, true);
}
