//! Part shapes and their mass properties.
//!
//! Two independent routes, which the validation suite checks against each other:
//! 1. exact closed-form formulas for primitive stock shapes, and
//! 2. exact polyhedral integration of any closed triangle mesh
//!    (D. Eberly, "Polyhedral Mass Properties (Revisited)", after Mirtich 1996).
//! Custom CAD parts (Phase 13) will use route 2.

use parry3d_f64::math::Vector;
use parry3d_f64::shape::SharedShape;

/// Stock shapes available in Sprint 1. Every round shape has its axis along local +Y.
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
        }
    }

    /// Exact closed-form mass properties for a uniform density (kg/m³).
    pub fn mass_props(&self, density: f64) -> MassProps {
        use std::f64::consts::PI;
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
        }
    }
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
