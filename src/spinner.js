// The LED spinner in the middle of the board, and the motor behind it, as they are drawn. Not in the BuildPlan: these are
// printed parts and a bought motor, not sheets. Built in a frame standing on the board's face at its centre: cm, x, y across
// the face, z out of it (z = 0 is the face; the board's back is z = -board thickness).
//
// Board up (Tom, 2026-12-16): the black LED mount (fixed, printed) with the strip of LEDs round its wall and the 44 mm LED ring
// at its foot, facing the disc from far enough below for its light to spread; the disc (turns, printed): white outside, a black lining inside its wall,
// its front one white skin with the sun engraved in it, lit by the ring from behind; openings cut in its wall. The motor
// sits in a pocket in the back of the board, its shaft through the board and the mount's hub into the disc's post.
// The sizes are the design in cad/parts.json (./printParts.js).
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { BRIEF, DIAGRAM, MOTOR } from "./plan.js";
import { dims, holderOutline, ringWedges, ribAngles, ribOutline } from "./printParts.js";

const GLOW = 3;                     // an LED is drawn as an unlit colour x this, so the studio's bloom catches it
const SUN = { thick: 0, lines: 1, glow: 2.2 };      // the cap's top lit from below: only the sun cut into it glows, the rest of the top does not (Tom, 2026-12-15: "it should just be the sun cutout"); glow: the lines' strength at 100 %, a stand-in
// Not given, so stand-ins (none of these change the light): the LED as drawn, the motor's colours.
const STAND_IN = { chip: [0.16, 0.5, 0.5], motor: "#2b2b2e", shaft: "#b9bbc0" };
export const PLA = { white: "#f3f2ee", black: "#1c1c1f" };      // the printed parts' two colours (Tom, 2026-12-16)
const cm = (v) => v / 10;

/** A piece of a ring: between radii r0 and r1, angles a0 and a1, from z0 up to z1. */
function sector(r0, r1, a0, a1, z0, z1, segments = 12) {
  const s = new THREE.Shape();
  s.absarc(0, 0, r1, a0, a1, false); s.absarc(0, 0, r0, a1, a0, true); s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: z1 - z0, bevelEnabled: false, curveSegments: segments }).translate(0, 0, z0);
}
/** A whole ring, as two halves (an outline that closes on itself has no inside). */
function ring(r0, r1, z0, z1) {
  const halves = [sector(r0, r1, 0, Math.PI, z0, z1, 48), sector(r0, r1, Math.PI, 2 * Math.PI, z0, z1, 48)], g = mergeGeometries(halves);
  halves.forEach((h) => h.dispose());
  return g;
}

/** The cap's top as it glows: the stand-in sun. The brief asks for "an illustration of a sun engraved deep into it" and gives
 *  no artwork, so this is a plain disc and rays, only so the glow through thin and thick plastic can be judged. */
function sunPicture() {
  const c = document.createElement("canvas"); c.width = c.height = 512;
  const g = c.getContext("2d"), k = Math.round(255 * SUN.thick);
  g.fillStyle = `rgb(${k},${k},${k})`; g.fillRect(0, 0, 512, 512);
  g.strokeStyle = g.fillStyle = "#fff"; g.lineCap = "round"; g.lineWidth = 9;
  g.beginPath(); g.arc(256, 256, 78, 0, 2 * Math.PI); g.stroke();
  for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6, r0 = 104, r1 = i % 2 ? 168 : 214; g.beginPath(); g.moveTo(256 + r0 * Math.cos(a), 256 + r0 * Math.sin(a)); g.lineTo(256 + r1 * Math.cos(a), 256 + r1 * Math.sin(a)); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4;
  return t;
}

// Not in the brief: a fixed sleeve standing on the board just outside the cap, cut like the skirt, for the moire Tom asked
// to try (2026-12-15: "moire patter"); a moire needs two cut walls, one moving past the other. Its sizes are in cad/parts.json.
const SHELLS = 12;                  // a cut wall is drawn as this many thin shells from its inner face to its outer, so it reads as solid

/** A wall round the centre from z0 up to z1, as thin shells between radii r0 and r1, for a material whose alphaMap is the wall's
 *  picture (./capMask.js): across the picture is once round, anticlockwise from +x; up it is z0 to z1. */
