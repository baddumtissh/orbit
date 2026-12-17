// Export for Fusion. Turns the model as it stands (kept adjustments applied) into a BuildPlan - studio-systems'
// geometry contract (packages/configurator-core/src/buildplan.ts there, contract 0.1.0): a flat list of solid
// primitives in cm that the nidus add-in (studio-systems/fusion/nidus, called BuildPlanImporter until 2026-12) rebuilds as native Fusion bodies ("Import Build Plan").
//
// A SketchUp model is surfaces, not solids, so each part is only exported when its faces describe a primitive
// exactly: a box, an upright cylinder, or an upright prism / taper (same or different outline top and bottom).
// Nothing is approximated. A flat face (no thickness) or a freeform mesh is left out and listed with the reason.
// Parts made in the viewer say what they are: a sheet goes in as its outline, stood up by one turn; a turned part is
// left out, because the add-in's importer builds no lathe (the contract has one).
//
// Parts cut from sheet. A part marked as board (the `stock` adjustment, src/edits.js) goes out as the add-in's
// "Flatten & Nest" wants a sheet good (fusion/nidus/studio_nesting.py in studio-systems): kind "panel",
// thickness along its thinnest axis, and its joints as meta.cuts. That is the part AS CUT, which is not always the
// part as finished:
//   - a board standing on edge goes out as its plain rectangle. Shaping of its upright edges (a carcass whose
//     outside corners are rounded) cannot be cut from the face of a flat sheet; it is listed as work after assembly,
//     and the outline it is rounded against goes along as meta.finishedOutline ({ rect: [X0, Y0, X1, Y1], radius },
//     cm, in plan) so that a drawing of the assembly can show the part as it ends up. The add-in ignores it.
//   - where two boards run into each other, the model has drawn a joint as an overlap. The board the overlap goes
//     right through the thickness of keeps its end as a tongue; the other gets the overlap as a rebate. An overlap
//     that says neither (both right through, or neither) is reported as a clash and nothing is cut.
// A rebate follows the board that sits in it. Where that board is rounded after assembly (meta.finishedOutline), the
// rebate is cut to the same rounding, not square past it: its straight run stays a box, and each end that the rounding
// bites into goes along as an outline in meta.pockets ({ outline: [[x, y], ...], z0, depth } in the board's own frame).
// A box is all the contract's meta.cuts can say, so the add-in cuts the straight runs and, as it stands, not those
// corner pieces; the build view and the STEP file cut both. The report says so on each such board.
//
// Tongue-and-slot joints (the `tongues` adjustment). The board with the tongues stands on edge against the face of the
// other: it goes out as its face outline - the rectangle with the tongues on that edge - as an extrude stood up by one
// turn (-90 about Y for a board whose thickness runs across the plan's X, the frame the add-in flattens exactly with
// its joints; +90 about X for one whose thickness runs along Y, which it flattens with its joints from nidus build 136 on, and as an outline only before). Its rebates are
// re-said in that frame. The other board gets a slot right through it for each tongue. A slot cut by a round cutter
// has round corners and a tongue has square ones: nothing here eases either, that is for the workshop to decide.
//
// Dog bones (the `dog_bones` adjustment) ease that for the slots: a round hole at each slot corner, centred so that
// its edge passes through the corner, in the contract's own `holes` (round, right through) - the add-in's pockets are
// rectangles, and its CAM drills a round hole with the drill of exactly that diameter.
// And for the tongues: a half-circle bite out of the outline at each tongue's root, through the inside corner. It is
// in the outline, not a hole, because the outline is what the add-in keeps of a board however it is turned.
//
// A part let into a board (the `set_in` adjustment: neon set flush into a top). The board is cut away where the part
// sits in it: an outline in meta.pockets for each piece of the part, as deep as the two overlap. Like the rounded
// ends of rebates, these are outlines, which the add-in does not cut as it stands.
//
// A round ring marked as board goes out as one board: its outside as the outline, its middle as a round hole right
// through (the contract's `holes`), not as the four corner pieces a ring is otherwise written as.
//
// Letters cut from sheet (a graphic with relief) marked as board go out one panel per letter: its outline as an
// extrude, stood on the face it is fixed to by one turn. The contract's extrude is one outline, so the opening inside
// a letter (the bowl of a P) cannot be said in it: it goes along as meta.innerOutlines, which the build view and
// the STEP file cut and the add-in, as it stands, does not. The report says so for each such letter.
//
// Parts that are not built. A part marked `not_built` (the trophy in a trophy cabinet) is on show, not made with the
// cabinet: it is left out of the file altogether - not exported, not listed as left out - and only counted.
//
// The studio render asks for the plan without this (the parts as finished); "Export for Fusion" asks for it with.
//
// Frames. Viewer: mm, x = width, y = up, z = depth (negative = back). BuildPlan / Fusion: cm, X = width,
// Y = depth (front at 0, back positive), Z = up - the same axes the SketchUp file was drawn in.
import * as THREE from "three";
import { ConvexGeometry } from "three/examples/jsm/geometries/ConvexGeometry.js";
import { ownMeshes, shown, worldBox, frameCorners, frameOutlines, frameGap, frameIsRound, filleted, plateFrame, WOODS, RELIEF_CURVE_STEPS, CHAMFER_FACES, CHAMFER_EDGES } from "./edits.js";
import { surfaceOf } from "./surface.js";

export const CONTRACT = "0.1.0";
const TOL = 0.05;                // mm: how exactly points must sit on a plane / corner to count
const MAX_POINTS = 20000;        // a part with more vertices than this is a freeform mesh; it is not analysed
const ROUND_MIN_SIDES = 12;      // a regular outline with at least this many sides is a circle
const ROUND_TOL = 0.01;          // ...whose vertices are within 1% of one radius
const KIND = "solid";            // not one of the importer's sheet-good kinds (panel / brace / shelf / plinth), so "Flatten & Nest" leaves these alone
const PANEL = "panel";           // ...and this is one of them: a part cut from sheet
const THICK_TOL = 0.1;           // mm: how closely a part's thinnest size must match its board
const DISC_TOL = 0.001;          // cm: the flats a disc's edge is written as stay this close to the true circle
const JOIN_MIN = 0.5;            // mm: boards that share less than this in any direction only touch

const cm = (mm) => Math.round(mm * 100) / 1000;                       // mm -> cm, to 0.001 mm
const plan3 = (x, y, z) => [cm(x), cm(-z), cm(y)];                    // viewer point -> BuildPlan point
const r1 = (n) => Math.round(n * 10) / 10;

function hull(points) {                                               // convex outline, counter-clockwise
  const p = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (list) => { const h = []; for (const q of list) { while (h.length >= 2 && cross(h[h.length - 2], h[h.length - 1], q) <= 1e-9) h.pop(); h.push(q); } h.pop(); return h; };
  return p.length < 3 ? p : [...half(p), ...half([...p].reverse())];
}
function onOutline(pt, loop) {                                        // is a point on the outline (not inside it)?
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i], b = loop[(i + 1) % loop.length], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
    const t = ((pt[0] - a[0]) * dx + (pt[1] - a[1]) * dy) / (len * len);
    if (t >= -1e-6 && t <= 1 + 1e-6 && Math.abs((pt[0] - a[0]) * dy - (pt[1] - a[1]) * dx) / len <= TOL) return true;
  }
  return false;
}
function circle(loop) {                                               // { c, r } when the outline is a regular many-sided polygon
  if (loop.length < ROUND_MIN_SIDES) return null;
  const c = [loop.reduce((s, p) => s + p[0], 0) / loop.length, loop.reduce((s, p) => s + p[1], 0) / loop.length];
  const d = loop.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])), r = d.reduce((s, v) => s + v, 0) / d.length;
  return (Math.max(...d) - Math.min(...d)) / r <= ROUND_TOL ? { c, r } : null;
}

/** World-space points of a part's own faces, de-duplicated. null = too many to be a primitive. */
function points(meshes) {
  const seen = new Map(), v = new THREE.Vector3();
  let n = 0;
  for (const m of meshes) { n += m.geometry.attributes.position.count; if (n > MAX_POINTS) return null; }
  for (const m of meshes) {
    const pos = m.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); seen.set(`${Math.round(v.x * 100)},${Math.round(v.y * 100)},${Math.round(v.z * 100)}`, [v.x, v.y, v.z]); }
  }
  return [...seen.values()];
}

/** Do all the points lie in one plane, at any tilt? (A single tilted face has four of its bounding box's corners,
 *  so being thin along an axis is not the test.) */
function coplanar(pts) {
  const a = pts[0], sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const cross = (u, w) => [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], len = (u) => Math.hypot(u[0], u[1], u[2]);
  const b = pts.reduce((best, p) => (len(sub(p, a)) > len(sub(best, a)) ? p : best), a);
  let n = null, most = 0;
  for (const p of pts) { const c = cross(sub(b, a), sub(p, a)), l = len(c); if (l > most) { most = l; n = c.map((v) => v / l); } }
  if (!n || most < 1e-6) return true;                                  // every point on one line
  return pts.every((p) => { const d = sub(p, a); return Math.abs(d[0] * n[0] + d[1] * n[1] + d[2] * n[2]) <= TOL; });
}

