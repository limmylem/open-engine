// CAD-style camera: orbit, pan and zoom around a target point, with smooth damping.
// The camera can never go below the bench top: the bench is the floor of this world.
import * as THREE from 'three';

export interface CamState {
  target: [number, number, number];
  r: number;
  theta: number;
  phi: number;
}

export class CadCamera {
  readonly cam: THREE.PerspectiveCamera;
  goal: CamState;
  cur: CamState;
  private floorY: number;

  constructor(cam: THREE.PerspectiveCamera, floorY: number, start: CamState) {
    this.cam = cam;
    this.floorY = floorY;
    this.goal = structuredClone(start);
    this.cur = structuredClone(start);
    this.apply(this.cur);
  }

  private clampGoal() {
    const g = this.goal;
    g.r = THREE.MathUtils.clamp(g.r, 0.06, 5.5);
    g.target[0] = THREE.MathUtils.clamp(g.target[0], -2.6, 3.0);
    g.target[1] = THREE.MathUtils.clamp(g.target[1], this.floorY, 2.4);
    g.target[2] = THREE.MathUtils.clamp(g.target[2], -0.7, 3.5);
    const minPhi = Math.asin(THREE.MathUtils.clamp((this.floorY + 0.015 - g.target[1]) / g.r, -1, 1));
    g.phi = THREE.MathUtils.clamp(g.phi, Math.max(minPhi, -0.2), Math.PI / 2 - 0.001);
  }

  orbit(dx: number, dy: number) {
    this.goal.theta -= dx * 0.006;
    this.goal.phi += dy * 0.006;
    this.clampGoal();
  }

  pan(dx: number, dy: number, viewH: number) {
    const s = (2 * this.cur.r * Math.tan(THREE.MathUtils.degToRad(this.cam.fov / 2))) / viewH;
    const right = new THREE.Vector3().setFromMatrixColumn(this.cam.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.cam.matrixWorld, 1);
    const t = new THREE.Vector3(...this.goal.target).addScaledVector(right, -dx * s).addScaledVector(up, dy * s);
    this.goal.target = [t.x, t.y, t.z];
    this.clampGoal();
  }

  /** Zoom by factor f (<1 = closer), toward a world point when given. */
  zoom(f: number, toward?: THREE.Vector3) {
    const r0 = this.goal.r;
    this.goal.r = THREE.MathUtils.clamp(r0 * f, 0.06, 5.5);
    if (toward) {
      const k = 1 - this.goal.r / r0;
      const t = new THREE.Vector3(...this.goal.target).lerp(toward, k);
      this.goal.target = [t.x, t.y, t.z];
    }
    this.clampGoal();
  }

  set(s: Partial<CamState>) {
    Object.assign(this.goal, structuredClone(s));
    // Take the short way round when animating to a new heading.
    const d = this.goal.theta - this.cur.theta;
    this.goal.theta = this.cur.theta + Math.atan2(Math.sin(d), Math.cos(d));
    this.clampGoal();
  }

  update(dt: number) {
    const k = 1 - Math.exp(-dt * 14);
    const c = this.cur, g = this.goal;
    for (let i = 0; i < 3; i++) c.target[i] += (g.target[i] - c.target[i]) * k;
    c.r += (g.r - c.r) * k;
    c.theta += (g.theta - c.theta) * k;
    c.phi += (g.phi - c.phi) * k;
    this.apply(c);
  }

  private apply(s: CamState) {
    const [tx, ty, tz] = s.target;
    const cp = Math.cos(s.phi);
    this.cam.position.set(tx + s.r * cp * Math.sin(s.theta), Math.max(ty + s.r * Math.sin(s.phi), this.floorY + 0.012), tz + s.r * cp * Math.cos(s.theta));
    this.cam.lookAt(tx, ty, tz);
  }
}
