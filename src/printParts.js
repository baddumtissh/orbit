// The 3D printed parts of Orbit as solids: the spinning disc (a white skin and a black lining, printed together in two
// colours), the LED mount (black), and the fixed sleeve for the moire. Their design is cad/parts.json (mm, heights above the
// board's front face), with the LEDs, the motor and the board cuts they fit to; here it is made into closed meshes, for the
// viewer's 3D print view and for the STL files it downloads. cad/print_parts.py makes the STEP files from the same file and
// the same opening outlines (./capShapes.js), so the two agree.
//
// Tom, 2026-12-16: the LED strip's middle 14 mm up, 10 mm wide; a 44 mm LED ring under the disc's front lights the sun engraved
// in it; the mount black, a pin on each arm (the hub he asked for, into a pocket in the board, dropped: it left too little board
// over the motor's boss), the opening for the strip's wires
// as small as can be; the disc white outside, black inside its walls but not behind its front, both as thin as can be; the gap
// between the mount's top and the disc's underside as small as can be. Then: "the light needs to diffuse so it has to be at a
// distance from the back of the spinning disc" - the ring sits in a rebate at the mount's foot, the mount open at the top.
import * as THREE from "three";
import { STLExporter } from "three/examples/jsm/exporters/STLExporter.js";
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from "three-bvh-csg";
import PARTS from "../cad/parts.json" with { type: "json" };
import ONE_STRIP from "../cad/versions/one-strip/parts.json" with { type: "json" };
import { outlines } from "./capShapes.js";

export const DESIGN = { lights: PARTS.lights, motor: PARTS.motor, board: PARTS.board, disc: PARTS.disc, sleeve: PARTS.sleeve, ledMount: PARTS.ledMount };
/** The design's versions (Tom, 2026-12-16: "save this model as a one led strip version and lets work on a modified 2 led strip
 *  version"), one shown at a time. path: the file it is saved to. */
export const VERSIONS = {
  two: { name: "Two strips", path: "cad/parts.json", design: DESIGN },
  one: { name: "One strip", path: "cad/versions/one-strip/parts.json", design: null },
};
export const ABOUT = PARTS.about;
const SEGMENTS = 128;               // straight pieces round a printed circle

/** A design as it came from somewhere (the browser, a link): every value the right kind, anything missing or wrong from `start`. */
export function sane(from, start = DESIGN) {
  if (Array.isArray(start)) return start;
  if (typeof start !== "object" || start === null) return typeof from === typeof start && (typeof from !== "number" || Number.isFinite(from)) ? from : start;
  const out = {};
  for (const key of Object.keys(start)) out[key] = sane(from && typeof from === "object" ? from[key] : undefined, start[key]);
  return out;
}
VERSIONS.one.design = sane({ lights: ONE_STRIP.lights, motor: ONE_STRIP.motor, board: ONE_STRIP.board, disc: ONE_STRIP.disc, sleeve: ONE_STRIP.sleeve, ledMount: ONE_STRIP.ledMount });

/** Everything else follows from the design: radii and heights, mm above the board's face. The mount is sized from the outside
 *  in (the disc, the gap, the strip, the wall), and the disc from the mount up (its top, the gap, the front). */
