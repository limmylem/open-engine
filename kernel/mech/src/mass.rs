//! Part shapes and their mass properties.
//!
//! Two independent routes, which the validation suite checks against each other:
//! 1. exact closed-form formulas for primitive stock shapes, and
//! 2. exact polyhedral integration of any closed triangle mesh
//!    (D. Eberly, "Polyhedral Mass Properties (Revisited)", after Mirtich 1996).
//!
//! Parts from the Part Studio use route 2 (`World::add_mesh`).

use parry3d_f64::math::Vector;
use parry3d_f64::shape::SharedShape;

/// Part shapes. Every round stock shape has its axis along local +Y.
///
/// Engine parts (crankshaft, connecting rod, piston) are built from several
/// primitives in a *design frame* described with each variant. Their centre of
/// mass is generally not at the design origin: `mass_props().com` gives it, and a
/// body's local frame is the design frame shifted to that centre of mass.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum PartShape {
    /// Solid round bar or disc: radius, length.
    Cylinder { r: f64, h: f64 },
    /// Tube: outer radius, inner radius, length.
    Tube { ro: f64, ri: f64, h: f64 },
    /// Rectangular block: full sizes along x, y, z.
    Block { x: f64, y: f64, z: f64 },
    /// Sphere: radius.
    Ball { r: f64 },
    /// Hexagonal bar: across-flats size, length.
    Hex { af: f64, h: f64 },
    /// Single-throw crankshaft. Design frame: rotation axis along Z through the
    /// origin, crank pin centred at (0, throw, 0). `rj` main-journal radius,
    /// `lp` crank-pin length between the webs. Counterweights balance the throw,
    /// so the centre of mass lies on the axis.
    Crank { throw: f64, rj: f64, lp: f64 },
    /// Two-throw crankshaft for a twin: two single-throw units centred at z = ∓spacing/2
    /// (the first at −spacing/2), joined by a centre main journal. The first pin is at
    /// (0, throw, −spacing/2); the second at (0, ±throw, +spacing/2): `opposed` puts it on
    /// the far side (a 180° crank), otherwise both pins line up (a 360° crank).
    Crank2 { throw: f64, rj: f64, lp: f64, spacing: f64, opposed: bool },
    /// Connecting rod. Design frame: big-end centre at the origin, small-end
    /// centre at (0, len, 0), both eyes with their bores along Z. `rp` is the
    /// big-end bore radius (the crank-pin radius), `w` the rod's width along Z.
    Rod { len: f64, rp: f64, w: f64 },
    /// Piston with its wrist pin. Design frame: wrist-pin centre at the origin,
    /// pin along Z, crown facing +Y at height `ch` (compression height).
    /// `d` diameter, `rw` wrist-pin radius.
    Piston { d: f64, ch: f64, rw: f64 },
}

/// Derived dimensions of a crankshaft (metres). The renderer mirrors these.
#[derive(Clone, Copy, Debug)]
pub struct CrankDims {
    pub rp: f64,
    pub web_t: f64,
    pub web_w: f64,
    pub web_top: f64,
    pub cw_w: f64,
    pub cw_r: f64,
    pub jl: f64,
    /// Distance from the centre plane to each outer end of the shaft.
    pub half_len: f64,
}

pub fn crank_dims(throw: f64, rj: f64, lp: f64) -> CrankDims {
    let rp = 0.9 * rj;
    let web_t = 0.9 * rj;
    let web_w = 2.6 * rp;
    let web_top = throw + 1.25 * rp;
    let cw_w = 2.5 * web_w;
    // Moment balance about the axis: two webs (pin-side strip and counterweight) plus the pin.
    let cw_r = ((web_w * web_top * web_top + std::f64::consts::PI * rp * rp * lp * throw / web_t) / cw_w).sqrt();
    let jl = 2.0 * rj;
    CrankDims { rp, web_t, web_w, web_top, cw_w, cw_r, jl, half_len: 0.5 * lp + web_t + jl }
}

/// Derived dimensions of a connecting rod (metres).
#[derive(Clone, Copy, Debug)]
pub struct RodDims {
    pub rs: f64,
    pub big_ro: f64,
    pub small_ro: f64,
    pub beam_w: f64,
    pub beam_t: f64,
}

pub fn rod_dims(rp: f64, w: f64) -> RodDims {
    let rs = 0.75 * rp;
    RodDims {
        rs,
        big_ro: rp + (0.45 * rp).max(0.004),
        small_ro: rs + (0.5 * rs).max(0.003),
        beam_w: 1.1 * rs,
        beam_t: 0.7 * w,
    }
}

