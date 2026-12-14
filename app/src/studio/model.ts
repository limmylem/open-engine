// The Part Studio's data: a part is a list of features (sketch → extrude or revolve, then
// patterns and mirrors), replayed in order to make one solid. Everything is in millimetres in
// the part's own design frame, Y up, like the bench.

export type V2 = [number, number];
export type V3 = [number, number, number];

/** A sketch plane: origin and two in-plane unit axes (mm); its normal is x × y. */
export interface Plane {
  name: string;
  o: V3;
  x: V3;
  y: V3;
}

export const PLANES: Record<'top' | 'front' | 'right', Plane> = {
  top: { name: 'Top', o: [0, 0, 0], x: [1, 0, 0], y: [0, 0, -1] },
  front: { name: 'Front', o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0] },
  right: { name: 'Right', o: [0, 0, 0], x: [0, 0, -1], y: [0, 1, 0] },
};

interface ShapeBase {
  id: number;
  /** Cut out of the shapes it sits in, rather than added. */
  hole?: boolean;
}

/** Sketch shapes. Sizes are full sizes (diameters, widths) in mm; angles in degrees. */
export type Shape =
  | (ShapeBase & { kind: 'rect'; c: V2; w: number; h: number; angle: number })
  | (ShapeBase & { kind: 'circle'; c: V2; d: number })
  | (ShapeBase & { kind: 'polygon'; c: V2; d: number; n: number; angle: number })
  | (ShapeBase & { kind: 'slot'; c: V2; len: number; w: number; angle: number })
  | (ShapeBase & { kind: 'poly'; pts: V2[] });

export type ShapeKind = Shape['kind'];

export interface Sketch {
  plane: Plane;
  shapes: Shape[];
}

/** How a feature's solid combines with the part so far. */
export type Op = 'join' | 'cut' | 'intersect';

interface FeatureBase {
  id: number;
  name: string;
  /** Suppressed: kept in the timeline but not built. */
  off?: boolean;
}

export interface Extrude extends FeatureBase {
  kind: 'extrude';
  sketch: Sketch;
  /** Distance, mm. */
  dist: number;
  /** One side along the normal, both sides (symmetric), or the other side. */
  dir: 'one' | 'two' | 'flip';
  /** Twist over the distance, degrees (about the sketch origin): helical rotors, twisted blades. */
  twist: number;
  op: Op;
}

export interface Revolve extends FeatureBase {
  kind: 'revolve';
  sketch: Sketch;
  /** The sketch's vertical axis (through its origin) or its horizontal one. */
  axis: 'v' | 'h';
  angle: number;
  op: Op;
}

export interface Pattern extends FeatureBase {
  kind: 'pattern';
  /** Features to copy (each copy combines the way its feature did). */
  of: number[];
  mode: 'circular' | 'linear';
  /** Part axis to turn about (circular) or step along (linear), through the part origin. */
  axis: 'x' | 'y' | 'z';
  /** Instances, counting the original. */
  count: number;
  /** Circular: total angle the copies spread over (360 = all the way round). */
  angle: number;
  /** Linear: step between instances, mm. */
  spacing: number;
}

export interface Mirror extends FeatureBase {
  kind: 'mirror';
  of: number[];
  /** Mirror plane, through `offset` along its normal. */
  plane: 'yz' | 'xy' | 'xz';
  offset: number;
}

export type Feature = Extrude | Revolve | Pattern | Mirror;
export type FeatureKind = Feature['kind'];

export interface PartDesign {
  id: string;
  name: string;
  material: string;
  features: Feature[];
  /** Counts edits, so built meshes can be cached by id and revision. */
  rev: number;
}

export const OP_LABEL: Record<Op, string> = { join: 'Join', cut: 'Cut', intersect: 'Intersect' };
export const SHAPE_LABEL: Record<ShapeKind, string> = { rect: 'Rectangle', circle: 'Circle', polygon: 'Polygon', slot: 'Slot', poly: 'Outline' };
export const FEATURE_LABEL: Record<FeatureKind, string> = { extrude: 'Extrude', revolve: 'Revolve', pattern: 'Pattern', mirror: 'Mirror' };

export const nextId = (items: { id: number }[]) => items.reduce((m, i) => Math.max(m, i.id), 0) + 1;

export function newDesignId(): string {
  return 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
}

