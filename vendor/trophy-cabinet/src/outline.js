// The edges of a solid, for drawing it as a line drawing - worked out from its faces, not from its triangles.
//
// three's EdgesGeometry draws an edge wherever a triangle has no neighbour sharing that exact edge. A solid that has
// had joints cut out of it (three-bvh-csg) is full of such places in the middle of flat faces: the cut leaves
// triangles that meet part-way along each other's sides. Every one shows as a line across the face.
//
// Here a face is every triangle lying in one plane. Its outline is what is left of the triangles' sides once those
// shared by two triangles of the face - wholly or over part of their length - have cancelled. An outline shared with a
// neighbouring face that is nearly in the same plane (the short flats a rounded corner is made of) is not drawn.
//
// Vertices are 32-bit floats: at a metre from the origin they are good to about 0.0001 mm, so nothing here is
// compared by direction or by rounding. A triangle is in a plane, and a side on a line, when its corners lie on it
// to within NEAR; the biggest triangles and longest sides are placed first, so they are what define the planes and lines.
import * as THREE from "three";

const NEAR = 5e-3;               // mm: a point this close to a plane or a line is on it
const JOIN = 2e-3;               // mm: two points this close along a line are the same point
const FACING = 0.9;              // cos: a triangle joins a plane only if it faces the same way, near enough

/** Stretches of a line where what covers it does not cancel. segs: [from, to, what]; keep(list of what) says whether a
 *  stretch covered by those is drawn. Returns [[from, to], ...], touching stretches joined. */
function stretches(segs, keep) {
  const stops = segs.flatMap((s) => [s[0], s[1]]).sort((p, q) => p - q).filter((t, i, all) => i === 0 || t - all[i - 1] > JOIN), out = [];
  for (let i = 0; i + 1 < stops.length; i++) {
    const mid = (stops[i] + stops[i + 1]) / 2;
    if (!keep(segs.filter((s) => s[0] < mid && mid < s[1]).map((s) => s[2]))) continue;
    if (out.length && Math.abs(out[out.length - 1][1] - stops[i]) <= JOIN) out[out.length - 1][1] = stops[i + 1]; else out.push([stops[i], stops[i + 1]]);
  }
  return out;
}

/** Sort sides into lines: each side { a, b } (Vector3) joins the first line both its ends lie on, or starts one.
 *  Returns [{ p, dir, segs: [[from, to, side]] }]. Longest first, so the long sides set the lines. */
function intoLines(sides) {
  const lines = [], v = new THREE.Vector3(), w = new THREE.Vector3();
  const off = (L, q) => v.subVectors(q, L.p).cross(L.dir).length(), along = (L, q) => w.subVectors(q, L.p).dot(L.dir);
  for (const s of [...sides].sort((p, q) => q.len - p.len)) {
    let L = lines.find((l) => off(l, s.a) < NEAR && off(l, s.b) < NEAR);
    if (!L) lines.push(L = { p: s.a.clone(), dir: s.b.clone().sub(s.a).normalize(), segs: [] });
    const t0 = along(L, s.a), t1 = along(L, s.b);
    L.segs.push([Math.min(t0, t1), Math.max(t0, t1), { ...s, way: t1 > t0 ? 1 : -1 }]);
  }
  return lines;
}

/** A solid's edges as line segments (a BufferGeometry for THREE.LineSegments). Faces that meet at less than
 *  `angle` degrees are one smooth surface: no line between them. */
export function faceOutlines(geometry, angle = 30) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry, pos = g.attributes.position, tris = [];
  for (let i = 0; i < pos.count; i += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(pos, i), b = new THREE.Vector3().fromBufferAttribute(pos, i + 1), c = new THREE.Vector3().fromBufferAttribute(pos, i + 2);
    const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)), twice = n.length();
    if (twice > 1e-7) tris.push({ a, b, c, n: n.divideScalar(twice), twice });
  }
  // faces: the biggest triangles first, each joining the first plane all its corners lie on
  const planes = [];
  for (const t of tris.sort((p, q) => q.twice - p.twice)) {
    const on = (P, q) => Math.abs(P.n.dot(q) - P.d) < NEAR;
    let P = planes.find((p) => p.n.dot(t.n) > FACING && on(p, t.a) && on(p, t.b) && on(p, t.c));
    if (!P) planes.push(P = { n: t.n, d: t.n.dot(t.a), sides: [] });
    for (const [p, q] of [[t.a, t.b], [t.b, t.c], [t.c, t.a]]) { const len = p.distanceTo(q); if (len > JOIN) P.sides.push({ a: p, b: q, len }); }
  }
  // each face's outline: its triangles' sides, less every stretch run both ways (shared by two triangles of the face)
  const outline = [];
  for (const P of planes) for (const L of intoLines(P.sides))
    for (const [t0, t1] of stretches(L.segs, (list) => list.reduce((sum, s) => sum + s.way, 0) !== 0)) {
      const a = L.p.clone().addScaledVector(L.dir, t0), b = L.p.clone().addScaledVector(L.dir, t1);
      outline.push({ a, b, len: t1 - t0, n: P.n });
    }
  // an edge: where the faces meeting along a line turn by more than the angle (or only one face reaches it)
  const smooth = Math.cos(THREE.MathUtils.degToRad(angle)), drawn = [];
  for (const L of intoLines(outline))
    for (const [t0, t1] of stretches(L.segs, (list) => list.length === 1 || (list.length > 1 && !list.some((p, j) => list.some((q, k) => k > j && p.n.dot(q.n) > smooth))))) {
      const a = L.p.clone().addScaledVector(L.dir, t0), b = L.p.clone().addScaledVector(L.dir, t1);
      drawn.push(a.x, a.y, a.z, b.x, b.y, b.z);
    }
  const edges = new THREE.BufferGeometry();
  edges.setAttribute("position", new THREE.Float32BufferAttribute(drawn, 3));
  return edges;
}