export function dims(d) {
  const D = d.disc, M = d.ledMount, L = d.lights, B = d.board, sh = d.motor.shaft;
  const strip = { z0: L.strip.centre - (L.strip.count * L.strip.wide) / 2, z1: L.strip.centre + (L.strip.count * L.strip.wide) / 2 };      // count strips, each `wide`, one above the other, their middle at `centre`      // count strips, each `wide`, one above the other, their middle at `centre`
  const r1 = D.across / 2, rl = r1 - D.skin, r0 = rl - D.lining;
  const mo = r0 - M.clear - L.strip.thick, mi = mo - M.wall, top = M.top, W = M.wires;
  const bore = D.post.across / 2 + M.hub.slack, ringOut = L.ring.across / 2 + M.ringSlack, rc = ringOut + M.collar;
  const seat = M.arms.thick, ringTop = seat + L.ring.thick;                    // the ring lies on the arms and the ledge, inside the collar
  const w0 = L.strip.centre - (W.shape === "slot" ? W.tall : W.round) / 2, w1 = w0 + (W.shape === "slot" ? W.tall : W.round);      // the strip's wires' opening, behind the strip's end, its middle level with the strip's and the openings' (Tom, 2026-12-16)
  const slope = Math.tan(THREE.MathUtils.degToRad(M.shelfAngle)), rise = (mi - rc) * slope;      // the shelf from the collar's top up to the wall, over the opening
  // the bevel's lower end `bevelAt` above the ring's floor (Tom, 2026-12-17: "closer to the top of the leds at 4.5mm"), its
  // underside meeting the collar a shelf's thickness lower; with no bevelAt, the shelf meets the wall `shelfDrop` below its top
  const thick = M.shelf / Math.cos(Math.atan(slope));
  const join = M.bevelAt > 0 ? seat + M.bevelAt - thick + rise : Math.max(w1 + 0.5, ringTop + rise, top - M.shelfDrop), collarTop = join - rise;
  const ringIn = L.ring.inside / 2 - M.ringSlackIn, foot = M.foot.out > 0 ? mo + M.foot.out : r0 - M.foot.gap;      // the rebate (Tom, 2026-12-16): a flat lip `out` past the strips' seat, the strips on it; or a lip out to near the lining      // the stops on the arms at the ring's inside edge; the foot's reach, near the disc's lining
  const mount = { r0: mi, r1: mo, top, bore, hubR: bore + M.hub.wall, ringIn, ringOut, rc, seat, ringTop, collarTop, join, slope, w0, w1, wiresZ: (w0 + w1) / 2, strip, foot, ledR: mo + L.strip.thick * 0.6 };
  const under = top + D.gap, tip = B.motorPocket - B.thick + sh.out;
  const disc = { r0, rl, r1, mid: (r0 + r1) / 2, rim: D.rim, under, top: under + D.front, cut: Math.min(D.openings.upTo, under) - D.rim, tall: under - D.rim, tip };
  // the shade (Tom, 2026-12-17): its own part, slid in from the back, its ring up in a rebate in the front's underside; printed
  // ring down, white for the ring (no black line through the front) then black for the slats: one colour change at `ring` mm
  disc.shade = { r0, r1: rl - D.shade.slack, from: D.rim, ringFrom: D.rim + disc.cut, top: under + D.shade.rebate, cutIn: r0 - D.shade.slack };
  disc.shade.ring = disc.shade.top - disc.shade.ringFrom;
  const S = d.sleeve, s0 = S.inside / 2;
  const sleeve = { r0: s0, r1: s0 + S.wall, mid: s0 + S.wall / 2, rim: D.rim, under, cut: disc.cut, tall: disc.tall };
  return { disc, sleeve, mount };
}
/** The openings round the disc's skirt, and the sleeve's (more of them, leaning the other way, another random pattern). */
export function discSpec(d) { const o = d.disc.openings; return { ...o, height: o.height - d.disc.rim }; }
export function sleeveSpec(d) { const s = discSpec(d); return { ...s, count: Math.max(s.count + d.sleeve.more, 1), lean: -s.lean, seed: s.seed + 1 }; }

// ---- solids ----
const evaluator = new Evaluator();
evaluator.attributes = ["position", "normal"];
evaluator.useGroups = false;
const brush = (g) => { const b = new Brush(g); b.updateMatrixWorld(); return b; };
const plain = (g) => { const out = g.index ? g.toNonIndexed() : g; for (const k of Object.keys(out.attributes)) if (k !== "position") out.deleteAttribute(k); out.computeVertexNormals(); return out; };
/** A cylinder about z from z0 up to z1. */
const cylinder = (r, z0, z1, n = SEGMENTS) => plain(new THREE.CylinderGeometry(r, r, z1 - z0, n).rotateX(Math.PI / 2).translate(0, 0, (z0 + z1) / 2));
/** An outline (x, y) stood up from z0 to z1. */
const prism = (shape, z0, z1, n = SEGMENTS) => plain(new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false, curveSegments: n / 4 }).translate(0, 0, z0));