/** The primitive a set of points describes exactly, or { why } when they describe none. */
function primitive(pts) {
  const lo = [0, 1, 2].map((a) => Math.min(...pts.map((p) => p[a]))), hi = [0, 1, 2].map((a) => Math.max(...pts.map((p) => p[a])));
  const size = hi.map((v, a) => v - lo[a]), sizeMm = [size[0], size[2], size[1]].map(r1);       // width, depth, height
  if (Math.min(...size) < TOL || coplanar(pts)) return { why: "flat", sizeMm };
  const at = (v, a) => Math.abs(v - lo[a]) <= TOL || Math.abs(v - hi[a]) <= TOL;
  const corners = new Set(pts.map((p) => [0, 1, 2].map((a) => (Math.abs(p[a] - hi[a]) <= TOL ? 1 : 0)).join("")));
  if (corners.size === 8 && pts.every((p) => at(p[0], 0) && at(p[1], 1) && at(p[2], 2)))                // all eight corners, and nothing else
    return { as: "box", sizeMm, solid: { kind: "box", size: [cm(size[0]), cm(size[2]), cm(size[1])] }, position: plan3(lo[0], lo[1], hi[2]) };
  if (!pts.every((p) => at(p[1], 1))) return { why: "freeform", sizeMm };                         // faces at more than two heights
  const layer = (y) => pts.filter((p) => Math.abs(p[1] - y) <= TOL).map((p) => [p[0], -p[2]]);    // outline in plan X, Y (mm)
  const low = layer(lo[1]), high = layer(hi[1]), bottom = hull(low), top = hull(high);
  if (bottom.length < 3 || top.length < 3) return { why: "freeform", sizeMm };
  if (!low.every((p) => onOutline(p, bottom)) || !high.every((p) => onOutline(p, top))) return { why: "concave", sizeMm };
  const cb = circle(bottom), ct = circle(top), h = cm(size[1]), position = [0, 0, cm(lo[1])], toCm = (loop) => loop.map((p) => [cm(p[0]), cm(p[1])]);
  if (cb && ct && Math.abs(cb.r - ct.r) <= cb.r * ROUND_TOL && Math.hypot(cb.c[0] - ct.c[0], cb.c[1] - ct.c[1]) <= TOL)
    return { as: "cylinder", sizeMm, solid: { kind: "cylinder", radius: cm(cb.r), height: h, axis: [0, 0, 1] }, position: [cm(cb.c[0]), cm(cb.c[1]), cm(lo[1])] };
  if (bottom.length === top.length && top.every((p) => bottom.some((q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= TOL)))
    return { as: "extrude", sizeMm, solid: { kind: "extrude", profile: toCm(bottom), height: h }, position };
  // a taper: start the top outline at the corner nearest the bottom outline's first corner, so Fusion lofts them without a twist
  const first = top.reduce((best, p, i) => (Math.hypot(p[0] - bottom[0][0], p[1] - bottom[0][1]) < Math.hypot(top[best][0] - bottom[0][0], top[best][1] - bottom[0][1]) ? i : best), 0);
  return { as: "loft", sizeMm, solid: { kind: "loft", bottom: toCm(bottom), top: toCm([...top.slice(first), ...top.slice(0, first)]), z0: 0, z1: h }, position };
}

/** A cylinder added by an adjustment, lying along any axis: read from where it is now (it may have been moved since). */
function addedCylinder(mesh) {
  const box = new THREE.Box3().setFromObject(mesh), c = { axis: mesh.userData.change.axis, min: box.min.toArray(), max: box.max.toArray() };
  const size = c.max.map((v, i) => v - c.min[i]), sizeMm = [size[0], size[2], size[1]].map(r1);
  const a = { x: 0, y: 1, z: 2 }[c.axis], [p, q] = [0, 1, 2].filter((i) => i !== a), mid = c.min.map((v, i) => (v + c.max[i]) / 2);
  if (Math.abs(size[p] - size[q]) > TOL) return { why: "oval", sizeMm };
  const base = [...mid]; base[a] = a === 2 ? c.max[2] : c.min[a];                                  // viewer z runs backwards against plan Y
  return { as: "cylinder", sizeMm, solid: { kind: "cylinder", radius: cm(size[p] / 2), height: cm(size[a]), axis: [[1, 0, 0], [0, 0, 1], [0, 1, 0]][a] }, position: plan3(...base) };
}

/** A sheet added by an adjustment: its outline as an extrude, stood where it is by a turn about one axis. */
function addedPlate(mesh) {
  const c = mesh.userData.change, f = plateFrame(c), outline = filleted(c.outline), box = new THREE.Box3().setFromObject(mesh), size = box.getSize(new THREE.Vector3()), sizeMm = [size.x, size.z, size.y].map(r1);
  const e = mesh.matrixWorld.elements, moved = new THREE.Vector3(e[12], e[13], e[14]);
  if ([e[0] - 1, e[1], e[2], e[4], e[5] - 1, e[6], e[8], e[9], e[10] - 1].some((v) => Math.abs(v) > 1e-6)) return { why: "stretched", sizeMm };
  // the sheet's own axes in the plan's frame, as the three turns the contract carries (about X, then Y, then Z)
  const P = (d) => new THREE.Vector3(d.x, -d.z, d.y), turn = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(P(f.u), P(f.v), P(f.n)), "XYZ");
  const deg = [turn.x, turn.y, turn.z].map((a) => Math.round(THREE.MathUtils.radToDeg(a) * 1e4) / 1e4 || 0);
  if (deg.filter((a) => a !== 0).length > 1) return { why: "tilted", sizeMm };
  const o = f.o.add(moved);
  return { as: "sheet", sizeMm, solid: { kind: "extrude", profile: outline.map(([x, y]) => [cm(x), cm(y)]), height: cm(c.thickness) }, position: plan3(o.x, o.y, o.z), rotationDeg: deg };
}

/** A circle (centre and radius in plan cm) as an outline of short flats that stay within DISC_TOL of it. */
function circleProfile(cx, cy, r) {
  const flats = Math.ceil(Math.PI / Math.acos(1 - DISC_TOL / r));
  return Array.from({ length: flats }, (_, i) => [cm((cx + r * Math.cos(2 * Math.PI * i / flats)) * 10), cm((cy + r * Math.sin(2 * Math.PI * i / flats)) * 10)]);
}

/** A part marked as board, as it is cut from the sheet: { solid, position, lo, size, t, squared } in plan cm, or
 *  { why } when it cannot be a panel. lo / size = its box, t = its thickness axis (0 X, 1 Y, 2 Z). */