/// Derived dimensions of a piston (metres).
#[derive(Clone, Copy, Debug)]
pub struct PistonDims {
    pub crown_t: f64,
    pub wall: f64,
    /// Skirt bottom below the wrist-pin centre.
    pub skirt_below: f64,
    pub pin_len: f64,
}

pub fn piston_dims(d: f64) -> PistonDims {
    let wall = (0.04 * d).max(0.0025);
    PistonDims { crown_t: 0.09 * d, wall, skirt_below: 0.25 * d, pin_len: d - 2.0 * wall }
}

#[derive(Clone, Copy)]
enum Axis {
    Y,
    Z,
}

/// A primitive placed in a design frame: its own axis (local Y) mapped onto `axis`, centred at `at`.
#[derive(Clone, Copy)]
struct Piece {
    shape: PartShape,
    axis: Axis,
    at: [f64; 3],
}

impl Piece {
    fn map(&self, p: [f64; 3]) -> [f64; 3] {
        let q = match self.axis {
            Axis::Y => p,
            // Local y → +z, local z → −y.
            Axis::Z => [p[0], -p[2], p[1]],
        };
        [q[0] + self.at[0], q[1] + self.at[1], q[2] + self.at[2]]
    }

    /// Principal moments about the piece's own centre, in design-frame axes.
    fn moments(&self, m: &MassProps) -> [f64; 3] {
        let [ix, iy, iz] = [m.inertia[0], m.inertia[1], m.inertia[2]];
        match self.axis {
            Axis::Y => [ix, iy, iz],
            Axis::Z => [ix, iz, iy],
        }
    }
}

/// Mass properties about the centre of mass, expressed in the part's local frame.
#[derive(Clone, Copy, Debug, Default)]
pub struct MassProps {
    pub volume: f64,
    pub mass: f64,
    pub com: [f64; 3],
    /// Inertia tensor entries [Ixx, Iyy, Izz, Ixy, Iyz, Ixz] (products are tensor entries, i.e. −∫xy dm).
    pub inertia: [f64; 6],
}

impl PartShape {
    /// Decode the shape code used across the WASM boundary.
    pub fn from_code(kind: u32, a: f64, b: f64, c: f64) -> Option<Self> {
        let s = match kind {
            0 => PartShape::Cylinder { r: a, h: b },
            1 => PartShape::Tube { ro: a, ri: b, h: c },
            2 => PartShape::Block { x: a, y: b, z: c },
            3 => PartShape::Ball { r: a },
            4 => PartShape::Hex { af: a, h: b },
            5 => PartShape::Crank { throw: a, rj: b, lp: c },
            6 => PartShape::Rod { len: a, rp: b, w: c },
            7 => PartShape::Piston { d: a, ch: b, rw: c },
            _ => return None,
        };
        if s.is_valid() { Some(s) } else { None }
    }

    /// Physical sanity: positive sizes between 0.5 mm and 2 m, tube wall present.
    pub fn is_valid(&self) -> bool {
        let ok = |v: f64| v.is_finite() && (0.0005..=2.0).contains(&v);
        match *self {
            PartShape::Cylinder { r, h } => ok(r) && ok(h),
            PartShape::Tube { ro, ri, h } => ok(ro) && ok(h) && ri.is_finite() && ri > 0.0 && ri < ro - 0.0002,
            PartShape::Block { x, y, z } => ok(x) && ok(y) && ok(z),
            PartShape::Ball { r } => ok(r),
            PartShape::Hex { af, h } => ok(af) && ok(h),
            PartShape::Crank { throw, rj, lp } => ok(throw) && ok(rj) && ok(lp) && throw > 1.2 * rj && throw < 0.5,
            PartShape::Crank2 { throw, rj, lp, spacing, .. } => {
                let d = crank_dims(throw, rj, lp);
                ok(throw) && ok(rj) && ok(lp) && throw > 1.2 * rj && throw < 0.5 && spacing > lp + 2.0 * d.web_t + 0.001 && spacing < 1.0
            }
            PartShape::Rod { len, rp, w } => {
                let d = rod_dims(rp, w);
                ok(len) && ok(rp) && ok(w) && len > d.big_ro + d.small_ro + 0.002
            }
            PartShape::Piston { d, ch, rw } => {
                let p = piston_dims(d);
                ok(d) && ok(ch) && ok(rw) && ch - p.crown_t > rw + 0.0015 && rw < 0.3 * d
            }
        }
    }