/** An opening's outline wrapped round the wall: the solid it takes out, from radius ri to ro, standing on the wall's bottom edge at z. */
function cutter(outline, radius, ri, ro, z) {
  let pts = outline.map(([s, y]) => new THREE.Vector2(s, y));
  if (THREE.ShapeUtils.isClockWise(pts)) pts = pts.reverse();
  const tris = THREE.ShapeUtils.triangulateShape(pts, []), n = pts.length, pos = [];
  // a flat triangle across a wide opening sags inside the round wall: the outer face goes out by as much, so it clears the wall everywhere
  const span = Math.max(...tris.map((t) => Math.max(...t.map((j) => pts[j].x)) - Math.min(...t.map((j) => pts[j].x))));
  ro += (span * span) / (8 * radius);
  const at = (p, r) => { const a = p.x / radius; return [r * Math.cos(a), r * Math.sin(a), z + p.y]; };
  const o = pts.map((p) => at(p, ro)), i = pts.map((p) => at(p, ri)), tri = (a, b, c) => pos.push(...a, ...b, ...c);
  for (const [a, b, c] of tris) { tri(o[a], o[b], o[c]); tri(i[a], i[c], i[b]); }      // the outer face looks out, the inner looks in
  for (let k = 0; k < n; k++) { const m = (k + 1) % n; tri(o[k], i[k], i[m]); tri(o[k], i[m], o[m]); }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  return g;
}
/** `body` with the openings of a wall r0 to r1 cut in it: from below z0 (or from z0 when `from` is z0) up to z0 + cut. */
function cutOpenings(body, r0, r1, z0, spec, cut, from = z0 - 2) {
  const mid = (r0 + r1) / 2, round = 2 * Math.PI * mid, keep = new THREE.Box3(new THREE.Vector3(-r1 - 5, -r1 - 5, from), new THREE.Vector3(r1 + 5, r1 + 5, z0 + cut));
  const slab = brush(plain(new THREE.BoxGeometry(...keep.getSize(new THREE.Vector3()).toArray()).translate(...keep.getCenter(new THREE.Vector3()).toArray())));
  for (const outline of outlines(spec, round, cut)) {
    let c = brush(cutter(outline, mid, r0 - 0.4, r1 + 0.4, z0));
    if (outline.some(([, y]) => y > cut || z0 + y < from)) c = evaluator.evaluate(c, slab, INTERSECTION);      // the band above the openings, and the sleeve's foot, stay solid
    body = evaluator.evaluate(body, c, SUBTRACTION);
  }
  return body;
}
/** The D-shaped hole for the motor's shaft, from z0 to z1. */
function dHole(sh, z0, z1) {
  const R = sh.across / 2 + sh.slack, flat = Math.min(sh.flat - sh.across / 2 + sh.slack, R - 0.01), t = Math.acos(flat / R), s = new THREE.Shape();
  s.absarc(0, 0, R, t, 2 * Math.PI - t, false); s.lineTo(flat, R * Math.sin(t)); s.closePath();      // the arc the long way round, closed by the flat
  return prism(s, z0, z1, 64);
}

/** An outline (radius, height) turned round z, its faces looking out. */
const lathe = (pts) => { const g = plain(new THREE.LatheGeometry([...pts, pts[0]].map(([r, z]) => new THREE.Vector2(r, z)), SEGMENTS).rotateX(Math.PI / 2)); return check(g).volume < 0 ? plain(new THREE.LatheGeometry([...pts, pts[0]].reverse().map(([r, z]) => new THREE.Vector2(r, z)), SEGMENTS).rotateX(Math.PI / 2)) : g; };
const tube = (r0, r1, z0, z1) => { const s = new THREE.Shape(); s.absarc(0, 0, r1, 0, 2 * Math.PI, false); const h = new THREE.Path(); h.absarc(0, 0, r0, 0, 2 * Math.PI, true); s.holes.push(h); return prism(s, z0, z1); };
/** A cone's frustum about z, from radius ra at z0 to rb at z1. */
const frustum = (ra, rb, z0, z1, n = SEGMENTS) => plain(new THREE.CylinderGeometry(rb, ra, z1 - z0, n).rotateX(Math.PI / 2).translate(0, 0, (z0 + z1) / 2));
/** A box radial from r0 to r1, `wide` across, z0 to z1, turned to `deg` degrees. */
const spoke = (r0, r1, wide, z0, z1, deg) => plain(new THREE.BoxGeometry(r1 - r0, wide, z1 - z0).translate((r0 + r1) / 2, 0, (z0 + z1) / 2).rotateZ(THREE.MathUtils.degToRad(deg)));