/** A closed outline of a shape (mm, counter-clockwise), for drawing and hit-testing. */
export function outline(s: Shape, segs = 64): V2[] {
  const rot = (p: V2, deg: number, c: V2): V2 => {
    const a = (deg * Math.PI) / 180;
    const [x, y] = p;
    return [c[0] + x * Math.cos(a) - y * Math.sin(a), c[1] + x * Math.sin(a) + y * Math.cos(a)];
  };
  switch (s.kind) {
    case 'rect': {
      const [w, h] = [s.w / 2, s.h / 2];
      return ([[-w, -h], [w, -h], [w, h], [-w, h]] as V2[]).map((p) => rot(p, s.angle, s.c));
    }
    case 'circle':
      return Array.from({ length: segs }, (_, i) => {
        const a = (i / segs) * Math.PI * 2;
        return [s.c[0] + (s.d / 2) * Math.cos(a), s.c[1] + (s.d / 2) * Math.sin(a)] as V2;
      });
    case 'polygon':
      return Array.from({ length: s.n }, (_, i) => {
        const a = (i / s.n) * Math.PI * 2;
        return rot([(s.d / 2) * Math.cos(a), (s.d / 2) * Math.sin(a)], s.angle, s.c);
      });
    case 'slot': {
      const r = s.w / 2, l = s.len / 2, half = Math.max(4, segs / 4);
      const pts: V2[] = [];
      for (let i = 0; i <= half; i++) {
        const a = -Math.PI / 2 + (i / half) * Math.PI;
        pts.push([l + r * Math.cos(a), r * Math.sin(a)]);
      }
      for (let i = 0; i <= half; i++) {
        const a = Math.PI / 2 + (i / half) * Math.PI;
        pts.push([-l + r * Math.cos(a), r * Math.sin(a)]);
      }
      return pts.map((p) => rot(p, s.angle, s.c));
    }
    case 'poly':
      return s.pts.map((p) => [...p] as V2);
  }
}