    /// The primitives an engine part is built from, in its design frame. Empty for stock shapes.
    fn pieces(&self) -> Vec<Piece> {
        match *self {
            PartShape::Crank { throw, rj, lp } => {
                let d = crank_dims(throw, rj, lp);
                let mut v = vec![Piece { shape: PartShape::Cylinder { r: d.rp, h: lp }, axis: Axis::Z, at: [0.0, throw, 0.0] }];
                for s in [-1.0, 1.0] {
                    let zw = s * (0.5 * lp + 0.5 * d.web_t);
                    v.push(Piece { shape: PartShape::Block { x: d.web_w, y: d.web_top, z: d.web_t }, axis: Axis::Y, at: [0.0, 0.5 * d.web_top, zw] });
                    v.push(Piece { shape: PartShape::Block { x: d.cw_w, y: d.cw_r, z: d.web_t }, axis: Axis::Y, at: [0.0, -0.5 * d.cw_r, zw] });
                    let zj = s * (0.5 * lp + d.web_t + 0.5 * d.jl);
                    v.push(Piece { shape: PartShape::Cylinder { r: rj, h: d.jl }, axis: Axis::Z, at: [0.0, 0.0, zj] });
                }
                v
            }
            PartShape::Crank2 { throw, rj, lp, spacing, opposed } => {
                let d = crank_dims(throw, rj, lp);
                let mut v = Vec::new();
                for (k, zc) in [-0.5 * spacing, 0.5 * spacing].into_iter().enumerate() {
                    // Pin, webs and counterweights of one throw, flipped for the far side of a 180° crank.
                    let up = if k == 1 && opposed { -1.0 } else { 1.0 };
                    v.push(Piece { shape: PartShape::Cylinder { r: d.rp, h: lp }, axis: Axis::Z, at: [0.0, up * throw, zc] });
                    for s in [-1.0, 1.0] {
                        let zw = zc + s * (0.5 * lp + 0.5 * d.web_t);
                        v.push(Piece { shape: PartShape::Block { x: d.web_w, y: d.web_top, z: d.web_t }, axis: Axis::Y, at: [0.0, up * 0.5 * d.web_top, zw] });
                        v.push(Piece { shape: PartShape::Block { x: d.cw_w, y: d.cw_r, z: d.web_t }, axis: Axis::Y, at: [0.0, -up * 0.5 * d.cw_r, zw] });
                    }
                }
                // Outer journals, and the centre main journal between the throws.
                let inner = 0.5 * spacing - 0.5 * lp - d.web_t;
                for s in [-1.0, 1.0] {
                    v.push(Piece { shape: PartShape::Cylinder { r: rj, h: d.jl }, axis: Axis::Z, at: [0.0, 0.0, s * (0.5 * spacing + 0.5 * lp + d.web_t + 0.5 * d.jl)] });
                }
                v.push(Piece { shape: PartShape::Cylinder { r: rj, h: 2.0 * inner }, axis: Axis::Z, at: [0.0, 0.0, 0.0] });
                v
            }
            PartShape::Rod { len, rp, w } => {
                let d = rod_dims(rp, w);
                let beam = len - d.big_ro - d.small_ro;
                vec![
                    Piece { shape: PartShape::Tube { ro: d.big_ro, ri: rp, h: w }, axis: Axis::Z, at: [0.0, 0.0, 0.0] },
                    Piece { shape: PartShape::Tube { ro: d.small_ro, ri: d.rs, h: w }, axis: Axis::Z, at: [0.0, len, 0.0] },
                    Piece { shape: PartShape::Block { x: d.beam_w, y: beam, z: d.beam_t }, axis: Axis::Y, at: [0.0, d.big_ro + 0.5 * beam, 0.0] },
                ]
            }
            PartShape::Piston { d, ch, rw } => {
                let p = piston_dims(d);
                let top = ch - p.crown_t;
                let skirt = top + p.skirt_below;
                vec![
                    Piece { shape: PartShape::Cylinder { r: 0.5 * d, h: p.crown_t }, axis: Axis::Y, at: [0.0, ch - 0.5 * p.crown_t, 0.0] },
                    Piece { shape: PartShape::Tube { ro: 0.5 * d, ri: 0.5 * d - p.wall, h: skirt }, axis: Axis::Y, at: [0.0, top - 0.5 * skirt, 0.0] },
                    Piece { shape: PartShape::Cylinder { r: rw, h: p.pin_len }, axis: Axis::Z, at: [0.0, 0.0, 0.0] },
                ]
            }
            _ => Vec::new(),
        }
    }