/** The disc's white skin as it stands over the board: the outer wall with its openings, the front (one skin: the ring's light
 *  comes through it), and the post that sits on the motor's shaft. The D hole ends at the shaft's tip, so the disc rests there. */
export function discSolid(d) {
  const D = d.disc, k = dims(d).disc;
  const h = k.shade, inside = [[0, k.rim - 1], [k.rl, k.rim - 1], [k.rl, h.top], [h.cutIn, h.top], [h.cutIn, k.under], [0, k.under]];      // the inside, with the rebate for the shade's ring
  let disc = evaluator.evaluate(brush(cylinder(k.r1, k.rim, k.top)), brush(lathe(inside)), SUBTRACTION);      // a cup: the wall and the front in one
  disc = cutOpenings(disc, k.r0, k.r1, k.rim, discSpec(d), k.cut);
  disc = evaluator.evaluate(disc, brush(cylinder(D.post.across / 2, D.post.bottom, k.under + 0.5, 48)), ADDITION);
  disc = evaluator.evaluate(disc, brush(dHole({ ...d.motor.shaft, slack: D.post.slack }, D.post.bottom - 1, Math.min(k.tip, k.under - 0.6))), SUBTRACTION);
  return disc.geometry;
}
/** The shade: inside the white wall, from its rim up into the rebate in the front, cut with the same openings (right through the
 *  rim: Tom, 2026-12-16, "the slots need to cut through to the back edge of the disc"); the ring above the openings holds its slats. */
export function liningSolid(d) {
  const k = dims(d).disc, h = k.shade;
  return cutOpenings(brush(tube(h.r0, h.r1, h.from, h.top)), k.r0, k.r1, k.rim, discSpec(d), k.cut).geometry;
}
/** The shade's white ring, to draw over the shade (a hair bigger, so it shows white where it prints white). */
export function shadeRingSolid(d) {
  const h = dims(d).disc.shade;
  return tube(h.r0 - 0.02, h.r1 + 0.02, h.ringFrom + 0.01, h.top + 0.01);
}
/** The fixed sleeve outside the disc, for a moire: one wall from the board up to the disc's front, solid below the disc's rim, cut above it. */
export function sleeveSolid(d) {
  const k = dims(d).sleeve;
  return cutOpenings(brush(tube(k.r0, k.r1, 0, k.under)), k.r0, k.r1, k.rim, sleeveSpec(d), k.cut, k.rim).geometry;
}
/** Where an arm (along +x, `half` wide each side) meets the hub (radius R): the curve of radius f between them, as a plan's outline
 *  that runs a little into both. side: 1 the arm's +y side, -1 its -y side. Also used by cad/print_parts.py's twin. */
export function filletOutline(R, half, f, side) {
  const cy = half + f, cx = Math.sqrt((R + f) ** 2 - cy ** 2), a0 = -Math.PI / 2, a1 = Math.atan2(-cy, -cx), pts = [[cx, half - 0.5], [cx, half]];
  for (let i = 1; i <= 8; i++) { const a = a0 + ((a1 - a0) * i) / 8; pts.push([cx + f * Math.cos(a), cy + f * Math.sin(a)]); }
  const [tx, ty] = pts[pts.length - 1];
  pts.push([(tx * (R - 1)) / R, (ty * (R - 1)) / R], [R - 1, half - 0.5]);
  return pts.map(([x, y]) => [x, y * side]);
}
/** The outline, (radius, height), that turned round the middle makes the ring's holder: the ledge it lies on, the collar round it,
 *  and the shelf from the collar's top up to the mount's wall. The collar's inside face runs straight up to the shelf's top. */