/** Is a point inside a closed outline (even–odd)? */
export function inside(p: V2, ring: V2[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Why a shape cannot be built, or null. */
export function shapeProblem(s: Shape): string | null {
  const pos = (v: number, what: string) => (Number.isFinite(v) && v >= 0.05 ? null : `${what} must be at least 0.05 mm.`);
  switch (s.kind) {
    case 'rect': return pos(s.w, 'Width') ?? pos(s.h, 'Height');
    case 'circle': return pos(s.d, 'Diameter');
    case 'polygon': return pos(s.d, 'Diameter') ?? (s.n >= 3 && s.n <= 64 ? null : 'A polygon has 3 to 64 sides.');
    case 'slot': return pos(s.w, 'Width') ?? (s.len >= 0 ? null : 'Length cannot be negative.');
    case 'poly': return s.pts.length >= 3 ? null : 'An outline needs at least three points.';
  }
}

/** Why a feature cannot be built as set (before any geometry), or null. */
export function featureProblem(f: Feature, all: Feature[]): string | null {
  switch (f.kind) {
    case 'extrude':
      if (!f.sketch.shapes.length) return 'Draw something in the sketch first.';
      if (!(Number.isFinite(f.dist) && f.dist >= 0.05)) return 'Distance must be at least 0.05 mm.';
      return f.sketch.shapes.map(shapeProblem).find((p) => p) ?? null;
    case 'revolve':
      if (!f.sketch.shapes.length) return 'Draw a profile beside the axis first.';
      if (!(f.angle > 0 && f.angle <= 360)) return 'Angle must be between 0 and 360°.';
      return f.sketch.shapes.map(shapeProblem).find((p) => p) ?? null;
    case 'pattern':
    case 'mirror': {
      const before = all.slice(0, all.indexOf(f));
      if (!f.of.length) return 'Pick the features to copy.';
      if (f.of.some((id) => !before.some((b) => b.id === id))) return 'It can only copy features above it in the timeline.';
      if (f.kind === 'pattern' && !(Number.isInteger(f.count) && f.count >= 2 && f.count <= 120)) return 'Count must be 2 to 120.';
      return null;
    }
  }
}

// ---------- starting points ----------

const sk = (plane: Plane, shapes: Shape[]): Sketch => ({ plane, shapes });

/** Parts to start from, each showing what the studio can do. */
export const TEMPLATES: { key: string; name: string; blurb: string; make: () => Omit<PartDesign, 'id' | 'rev'> }[] = [
  {
    key: 'blank',
    name: 'Blank part',
    blurb: 'Start from nothing',
    make: () => ({ name: 'New part', material: 'alu-6061', features: [] }),
  },
  {
    key: 'piston',
    name: 'Piston',
    blurb: 'Revolve, cut, ring-groove pattern',
    make: () => ({
      name: 'Piston Ø68',
      material: 'alu-6061',
      features: [
        { id: 1, kind: 'revolve', name: 'Body', axis: 'v', angle: 360, op: 'join',
          sketch: sk(PLANES.front, [{ id: 1, kind: 'poly', pts: [[0, 30], [34, 30], [34, -28], [30.5, -28], [30.5, 23], [0, 23]] }]) },
        { id: 2, kind: 'extrude', name: 'Pin bosses', dir: 'two', dist: 62, twist: 0, op: 'join',
          sketch: sk(PLANES.right, [{ id: 1, kind: 'circle', c: [0, 0], d: 26 }]) },
        { id: 3, kind: 'extrude', name: 'Wrist-pin bore', dir: 'two', dist: 80, twist: 0, op: 'cut',
          sketch: sk(PLANES.right, [{ id: 1, kind: 'circle', c: [0, 0], d: 16 }]) },
        { id: 4, kind: 'revolve', name: 'Ring groove', axis: 'v', angle: 360, op: 'cut',
          sketch: sk(PLANES.front, [{ id: 1, kind: 'rect', c: [34, 26.5], w: 4, h: 1.6, angle: 0 }]) },
        { id: 5, kind: 'pattern', name: 'Ring grooves', of: [4], mode: 'linear', axis: 'y', count: 3, angle: 360, spacing: -4.5 },
        { id: 6, kind: 'extrude', name: 'Gap for the rod', dir: 'two', dist: 18, twist: 0, op: 'cut',
          sketch: sk(PLANES.right, [{ id: 1, kind: 'rect', c: [0, 0], w: 30, h: 30, angle: 0 }]) },
      ],
    }),
  },
  {
    key: 'crankshaft',
    name: 'Crankshaft',
    blurb: 'A single’s crank: 54 mm stroke, flywheel on the end',
    make: () => ({
      name: 'Crankshaft 54 mm',
      material: 'steel-1045',
      features: [
        { id: 1, kind: 'extrude', name: 'Main shaft', dir: 'two', dist: 110, twist: 0, op: 'join',
          sketch: sk({ ...PLANES.front, o: [0, 0, 10] }, [{ id: 1, kind: 'circle', c: [0, 0], d: 20 }]) },
        { id: 2, kind: 'extrude', name: 'Web', dir: 'one', dist: 8, twist: 0, op: 'join',
          sketch: sk({ ...PLANES.front, o: [0, 0, 10] }, [{ id: 1, kind: 'circle', c: [0, 0], d: 76 }]) },
        { id: 3, kind: 'mirror', name: 'Second web', of: [2], plane: 'xy', offset: 0 },
        { id: 4, kind: 'extrude', name: 'Crank pin', dir: 'two', dist: 22, twist: 0, op: 'join',
          sketch: sk(PLANES.front, [{ id: 1, kind: 'circle', c: [0, CRANK_THROW], d: 24 }]) },
        { id: 5, kind: 'extrude', name: 'Flywheel', dir: 'one', dist: 22, twist: 0, op: 'join',
          sketch: sk({ ...PLANES.front, o: [0, 0, 40] }, [{ id: 1, kind: 'circle', c: [0, 0], d: 180 }]) },
      ],
    }),
  },
  {
    key: 'rod',
    name: 'Connecting rod',
    blurb: '84 mm between centres: Ø24 crank pin, Ø16 wrist pin',
    make: () => ({
      name: 'Connecting rod 84',
      material: 'steel-1045',
      features: [
        { id: 1, kind: 'extrude', name: 'Rod', dir: 'two', dist: 16, twist: 0, op: 'join',
          sketch: sk(PLANES.front, [
            { id: 1, kind: 'circle', c: [0, 0], d: 38 },
            { id: 2, kind: 'rect', c: [0, ROD_LENGTH / 2], w: 12, h: ROD_LENGTH, angle: 0 },
            { id: 3, kind: 'circle', c: [0, ROD_LENGTH], d: 24 },
            { id: 4, kind: 'circle', c: [0, 0], d: 24, hole: true },
            { id: 5, kind: 'circle', c: [0, ROD_LENGTH], d: 16, hole: true },
          ]) },
      ],
    }),
  },
  {
    key: 'block',
    name: 'Single block',
    blurb: 'Crankcase, Ø68 bore and closed head in one: 8.5 : 1 with the crank and rod',
    make: () => blockDesign(HEAD_AT),
  },
  {
    key: 'flywheel',
    name: 'Flywheel',
    blurb: 'Revolved rim, circular pattern of holes',
    make: () => ({
      name: 'Flywheel Ø260',
      material: 'cast-iron',
      features: [
        { id: 1, kind: 'revolve', name: 'Hub, web and rim', axis: 'v', angle: 360, op: 'join',
          sketch: sk(PLANES.front, [{ id: 1, kind: 'poly', pts: [[12, 20], [25, 20], [25, 6], [110, 6], [110, 18], [130, 18], [130, -18], [110, -18], [110, -6], [25, -6], [25, -20], [12, -20]] }]) },
        { id: 2, kind: 'extrude', name: 'Lightening hole', dir: 'two', dist: 30, twist: 0, op: 'cut',
          sketch: sk(PLANES.top, [{ id: 1, kind: 'circle', c: [68, 0], d: 44 }]) },
        { id: 3, kind: 'pattern', name: 'Six holes', of: [2], mode: 'circular', axis: 'y', count: 6, angle: 360, spacing: 0 },
        { id: 4, kind: 'extrude', name: 'Keyway', dir: 'two', dist: 50, twist: 0, op: 'cut',
          sketch: sk(PLANES.top, [{ id: 1, kind: 'rect', c: [13, 0], w: 6, h: 5, angle: 0 }]) },
      ],
    }),
  },
  {
    key: 'barrel',
    name: 'Finned barrel',
    blurb: 'Air-cooled cylinder: fins by linear pattern',
    make: () => ({
      name: 'Finned barrel Ø68',
      material: 'alu-6061',
      features: [
        { id: 1, kind: 'revolve', name: 'Barrel', axis: 'v', angle: 360, op: 'join',
          sketch: sk(PLANES.front, [{ id: 1, kind: 'rect', c: [39, 45], w: 10, h: 90, angle: 0 }]) },
        { id: 2, kind: 'revolve', name: 'Fin', axis: 'v', angle: 360, op: 'join',
          sketch: sk(PLANES.front, [{ id: 1, kind: 'rect', c: [50, 12], w: 14, h: 2.5, angle: 0 }]) },
        { id: 3, kind: 'pattern', name: 'Fins', of: [2], mode: 'linear', axis: 'y', count: 8, angle: 360, spacing: 9 },
        { id: 4, kind: 'extrude', name: 'Base flange', dir: 'one', dist: 6, twist: 0, op: 'join',
          sketch: sk(PLANES.top, [{ id: 1, kind: 'rect', c: [0, 0], w: 104, h: 104, angle: 0 }, { id: 2, kind: 'circle', c: [0, 0], d: 68, hole: true }]) },
        { id: 5, kind: 'extrude', name: 'Stud hole', dir: 'two', dist: 20, twist: 0, op: 'cut',
          sketch: sk(PLANES.top, [{ id: 1, kind: 'circle', c: [42, 42], d: 8.5 }]) },
        { id: 6, kind: 'pattern', name: 'Four studs', of: [5], mode: 'circular', axis: 'y', count: 4, angle: 360, spacing: 0 },
      ],
    }),
  },
  {
    key: 'bracket',
    name: 'Angle bracket',
    blurb: 'Extruded L, holes, mirror',
    make: () => ({
      name: 'Angle bracket',
      material: 'steel-1045',
      features: [
        { id: 1, kind: 'extrude', name: 'L section', dir: 'two', dist: 40, twist: 0, op: 'join',
          sketch: sk(PLANES.front, [{ id: 1, kind: 'poly', pts: [[0, 0], [80, 0], [80, 8], [8, 8], [8, 60], [0, 60]] }]) },
        { id: 2, kind: 'extrude', name: 'Base hole', dir: 'two', dist: 30, twist: 0, op: 'cut',
          sketch: sk(PLANES.top, [{ id: 1, kind: 'slot', c: [55, -10], len: 10, w: 8.5, angle: 0 }]) },
        { id: 3, kind: 'mirror', name: 'Mirror hole', of: [2], plane: 'xy', offset: 0 },
        { id: 4, kind: 'extrude', name: 'Upright hole', dir: 'two', dist: 30, twist: 0, op: 'cut',
          sketch: sk(PLANES.right, [{ id: 1, kind: 'circle', c: [0, 40], d: 10.5 }]) },
      ],
    }),
  },
  {
    key: 'rotor',
    name: 'Twisted rotor',
    blurb: 'Extrude with twist: a helical lobe rotor',
    make: () => ({
      name: 'Helical rotor',
      material: 'steel-1045',
      features: [
        { id: 1, kind: 'extrude', name: 'Lobes', dir: 'one', dist: 120, twist: 120, op: 'join',
          sketch: sk(PLANES.top, [
            { id: 1, kind: 'circle', c: [0, 0], d: 44 },
            { id: 2, kind: 'slot', c: [0, 0], len: 44, w: 26, angle: 0 },
            { id: 3, kind: 'slot', c: [0, 0], len: 44, w: 26, angle: 60 },
            { id: 4, kind: 'slot', c: [0, 0], len: 44, w: 26, angle: 120 },
          ]) },
        { id: 2, kind: 'extrude', name: 'Shaft', dir: 'two', dist: 200, twist: 0, op: 'join',
          sketch: sk({ ...PLANES.top, o: [0, 60, 0] }, [{ id: 1, kind: 'circle', c: [0, 0], d: 16 }]) },
      ],
    }),
  },
];

/** The engine templates fit together: crank axis on the block's Z axis, bore up its Y axis. */
export const CRANK_THROW = 27;
/** The block's underside, below the crank axis: the flywheel (Ø180) clears the bench. */
export const BLOCK_BASE = -100;
export const ROD_LENGTH = 84;
/** The piston template's crown, above its wrist pin. */
export const PISTON_CROWN = 30;
/** Where the block's head closes the bore, above the crank axis: 7.2 mm over the crown at top
 *  dead centre, which with the Ø68 bore and 54 mm stroke makes 8.5 : 1 (gap = stroke / (CR − 1)). */
export const HEAD_AT = CRANK_THROW + ROD_LENGTH + PISTON_CROWN + (2 * CRANK_THROW) / 7.5;

/** The single block, its head underside `head` mm above the crank axis. */
export function blockDesign(head: number): Omit<PartDesign, 'id' | 'rev'> {
  const h = Math.round(head * 100) / 100;
  return {
    name: 'Single block Ø68',
    material: 'alu-6061',
    features: [
      { id: 1, kind: 'extrude', name: 'Base plate', dir: 'one', dist: 10, twist: 0, op: 'join',
        sketch: sk({ ...PLANES.top, o: [0, BLOCK_BASE, 0] }, [{ id: 1, kind: 'rect', c: [0, 0], w: 150, h: 100, angle: 0 }]) },
      { id: 2, kind: 'extrude', name: 'Bearing pedestal', dir: 'one', dist: 10, twist: 0, op: 'join',
        sketch: sk({ ...PLANES.front, o: [0, 0, 20] }, [
          { id: 1, kind: 'rect', c: [0, -45.5], w: 56, h: 91, angle: 0 },
          { id: 2, kind: 'circle', c: [0, 0], d: 56 },
          { id: 3, kind: 'circle', c: [0, 0], d: 20, hole: true },
        ]) },
      { id: 3, kind: 'mirror', name: 'Second pedestal', of: [2], plane: 'xy', offset: 0 },
      { id: 4, kind: 'extrude', name: 'Side wall', dir: 'two', dist: 60, twist: 0, op: 'join',
        sketch: sk(PLANES.front, [{ id: 1, kind: 'rect', c: [57, -18], w: 10, h: 146, angle: 0 }]) },
      { id: 5, kind: 'mirror', name: 'Second side wall', of: [4], plane: 'yz', offset: 0 },
      { id: 6, kind: 'extrude', name: 'Deck', dir: 'one', dist: 10, twist: 0, op: 'join',
        sketch: sk({ ...PLANES.top, o: [0, 50, 0] }, [{ id: 1, kind: 'rect', c: [0, 0], w: 124, h: 60, angle: 0 }, { id: 2, kind: 'circle', c: [0, 0], d: 68, hole: true }]) },
      { id: 7, kind: 'revolve', name: 'Cylinder and head', axis: 'v', angle: 360, op: 'join',
        sketch: sk(PLANES.front, [{ id: 1, kind: 'poly', pts: [[34, 59], [44, 59], [44, h + 12], [0, h + 12], [0, h], [34, h]] }]) },
      { id: 8, kind: 'revolve', name: 'Fin', axis: 'v', angle: 360, op: 'join',
        sketch: sk(PLANES.front, [{ id: 1, kind: 'rect', c: [50, 78], w: 14, h: 2.5, angle: 0 }]) },
      { id: 9, kind: 'pattern', name: 'Fins', of: [8], mode: 'linear', axis: 'y', count: 7, angle: 360, spacing: 10 },
    ],
  };
}

export function fromTemplate(key: string): PartDesign {
  const t = TEMPLATES.find((x) => x.key === key) ?? TEMPLATES[0];
  return { ...structuredClone(t.make()), id: newDesignId(), rev: 1 };
}