function asCut(res, obj, stock) {
  // a part whose corners were rounded is cut from the block it was before (the rounding stops just short of the block's ends)
  const sq = obj.userData.round && obj.userData.round.square, b = sq ? new THREE.Box3(new THREE.Vector3(sq[0], sq[1], sq[2]), new THREE.Vector3(sq[3], sq[4], sq[5])).applyMatrix4(obj.matrixWorld) : worldBox(obj);
  const lo = plan3(b.min.x, b.min.y, b.max.z), size = [cm(b.max.x - b.min.x), cm(b.max.z - b.min.z), cm(b.max.y - b.min.y)];
  const t = size.indexOf(Math.min(...size));
  if (Math.abs(size[t] * 10 - stock.thickness) > THICK_TOL) return { why: `it is ${r1(size[t] * 10)} mm thick, not the ${stock.thickness} mm of its board` };
  if (res.as === "box") return { solid: res.solid, position: res.position, lo, size, t, squared: false };
  if (res.as === "cylinder" && t === 2 && res.solid.axis[2] === 1) {                                 // a disc lying flat: its circle as an outline, in short flats like any rounded corner
    const r = res.solid.radius, [cx, cy, z0] = res.position;
    return { solid: { kind: "extrude", profile: circleProfile(cx, cy, r), height: res.solid.height }, position: [0, 0, z0], lo, size, t, squared: false, discMm: r1(r * 20) };
  }
  if (res.as === "sheet" && t === 2 && !(res.rotationDeg || []).some(Boolean)) {                      // a sheet made here, lying flat and unturned: cut to its outline, which is said where it lies
    const outline = res.solid.profile.map(([x, y]) => [cm((x + res.position[0]) * 10), cm((y + res.position[1]) * 10)]);
    return { solid: { kind: "extrude", profile: outline, height: res.solid.height }, position: [0, 0, res.position[2]], lo, size, t, squared: false, outline };
  }
  if (res.as === "sheet" && t !== 2) {                                                               // a sheet made here, standing: cut to its outline (a drawer back notched at its bottom corners)
    const d = res.rotationDeg || [0, 0, 0], frame = t === 1 ? d[0] === 90 && !d[1] && !d[2] : d[1] === -90 && !d[0] && !d[2];
    if (!frame) return { why: "it is a standing sheet drawn the other way round: its front must look to the front (thickness front to back) or to the left with its outline's up running to the back (thickness left to right)" };
    // its outline in the frame a standing board is written in (see standUp): x across (or up), y up (or front to back), from the corner of its box
    const off = t === 1 ? [res.position[0] - lo[0], res.position[2] - lo[2]] : [res.position[2] - lo[2], res.position[1] - lo[1]];
    return { solid: { kind: "box", size }, position: lo, lo, size, t, squared: false, stood: res.solid.profile.map(([x, y]) => [cm((x + off[0]) * 10), cm((y + off[1]) * 10)]) };
  }
  if (res.as !== "extrude") return { why: "it is not a flat board (a taper, a cylinder on its side or a tilted sheet)" };
  if (t === 2) return { solid: res.solid, position: res.position, lo, size, t, squared: false };       // lying flat: its outline is its face, cut as drawn
  // standing on edge: its face is a rectangle whatever its outline in plan; anything else in plan is edge shaping
  const area = Math.abs(res.solid.profile.reduce((sum, p, i, loop) => { const q = loop[(i + 1) % loop.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  return { solid: { kind: "box", size }, position: lo, lo, size, t, squared: size[0] * size[1] - area > 1e-6 };
}

/** Letters cut from sheet, as they stand on their face: { position, rotationDeg, shapes: [{ colour, outer, holes }] }
 *  with outlines in cm in the letters' own plane (x to the right, y up, as seen from the front), left to right; or
 *  { why }. */
function cutLetters(model, obj) {
  const c = obj.userData.change, art = model.artwork && model.artwork.get(c.image);
  if (!art) return { why: "letters" };
  const k = c.width / (art.max.x - art.min.x), cx = (art.min.x + art.max.x) / 2, cy = (art.min.y + art.max.y) / 2;
  const loop = (curve) => { const pts = curve.getPoints(RELIEF_CURVE_STEPS).map((p) => [cm(k * (p.x - cx)), cm(-k * (p.y - cy))]);          // artwork y runs down
    return pts.filter((p, i) => { const q = pts[(i + 1) % pts.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; }); };
  const e = obj.matrixWorld.elements, r = new THREE.Vector3(e[0], e[1], e[2]), u = new THREE.Vector3(e[4], e[5], e[6]), n = new THREE.Vector3(e[8], e[9], e[10]);
  if ([r, u, n].some((d) => Math.abs(d.length() - 1) > 1e-6)) return { why: "stretched" };
  const P = (d) => new THREE.Vector3(d.x, -d.z, d.y), turn = new THREE.Euler().setFromRotationMatrix(new THREE.Matrix4().makeBasis(P(r), P(u), P(n)), "XYZ");
  const deg = [turn.x, turn.y, turn.z].map((a) => Math.round(THREE.MathUtils.radToDeg(a) * 1e4) / 1e4 || 0);
  if (deg.filter((a) => a !== 0).length > 1) return { why: "tilted" };
  const shapes = art.pieces.flatMap((piece) => piece.shapes.map((sh) => ({ colour: piece.colour, outer: loop(sh), holes: sh.holes.map(loop) })));
  shapes.sort((a, b) => Math.min(...a.outer.map((p) => p[0])) - Math.min(...b.outer.map((p) => p[0])));
  return { position: plan3(e[12], e[13], e[14]), rotationDeg: deg, shapes };
}

const ROUND_FLATS = 128;          // flats in a full circle when a rounded rebate corner is written as an outline

/** A rebate box (lo, size in plan cm, lying in the plan's X-Y) cut back to a rounded outline { rect, radius }: the box
 *  shortened to where the rounding starts, and the piece inside each rounded corner as an outline [[x, y], ...].
 *  A corner the box does not reach past the rounding of, or reaches in a way a shorter box cannot say, is left as it is. */
function roundedRebate(lo, size, outline) {
  const [X0, Y0, X1, Y1] = outline.rect, r = outline.radius, box = { x0: lo[0], y0: lo[1], x1: lo[0] + size[0], y1: lo[1] + size[1] }, corners = [];
  for (const [cx, sx] of [[X0, 1], [X1, -1]]) for (const [cy, sy] of [[Y0, 1], [Y1, -1]]) {
    const sq = { x0: Math.min(cx, cx + sx * r), x1: Math.max(cx, cx + sx * r), y0: Math.min(cy, cy + sy * r), y1: Math.max(cy, cy + sy * r) }, ox = cx + sx * r, oy = cy + sy * r;
    const S = { x0: Math.max(box.x0, sq.x0), x1: Math.min(box.x1, sq.x1), y0: Math.max(box.y0, sq.y0), y1: Math.min(box.y1, sq.y1) };
    if (S.x1 - S.x0 < 1e-6 || S.y1 - S.y0 < 1e-6) continue;                                           // the rebate does not come into this corner
    if ([[S.x0, S.y0], [S.x1, S.y0], [S.x1, S.y1], [S.x0, S.y1]].every(([x, y]) => Math.hypot(x - ox, y - oy) <= r + 1e-9)) continue;   // ...or stays inside the rounding
    const acrossY = Math.abs(S.y0 - box.y0) < 1e-9 && Math.abs(S.y1 - box.y1) < 1e-9, acrossX = Math.abs(S.x0 - box.x0) < 1e-9 && Math.abs(S.x1 - box.x1) < 1e-9;
    if (acrossY && Math.abs(S.x0 - box.x0) < 1e-9) box.x0 = S.x1; else if (acrossY && Math.abs(S.x1 - box.x1) < 1e-9) box.x1 = S.x0;
    else if (acrossX && Math.abs(S.y0 - box.y0) < 1e-9) box.y0 = S.y1; else if (acrossX && Math.abs(S.y1 - box.y1) < 1e-9) box.y1 = S.y0;
    else continue;                                                                                   // not at an end of the rebate: left square
    // the corner's circle as a polygon, clipped to the piece of the rebate in this corner
    let poly = Array.from({ length: ROUND_FLATS }, (_, i) => [ox + r * Math.cos(2 * Math.PI * i / ROUND_FLATS), oy + r * Math.sin(2 * Math.PI * i / ROUND_FLATS)]);
    for (const [axis, limit, keepBelow] of [[0, S.x0, false], [0, S.x1, true], [1, S.y0, false], [1, S.y1, true]]) {
      const inside = (p) => (keepBelow ? p[axis] <= limit + 1e-12 : p[axis] >= limit - 1e-12), next = [];
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i], q = poly[(i + 1) % poly.length], pin = inside(p), qin = inside(q);
        if (pin) next.push(p);
        if (pin !== qin) { const t = (limit - p[axis]) / (q[axis] - p[axis]); next.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]); }
      }
      poly = next;
    }
    if (poly.length >= 3) corners.push(poly);
  }
  return { lo: [box.x0, box.y0, lo[2]], size: [box.x1 - box.x0, box.y1 - box.y0, size[2]], corners };
}

/** Joints between boards: every overlap of two panels becomes a rebate in one of them, or a clash. */
/** The part of an outline (plan cm) that lies inside a rectangle x0..x1, y0..y1: its box [x0, y0, x1, y1] when that part
 *  is itself a rectangle, null when nothing of the outline is in there, undefined when it is some other shape. */
function outlineIn(outline, x0, y0, x1, y1) {
  let poly = outline;
  for (const [a, lim, keep] of [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]]) {                    // cut down one side of the rectangle at a time
    const inside = (p) => (p[a] - lim) * keep >= -1e-9, next = [];
    poly.forEach((p, i) => {
      const q = poly[(i + 1) % poly.length], pin = inside(p), qin = inside(q);
      if (pin) next.push(p);
      if (pin !== qin) { const f = (lim - p[a]) / (q[a] - p[a]); next.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]); }
    });
    poly = next;
    if (poly.length < 3) return null;
  }
  // an edge of the outline that runs along a side of the rectangle is left behind as a spike with no width (out and straight back): take those off
  for (let again = true; again && poly.length >= 3;) {
    again = false;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[(i + poly.length - 1) % poly.length], q = poly[i], r = poly[(i + 1) % poly.length], u = [q[0] - p[0], q[1] - p[1]], v = [r[0] - q[0], r[1] - q[1]];
      if (Math.hypot(...u) < 1e-9 || (Math.abs(u[0] * v[1] - u[1] * v[0]) < 1e-9 && u[0] * v[0] + u[1] * v[1] < 0)) { poly = poly.filter((_, k) => k !== i); again = true; break; }
    }
  }
  if (poly.length < 3) return null;
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]), box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const area = Math.abs(poly.reduce((sum, p, i) => { const q = poly[(i + 1) % poly.length]; return sum + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2, full = (box[2] - box[0]) * (box[3] - box[1]);
  return area < 1e-9 ? null : full - area < 1e-6 ? box : undefined;
}

function joinPanels(panels) {
  const clashes = [], r3 = (v) => Math.round(v * 1000) / 1000;
  for (let i = 0; i < panels.length; i++) for (let j = i + 1; j < panels.length; j++) {
    const A = panels[i], B = panels[j];
    const lo = [0, 1, 2].map((k) => Math.max(A.lo[k], B.lo[k])), hi = [0, 1, 2].map((k) => Math.min(A.lo[k] + A.size[k], B.lo[k] + B.size[k])), size = hi.map((v, k) => v - lo[k]);
    if (size.some((v) => v * 10 < JOIN_MIN)) continue;
    // a board lying flat that is cut to an outline (a shelf shouldered at the front) only reaches into its neighbour as far as
    // its outline does: the boxes may overlap where the board has been cut away
    const shaped = [A, B].find((P) => P.outline && P.t === 2);
    if (shaped) {
      const box = outlineIn(shaped.outline, lo[0], lo[1], hi[0], hi[1]);
      if (box === null) continue;
      if (box) { lo[0] = box[0]; lo[1] = box[1]; size[0] = box[2] - box[0]; size[1] = box[3] - box[1]; if (size.some((v) => v * 10 < JOIN_MIN)) continue; }
    }
    const through = (P) => size[P.t] * 10 >= P.size[P.t] * 10 - THICK_TOL;                          // does the overlap go right through this board?
    const cut = through(A) && !through(B) ? B : through(B) && !through(A) ? A : null, other = cut === A ? B : A;
    if (!cut) { clashes.push({ a: A.part.name, b: B.part.name, sizeMm: [size[0], size[1], size[2]].map((v) => r1(v * 10)), why: through(A) ? "each goes right through the other" : "neither goes right through the other" }); continue; }
    const at = cut.part.transform.position, follow = cut.t === 2 && other.part.meta.finishedOutline, run = follow ? roundedRebate(lo, size, follow) : { lo, size, corners: [] };
    if (run.size[0] * 10 >= JOIN_MIN && run.size[1] * 10 >= JOIN_MIN) (cut.part.meta.cuts ||= []).push({ pos: run.lo.map((v, k) => r3(v - at[k])), size: run.size.map(r3), for: other.part.id });
    for (const poly of run.corners) (cut.part.meta.pockets ||= []).push({ outline: poly.map((p) => [r3(p[0] - at[0]), r3(p[1] - at[1])]).filter((p, i, loop) => { const q = loop[(i + 1) % loop.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; }), z0: r3(lo[2] - at[2]), depth: r3(size[2]), for: other.part.id });
    cut.rebates.push({ for: other.part.name, depthMm: r1(size[cut.t] * 10), sizeMm: [0, 1, 2].filter((k) => k !== cut.t).map((k) => r1(size[k] * 10)).sort((p, q) => q - p), ...(run.corners.length ? { rounded: run.corners.length, radiusMm: r1(follow.radius * 10) } : {}) });
    if (run.corners.length) cut.entry.pocketNote = "the rounded ends of its rebates are in the file as outlines, which Flatten & Nest does not cut yet: it cuts the straight runs";
  }
  return clashes;
}

const RELIEF_STEPS = 24;         // flats in the half circle of a dog bone at a tongue's root

/** A rectangle sx by sy with tongues standing out from its edges, counter-clockwise from the origin. Each tongue:
 *  { edge: "x+" | "x-" | "y+" | "y-", from, to, len, relief? } - which edge, where along it, how far out, and the
 *  radius of the dog bone at its root on each side: a half circle through the inside corner, biting into the board
 *  and into the tongue, so that a round cutter running round the outline leaves nothing in the corner. */
function outlineWithTongues(sx, sy, tongues) {
  // each edge in turn, in its own frame: s along the way round, o outwards
  const edges = [
    { edge: "y-", len: sx, s: (t) => [t.from, t.to], at: (s, o) => [s, -o] },
    { edge: "x+", len: sy, s: (t) => [t.from, t.to], at: (s, o) => [sx + o, s] },
    { edge: "y+", len: sx, s: (t) => [sx - t.to, sx - t.from], at: (s, o) => [sx - s, sy + o] },
    { edge: "x-", len: sy, s: (t) => [sy - t.to, sy - t.from], at: (s, o) => [-o, sy - s] },
  ], out = [];
  for (const e of edges) {
    out.push(e.at(0, 0));
    for (const t of tongues.filter((x) => x.edge === e.edge).sort((p, q) => e.s(p)[0] - e.s(q)[0])) {
      const [s0, s1] = e.s(t), r = t.relief || 0, a = r / Math.SQRT2;
      const arc = (cs, co, from, to) => { for (let i = 0; i <= RELIEF_STEPS; i++) { const w = THREE.MathUtils.degToRad(from + (to - from) * i / RELIEF_STEPS); out.push(e.at(cs + r * Math.cos(w), co + r * Math.sin(w))); } };
      if (r > 0) arc(s0 - a, a, 225, 405); else out.push(e.at(s0, 0));            // off the edge 2a before the root, round through the corner, onto the tongue's side 2a up
      out.push(e.at(s0, t.len), e.at(s1, t.len));
      if (r > 0) arc(s1 + a, a, 135, 315); else out.push(e.at(s1, 0));
    }
  }
  const r3 = (v) => Math.round(v * 1000) / 1000;
  return out.map((p) => [r3(p[0]), r3(p[1])]).filter((p, i, loop) => { const q = loop[(i + 1) % loop.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
}

/** Re-say a board standing on edge as its face outline: an extrude stood up by one turn (-90 about Y when its thickness
 *  runs across the plan's X, +90 about X when it runs along Y), with its rebates in that frame. profile: the outline
 *  from the corner of the board's box, x up and y front to back (thickness along X) or x across and y up (along Y). */
function standUp(A, profile) {
  const r3 = (v) => Math.round(v * 1000) / 1000, t = A.t, thick = A.size[t], part = A.part, cuts = part.meta.cuts || [];
  part.meta.cuts = cuts.map((c) => (t === 0 ? { ...c, pos: [c.pos[2], c.pos[1], r3(thick - c.pos[0] - c.size[0])], size: [c.size[2], c.size[1], c.size[0]] } : { ...c, pos: [c.pos[0], c.pos[2], r3(thick - c.pos[1] - c.size[1])], size: [c.size[0], c.size[2], c.size[1]] }));
  if (!cuts.length) delete part.meta.cuts;
  part.solid = { kind: "extrude", profile, height: thick };
  part.transform = t === 0 ? { position: [r3(A.lo[0] + thick), A.lo[1], A.lo[2]], rotationDeg: [0, -90, 0] } : { position: [A.lo[0], r3(A.lo[1] + thick), A.lo[2]], rotationDeg: [90, 0, 0] };
  const xs = profile.map((p) => p[0]), ys = profile.map((p) => p[1]);
  A.entry.sizeMm = [r1((Math.max(...xs) - Math.min(...xs)) * 10), r1((Math.max(...ys) - Math.min(...ys)) * 10)].sort((p, q) => q - p);
}

/** Tongue-and-slot joints: slots right through the board each set of tongues goes into, and the board that carries
 *  them re-said as its face outline. Call after joinPanels (rebates are found on the plain boxes). Returns the joints
 *  that could not be made, with why. */
function tonguePanels(panels) {
  const problems = [], r3 = (v) => Math.round(v * 1000) / 1000, byObject = new Map(panels.filter((p) => !p.loose).map((p) => [p.entry.object, p]));
  for (const A of panels) for (const spec of A.tongues || []) {
    const B = byObject.get(spec.into), fail = (why) => problems.push({ board: A.part.name, into: B ? B.part.name : `object #${spec.into}`, why });
    if (!B) { fail("the board they go into is not marked as cut from sheet"); continue; }
    if (A.part.solid.kind !== "box" || A.t === 2 || A.stood) { fail("only a plain board standing on edge can carry tongues"); continue; }
    const d = B.t, up = Math.abs(A.lo[d] + A.size[d] - B.lo[d]) * 10 <= THICK_TOL ? 1 : Math.abs(A.lo[d] - B.lo[d] - B.size[d]) * 10 <= THICK_TOL ? -1 : 0;
    if (d === A.t || !up) { fail("the boards do not meet edge to face"); continue; }
    const L = [0, 1, 2].find((k) => k !== d && k !== A.t), from = Math.max(A.lo[L], B.lo[L]), to = Math.min(A.lo[L] + A.size[L], B.lo[L] + B.size[L]), w = spec.width / 10, gap = (to - from - spec.count * w) / (spec.count + 1);
    if (A.lo[A.t] < B.lo[A.t] - 1e-6 || A.lo[A.t] + A.size[A.t] > B.lo[A.t] + B.size[A.t] + 1e-6) { fail("the board's edge is not wholly on the other board's face"); continue; }
    if (gap * 10 < JOIN_MIN) { fail("that many tongues of that width do not fit along the edge"); continue; }
    const starts = Array.from({ length: spec.count }, (_, i) => from + gap + i * (w + gap)), at = B.part.transform.position;
    for (const s of starts) {
      const lo = [0, 0, 0], size = [0, 0, 0]; lo[L] = s; size[L] = w; lo[A.t] = A.lo[A.t]; size[A.t] = A.size[A.t]; lo[d] = B.lo[d]; size[d] = B.size[d];
      (B.part.meta.cuts ||= []).push({ pos: lo.map((v, k) => r3(v - at[k])), size: size.map(r3), for: A.part.id, through: true });
    }
    B.rebates.push({ for: A.part.name, through: true, slots: spec.count, depthMm: r1(B.size[d] * 10), sizeMm: [r1(w * 10), r1(A.size[A.t] * 10)] });
    (A.tabs ||= []).push({ d, up, L, starts, w, len: B.size[d] });
    A.entry.tongues = [...(A.entry.tongues || []), { count: spec.count, widthMm: r1(spec.width), lengthMm: r1(B.size[d] * 10), into: B.part.name, apartMm: r1(gap * 10) }];
  }
  for (const A of panels) {
    if (!A.tabs) continue;
    const t = A.t, ax = t === 0 ? [2, 1] : [0, 2];                                // which plan axis the outline's x and y run along
    const profile = outlineWithTongues(A.size[ax[0]], A.size[ax[1]], A.tabs.flatMap((T) => T.starts.map((s) => ({ edge: (T.d === ax[0] ? "x" : "y") + (T.up > 0 ? "+" : "-"), from: s - A.lo[T.L], to: s - A.lo[T.L] + T.w, len: T.len, relief: A.dogBones && A.dogBones.radius ? A.dogBones.radius / 10 : 0 }))));
    if (A.dogBones && A.dogBones.radius) for (const t of A.entry.tongues) t.reliefMm = A.dogBones.radius;
    standUp(A, profile);
  }
  return problems;
}

/** Dog bones: a round hole right through at each corner of every slot a board carries for tongues. */
function dogBonePanels(panels) {
  const r3 = (v) => Math.round(v * 1000) / 1000;
  for (const B of panels) {
    const slots = B.dogBones && B.dogBones.diameter ? ((B.part.meta && B.part.meta.cuts) || []).filter((c) => c.through) : [];
    if (!slots.length) continue;
    const d = B.dogBones.diameter / 10, in_ = d / 2 / Math.SQRT2, t = B.t, [a, b] = [0, 1, 2].filter((k) => k !== t), at = B.part.transform.position, axis = [0, 0, 0]; axis[t] = -1;
    const holes = B.part.holes || (B.part.holes = []);
    for (const c of slots) for (const sa of [0, 1]) for (const sb of [0, 1]) {
      const centre = [0, 0, 0];
      centre[a] = at[a] + c.pos[a] + (sa ? c.size[a] - in_ : in_); centre[b] = at[b] + c.pos[b] + (sb ? c.size[b] - in_ : in_); centre[t] = B.lo[t] + B.size[t];        // drilled from the top face, right through
      holes.push({ kind: "round", center: centre.map(r3), axis, size: r3(d) });
    }
    B.entry.dogBones = { count: slots.length * 4, diameterMm: r1(B.dogBones.diameter) };
  }
}

/** Holes drilled into the face of a board lying flat (the `drill` adjustment): into the board's `holes`, which the
 *  contract has and the add-in drills. Returns what could not be drilled, with why. */
function drillPanels(panels) {
  const problems = [], r3 = (v) => Math.round(v * 1000) / 1000;
  for (const B of panels) for (const h of B.drills || []) {
    if (B.loose) continue;                                            // letters: drilled where they are made
    if (B.unfit) { problems.push({ board: B.part.name, part: `a ${r1(h.diameter)} mm hole`, why: "only a plain block standing square can be drilled here" }); continue; }
    const fail = (why) => problems.push({ board: B.part.name, part: `a ${r1(h.diameter)} mm hole`, why });
    // a board the file has turned cannot be drilled here - but a standing sheet cut to an outline can: it was turned by standUp only
    // to say its outline, its box is still B.lo / B.size, and a hole is said where the part stands whichever way the part is written
    if ((B.part.transform.rotationDeg || []).some(Boolean) && !(B.stood && !B.tabs)) { fail("a board the file has turned cannot be drilled here"); continue; }
    const t = B.t, three = h.at.length === 3, [a, b] = [0, 1, 2].filter((k) => k !== t), thick = B.size[t];
    if (!three && t !== 2) { fail("a board standing up needs the hole's place as x, y, z"); continue; }
    const P = three ? plan3(h.at[0], h.at[1], h.at[2]) : [cm(h.at[0]), cm(-h.at[1]), 0];
    if (P[a] < B.lo[a] || P[a] > B.lo[a] + B.size[a] || P[b] < B.lo[b] || P[b] > B.lo[b] + B.size[b]) { fail("the hole is not on the board"); continue; }
    // the face it goes in at: the top, the front or the right - or, with `from`, the one opposite (under / back / left).
    // Along the plan's own axes the front is the low side (the plan's y runs back), the top and the right the high side
    const other = ["under", "back", "left"].includes(h.from), high = t === 1 ? other : !other;
    const centre = [...P]; centre[t] = high ? B.lo[t] + thick : B.lo[t];
    const axis = [0, 0, 0]; axis[t] = high ? -1 : 1;
    const depth = h.depth && h.depth / 10 < thick - 1e-6 ? h.depth / 10 : null;                   // as deep as the board, or deeper: right through
    (B.part.holes ||= []).push({ kind: "round", center: centre.map(r3), axis, size: r3(h.diameter / 10), ...(depth ? { depth: r3(depth) } : {}) });
    B.entry.drilled = [...(B.entry.drilled || []), { diameterMm: r1(h.diameter), ...(depth ? { depthMm: r1(depth * 10) } : {}), from: [["right", "left"], ["front", "back"], ["top", "under"]][t][other ? 1 : 0], ...(h.note ? { note: h.note } : {}) }];
  }
  return problems;
}

/** Is a point inside a closed outline? */
function inOutline([x, y], poly) {
  let inside = false;
  for (let i = 0; i < poly.length; i++) { const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length]; if ((y1 > y) !== (y2 > y) && x < x1 + (y - y1) * (x2 - x1) / (y2 - y1)) inside = !inside; }
  return inside;
}

/** A closed outline moved outwards by d all round (each side moved square to itself, corners kept sharp). */
function offsetOutline(pts, d) {
  let area = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; }
  const out = area > 0 ? 1 : -1, n = pts.length, sides = pts.map((p, i) => { const q = pts[(i + 1) % n], len = Math.hypot(q[0] - p[0], q[1] - p[1]); return { p, dx: (q[0] - p[0]) / len, dy: (q[1] - p[1]) / len }; });
  return pts.map((p, i) => {
    const a = sides[(i + n - 1) % n], b = sides[i], na = [a.dy * out, -a.dx * out], nb = [b.dy * out, -b.dx * out], k = 1 + na[0] * nb[0] + na[1] * nb[1];
    return k < 1e-6 ? [p[0] + nb[0] * d, p[1] + nb[1] * d] : [p[0] + (na[0] + nb[0]) * d / k, p[1] + (na[1] + nb[1]) * d / k];
  });
}

/** Parts let into boards: a pocket in the board for each piece of the part, where they overlap. `parts` = every part
 *  of the plan. Returns what could not be let in, with why. */
function setInPanels(model, panels, parts) {
  const problems = [], r3 = (v) => Math.round(v * 1000) / 1000;
  for (const B of panels) for (const spec of B.setIn || []) {
    const obj = model.registry.get(spec.part), pieces = parts.filter((p) => p.meta && p.meta.object === spec.part), called = obj ? obj.name : `object #${spec.part}`;
    const fail = (why) => problems.push({ board: B.part.name, part: called, why });
    if (obj && !shown(obj)) continue;                                // the part has since been taken away: nothing to let in
    if (!pieces.length) { fail("the part is not in the build file"); continue; }
    if (B.loose || B.t !== 2 || (B.part.transform.rotationDeg || []).some(Boolean)) { fail("only a board lying flat can have a part let into it"); continue; }
    if (pieces.some((p) => (p.transform.rotationDeg || []).some(Boolean) || !["extrude", "box"].includes(p.solid.kind))) { fail("the part is a shape that cannot be said as an outline"); continue; }
    // how far the part goes into the board, from the face it comes in at
    const top = B.lo[2] + B.size[2], low = Math.min(...pieces.map((p) => p.transform.position[2])), high = Math.max(...pieces.map((p) => p.transform.position[2] + (p.solid.kind === "extrude" ? p.solid.height : p.solid.size[2])));
    let z0 = Math.max(B.lo[2], low), z1 = Math.min(top, high);
    if ((z1 - z0) * 10 < JOIN_MIN) { fail("the part does not sit in the board"); continue; }
    if (spec.depth) { if (high >= top - 1e-6) z0 = Math.max(B.lo[2], top - spec.depth / 10); else z1 = Math.min(top, B.lo[2] + spec.depth / 10); }
    // the groove's outline: each piece's own, or - a ring with a width given - the same ring that much wide, centred on it
    let outlines;
    if (spec.width) {
      const c = obj.userData.added && obj.userData.change.op === "add_frame" ? obj.userData.change : null;
      if (!c) { fail("a groove's width can only be given for a ring"); continue; }
      const now = worldBox(obj), k = (now.max.x - now.min.x) / (c.max[0] - c.min[0]), grow = (spec.width - c.wall * k) / 2;
      const wide = { min: [now.min.x - grow, 0, now.min.z - grow], max: [now.max.x + grow, 0, now.max.z + grow], wall: spec.width, radius: c.radius ? c.radius * k + grow : 0, innerRadius: c.innerRadius ? Math.max(0, c.innerRadius * k - grow) : 0 };
      outlines = frameCorners(wide).map((piece) => piece.outline.map(([x, z]) => [cm(x), cm(-z)]).reverse());
    } else outlines = pieces.map((p) => { const s = p.solid, pos = p.transform.position; return s.kind === "extrude" ? s.profile.map((q) => [q[0] + pos[0], q[1] + pos[1]]) : [[pos[0], pos[1]], [pos[0] + s.size[0], pos[1]], [pos[0] + s.size[0], pos[1] + s.size[1]], [pos[0], pos[1] + s.size[1]]]; });
    if (spec.clearance) outlines = outlines.map((o) => offsetOutline(o, spec.clearance / 10));
    const at = B.part.transform.position;
    // a plain block let in as it is (a flange in a rebate): a box, which goes in meta.cuts and which the add-in cuts
    if (!spec.width && !spec.clearance && pieces.every((p) => p.solid.kind === "box")) {
      let widest = 0;
      for (const p of pieces) {
        const lo = [0, 1].map((k) => Math.max(B.lo[k], p.transform.position[k])), hi = [0, 1].map((k) => Math.min(B.lo[k] + B.size[k], p.transform.position[k] + p.solid.size[k]));
        if ((hi[0] - lo[0]) * 10 < JOIN_MIN || (hi[1] - lo[1]) * 10 < JOIN_MIN) continue;
        (B.part.meta.cuts ||= []).push({ pos: [r3(lo[0] - at[0]), r3(lo[1] - at[1]), r3(z0 - at[2])], size: [r3(hi[0] - lo[0]), r3(hi[1] - lo[1]), r3(z1 - z0)], for: p.id });
        widest = Math.max(widest, Math.min(hi[0] - lo[0], hi[1] - lo[1]));
      }
      B.entry.letIn = [...(B.entry.letIn || []), { part: called, depthMm: r1((z1 - z0) * 10), rebate: true, widthMm: r1(widest * 10) }];
      continue;
    }
    for (const outline of outlines) (B.part.meta.pockets ||= []).push({ outline: outline.map((q) => [r3(q[0] - at[0]), r3(q[1] - at[1])]), z0: r3(z0 - at[2]), depth: r3(z1 - z0), for: pieces[0].id.replace(/^(part-\d+)-\d+$/, "$1") });
    B.entry.letIn = [...(B.entry.letIn || []), { part: called, ...(spec.width ? { widthMm: r1(spec.width) } : {}), depthMm: r1((z1 - z0) * 10), ...(z1 - z0 >= B.size[2] - 1e-6 ? { through: true } : {}), ...(spec.clearance ? { clearanceMm: r1(spec.clearance) } : {}) }];
    B.entry.pocketNote = "its outlined pockets are in the file, but Flatten & Nest does not cut outlines yet";
  }
  return problems;
}

/** The chamfer a block carries (the `chamfer` adjustment), as the build file says it: in words, and in the plan's frame -
 *  the sharp edge that is taken off (`line`), the outward directions of the two faces that met there (`faces`: the face
 *  it is cut into, then the top or bottom), and how far it runs along each (`size`, cm; it is cut at 45 degrees). */
function chamferOf(obj) {
  const ch = obj.userData.chamfer;
  if (!ch) return null;
  const b = worldBox(obj), F = CHAMFER_FACES[ch.face], E = CHAMFER_EDGES[ch.edge], o = F[0] === 2 ? 0 : 2;
  const end = (along) => { const v = [0, E[1] > 0 ? b.max.y : b.min.y, 0]; v[F[0]] = F[1] > 0 ? b.max.getComponent(F[0]) : b.min.getComponent(F[0]); v[o] = along; return plan3(...v); };
  const way = ([axis, sign]) => { const v = [0, 0, 0]; v[axis] = sign; return [v[0], -v[2] || 0, v[1]]; };                    // a viewer direction in the plan's frame
  return { edge: ch.edge, face: ch.face, sizeMm: r1(ch.size), lipMm: r1(ch.lip), angleDeg: 45, line: [end(b.min.getComponent(o)), end(b.max.getComponent(o))], faces: [way(F), way(E)], size: cm(ch.size) };
}

const WHY = {
  flat: "a flat face with no thickness",
  freeform: "not a box, an upright cylinder or an upright prism",
  concave: "its outline is not convex",
  oval: "an oval cylinder",
  big: "a freeform mesh",
  letters: "letters cut from sheet: the BuildPlan's extrude takes one outline, and a letter with an enclosed hole needs two",
  turned: "a turned part: the add-in's importer builds boxes, prisms, tapers and cylinders, and has no lathe",
  hardware: "bought-in hardware drawn from its maker's own CAD file: the BuildPlan has boxes, prisms, tapers and cylinders, and no way to say this shape",
  tilted: "a sheet tilted about more than one axis: the render engine and the add-in apply the three turns of a placement in different orders, so it would land differently in each",
  stretched: "a sheet stretched after it was made",
};

/** { plan, report } for the model as it is now. report = what went in and what was left out, per part. */
export function toBuildPlan(model, sourceName, { fabrication = false } = {}) {
  model.scene.updateMatrixWorld(true); model.extras.updateMatrixWorld(true);
  const parts = [], exported = [], leftOut = [], panels = [], notPanels = [], notBuilt = [], lets = [], letterProblems = [], drilledSolids = [];
  // not part of the build (the thing on display): left out of the file altogether, with anything printed or cut on it
  const displayed = (o) => o.userData.notBuilt || (o.userData.graphic && (model.registry.get(o.userData.change.target) || { userData: {} }).userData.notBuilt);
  for (const [id, obj] of model.registry) {
    if (!shown(obj)) continue;
    if (fabrication && displayed(obj)) { if (!obj.userData.graphic) notBuilt.push({ object: id, name: obj.name || `Part ${id}` }); continue; }
    if (obj.userData.graphic) {                                       // print on a part is not a part; letters cut from sheet are
      const c = obj.userData.change, mat = [].concat(obj.material)[0];
      const lstock = fabrication && obj.userData.relief ? obj.userData.stock : null, letters = lstock ? cutLetters(model, obj) : null;
      if (letters && !letters.why) {
        const board = `${lstock.thickness} mm ${lstock.board}`;
        letters.shapes.forEach((sh, i) => {
          const xs = sh.outer.map((p) => p[0]), ys = sh.outer.map((p) => p[1]), face = [r1((Math.max(...xs) - Math.min(...xs)) * 10), r1((Math.max(...ys) - Math.min(...ys)) * 10)].sort((p, q) => q - p);
          const pname = `${c.image} letters on #${c.target}, piece ${i + 1} of ${letters.shapes.length}`;
          const part = { id: `part-${id}-${i + 1}`, name: pname, kind: PANEL, solid: { kind: "extrude", profile: sh.outer, height: cm(c.relief) }, transform: { position: letters.position, rotationDeg: letters.rotationDeg }, material: sh.colour,
            meta: { object: id, source: "added in the viewer", board, thicknessMm: lstock.thickness, ...(lstock.finish ? { finish: lstock.finish } : {}), ...(sh.holes.length ? { innerOutlines: sh.holes } : {}) } };
          const entry = { object: id, partId: part.id, name: pname, board, sizeMm: face, rebates: [], afterAssembly: [], colour: sh.colour, ...(lstock.finish ? { finish: lstock.finish } : {}), ...(sh.holes.length ? { openings: sh.holes.length } : {}) };
          parts.push(part); panels.push({ part, loose: true, entry });                                // stands on a face: joined to nothing
          exported.push({ object: id, name: pname, as: "panel", board, sizeMm: [face[0], c.relief, face[1]].map(r1), surface: "gloss", colour: sh.colour });
          letters.shapes[i].part = part; letters.shapes[i].entry = entry;
        });
        // holes in the backs of the letters (the `drill` adjustment on the lettering): each goes to the letter it falls in
        for (const h of obj.userData.drills || []) {
          const onFront = (letters.rotationDeg || []).join() === "90,0,0" && h.at.length === 3, u = onFront ? cm(h.at[0]) - letters.position[0] : 0, v = onFront ? cm(h.at[1]) - letters.position[2] : 0;
          const sh = onFront && letters.shapes.find((x) => inOutline([u, v], x.outer) && !x.holes.some((o) => inOutline([u, v], o)));
          if (!sh) { letterProblems.push({ board: `${c.image} letters on #${c.target}`, part: `a ${r1(h.diameter)} mm hole`, why: onFront ? "the hole is not in a letter" : "only letters standing on a front face, with the hole's place given as x, y, z, can be drilled" }); continue; }
          const depth = h.depth && h.depth < c.relief - 1e-6 ? h.depth : null;
          (sh.part.holes ||= []).push({ kind: "round", center: [cm(h.at[0]), letters.position[1], cm(h.at[1])], axis: [0, -1, 0], size: cm(h.diameter), ...(depth ? { depth: cm(depth) } : {}) });
          sh.entry.drilled = [...(sh.entry.drilled || []), { diameterMm: r1(h.diameter), ...(depth ? { depthMm: r1(depth) } : {}), from: "back", ...(h.note ? { note: h.note } : {}) }];
        }
        continue;
      }
      if (obj.userData.relief) leftOut.push({ object: id, name: obj.name, why: WHY.letters, sizeMm: [c.width, c.relief, c.width * c.aspect].map(r1), triangles: Math.round(obj.geometry.attributes.position.count / 3),
        surface: surfaceOf({ surface: mat.userData.surface, name: obj.name, finish: mat.userData.finish, opacity: mat.opacity }), colour: "#" + mat.color.getHexString() });
      continue;
    }
    const meshes = ownMeshes(obj).filter((m) => m.visible);
    if (!meshes.length) continue;
    const generic = !obj.name || /^Group(_\d+)?$/.test(obj.name) || obj.userData.objectId === 0;
    const name = obj.userData.added ? obj.name : generic ? `Part ${id}` : `${obj.name.replace(/_/g, " ")} (${id})`;
    const tris = Math.round(meshes.reduce((n, m) => n + (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3, 0));
    // colour: one painted by an adjustment, or a flat SketchUp colour; textured and unpainted faces carry none
    const mat = [].concat(meshes[0].material)[0];
    const colour = mat && !mat.map && !/^default \(/.test(mat.name) ? "#" + mat.color.getHexString() : null, wood = (mat && mat.userData.wood) || null;
    const finish = (mat && mat.userData.finish) || (obj.userData.added && obj.userData.change.finish) || null;
    const surface = surfaceOf({ surface: mat && mat.userData.surface, name, finish, opacity: mat ? mat.opacity : 1 });
    const shine = surface === "light" && mat ? { ...(mat.userData.emit ? { emit: mat.userData.emit } : {}), ...(mat.userData.body ? { body: mat.userData.body } : {}) } : {};
    if (obj.userData.added && obj.userData.change.op === "add_frame") {
      // a ring has a hole in it, which one outline cannot say: it goes in as its four corner pieces. Measured as it
      // stands now (a later fit may have moved or stretched it)
      const fstock = fabrication ? obj.userData.stock : null;
      if (fstock) {
        const c = obj.userData.change, now = worldBox(obj), k = (now.max.x - now.min.x) / (c.max[0] - c.min[0]), thick = now.max.y - now.min.y, R = (now.max.x - now.min.x) / 2, wall = c.wall * k, board = `${fstock.thickness} mm ${fstock.board}`;
        if (Math.abs(thick - fstock.thickness) > THICK_TOL) notPanels.push({ object: id, name, board, why: `it is ${r1(thick)} mm thick lying flat, not the ${fstock.thickness} mm of its board` });
        else if (!frameIsRound(c) && c.whole) {
          // a panel with one opening through its middle, cut in one piece: its outside as the outline, the opening as an
          // inner outline beside it (meta.innerOutlines, as a letter's bowl). It is a board among boards: walls are housed in it
          const kz = (now.max.z - now.min.z) / (c.max[2] - c.min[2]), X = (x) => now.min.x + (x - c.min[0]) * k, Z = (z) => now.min.z + (z - c.min[2]) * kz;
          const { outer, inner } = frameOutlines(c), loop = (l) => l.map(([x, z]) => [cm(X(x)), cm(-Z(z))]).reverse(), lo = plan3(now.min.x, now.min.y, now.max.z), size = [cm(now.max.x - now.min.x), cm(now.max.z - now.min.z), cm(thick)];
          const open = [r1((c.max[0] - c.min[0] - 2 * c.wall) * k), r1((c.max[2] - c.min[2] - 2 * c.wall) * kz)];
          const part = { id: `part-${id}`, name, kind: PANEL, solid: { kind: "extrude", profile: loop(outer), height: cm(thick) }, transform: { position: [0, 0, cm(now.min.y)] }, ...(colour ? { material: colour } : {}),
            meta: { object: id, source: "added in the viewer", board, thicknessMm: fstock.thickness, ...(finish ? { finish } : {}), ...(surface !== "gloss" ? { surface } : {}), innerOutlines: [loop(inner)], openingMm: open, ...(c.radius ? { roundedCorners: { radiusMm: r1(c.radius * k) } } : {}) } };
          const entry = { object: id, partId: part.id, name, board, sizeMm: [r1(size[0] * 10), r1(size[1] * 10)].sort((p, q) => q - p), opening: { sizeMm: open, rimMm: r1(wall), radiusMm: r1((c.innerRadius || 0) * k) }, rebates: [], afterAssembly: [], ...(c.radius ? { rounded: { radiusMm: r1(c.radius * k) } } : {}), ...(colour ? { colour } : {}), ...(finish ? { finish } : {}) };
          parts.push(part); panels.push({ part, lo, size, t: 2, rebates: entry.rebates, entry, setIn: obj.userData.setIn, drills: obj.userData.drills });
          exported.push({ object: id, name, as: "panel", board, sizeMm: [now.max.x - now.min.x, now.max.z - now.min.z, thick].map(r1), surface, ...(colour ? { colour } : {}), ...(finish ? { finish } : {}) });
          continue;
        }
        else if (!frameIsRound(c)) {
          // a square frame: its opening is not a round hole, so it is cut as its four corner pieces, each one outline
          // (joined mid-side). They sit against other boards without going into them: joined to nothing
          const kz = (now.max.z - now.min.z) / (c.max[2] - c.min[2]), X = (x) => now.min.x + (x - c.min[0]) * k, Z = (z) => now.min.z + (z - c.min[2]) * kz;
          const pieces = [];
          frameCorners(c).forEach((piece, i) => {
            const profile = piece.outline.map(([x, z]) => [cm(X(x)), cm(-Z(z))]).reverse(), xs = profile.map((p) => p[0]), ys = profile.map((p) => p[1]);
            const face = [r1((Math.max(...xs) - Math.min(...xs)) * 10), r1((Math.max(...ys) - Math.min(...ys)) * 10)].sort((p, q) => q - p), pname = `${name}, ${piece.where}`;
            const part = { id: `part-${id}-${i + 1}`, name: pname, kind: PANEL, solid: { kind: "extrude", profile, height: cm(thick) }, transform: { position: [0, 0, cm(now.min.y)] }, ...(colour ? { material: colour } : {}),
              meta: { object: id, source: "added in the viewer", board, thicknessMm: fstock.thickness, framePiece: { of: id, widthMm: r1(wall) }, ...(finish ? { finish } : {}), ...(surface !== "gloss" ? { surface } : {}) } };
            const entry = { object: id, partId: part.id, name: pname, board, sizeMm: face, framePiece: { widthMm: r1(wall) }, rebates: [], afterAssembly: [], ...(colour ? { colour } : {}), ...(finish ? { finish } : {}) };
            parts.push(part); panels.push({ part, loose: true, entry }); pieces.push({ part, entry, profile });
            exported.push({ object: id, name: pname, as: "panel", board, sizeMm: [face[0], face[1], thick].map(r1), surface, ...(colour ? { colour } : {}), ...(finish ? { finish } : {}) });
          });
          // holes drilled into the frame (the `drill` adjustment on it): each goes to the corner piece it falls in
          for (const h of obj.userData.drills || []) {
            const at = [cm(h.at[0]), cm(-h.at[h.at.length - 1])], piece = pieces.find((x) => inOutline(at, x.profile)), under = h.from === "under";
            if (!piece) { letterProblems.push({ board: name, part: `a ${r1(h.diameter)} mm hole`, why: "the hole is not on the frame" }); continue; }
            const depth = h.depth && h.depth < thick - 1e-6 ? h.depth : null;
            (piece.part.holes ||= []).push({ kind: "round", center: [at[0], at[1], cm(under ? now.min.y : now.max.y)], axis: [0, 0, under ? 1 : -1], size: cm(h.diameter), ...(depth ? { depth: cm(depth) } : {}) });
            piece.entry.drilled = [...(piece.entry.drilled || []), { diameterMm: r1(h.diameter), ...(depth ? { depthMm: r1(depth) } : {}), from: under ? "under" : "top", ...(h.note ? { note: h.note } : {}) }];
          }
          continue;
        }
        else if (Math.abs((c.innerRadius || 0) - (c.radius - c.wall)) > TOL) notPanels.push({ object: id, name, board, why: "a round ring goes in as one board only when its inside is round too" });
        else {
          // the ring's outside as the outline; its middle as a round hole right through, which the contract has (and the add-in bores)
          const cx = cm((now.min.x + now.max.x) / 2), cy = cm(-(now.min.z + now.max.z) / 2), z0 = cm(now.min.y), lo = plan3(now.min.x, now.min.y, now.max.z), size = [cm(2 * R), cm(2 * R), cm(thick)];
          const part = { id: `part-${id}`, name, kind: PANEL, solid: { kind: "extrude", profile: circleProfile(cx, cy, cm(R)), height: cm(thick) }, transform: { position: [0, 0, z0] }, ...(colour ? { material: colour } : {}),
            holes: [{ kind: "round", center: [cx, cy, cm(now.max.y)], axis: [0, 0, -1], size: cm(2 * (R - wall)) }],
            meta: { object: id, source: "added in the viewer", board, thicknessMm: fstock.thickness, ...(finish ? { finish } : {}), ...(surface !== "gloss" ? { surface } : {}), discMm: r1(2 * R), ringInnerMm: r1(2 * (R - wall)) } };
          const entry = { object: id, partId: part.id, name, board, sizeMm: [r1(2 * R), r1(2 * R)], discMm: r1(2 * R), ring: { innerMm: r1(2 * (R - wall)), wallMm: r1(wall) }, rebates: [], afterAssembly: [], ...(colour ? { colour } : {}), ...(finish ? { finish } : {}) };
          parts.push(part); panels.push({ part, lo, size, t: 2, rebates: entry.rebates, entry, setIn: obj.userData.setIn, drills: obj.userData.drills });
          exported.push({ object: id, name, as: "panel", board, sizeMm: [2 * R, 2 * R, thick].map(r1), surface, ...(colour ? { colour } : {}), ...(finish ? { finish } : {}) });
          continue;
        }
      }
      const c = obj.userData.change, now = worldBox(obj), k = [0, 2].map((a) => (now.max.getComponent(a) - now.min.getComponent(a)) / (c.max[a] - c.min[a]));
      const X = (x) => now.min.x + (x - c.min[0]) * k[0], Z = (z) => now.min.z + (z - c.min[2]) * k[1], frame = { of: id, min: now.min.toArray().map(r1), max: now.max.toArray().map(r1), wall: r1(c.wall * (k[0] + k[1]) / 2), ...(frameIsRound(c) ? { round: true } : {}), ...(frameGap(c) ? { lengthMm: r1(c.length), gapMm: r1(frameGap(c).width), gapAt: frameGap(c).side } : {}) };
      frameCorners(c).forEach((piece, i) => parts.push({ id: `part-${id}-${i + 1}`, name: `${name}, ${piece.where}`, kind: KIND,
        solid: { kind: "extrude", profile: piece.outline.map(([x, z]) => [cm(X(x)), cm(-Z(z))]).reverse(), height: cm(now.max.y - now.min.y) }, transform: { position: [0, 0, cm(now.min.y)] }, ...(colour ? { material: colour } : {}),
        meta: { object: id, source: "added in the viewer", frame, ...(finish ? { finish } : {}), ...(surface !== "gloss" ? { surface } : {}), ...shine, ...(mat && mat.opacity < 1 ? { opacity: mat.opacity } : {}) } }));
      exported.push({ object: id, name, as: "frame", sizeMm: [now.max.x - now.min.x, now.max.z - now.min.z, now.max.y - now.min.y].map(r1), surface, ...(colour ? { colour } : {}), ...(finish ? { finish } : {}) });
      continue;
    }
    let res;
    const made = obj.userData.added ? obj.userData.change.op : null;
    if (made === "add_cylinder") res = addedCylinder(obj);
    else if (made === "add_plate") res = addedPlate(obj);
    else if (made === "add_turned" || made === "add_hardware") { const size = worldBox(obj).getSize(new THREE.Vector3()); res = { why: made === "add_turned" ? "turned" : "hardware", sizeMm: [size.x, size.z, size.y].map(r1) }; }
    else {
      // a chamfered block goes in as the plain block it is cut from: the chamfer is said beside it (meta.chamfers)
      const cb = obj.userData.chamfer && worldBox(obj), pts = cb ? [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? cb.max.x : cb.min.x, i & 2 ? cb.max.y : cb.min.y, i & 4 ? cb.max.z : cb.min.z]) : points(meshes);
      res = pts ? primitive(pts) : { why: "big", sizeMm: null };
    }
    const chamfer = res.why ? null : chamferOf(obj);
    const rounded = obj.userData.round && !res.why ? { radiusMm: r1(obj.userData.round.radius), flats: res.solid.profile ? res.solid.profile.length : null } : null;
    if (res.why) { leftOut.push({ object: id, name, why: WHY[res.why], sizeMm: res.sizeMm, triangles: tris, surface, ...shine, ...(colour ? { colour } : {}), ...(finish ? { finish } : {}) }); continue; }
    const stock = fabrication ? obj.userData.stock : null, cut = stock ? asCut(res, obj, stock) : null;
    if (cut && cut.why) notPanels.push({ object: id, name, board: `${stock.thickness} mm ${stock.board}`, why: cut.why });
    if (cut && !cut.why) {
      // the shape the board ends up, for anything that draws the assembly: the outline its upright corners are rounded against
      const rd = cut.squared && obj.userData.round, c0 = rd && new THREE.Vector3(rd.outline[0], 0, rd.outline[1]).applyMatrix4(obj.matrixWorld), c1 = rd && new THREE.Vector3(rd.outline[2], 0, rd.outline[3]).applyMatrix4(obj.matrixWorld);
      const trim = rd ? { rect: [cm(Math.min(c0.x, c1.x)), cm(Math.min(-c0.z, -c1.z)), cm(Math.max(c0.x, c1.x)), cm(Math.max(-c0.z, -c1.z))], radius: cm(rd.radius) } : null;
      // a board whose upright corner is rounded: by hand after assembly, or - marked `cnc_round` - on the CNC, as a round-over along
      // each end of the board that reaches a corner of the outline (the corners of the outline that fall on the board)
      const ends = trim ? [[trim.rect[0], trim.rect[1]], [trim.rect[2], trim.rect[1]], [trim.rect[0], trim.rect[3]], [trim.rect[2], trim.rect[3]]].filter(([x, y]) => x >= cut.lo[0] - 1e-6 && x <= cut.lo[0] + cut.size[0] + 1e-6 && y >= cut.lo[1] - 1e-6 && y <= cut.lo[1] + cut.size[1] + 1e-6).length : 0;
      const onCnc = cut.squared && obj.userData.cncRound && obj.userData.round ? { radiusMm: r1(obj.userData.round.radius), ends } : null;
      const board = `${stock.thickness} mm ${stock.board}`, after = cut.squared && !onCnc ? [obj.userData.round ? `round the carcass's outside upright corner to R ${r1(obj.userData.round.radius)} mm` : "shape its upright edges as drawn"] : [];
      const part = { id: `part-${id}`, name, kind: PANEL, solid: cut.solid, transform: { position: cut.position }, ...(colour ? { material: colour } : {}),
        meta: { object: id, source: obj.userData.added ? "added in the viewer" : "SketchUp geometry", board, thicknessMm: stock.thickness, ...(chamfer ? { chamfers: [chamfer] } : {}), ...(finish ? { finish } : {}), ...(surface !== "gloss" ? { surface } : {}), ...(cut.squared ? { cutSquare: true, afterAssembly: after, ...(onCnc ? { cncRound: onCnc } : {}), ...(trim ? { finishedOutline: trim } : {}) } : {}), ...(cut.discMm ? { discMm: cut.discMm } : {}), ...(rounded && !cut.squared ? { roundedCorners: rounded } : {}) } };
      const face = [0, 1, 2].filter((k) => k !== cut.t).map((k) => r1(cut.size[k] * 10)).sort((p, q) => q - p), entry = { object: id, partId: `part-${id}`, name, board, sizeMm: face, ...(cut.discMm ? { discMm: cut.discMm } : {}), ...(chamfer ? { chamfers: [{ edge: chamfer.edge, face: chamfer.face, sizeMm: chamfer.sizeMm, lipMm: chamfer.lipMm }] } : {}), rebates: [], afterAssembly: after, ...(onCnc ? { cncRound: onCnc } : {}), ...(rounded && !cut.squared ? { rounded } : {}), ...(colour ? { colour } : {}), ...(finish ? { finish } : {}) };
      parts.push(part); panels.push({ part, lo: cut.lo, size: cut.size, t: cut.t, ...(cut.outline ? { outline: cut.outline } : {}), ...(cut.stood ? { stood: cut.stood } : {}), rebates: entry.rebates, entry, tongues: obj.userData.tongues, dogBones: obj.userData.dogBones, setIn: obj.userData.setIn, drills: obj.userData.drills });
      exported.push({ object: id, name, as: "panel", board, sizeMm: res.sizeMm, surface, ...(colour ? { colour } : {}), ...(finish ? { finish } : {}), ...(rounded ? { rounded } : {}) });
      continue;
    }
    // a timber goes in by the render engine's name for it (the contract's material key), anything else by its colour
    parts.push({ id: `part-${id}`, name, kind: KIND, solid: res.solid, transform: { position: res.position, ...(res.rotationDeg ? { rotationDeg: res.rotationDeg } : {}) }, ...(wood ? { material: wood } : colour ? { material: colour } : {}),
      meta: { object: id, source: obj.userData.added ? "added in the viewer" : "SketchUp geometry", ...(chamfer ? { chamfers: [chamfer] } : {}), ...(wood && colour ? { colour } : {}), ...(finish ? { finish } : {}), ...(surface !== "gloss" ? { surface } : {}), ...shine, ...(rounded ? { roundedCorners: rounded } : {}), ...(mat && mat.opacity < 1 ? { opacity: mat.opacity } : {}) } });
    exported.push({ object: id, name, as: res.as, sizeMm: res.sizeMm, surface, ...(colour ? { colour } : {}), ...(wood ? { wood } : {}), ...(finish ? { finish } : {}), ...(rounded ? { rounded } : {}) });
    // a part let into a block with no board named yet (a profile standing in the corner of a cap): the block is cut all the same
    if (fabrication && obj.userData.setIn && res.solid.kind === "box" && !res.rotationDeg) lets.push({ part: parts[parts.length - 1], lo: res.position, size: res.solid.size, t: res.solid.size.indexOf(Math.min(...res.solid.size)), entry: exported[exported.length - 1], setIn: obj.userData.setIn, drills: obj.userData.drills });
    else if (fabrication && obj.userData.setIn) lets.push({ part: parts[parts.length - 1], loose: true, entry: exported[exported.length - 1], setIn: obj.userData.setIn, drills: obj.userData.drills });
    // holes drilled in a block with no sheet material named (a screw hole through the flange of an aluminium angle)
    if (fabrication && obj.userData.drills && !obj.userData.setIn) drilledSolids.push(res.solid.kind === "box" && !res.rotationDeg
      ? { part: parts[parts.length - 1], lo: res.position, size: res.solid.size, t: res.solid.size.indexOf(Math.min(...res.solid.size)), entry: exported[exported.length - 1], drills: obj.userData.drills }
      : { part: parts[parts.length - 1], unfit: true, entry: exported[exported.length - 1], drills: obj.userData.drills });
  }
  // blocks that are one piece of material (the `one_piece` adjustment): each says which piece it belongs to
  for (const part of parts) { const o = part.meta && model.registry.get(part.meta.object), piece = o && o.userData.pieceOf; if (piece) part.meta.pieceOf = { of: piece.of, name: piece.name }; }
  const clashes = joinPanels(panels.filter((p) => !p.loose)), tongueProblems = tonguePanels(panels);
  for (const A of panels) if (A.stood && !A.tabs) standUp(A, A.stood);                                // a standing sheet cut to an outline, with the rebates joinPanels found on its box
  dogBonePanels(panels.filter((p) => !p.loose));
  const setInProblems = [...setInPanels(model, [...panels, ...lets], parts), ...drillPanels([...panels, ...lets.filter((l) => !l.loose), ...drilledSolids]), ...letterProblems];
  const box = new THREE.Box3();
  for (const g of previewGroup({ parts }).children) box.expandByObject(g);
  const lo = box.isEmpty() ? [0, 0, 0] : plan3(box.min.x, box.min.y, box.max.z), hi = box.isEmpty() ? [0, 0, 0] : plan3(box.max.x, box.max.y, box.min.z);
  const slug = sourceName.replace(/\.skp$/i, "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "model";
  return {
    plan: { contractVersion: CONTRACT, productId: slug, productVersion: new Date().toISOString().slice(0, 16).replace("T", " "), units: "cm", bbox: { min: lo, max: hi }, parts },
    report: { exported, leftOut, ...(fabrication ? { panels: panels.map((p) => p.entry), clashes, notPanels, notBuilt, tongueProblems: [...tongueProblems, ...setInProblems.map((x) => ({ board: x.part, into: x.board, why: x.why }))] } : {}) },
  };
}

const V = (X, Y, Z) => new THREE.Vector3(X * 10, Z * 10, -Y * 10);                                 // BuildPlan cm -> viewer mm

/** One part of a BuildPlan as geometry in the viewer's frame (mm, y up), where Fusion will be asked to build it.
 *  Joints (meta.cuts) are not taken out here: see cutBoxes. */
export function partGeometry(part) {
  const s = part.solid, [px, py, pz] = part.transform.position;
  if (s.kind === "box") return new THREE.BoxGeometry(s.size[0] * 10, s.size[2] * 10, s.size[1] * 10).translate(...V(px + s.size[0] / 2, py + s.size[1] / 2, pz + s.size[2] / 2).toArray());
  if (s.kind === "cylinder") {
    const geo = new THREE.CylinderGeometry(s.radius * 10, s.radius * 10, s.height * 10, 64);
    if (s.axis[0]) geo.rotateZ(-Math.PI / 2); else if (s.axis[1]) geo.rotateX(-Math.PI / 2);       // three's cylinder stands along viewer y (= plan Z)
    return geo.translate(...V(px + s.axis[0] * s.height / 2, py + s.axis[1] * s.height / 2, pz + s.axis[2] * s.height / 2).toArray());
  }
  if (s.kind === "extrude") {                                        // any outline, convex or not: drawn in plan and stood up
    const turn = (part.transform.rotationDeg || [0, 0, 0]).map(THREE.MathUtils.degToRad);
    const shape = new THREE.Shape(s.profile.map((p) => new THREE.Vector2(p[0] * 10, p[1] * 10)));
    for (const inner of (part.meta && part.meta.innerOutlines) || []) shape.holes.push(new THREE.Path(inner.map((p) => new THREE.Vector2(p[0] * 10, p[1] * 10))));     // the bowl of a letter
    return new THREE.ExtrudeGeometry(shape, { depth: s.height * 10, bevelEnabled: false })
      .applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn, "XYZ")).setPosition(px * 10, py * 10, pz * 10)).rotateX(-Math.PI / 2);
  }
  return new ConvexGeometry([...s.bottom.map((p) => V(px + p[0], py + p[1], pz + s.z0)), ...s.top.map((p) => V(px + p[0], py + p[1], pz + s.z1))]);
}

/** The joints cut into a part (meta.cuts), as boxes { min, max } in the viewer's frame. (Cuts are boxes in the
 *  part's own frame, placed as the part is.) */
export function cutBoxes(part) {
  const turn = (part.transform.rotationDeg || [0, 0, 0]).map(THREE.MathUtils.degToRad), place = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn, "XYZ")).setPosition(...part.transform.position);
  return ((part.meta && part.meta.cuts) || []).map((c) => {
    const p = new THREE.Vector3(...c.pos).applyMatrix4(place), q = new THREE.Vector3(c.pos[0] + c.size[0], c.pos[1] + c.size[1], c.pos[2] + c.size[2]).applyMatrix4(place);     // a board is turned by quarter turns: its cuts stay square to the plan
    const a = V(p.x, p.y, p.z), b = V(q.x, q.y, q.z);
    return { min: a.clone().min(b), max: a.clone().max(b), for: c.for };
  });
}

/** The outlined pockets of a part (meta.pockets: the rounded ends of rebates), as upright blocks in the viewer's
 *  frame, a hair proud at the open face. (Only parts that are not turned carry them.) */
export function pocketTools(part) {
  const [px, py, pz] = part.transform.position;
  return ((part.meta && part.meta.pockets) || []).map((k) => partGeometry({ solid: { kind: "extrude", profile: k.outline, height: k.depth + 0.004 }, transform: { position: [px, py, pz + k.z0 - 0.002] } }));
}

/** The round holes drilled in a part (its `holes`), as cylinders in the viewer's frame, a little over length so they
 *  break through cleanly. (Holes are given in the plan's frame, where the part stands.) */
export function holeTools(part) {
  return (part.holes || []).filter((h) => h.kind === "round").map((h) => {
    const depth = (h.depth || 2) + 0.01, n = new THREE.Vector3(...h.axis).normalize(), from = new THREE.Vector3(...h.center).addScaledVector(n, -0.005), mid = from.clone().addScaledVector(n, depth / 2);
    const way = V(n.x, n.y, n.z).normalize(), c = V(mid.x, mid.y, mid.z);
    return new THREE.CylinderGeometry(h.size * 5, h.size * 5, depth * 10, 24).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), way)).translate(c.x, c.y, c.z);
  });
}