export function holderOutline(d) {
  const M = d.ledMount, k = dims(d).mount, t = k.slope, thick = M.shelf / Math.cos(Math.atan(t)), out = k.r0 + 0.2;      // 0.2 mm into the wall, so a steep shelf stays under the wall's top
  // the underside's start eased: from `shelfEase` below the collar's top it leans out at 30 degrees from upright till it meets the shelf's slope
  const steep = Math.tan(Math.PI / 3), e = Math.min(M.shelfEase, k.collarTop - k.seat - 0.5), x = e > 0 && steep > t ? e / (steep - t) : 0;
  const ease = x > 0 ? [[k.rc, k.collarTop - e], [k.rc + x, k.collarTop + x * t]] : [[k.rc, k.collarTop]];
  // the top: down the slope from the wall to a flat step `collarStep` wide, then straight down the collar's inside face to the ring
  // (Tom, 2026-12-16, a sketch: the wall's top, its inside face, the slope, a flat, the collar's inside face)
  const s = Math.min(Math.max(M.collarStep, 0), out - k.ringOut - 1), flat = k.collarTop + thick + (k.ringOut + s - k.rc) * t;
  const top = s > 0 ? [[k.ringOut + s, flat], [k.ringOut, flat]] : [[k.ringOut, flat]];
  // standing in the mount's solid back (Tom, 2026-12-16: "make the back solid"), from 0.5 mm below its top: the back's top is the floor the ring lies on
  const base = k.seat - 0.5;
  return [[k.ringOut, base], [k.rc, base], ...ease, [out, k.collarTop + (out - k.rc) * t], [out, k.collarTop + (out - k.rc) * t + thick], ...top];
}
/** The round wall inside the ring, (radius, height): its inner rim's own round (Tom, 2026-12-16), standing in the solid back. */
export function ringWallOutline(d) {
  const M = d.ledMount, k = dims(d).mount, inner = k.ringIn - M.ringWall, base = k.seat - 0.5, wallTop = k.seat + M.ringStop;
  return [[inner, base], [k.ringIn, base], [k.ringIn, wallTop], [inner, wallTop]];
}
/** The wedges at the ring's inside edge, in place of a round wall (Tom, 2026-12-17: "dont make it a continuous circle, use the
 *  wedges like before"): one at each dowel, `wedge` wide, `ringWall` deep out to the ring's inside edge, 0.5 mm over the bosses' tops
 *  so no two tops meet. Each: [r0, r1, wide, z0, z1, degrees]. */
export function ringWedges(d) {
  const M = d.ledMount, k = dims(d).mount;
  return Array.from({ length: M.arms.count }, (_, i) => [k.ringIn - M.ringWall, k.ringIn, M.wedge, k.seat - 0.5, k.seat + M.ringStop + 0.5, M.arms.first + i * M.arms.step]);
}
/** One rib's (r, z) outline: from the bed up into the shelf, its top following the shelf's underside (the eased start too)
 *  0.5 mm inside the shelf, its ends 0.3 mm into the collar and the wall, so it is joined to all three. */