    /// The code and parameters `from_code` takes, so a shape can cross the WASM boundary.
    pub fn code_params(&self) -> (u32, f64, f64, f64) {
        match *self {
            PartShape::Cylinder { r, h } => (0, r, h, 0.0),
            PartShape::Tube { ro, ri, h } => (1, ro, ri, h),
            PartShape::Block { x, y, z } => (2, x, y, z),
            PartShape::Ball { r } => (3, r, 0.0, 0.0),
            PartShape::Hex { af, h } => (4, af, h, 0.0),
            PartShape::Crank { throw, rj, lp } => (5, throw, rj, lp),
            // Not decodable from three parameters: twin cranks are only made by the engine kit.
            PartShape::Crank2 { throw, rj, lp, .. } => (8, throw, rj, lp),
            PartShape::Rod { len, rp, w } => (6, len, rp, w),
            PartShape::Piston { d, ch, rw } => (7, d, ch, rw),
        }
    }

    /// The primitives of an engine part for drawing it: per piece the shape code and
    /// parameters, its axis (0 = design Y, 1 = design Z) and its centre in the design frame.
    pub fn pieces_flat(&self) -> Vec<[f64; 8]> {
        self.pieces()
            .iter()
            .map(|p| {
                let (k, a, b, c) = p.shape.code_params();
                let ax = match p.axis {
                    Axis::Y => 0.0,
                    Axis::Z => 1.0,
                };
                [k as f64, a, b, c, ax, p.at[0], p.at[1], p.at[2]]
            })
            .collect()
    }

    /// True for multi-piece engine parts.
    pub fn is_composite(&self) -> bool {
        matches!(self, PartShape::Crank { .. } | PartShape::Crank2 { .. } | PartShape::Rod { .. } | PartShape::Piston { .. })
    }

    /// Exact closed-form mass properties for a uniform density (kg/m³).
    pub fn mass_props(&self, density: f64) -> MassProps {
        use std::f64::consts::PI;
        if self.is_composite() {
            return composite_props(&self.pieces(), density);
        }
        let (volume, ixx, iyy, izz) = match *self {
            PartShape::Cylinder { r, h } => {
                let v = PI * r * r * h;
                let m = density * v;
                let t = m * (3.0 * r * r + h * h) / 12.0;
                (v, t, 0.5 * m * r * r, t)
            }
            PartShape::Tube { ro, ri, h } => {
                let v = PI * (ro * ro - ri * ri) * h;
                let m = density * v;
                let s = ro * ro + ri * ri;
                let t = m * (3.0 * s + h * h) / 12.0;
                (v, t, 0.5 * m * s, t)
            }
            PartShape::Block { x, y, z } => {
                let v = x * y * z;
                let m = density * v;
                (v, m * (y * y + z * z) / 12.0, m * (x * x + z * z) / 12.0, m * (x * x + y * y) / 12.0)
            }
            PartShape::Ball { r } => {
                let v = 4.0 / 3.0 * PI * r * r * r;
                let m = density * v;
                let i = 0.4 * m * r * r;
                (v, i, i, i)
            }
            PartShape::Hex { af, h } => {
                // Regular hexagon with side a = af/√3: area (3√3/2)a², polar moment per area (5/12)a².
                let a = af / 3f64.sqrt();
                let v = 1.5 * 3f64.sqrt() * a * a * h;
                let m = density * v;
                let t = m * (5.0 * a * a / 24.0 + h * h / 12.0);
                (v, t, m * 5.0 * a * a / 12.0, t)
            }
            PartShape::Crank { .. } | PartShape::Crank2 { .. } | PartShape::Rod { .. } | PartShape::Piston { .. } => unreachable!(),
        };
        MassProps { volume, mass: density * volume, com: [0.0; 3], inertia: [ixx, iyy, izz, 0.0, 0.0, 0.0] }
    }

    /// Collision shape. A tube collides as its outer cylinder for now
    /// (nothing can pass through its bore until concave collision arrives in Phase 3).
    pub fn collider(&self) -> SharedShape {
        match *self {
            PartShape::Cylinder { r, h } => SharedShape::cylinder(0.5 * h, r),
            PartShape::Tube { ro, h, .. } => SharedShape::cylinder(0.5 * h, ro),
            PartShape::Block { x, y, z } => SharedShape::cuboid(0.5 * x, 0.5 * y, 0.5 * z),
            PartShape::Ball { r } => SharedShape::ball(r),
            PartShape::Hex { af, h } => {
                let pts: Vec<Vector> = hex_ring(af)
                    .iter()
                    .flat_map(|&(x, z)| [Vector::new(x, -0.5 * h, z), Vector::new(x, 0.5 * h, z)])
                    .collect();
                SharedShape::convex_hull(&pts).expect("hex hull")
            }
            PartShape::Crank { .. } | PartShape::Crank2 { .. } | PartShape::Rod { .. } | PartShape::Piston { .. } => {
                // A loose engine part collides as its convex hull, centred on its centre of mass.
                let c = self.mass_props(1000.0).com;
                let (v, _) = self.mesh(24);
                let pts: Vec<Vector> = v.iter().map(|p| Vector::new(p[0] - c[0], p[1] - c[1], p[2] - c[2])).collect();
                SharedShape::convex_hull(&pts).expect("engine part hull")
            }
        }
    }