/** The chamfers of a part (meta.chamfers), as the wedges they take off, in the viewer's frame: a hair proud of the
 *  part's faces and ends, so they cut cleanly. */
export function chamferTools(part) {
  const P = 0.005;                                                    // cm
  return ((part.meta && part.meta.chamfers) || []).map((c) => {
    const [n1, n2] = c.faces.map((n) => new THREE.Vector3(...n)), e0 = new THREE.Vector3(...c.line[0]), e1 = new THREE.Vector3(...c.line[1]), run = e1.clone().sub(e0).normalize();
    const pts = [];
    for (const [e, out] of [[e0, -P], [e1, P]]) {
      const at = e.clone().addScaledVector(run, out);
      pts.push(at.clone().addScaledVector(n1, 2 * P).addScaledVector(n2, 2 * P),                                             // beyond the sharp edge
        at.clone().addScaledVector(n1, -c.size - P).addScaledVector(n2, P), at.clone().addScaledVector(n2, -c.size - P).addScaledVector(n1, P));   // the two ends of the slope, a hair past the faces
    }
    return new ConvexGeometry(pts.map((p) => V(p.x, p.y, p.z)));
  });
}

/** The upright block a square-cut board is trimmed to after assembly (meta.finishedOutline), as geometry in the
 *  viewer's frame, tall enough to pass right through the part. null when the part is finished as cut. */