export function ribOutline(d) {
  const M = d.ledMount, k = dims(d).mount, t = k.slope, ct = k.collarTop, a = k.rc - 0.3, b = k.r0 + 0.3, up = 0.5;
  const steep = Math.tan(Math.PI / 3), e = Math.min(M.shelfEase, ct - k.seat - 0.5), x = e > 0 && steep > t ? e / (steep - t) : 0;
  const top = x > 0 ? [[k.rc + x, ct + x * t + up], [a, ct - e - 0.3 * steep + up]] : [[a, ct - 0.3 * t + up]];
  return [[a, k.seat - 0.5], [b, k.seat - 0.5], [b, ct + (b - k.rc) * t + up], ...top];
}
/** The ribs' angles, degrees: `count` round from `first`, leaving out any within 25 degrees of the wires' tunnel. */
export function ribAngles(d) {
  const R = d.ledMount.ribs, near = (a) => Math.abs(((a - d.ledMount.wires.at + 540) % 360) - 180) < 25;
  return Array.from({ length: R.count }, (_, i) => R.first + (i * 360) / R.count).filter((a) => !near(a));
}
/** The LED mount as it stands on the board, black, printed as it stands. A wall open at the top that the strip goes round, a step
 *  on it under the strip for the strip's bottom edge to sit on, and a lip round its foot that reaches out to just inside the disc's
 *  lining, so the strip's light can hardly get out under the disc. At its foot the LED ring lies on the arms and a ledge, between a
 *  stop on each arm at its inside edge and a collar round its outside, its LEDs facing the disc's front from far enough below for
 *  the light to spread. A shelf joins the collar's top to the wall; under it, a tunnel through the collar takes the ring's wires
 *  out to the hole in the board, and the strip's out through the wall's opening behind the strip's end, all in the dark. The arms
 *  meet at a hub the disc's post turns in, rounded into it; on each, a boss with a hole for a wooden dowel that locates the mount
 *  in a hole in the board (Tom, 2026-12-16: "go with the dowels but i will use wooden dowels", "make 6mm holes in the arms"). */
export function mountSolid(d) {
  const M = d.ledMount, k = dims(d).mount, W = M.wires, F = M.foot, P = M.pins, high = k.seat + M.ringStop;
  // the wall and the back as one cup: the back solid, `seat` thick, its top the floor the ring lies on (Tom, 2026-12-16: "make the back
  // solid ... we only need the hole for the spindle, and we need a wide hole for the wires")
  // with the foot: a lip round it, flat underneath, its top at 45 degrees from its edge up to the wall. All one outline turned round
  // the middle (from inside the shaft's hole, cut after), so no two pieces meet on the bed
  // no lip (foot.thick 0) when the strips stand on the board (Tom, 2026-12-16, two strips); no step when the strip's bottom is on the board
  const lip = F.thick <= 0 ? [[k.r1, 0]] : F.out > 0 ? [[k.foot, 0], [k.foot, F.thick], [k.r1, F.thick]] : [[k.foot, 0], [k.foot, F.thick], [k.r1, F.thick + k.foot - k.r1]];      // the rebate's flat lip on the back side only, nothing overhangs; or a lip at 45 degrees
  let m = brush(lathe([[k.bore - 1, 0], ...lip, [k.r1, k.top], [k.r0, k.top], [k.r0, k.seat], [k.bore - 1, k.seat]]));
  const parts = [lathe(holderOutline(d)), ...ringWedges(d).map((w) => spoke(...w))];
  if (k.strip.z0 > F.thick + 0.5) parts.unshift(tube(k.r1 - 0.3, k.r1 + M.stripStep, Math.max(F.thick, 0.5), k.strip.z0));
  // ribs under the shelf, from the collar to the wall, so the shelf is held as it prints and after; none on the wires' side
  const R = M.ribs, rib = new THREE.Shape(ribOutline(d).map(([x, y]) => new THREE.Vector2(x, y)));
  for (const a of ribAngles(d)) parts.push(plain(new THREE.ExtrudeGeometry(rib, { depth: R.thick, bevelEnabled: false }).translate(0, 0, -R.thick / 2).rotateX(Math.PI / 2).rotateZ(THREE.MathUtils.degToRad(a))));
  // a boss round each dowel's hole, standing on the back so the dowel is held deeper
  for (let i = 0; i < M.arms.count; i++) { const rad = THREE.MathUtils.degToRad(M.arms.first + i * M.arms.step); parts.push(cylinder(P.boss / 2, k.seat - 0.5, high, 48).translate(P.at * Math.cos(rad), P.at * Math.sin(rad), 0)); }
  for (const p of parts) m = evaluator.evaluate(m, brush(p), ADDITION);
  m = evaluator.evaluate(m, brush(cylinder(k.bore, -1, k.top + 1, 64)), SUBTRACTION);
  for (let i = 0; i < M.arms.count; i++) { const rad = THREE.MathUtils.degToRad(M.arms.first + i * M.arms.step); m = evaluator.evaluate(m, brush(cylinder(P.hole / 2, -1, high + 1, 48).translate(P.at * Math.cos(rad), P.at * Math.sin(rad), 0)), SUBTRACTION); }
  const tunnelEnd = Math.sqrt(k.r0 ** 2 - (M.tunnel / 2) ** 2) - 0.1;      // its corners stop inside the wall's round inner face
  // the wires' opening, the one wide hole through the back: from inside the round wall inside the ring (Tom, 2026-12-16: "extrude that
  // opening ... the other direction as well") out to the wall, so it is its full width on the collar's curved inside face too, and up
  // past the ring's top, for the wires leaving the ring's back above the floor
  m = evaluator.evaluate(m, brush(spoke(k.ringIn - M.ringWall - 1, tunnelEnd, M.tunnel, -1, k.ringTop + M.tunnelUp, W.at)), SUBTRACTION);
  const hole = W.shape === "slot" ? spoke(k.r0 - 0.5, k.r1 + M.stripStep + 1, W.wide, k.w0, k.w1, W.at)
    : plain(new THREE.CylinderGeometry(W.round / 2, W.round / 2, k.r1 - k.r0 + 1.5, 32).rotateZ(Math.PI / 2).translate((k.r0 + k.r1) / 2 + 0.25, 0, k.wiresZ).rotateZ(THREE.MathUtils.degToRad(W.at)));
  m = evaluator.evaluate(m, brush(hole), SUBTRACTION);
  return m.geometry;
}