    /// Closed, outward-facing triangle mesh of the shape (`segments` around round shapes).
    pub fn mesh(&self, segments: usize) -> (Vec<[f64; 3]>, Vec<[u32; 3]>) {
        match *self {
            PartShape::Cylinder { r, h } => prism(&circle(r, segments), h),
            PartShape::Hex { af, h } => prism(&hex_ring(af), h),
            PartShape::Block { x, y, z } => {
                let (hx, hy, hz) = (0.5 * x, 0.5 * y, 0.5 * z);
                let v = vec![
                    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
                    [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
                ];
                let t = vec![
                    [0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4],
                    [3, 7, 6], [3, 6, 2], [0, 4, 7], [0, 7, 3], [1, 2, 6], [1, 6, 5],
                ];
                (v, t)
            }
            PartShape::Tube { ro, ri, h } => tube_mesh(ro, ri, h, segments),
            PartShape::Ball { r } => sphere_mesh(r, segments),
            PartShape::Crank { .. } | PartShape::Crank2 { .. } | PartShape::Rod { .. } | PartShape::Piston { .. } => {
                // The pieces do not overlap, so their meshes together enclose the part exactly.
                let mut v = Vec::new();
                let mut t = Vec::new();
                for p in self.pieces() {
                    let (pv, pt) = p.shape.mesh(segments);
                    let base = v.len() as u32;
                    v.extend(pv.into_iter().map(|q| p.map(q)));
                    t.extend(pt.into_iter().map(|tri| [tri[0] + base, tri[1] + base, tri[2] + base]));
                }
                (v, t)
            }
        }
    }
}

/// Mass properties of non-overlapping pieces: masses add, and each piece's
/// inertia moves to the common centre of mass by the parallel-axis theorem.
fn composite_props(pieces: &[Piece], density: f64) -> MassProps {
    let props: Vec<MassProps> = pieces.iter().map(|p| p.shape.mass_props(density)).collect();
    let volume: f64 = props.iter().map(|m| m.volume).sum();
    let mass: f64 = props.iter().map(|m| m.mass).sum();
    let mut c = [0.0; 3];
    for (p, m) in pieces.iter().zip(&props) {
        for (ck, at) in c.iter_mut().zip(p.at) {
            *ck += m.mass * at / mass;
        }
    }
    // Tensor entries [Ixx, Iyy, Izz, Ixy, Iyz, Ixz] about c.
    let mut i = [0.0; 6];
    for (p, m) in pieces.iter().zip(&props) {
        let own = p.moments(m);
        let d = [p.at[0] - c[0], p.at[1] - c[1], p.at[2] - c[2]];
        i[0] += own[0] + m.mass * (d[1] * d[1] + d[2] * d[2]);
        i[1] += own[1] + m.mass * (d[0] * d[0] + d[2] * d[2]);
        i[2] += own[2] + m.mass * (d[0] * d[0] + d[1] * d[1]);
        i[3] -= m.mass * d[0] * d[1];
        i[4] -= m.mass * d[1] * d[2];
        i[5] -= m.mass * d[0] * d[2];
    }
    MassProps { volume, mass, com: c, inertia: i }
}

fn circle(r: f64, n: usize) -> Vec<(f64, f64)> {
    (0..n)
        .map(|i| {
            let a = i as f64 / n as f64 * std::f64::consts::TAU;
            (r * a.cos(), -r * a.sin())
        })
        .collect()
}

fn hex_ring(af: f64) -> Vec<(f64, f64)> {
    // Vertices at radius af/√3, flats facing ±x.
    let rv = af / 3f64.sqrt();
    (0..6)
        .map(|i| {
            let a = (i as f64 * 60.0 + 30.0).to_radians();
            (rv * a.cos(), -rv * a.sin())
        })
        .collect()
}

/// Extrude a convex ring (x, z), ordered so the top face winds counter-clockwise seen from +Y.
fn prism(ring: &[(f64, f64)], h: f64) -> (Vec<[f64; 3]>, Vec<[u32; 3]>) {
    let n = ring.len() as u32;
    let mut v: Vec<[f64; 3]> = Vec::new();
    for &(x, z) in ring {
        v.push([x, -0.5 * h, z]);
    }
    for &(x, z) in ring {
        v.push([x, 0.5 * h, z]);
    }
    let (cb, ct) = (v.len() as u32, v.len() as u32 + 1);
    v.push([0.0, -0.5 * h, 0.0]);
    v.push([0.0, 0.5 * h, 0.0]);
    let mut t = Vec::new();
    for i in 0..n {
        let j = (i + 1) % n;
        t.push([ct, n + i, n + j]);
        t.push([cb, j, i]);
        t.push([i, j, n + j]);
        t.push([i, n + j, n + i]);
    }
    (v, t)
}

fn tube_mesh(ro: f64, ri: f64, h: f64, n: usize) -> (Vec<[f64; 3]>, Vec<[u32; 3]>) {
    let (o, i_) = (circle(ro, n), circle(ri, n));
    let n32 = n as u32;
    let mut v = Vec::new();
    for ring in [&o, &i_] {
        for &(x, z) in ring.iter() {
            v.push([x, -0.5 * h, z]);
        }
        for &(x, z) in ring.iter() {
            v.push([x, 0.5 * h, z]);
        }
    }
    let (ob, ot, ib, it) = (0, n32, 2 * n32, 3 * n32);
    let mut t = Vec::new();
    for i in 0..n32 {
        let j = (i + 1) % n32;
        t.push([ob + i, ob + j, ot + j]);
        t.push([ob + i, ot + j, ot + i]);
        t.push([ib + j, ib + i, it + i]);
        t.push([ib + j, it + i, it + j]);
        t.push([ot + i, ot + j, it + j]);
        t.push([ot + i, it + j, it + i]);
        t.push([ob + j, ob + i, ib + i]);
        t.push([ob + j, ib + i, ib + j]);
    }
    (v, t)
}

fn sphere_mesh(r: f64, n: usize) -> (Vec<[f64; 3]>, Vec<[u32; 3]>) {
    let rings = n.max(4) / 2;
    let segs = n.max(4);
    let mut v = vec![[0.0, r, 0.0]];
    for k in 1..rings {
        let phi = k as f64 / rings as f64 * std::f64::consts::PI;
        for i in 0..segs {
            let th = i as f64 / segs as f64 * std::f64::consts::TAU;
            v.push([r * phi.sin() * th.cos(), r * phi.cos(), -r * phi.sin() * th.sin()]);
        }
    }
    v.push([0.0, -r, 0.0]);
    let s = segs as u32;
    let bottom = v.len() as u32 - 1;
    let mut t = Vec::new();
    for i in 0..s {
        t.push([0, 1 + i, 1 + (i + 1) % s]);
    }
    for k in 0..(rings as u32 - 2) {
        let a = 1 + k * s;
        let b = a + s;
        for i in 0..s {
            let j = (i + 1) % s;
            t.push([a + i, b + i, b + j]);
            t.push([a + i, b + j, a + j]);
        }
    }
    let last = 1 + (rings as u32 - 2) * s;
    for i in 0..s {
        t.push([bottom, last + (i + 1) % s, last + i]);
    }
    (v, t)
}

/// Exact mass properties of a closed, outward-wound triangle mesh with uniform density.
pub fn mesh_mass_props(verts: &[[f64; 3]], tris: &[[u32; 3]], density: f64) -> MassProps {
    #[inline]
    fn sub(w0: f64, w1: f64, w2: f64) -> (f64, f64, f64, f64, f64, f64) {
        let t0 = w0 + w1;
        let f1 = t0 + w2;
        let t1 = w0 * w0;
        let t2 = t1 + w1 * t0;
        let f2 = t2 + w2 * f1;
        let f3 = w0 * t1 + w1 * t2 + w2 * f2;
        let g0 = f2 + w0 * (f1 + w0);
        let g1 = f2 + w1 * (f1 + w1);
        let g2 = f2 + w2 * (f1 + w2);
        (f1, f2, f3, g0, g1, g2)
    }
    let mut s = [0.0f64; 10];
    for t in tris {
        let [p0, p1, p2] = [verts[t[0] as usize], verts[t[1] as usize], verts[t[2] as usize]];
        let (a1, b1, c1) = (p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
        let (a2, b2, c2) = (p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]);
        let d0 = b1 * c2 - b2 * c1;
        let d1 = a2 * c1 - a1 * c2;
        let d2 = a1 * b2 - a2 * b1;
        let (f1x, f2x, f3x, g0x, g1x, g2x) = sub(p0[0], p1[0], p2[0]);
        let (_, f2y, f3y, g0y, g1y, g2y) = sub(p0[1], p1[1], p2[1]);
        let (_, f2z, f3z, g0z, g1z, g2z) = sub(p0[2], p1[2], p2[2]);
        s[0] += d0 * f1x;
        s[1] += d0 * f2x;
        s[2] += d1 * f2y;
        s[3] += d2 * f2z;
        s[4] += d0 * f3x;
        s[5] += d1 * f3y;
        s[6] += d2 * f3z;
        s[7] += d0 * (p0[1] * g0x + p1[1] * g1x + p2[1] * g2x);
        s[8] += d1 * (p0[2] * g0y + p1[2] * g1y + p2[2] * g2y);
        s[9] += d2 * (p0[0] * g0z + p1[0] * g1z + p2[0] * g2z);
    }
    let mult = [1.0 / 6.0, 1.0 / 24.0, 1.0 / 24.0, 1.0 / 24.0, 1.0 / 60.0, 1.0 / 60.0, 1.0 / 60.0, 1.0 / 120.0, 1.0 / 120.0, 1.0 / 120.0];
    for (v, m) in s.iter_mut().zip(mult) {
        *v *= m;
    }
    let volume = s[0];
    let c = [s[1] / volume, s[2] / volume, s[3] / volume];
    let ixx = s[5] + s[6] - volume * (c[1] * c[1] + c[2] * c[2]);
    let iyy = s[4] + s[6] - volume * (c[2] * c[2] + c[0] * c[0]);
    let izz = s[4] + s[5] - volume * (c[0] * c[0] + c[1] * c[1]);
    let ixy = -(s[7] - volume * c[0] * c[1]);
    let iyz = -(s[8] - volume * c[1] * c[2]);
    let ixz = -(s[9] - volume * c[2] * c[0]);
    MassProps {
        volume,
        mass: density * volume,
        com: c,
        inertia: [ixx, iyy, izz, ixy, iyz, ixz].map(|v| v * density),
    }
}

/// Principal moments and axes of an inertia tensor given as [Ixx, Iyy, Izz, Ixy, Iyz, Ixz]
/// (cyclic Jacobi rotations; exact to rounding, and well behaved when moments repeat, as
/// they do for anything round). Returns the moments and a proper rotation matrix whose
/// columns `axes[r][c]` (row r, column c) are the principal axes in the tensor's frame.
pub fn principal_axes(i: [f64; 6]) -> ([f64; 3], [[f64; 3]; 3]) {
    let mut a = [[i[0], i[3], i[5]], [i[3], i[1], i[4]], [i[5], i[4], i[2]]];
    let mut v = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    let scale = (i[0].abs() + i[1].abs() + i[2].abs()).max(1e-300);
    for _ in 0..64 {
        let off = a[0][1] * a[0][1] + a[0][2] * a[0][2] + a[1][2] * a[1][2];
        if off <= (1e-30 * scale) * (1e-30 * scale) || off.sqrt() <= 1e-15 * scale {
            break;
        }
        for (p, q) in [(0, 1), (0, 2), (1, 2)] {
            if a[p][q] == 0.0 {
                continue;
            }
            let theta = (a[q][q] - a[p][p]) / (2.0 * a[p][q]);
            let t = theta.signum() / (theta.abs() + (theta * theta + 1.0).sqrt());
            let c = 1.0 / (t * t + 1.0).sqrt();
            let s = t * c;
            for row in a.iter_mut() {
                let (kp, kq) = (row[p], row[q]);
                row[p] = c * kp - s * kq;
                row[q] = s * kp + c * kq;
            }
            let (rp, rq) = (a[p], a[q]);
            for k in 0..3 {
                a[p][k] = c * rp[k] - s * rq[k];
                a[q][k] = s * rp[k] + c * rq[k];
            }
            for row in v.iter_mut() {
                let (kp, kq) = (row[p], row[q]);
                row[p] = c * kp - s * kq;
                row[q] = s * kp + c * kq;
            }
        }
    }
    let det = v[0][0] * (v[1][1] * v[2][2] - v[1][2] * v[2][1]) - v[0][1] * (v[1][0] * v[2][2] - v[1][2] * v[2][0])
        + v[0][2] * (v[1][0] * v[2][1] - v[1][1] * v[2][0]);
    if det < 0.0 {
        for row in v.iter_mut() {
            row[2] = -row[2];
        }
    }
    ([a[0][0], a[1][1], a[2][2]], v)
}

/// Unit quaternion [x, y, z, w] of a proper rotation matrix m[row][col] (Shepperd's method).
pub fn quat_from_matrix(m: [[f64; 3]; 3]) -> [f64; 4] {
    let tr = m[0][0] + m[1][1] + m[2][2];
    let q = if tr > 0.0 {
        let s = (tr + 1.0).sqrt() * 2.0;
        [(m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s, 0.25 * s]
    } else if m[0][0] > m[1][1] && m[0][0] > m[2][2] {
        let s = (1.0 + m[0][0] - m[1][1] - m[2][2]).sqrt() * 2.0;
        [0.25 * s, (m[0][1] + m[1][0]) / s, (m[0][2] + m[2][0]) / s, (m[2][1] - m[1][2]) / s]
    } else if m[1][1] > m[2][2] {
        let s = (1.0 + m[1][1] - m[0][0] - m[2][2]).sqrt() * 2.0;
        [(m[0][1] + m[1][0]) / s, 0.25 * s, (m[1][2] + m[2][1]) / s, (m[0][2] - m[2][0]) / s]
    } else {
        let s = (1.0 + m[2][2] - m[0][0] - m[1][1]).sqrt() * 2.0;
        [(m[0][2] + m[2][0]) / s, (m[1][2] + m[2][1]) / s, 0.25 * s, (m[1][0] - m[0][1]) / s]
    };
    let n = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
    q.map(|c| c / n)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: f64, b: f64, rel: f64) -> bool {
        (a - b).abs() <= rel * b.abs().max(1e-30)
    }

    #[test]
    fn block_mesh_is_exact() {
        let s = PartShape::Block { x: 0.06, y: 0.04, z: 0.03 };
        let (v, t) = s.mesh(0);
        let a = s.mass_props(2700.0);
        let b = mesh_mass_props(&v, &t, 2700.0);
        assert!(close(a.volume, b.volume, 1e-12));
        for k in 0..3 {
            assert!(close(a.inertia[k], b.inertia[k], 1e-10));
        }
        assert!(b.inertia[3].abs() < 1e-15 && b.com[0].abs() < 1e-15);
    }

    #[test]
    fn hex_mesh_is_exact() {
        let s = PartShape::Hex { af: 0.024, h: 0.1 };
        let (v, t) = s.mesh(0);
        let a = s.mass_props(7850.0);
        let b = mesh_mass_props(&v, &t, 7850.0);
        assert!(close(a.volume, b.volume, 1e-12));
        for k in 0..3 {
            assert!(close(a.inertia[k], b.inertia[k], 1e-9), "{k}: {} vs {}", a.inertia[k], b.inertia[k]);
        }
    }

    #[test]
    fn engine_parts_match_their_meshes() {
        for s in [
            PartShape::Crank { throw: 0.027, rj: 0.0125, lp: 0.022 },
            PartShape::Rod { len: 0.084, rp: 0.01125, w: 0.02 },
            PartShape::Piston { d: 0.0679, ch: 0.028, rw: 0.0084 },
        ] {
            assert!(s.is_valid(), "{s:?}");
            let a = s.mass_props(7850.0);
            let (v, t) = s.mesh(720);
            let b = mesh_mass_props(&v, &t, 7850.0);
            assert!(close(a.volume, b.volume, 2e-4), "{s:?} vol {} vs {}", a.volume, b.volume);
            for k in 0..3 {
                assert!(close(a.inertia[k], b.inertia[k], 5e-4), "{s:?} I{k} {} vs {}", a.inertia[k], b.inertia[k]);
                assert!((a.com[k] - b.com[k]).abs() < 1e-6, "{s:?} com{k}");
            }
            // Principal axes stay along the design axes (no products of inertia).
            for k in 3..6 {
                assert!(a.inertia[k].abs() < 1e-12 * a.mass, "{s:?} product {k}");
            }
        }
        // The counterweights balance the crank: centre of mass on the axis.
        let c = PartShape::Crank { throw: 0.027, rj: 0.0125, lp: 0.022 }.mass_props(7850.0).com;
        assert!(c[0].abs() < 1e-12 && c[1].abs() < 1e-12 && c[2].abs() < 1e-12, "{c:?}");
    }

    #[test]
    fn round_shapes_converge() {
        for s in [
            PartShape::Cylinder { r: 0.01, h: 0.2 },
            PartShape::Tube { ro: 0.02, ri: 0.015, h: 0.05 },
            PartShape::Ball { r: 0.02 },
        ] {
            let (v, t) = s.mesh(720);
            let a = s.mass_props(1000.0);
            let b = mesh_mass_props(&v, &t, 1000.0);
            assert!(close(a.volume, b.volume, 2e-4), "{s:?} vol {} vs {}", a.volume, b.volume);
            for k in 0..3 {
                assert!(close(a.inertia[k], b.inertia[k], 5e-4), "{s:?} I{k}");
            }
        }
    }
}