export function finishedBlock(part) {
  const f = part.meta && part.meta.finishedOutline;
  if (!f) return null;
  const [x0, y0, x1, y1] = f.rect, r = f.radius, steps = 24, loop = [];
  for (const [cx, cy, from] of [[x1 - r, y1 - r, 0], [x0 + r, y1 - r, 1], [x0 + r, y0 + r, 2], [x1 - r, y0 + r, 3]])
    for (let i = 0; i <= steps; i++) { const a = (from + i / steps) * Math.PI / 2; loop.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  const g = partGeometry(part); g.computeBoundingBox();
  const lo = g.boundingBox.min.y / 10 - 1, hi = g.boundingBox.max.y / 10 + 1;                      // viewer y = plan Z, mm -> cm, a little over
  return partGeometry({ solid: { kind: "extrude", profile: loop, height: hi - lo }, transform: { position: [0, 0, lo] } });
}

/** The holes drilled in a part, in words: one line for each kind of hole, from its entry in the report. */
export function drillLines(p) {
  const drilled = new Map();
  for (const h of p.drilled || []) { const k = `${h.diameterMm} mm, ${h.depthMm ? `${h.depthMm} mm deep` : "right through"}, from ${{ under: "the underside", back: "the back", front: "the front", left: "the left", right: "the right" }[h.from] || "the top"}${h.note ? `: ${h.note}` : ""}`; drilled.set(k, (drilled.get(k) || 0) + 1); }
  return [...drilled].map(([k, n]) => `${n} ${n === 1 ? "hole" : "holes"}, ${k}`);
}

/** A board's joints in words, one line each, from its entry in the report. */
export function jointLines(p) {
  const lines = [], and = (list) => [...new Set(list)].join(" and ");
  const rebates = p.rebates.filter((r) => !r.through), slots = p.rebates.filter((r) => r.through);
  const byCut = new Map(); for (const r of rebates) byCut.set(`${r.depthMm} mm deep × ${r.sizeMm[1]} mm wide`, [...(byCut.get(`${r.depthMm} mm deep × ${r.sizeMm[1]} mm wide`) || []), r]);
  for (const [cut, list] of byCut) { const round = list.reduce((sum, r) => sum + (r.rounded || 0), 0), rr = list.find((r) => r.rounded);
    lines.push(`${list.length} ${list.length === 1 ? "rebate" : "rebates"}, ${cut}, for ${and(list.map((r) => r.for))}${round ? `; rounded to R ${rr.radiusMm} mm where they meet at the corners` : ""}`); }
  const n = slots.reduce((sum, r) => sum + r.slots, 0);
  if (n) lines.push(`${n} slots right through, ${slots[0].sizeMm[0]} × ${slots[0].sizeMm[1]} mm, for the tongues of ${and(slots.map((r) => r.for))}`);
  if (p.opening) lines.push(`an opening ${p.opening.sizeMm[0]} × ${p.opening.sizeMm[1]} mm right through its middle, corners R ${p.opening.radiusMm} mm, leaving a rim ${p.opening.rimMm} mm wide`);
  for (const c of p.chamfers || []) lines.push(`on the CNC: a 45° chamfer ${c.sizeMm} × ${c.sizeMm} mm along the ${c.face} of its ${c.edge} edge, leaving a ${c.lipMm} mm lip (the add-in does not cut chamfers yet)`);
  if (p.cncRound) lines.push(`on the CNC: a round-over of R ${p.cncRound.radiusMm} mm along ${p.cncRound.ends === 1 ? "one end" : `its ${p.cncRound.ends} ends`}, on the outside face, to make the carcass's upright corner`);
  if (p.ring) lines.push(`a round hole ${p.ring.innerMm} mm across right through the middle: a ring ${p.ring.wallMm} mm wide`);
  for (const l of (p.letIn || []).filter((l) => l.rebate)) lines.push(`a rebate ${l.depthMm} mm deep and ${l.widthMm} mm wide for ${l.part}`);
  for (const l of drillLines(p)) lines.push(l);
  for (const l of (p.letIn || []).filter((l) => !l.rebate)) lines.push(l.through ? `cut right through to the outline of ${l.part}${l.clearanceMm ? `, ${l.clearanceMm} mm clear` : ""}` : `a groove${l.widthMm ? ` ${l.widthMm} mm wide and` : ""} ${l.depthMm} mm deep for ${l.part}`);
  if (p.dogBones) lines.push(`${p.dogBones.count} dog-bone holes, ${p.dogBones.diameterMm} mm, one at each slot corner`);
  for (const t of p.tongues || []) lines.push(`${t.count} tongues, ${t.widthMm} mm wide and ${t.lengthMm} mm long, ${t.apartMm} mm apart, through ${t.into}${t.reliefMm ? `; dog-boned at the root on both sides, R ${t.reliefMm} mm` : ""}`);
  for (const t of p.lines || []) lines.push(t);                     // a build file opened as it is says its own (build.html?plan=)
  return lines;
}

/** The solids of a BuildPlan drawn in the viewer's frame - what Fusion will be asked to build. */
export function previewGroup(plan, edges) {
  const group = new THREE.Group(), mats = new Map();
  const mat = (c) => { const k = WOODS[c] || c || "#d9d9d4"; if (!mats.has(k)) mats.set(k, new THREE.MeshLambertMaterial({ color: k, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })); return mats.get(k); };
  for (const part of plan.parts) {
    const geo = partGeometry(part), mesh = new THREE.Mesh(geo, mat(part.material));
    if (edges) mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), edges));
    mesh.name = part.name;
    group.add(mesh);
  }
  return group;
}