// ---- for printing ----
/** The parts as they go on the printer's bed (mm, z up from the bed). The disc's two colours print as one, on its front (no
 *  supports): load both files as one object with two parts. The mount and the sleeve print as they stand: the mount's shelf
 *  overhangs at 90 less its angle (50 degrees from upright at 40), which PLA prints without supports. */
const flipped = (g, top) => g.rotateX(Math.PI).translate(0, 0, top);
export const PRINTED = {
  disc: { name: "Spinning disc · white", file: "orbit-disc-white.stl", solid: discSolid, onBed: (g, d) => flipped(g, dims(d).disc.top) },
  lining: { name: "Shade · white ring, then black", file: "orbit-shade.stl", solid: liningSolid, onBed: (g, d) => flipped(g, dims(d).disc.shade.top) },
  ledMount: { name: "LED mount · white", file: "orbit-led-mount.stl", solid: mountSolid, onBed: (g) => g },
  sleeve: { name: "Fixed sleeve", file: "orbit-sleeve.stl", solid: sleeveSolid, onBed: (g) => g },
};
/** What a solid is, for a check that it will print: its volume (mm3), and whether it is closed - the volume of a closed
 *  solid is the same whatever point it is reckoned from (CSG leaves T-junctions, which slicers take, so edges are not counted). */
export function check(geometry) {
  // the volume again from a point off to one side, as far from the part for its size in mm or in cm: a hole shows as a difference
  geometry.computeBoundingBox(); const box = geometry.boundingBox, size = box.getSize(new THREE.Vector3()).length();
  const p = geometry.attributes.position, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), o = box.getCenter(new THREE.Vector3()).add(new THREE.Vector3(1, -0.7, 0.5).multiplyScalar(size));
  let volume = 0, moved = 0;
  for (let t = 0; t < p.count; t += 3) {
    a.fromBufferAttribute(p, t); b.fromBufferAttribute(p, t + 1); c.fromBufferAttribute(p, t + 2);
    volume += a.dot(b.clone().cross(c)) / 6;
    a.sub(o); b.sub(o); c.sub(o); moved += a.dot(b.clone().cross(c)) / 6;
  }
  return { volume, closed: Math.abs(volume - moved) < 1e-3 * Math.max(1, Math.abs(volume)), triangles: p.count / 3 };
}
/** A binary STL of the part, on the bed. */
export function stl(key, d) {
  const part = PRINTED[key], g = part.onBed(part.solid(d), d), mesh = new THREE.Mesh(g);
  const out = new STLExporter().parse(mesh, { binary: true });
  g.dispose();
  return out;
}