function wall(r0, r1, z0, z1) {
  const n = 256, pos = [], uv = [], index = [];
  for (let k = 0; k < SHELLS; k++) {
    const r = r0 + ((r1 - r0) * k) / (SHELLS - 1), base = k * (n + 1) * 2;
    for (let i = 0; i <= n; i++) { const a = (2 * Math.PI * i) / n; pos.push(r * Math.cos(a), r * Math.sin(a), z0, r * Math.cos(a), r * Math.sin(a), z1); uv.push(i / n, 0, i / n, 1); }
    for (let i = 0; i < n; i++) { const q = base + 2 * i; index.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(index); g.computeVertexNormals();
  return g;
}

/** The LED mount as it is drawn, cm: its pieces laid together, not joined into one solid (the joined solid, for printing, takes
 *  a moment to cut: ./printParts.js). It looks the same but for the wires' tunnel and opening, and is made in no time, so a
 *  slider for it redraws at once. */
function mountPieces(d) {
  const M = d.ledMount, k = dims(d).mount, c = (v) => v / 10, out = [];
  out.push(ring(c(k.r0), c(k.r1), 0, c(k.top)));                                           // the wall
  out.push(ring(c(k.bore), c(k.r0) + 0.01, 0, c(k.seat)));                                    // the solid back, the floor the ring lies on its top
  for (const pts of [holderOutline(d)]) out.push(new THREE.LatheGeometry([...pts, pts[0]].map(([r, z]) => new THREE.Vector2(c(r), c(z))), 96).rotateX(Math.PI / 2));      // the collar and the shelf
  for (const [r0, r1, wide, z0, z1, deg] of ringWedges(d)) out.push(new THREE.BoxGeometry(c(r1 - r0), c(wide), c(z1 - z0)).translate(c(r0 + r1) / 2, 0, c(z0 + z1) / 2).rotateZ(THREE.MathUtils.degToRad(deg)));      // the wedges at the ring's inside edge
  const rib = new THREE.Shape(ribOutline(d).map(([r, z]) => new THREE.Vector2(c(r), c(z))));
  for (const a of ribAngles(d)) out.push(new THREE.ExtrudeGeometry(rib, { depth: c(M.ribs.thick), bevelEnabled: false }).translate(0, 0, -c(M.ribs.thick) / 2).rotateX(Math.PI / 2).rotateZ(THREE.MathUtils.degToRad(a)));      // the ribs under the shelf
  const F = M.foot, ft = F.out > 0 ? F.thick : F.thick + k.foot - k.r1;      // the rebate's flat lip, or one at 45 degrees
  if (k.strip.z0 > F.thick + 0.5) out.push(ring(c(k.r1) - 0.01, c(k.r1 + M.stripStep), 0, c(k.strip.z0)));      // the step the strip's bottom edge sits on, if it is off the board
  if (F.thick > 0) out.push(new THREE.LatheGeometry([[k.r1, 0], [k.foot, 0], [k.foot, F.thick], [k.r1, ft], [k.r1, 0]].map(([r, z]) => new THREE.Vector2(c(r), c(z))), 96).rotateX(Math.PI / 2));      // the lip round the foot, its top at 45 degrees
  for (let i = 0; i < M.arms.count; i++) {
    const a = THREE.MathUtils.degToRad(M.arms.first + i * M.arms.step);
    const P = M.pins, high = k.seat + M.ringStop, x = c(P.at) * Math.cos(a), y = c(P.at) * Math.sin(a);
    out.push(ring(c(P.hole / 2), c(P.boss / 2), 0, c(high)).translate(x, y, 0));                                 // the boss, its hole for the dowel
    out.push(new THREE.CylinderGeometry(c(P.across / 2), c(P.across / 2), c(P.long + high), 16).rotateX(Math.PI / 2).translate(x, y, c(high - P.long) / 2));      // the wooden dowel, into the board
  }
  const merged = mergeGeometries(out.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => { for (const key of Object.keys(g.attributes)) if (key !== "position" && key !== "normal") g.deleteAttribute(key); return g; }));
  out.forEach((g) => g.dispose());
  return merged;
}

/** Everything drawn, for the design d (./printParts.js). Returns { group, parts: { key: Object3D }, set(...), dispose() }.
 *  parts' keys are the rows they can be hidden by: mount, leds, cap, sleeve, motor. */
export function spinner(d) {
  const C = DIAGRAM.COLOURS, group = new THREE.Group(), made = [], k = dims(d);
  const plastic = (colour, more = {}) => new THREE.MeshStandardMaterial({ color: colour, roughness: 0.6, ...more });
  const add = (parent, geometry, material) => { const m = new THREE.Mesh(geometry, material); m.castShadow = true; m.raycast = () => null; parent.add(m); made.push(m); return m; };
  const part = () => { const g = new THREE.Group(); group.add(g); return g; };

  // the LED mount, on the board: the printed part itself, white (Tom, 2026-12-17)
  const mount = part();
  add(mount, mountPieces(d), plastic(PLA.white));

  // the LEDs: a strip for each ring (one, or two one above the other) round the mount's wall, the LEDs on it (placed by set()),
  // and the LED ring at the mount's foot, facing the disc's front from below
  const leds = part(), L = d.lights, out = cm(k.mount.r1);
  const RINGS_MOST = 2, wide = cm(L.strip.wide), strips = Array.from({ length: RINGS_MOST }, () => add(leds, ring(out, out + 0.03, -wide / 2, wide / 2), plastic("#f4f4f2")));
  const chips = new THREE.InstancedMesh(new THREE.BoxGeometry(...STAND_IN.chip), new THREE.MeshBasicMaterial({ toneMapped: false }), RINGS_MOST * BRIEF.LEDS), m4 = new THREE.Matrix4(), turn = new THREE.Matrix4();
  for (let i = 0; i < RINGS_MOST * BRIEF.LEDS; i++) chips.setColorAt(i, new THREE.Color(0, 0, 0));
  let placed = "";
  const place = (heights) => {                               // a ring's LED k at bearing k * 30 degrees, clockwise from 12 o'clock, at the ring's height
    heights.forEach((z, at) => { for (let n = 0; n < BRIEF.LEDS; n++) {
      const b = (2 * Math.PI * (n + at / 2)) / BRIEF.LEDS, r =      // the upper strip staggered half a step: each LED between two below (Tom, 2026-12-16)
         out + 0.03 + STAND_IN.chip[0] / 2;
      chips.setMatrixAt(at * BRIEF.LEDS + n, m4.makeTranslation(r * Math.sin(b), r * Math.cos(b), z).multiply(turn.makeRotationZ(Math.PI / 2 - b)));
    } });
    chips.count = heights.length * BRIEF.LEDS; chips.instanceMatrix.needsUpdate = true;
    strips.forEach((m, at) => { m.visible = at < heights.length; if (m.visible) m.position.z = heights[at]; });
  };
  chips.raycast = () => null; chips.frustumCulled = false; leds.add(chips); made.push(chips);
  add(leds, ring(cm(L.ring.inside / 2), cm(L.ring.across / 2), cm(k.mount.seat), cm(k.mount.ringTop - 0.6)), plastic("#20242a"));      // its board
  const glowRing = add(leds, ring(cm(L.ring.inside / 2 + 1), cm(L.ring.across / 2 - 1), cm(k.mount.ringTop - 0.6), cm(k.mount.ringTop)), new THREE.MeshBasicMaterial({ toneMapped: false }));      // its LEDs

  // the cap: the front (its face glows with the sun), the white wall and its black lining with the openings, the post on the shaft
  const cap = part(), D = d.disc, tz = [cm(k.disc.under), cm(k.disc.top)], white = plastic(PLA.white), sun = sunPicture();
  const top = plastic(PLA.white, { emissive: new THREE.Color(C.glow), emissiveMap: sun, emissiveIntensity: 0 });
  add(cap, new THREE.CylinderGeometry(cm(k.disc.r1), cm(k.disc.r1), tz[1] - tz[0], 96).rotateX(Math.PI / 2).translate(0, 0, (tz[0] + tz[1]) / 2), [white, top, white]);      // side, front, back
  const post = cm(D.post.across) / 2;
  add(cap, new THREE.CylinderGeometry(post, post, tz[0] - cm(D.post.bottom), 32).rotateX(Math.PI / 2).translate(0, 0, (tz[0] + cm(D.post.bottom)) / 2), white);
  const cutWall = (colour) => plastic(colour, { side: THREE.DoubleSide, alphaTest: 0.5 });      // its alphaMap, the openings, comes with set()
  const skirt = [add(cap, wall(cm(k.disc.rl), cm(k.disc.r1), cm(k.disc.rim), tz[0]), cutWall(PLA.white)), add(cap, wall(cm(k.disc.r0), cm(k.disc.rl), cm(k.disc.rim), tz[0]), cutWall(PLA.black))];
  const sh = k.disc.shade;      // the shade's ring prints white (Tom, 2026-12-17): drawn over the black wall's top
  add(cap, ring(cm(sh.r0 - 0.02), cm(k.disc.rl), cm(sh.ringFrom), tz[0]), white);

  // the fixed sleeve outside the cap (only with the moire switched on): a solid foot on the board, the cut wall above it
  const sleeve = part(), [s0, s1] = [cm(k.sleeve.r0), cm(k.sleeve.r1)];
  add(sleeve, ring(s0, s1, 0, cm(k.sleeve.rim)), plastic(C.skirt));
  const sleeveWall = add(sleeve, wall(s0, s1, cm(k.sleeve.rim), cm(k.sleeve.under)), cutWall(C.skirt));
  const cutBy = (mesh, mask) => { if (mask && mesh.material.alphaMap !== mask.texture) { mesh.material.alphaMap = mask.texture; mesh.material.needsUpdate = true; } };

  // the motor, in its pocket in the back of the board, and its shaft through the board
  const motor = part(), back = cm(d.board.motorPocket - d.board.thick), [bw, bh, bd] = MOTOR.body.map(cm), sd = cm(d.motor.shaft.across), sl = cm(d.motor.shaft.out);
  add(motor, new THREE.BoxGeometry(bw, bh, bd).translate(0, 0, back - bd / 2), plastic(STAND_IN.motor, { roughness: 0.5, metalness: 0.3 }));
  add(motor, new THREE.CylinderGeometry(sd / 2, sd / 2, sl, 24).rotateX(Math.PI / 2).translate(0, 0, back + sl / 2), plastic(STAND_IN.shaft, { roughness: 0.3, metalness: 0.9 }));

  const orange = new THREE.Color(C.glow), tint = new THREE.Color();
  /** colours: the LEDs' colours as lit now (THREE.Color, 0..1), a ring's 12 then the next ring's; heights: each ring's height above the board (cm);
   *  sunLevel: 0..1; turned: radians; mask: the skirt's openings, sleeveMask: the sleeve's or null (both from ./capMask.js). */
  const set = ({ colours, heights, sunLevel, turned, mask, sleeveMask }) => {
    if (String(heights) !== placed) { placed = String(heights); place(heights); }
    colours.forEach((c, i) => chips.setColorAt(i, tint.copy(c).multiplyScalar(GLOW)));
    chips.instanceColor.needsUpdate = true;
    glowRing.material.color.copy(orange).multiplyScalar(sunLevel * GLOW);
    top.emissiveIntensity = sunLevel * SUN.glow;
    cap.rotation.z = turned;
    skirt.forEach((m) => cutBy(m, mask)); cutBy(sleeveWall, sleeveMask);
  };
  const dispose = () => { for (const m of made) { m.geometry.dispose(); [].concat(m.material).forEach((x) => x.dispose()); } sun.dispose(); };
  return { group, parts: { mount, leds, cap, sleeve, motor }, set, dispose };
}

/** Where a cut wall stands in the light's way, for ./orbitLight.js (cm; heights above the board's face): the middle of its wall,
 *  where its openings start (the disc's rim), the underside of the cap's top. */
export const lightWalls = (d) => { const k = dims(d); return { skirt: { r: cm(k.disc.mid), bottom: cm(k.disc.rim), top: cm(k.disc.under) }, sleeve: { r: cm(k.sleeve.mid), bottom: cm(k.sleeve.rim), top: cm(k.sleeve.under) } }; };
