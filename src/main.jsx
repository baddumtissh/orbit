// Orbit in the browser: orbit it, pull it apart, hide parts, switch between the 24 layouts of the brief.
//
// Drawn by the trophy cabinet program's studio render, imported from that project (not copied):
//   @trophy/Studio.jsx     its studio lighting rig (softboxes, key + fill, contact shadows, ACES, AO, bloom)
//   @configurator/viewer   studio-systems' render engine: BuildPlan -> meshes
// What this file adds: the board and tiles as a BuildPlan (./plan.js), the spinner in the middle (./spinner.js), the LEDs'
// light through the turning cap (./orbitLight.js), the iridescent surface, the explode slider, and the side panel, styled
// as the trophy cabinet's build view.
// The viewer before the brief (the acrylic box) is kept, unused, in old/acrylic-box/.
//
// Tom, 2026-12-16: "build a viewer for each part ... so that we can work on creating different parts of the design independently.
// The elements should be split into - acrylic box, electronics housing, electronics, artwork (engraved wood and squares), 3d print
// (disc, led mount). any designs made need to be updated to the main file." So the page has six views of one model (SECTIONS):
// each shows its own parts and its own controls, and every change made in one is the same change in the whole piece. The printed
// parts' design is cad/parts.json (./printParts.js), which the 3D print view edits and saves, and the Python CAD builds from.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import Studio from "@trophy/Studio.jsx";
import { faceOutlines } from "@trophy/outline.js";
import { buildScene } from "@configurator/viewer";
import { ledSetup, ledUpdate } from "./orbitLight.js";
import { spinner, lightWalls, PLA as PRINTED_IN } from "./spinner.js";
import { capMask, SHAPES, USES } from "./capMask.js";
import { measures, measureLines } from "./measure.js";
import { DESIGN, VERSIONS, ABOUT as PARTS_ABOUT, sane, dims, holderOutline, discSpec, sleeveSpec, PRINTED, stl } from "./printParts.js";
import { BRIEF, DIAGRAM, MOTOR, CASE, OPTIONS, FIRST, PATTERN_NAMES, optionId, makePlan } from "./plan.js";

// ---- surfaces ----
// clear acrylic: the trophy cabinet's clear sheet (src/Studio.jsx: black, see-through, only reflects; drawn a hair towards the eye)
const CLEAR = { opacity: 0.14, roughness: 0.05 };
const EDGE = { color: "#eaf6fb", opacity: 0.55 };          // the cut edges of a clear sheet catch the light: drawn as lines, so the case reads
const CUT_PROUD = 0.002;         // cm a cut stands proud of the face it opens into, so no cut face lies in a part face (as the build view's)
const MATTE = { roughness: 0.85, clearcoat: 0, envMapIntensity: 1.25 };          // bare pale wood: the trophy cabinet's MATTE, taking the softboxes in full. No grain is drawn.
// iridescent acrylic: a thin-film coat on a see-through sheet. Film thickness varies a little tile to tile, as the colour of the real sheet does with angle.
// Its colour here goes round the spectrum with the way each tile is turned, as the real sheet's colour goes with the angle it is seen at.
const IRIDESCENT = { saturation: 0.9, lightness: 0.66, roughness: 0.06, opacity: 0.62, ior: 1.8, film: [260, 560] };
// Tom, 2026-12-15: "add the one way film as an option" (of "one way privacy film to the inside faces of the acrylic"). On the front
// and the four sides (the back panel is behind the board). What it does here:
//   the light     comes back to the board off those five faces, and less of it gets out to the wall (./orbitLight.js);
//   from outside  a panel is a mirror of the room, with the inside showing through at the share the film lets through;
//   from inside   the four sides are mirrors of what is in the case, drawn as real reflections, and of each other, MIRROR.deep deep.
// The film's two shares are not given: sliders, starting at a common silver film's (15 % through, 60 % reflected). The front's own
// inside face is not drawn as a mirror: it is only ever seen from behind.
const ONE_WAY = { on: false, pass: 0.15, reflect: 0.6 };
const MIRROR = { px: [640, 480], deep: 2, gap: 0.01, roughness: 0.08 };      // a reflection's picture; reflections of reflections followed this far; cm a mirror stands in from its panel
const MIRROR_SHADER = { name: "OneWayFilm", uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null }, share: { value: ONE_WAY.reflect } },
  vertexShader: "uniform mat4 textureMatrix; varying vec4 vUv;\nvoid main() { vUv = textureMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
  fragmentShader: "uniform sampler2D tDiffuse; uniform float share; varying vec4 vUv;\nvoid main() { gl_FragColor = vec4(texture2DProj(tDiffuse, vUv).rgb * share, 1.0);\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n}" };
const VIEW_FROM = [0.55, 0.3, 1.6], VIEW_DISTANCE = 110;   // cm
const WALL = { size: [400, 300], colour: "#ffffff", roughness: 0.9, gap: 0.02 };      // the wall the piece hangs on (Tom, 2026-12-14): its size and colour are not given; not a part
const OUT = { cap: 22, leds: 14, sleeve: 10, mount: 6, motor: -8 };      // cm each part is pulled out of the board's face when pulled apart (the wall goes back with the back panel)

/** A sheet with slots at any angle in its top face (the board), built outright: a lower layer the slots stop at, and
 *  an upper layer whose outline has the slots as openings. In the part's own frame, cm. */
function slottedSheet(part) {
  const { profile, height } = part.solid, cuts = part.meta.cuts, depth = cuts[0].size[2], v = (q) => new THREE.Vector2(q[0], q[1]);
  const face = new THREE.Shape(profile.map(v));
  for (const c of cuts) {
    const cx = c.pos[0] + c.size[0] / 2, cy = c.pos[1] + c.size[1] / 2, hx = c.size[0] / 2, hy = c.size[1] / 2, cos = Math.cos(c.rot || 0), sin = Math.sin(c.rot || 0);
    face.holes.push(new THREE.Path([[-hx, -hy], [-hx, hy], [hx, hy], [hx, -hy]].map(([x, y]) => new THREE.Vector2(cx + x * cos - y * sin, cy + x * sin + y * cos))));
  }
  const lower = new THREE.ExtrudeGeometry(new THREE.Shape(profile.map(v)), { depth: height - depth, bevelEnabled: false });
  const upper = new THREE.ExtrudeGeometry(face, { depth, bevelEnabled: false }).translate(0, 0, height - depth);
  const both = mergeGeometries([lower, upper]); lower.dispose(); upper.dispose();
  return both;
}
const slotted = (part) => !!(part.meta && part.meta.cuts && part.meta.cuts.some((c) => c.rot !== undefined));
/** The plan as the engine is given it: each cut that opens into a face of its part is made a hair deeper through that
 *  face. The slotted sheet goes in uncut (it is built by slottedSheet). */
function forDisplay(plan) {
  const out = structuredClone(plan);
  for (const p of out.parts) {
    const cuts = p.meta && p.meta.cuts;
    if (!cuts) continue;
    if (slotted(p)) { delete p.meta.cuts; continue; }
    const xs = p.solid.profile.map((q) => q[0]), ys = p.solid.profile.map((q) => q[1]);
    const lo = [Math.min(...xs), Math.min(...ys), 0], hi = [Math.max(...xs), Math.max(...ys), p.solid.height];
    for (const c of cuts) for (const k of [0, 1, 2]) {
      if (Math.abs(c.pos[k] - lo[k]) < 1e-6) { c.pos[k] -= CUT_PROUD; c.size[k] += CUT_PROUD; }
      if (Math.abs(c.pos[k] + c.size[k] - hi[k]) < 1e-6) c.size[k] += CUT_PROUD;
    }
  }
  return out;
}

/** Everything drawn for one layout, in the shape the trophy cabinet's Studio takes (root, centre, size, height). */
function content(id) {
  const plan = makePlan(id), parts = new Map(plan.parts.map((p) => [p.id, p]));
  const solids = buildScene(forDisplay(plan), { sheen: "satin" });
  const meshes = [];
  let n = 0;
  solids.traverse((o) => {
    const part = o.isMesh && parts.get(o.userData.partId);
    if (!part) return;
    const surface = part.meta.surface, was = o.material;
    if (slotted(part)) { o.geometry.dispose(); o.geometry = slottedSheet(part); }
    if (surface === "clear") {
      o.material = new THREE.MeshStandardMaterial({ name: was.name, color: 0x000000, side: THREE.DoubleSide, transparent: true, depthWrite: false, opacity: 1 - Math.sqrt(1 - CLEAR.opacity),
        roughness: CLEAR.roughness, metalness: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
      was.dispose(); o.castShadow = false; o.renderOrder = 2;
      const edges = new THREE.LineSegments(part.meta.cuts ? faceOutlines(o.geometry) : new THREE.EdgesGeometry(o.geometry, 30), new THREE.LineBasicMaterial({ color: EDGE.color, transparent: true, opacity: EDGE.opacity, depthWrite: false }));
      edges.raycast = () => null; o.add(edges);
    } else if (surface === "iridescent") {
      const t = Math.abs((Math.sin(++n * 12.9898) * 43758.5453) % 1), film = IRIDESCENT.film[0] + t * (IRIDESCENT.film[1] - IRIDESCENT.film[0]);
      const turn = (((part.transform.rotationDeg[1] % 180) + 180) % 180) / 180;      // which way the tile is turned, 0..1
      o.material = new THREE.MeshPhysicalMaterial({ name: was.name, color: new THREE.Color().setHSL((turn + 0.5 + (t - 0.5) * 0.08) % 1, IRIDESCENT.saturation, IRIDESCENT.lightness), metalness: 0, roughness: IRIDESCENT.roughness, side: THREE.DoubleSide,
        transparent: true, opacity: IRIDESCENT.opacity, iridescence: 1, iridescenceIOR: IRIDESCENT.ior, iridescenceThicknessRange: [film, film], clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.8 });
      was.dispose(); o.renderOrder = 1;
    } else if (surface === "matte") Object.assign(was, MATTE);
    o.userData.surface = surface;
    o.userData.base = o.position.clone();
    o.userData.explode = new THREE.Vector3(...(part.meta.explode || [0, 0, 0]));
    meshes.push(o);
  });
  // BuildPlan Z-up turned to the engine's Y-up
  const turned = new THREE.Group(); turned.rotation.x = -Math.PI / 2; turned.add(solids);
  const root = new THREE.Group(); root.add(turned);
  // the LEDs' light on the board (./orbitLight.js), in the board's own frame: x, y across its face, z out of it
  const sheet = plan.parts.find(slotted), face = meshes.find((m) => m.userData.partId === sheet.id), at = sheet.transform.position;
  const tiles = meshes.filter((m) => m.userData.surface === "iridescent").sort((a, b) => a.userData.partId.localeCompare(b.userData.partId));      // in slot order
  const cut = sheet.meta.cuts[0], xs = sheet.solid.profile.map((q) => q[0]), ys = sheet.solid.profile.map((q) => q[1]), tile = BRIEF.TILE / 10;
  const led = ledSetup(sheet.meta.cuts.map((c) => ({ x: c.pos[0] + c.size[0] / 2, y: c.pos[1] + c.size[1] / 2, angle: c.rot })), sheet.solid.height, [tile / 2, (tile - cut.size[2]) / 2], [Math.max(...xs), Math.max(...ys)]);
  led.engrave(sheet.meta.engrave);
  // the wall the case hangs on: flat against the back panel, facing the room. Not in the plan (it is not a part to make).
  const [lo, hi] = [plan.bbox.min, plan.bbox.max];
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(...WALL.size).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: WALL.colour, roughness: WALL.roughness }));
  wall.position.set((lo[0] + hi[0]) / 2, hi[1] + WALL.gap, (lo[2] + hi[2]) / 2); wall.receiveShadow = true; wall.raycast = () => null;
  wall.userData.base = wall.position.clone(); wall.userData.explode = meshes.find((m) => m.userData.partId === "back").userData.explode;      // it goes back with the back panel
  led.dress(face, "face"); led.dress(wall, "wall");
  // the case's four sides show a faint patch where a beam goes out through them. The front panel is left out: the light meets it
  // at a glancing angle, and it lies over the whole picture, so its patch would cost every pixel the sum a second time for little.
  for (const m of meshes) if (["top", "bottom", "left", "right"].includes(m.userData.partId)) led.dress(m, "panel");
  // the spinner and the motor, standing on the board's face at its centre (the board stands up with one turn about x)
  // (the spinner itself is made from the printed parts' design, and put in `spinAt` by the App, so it can be made again on its own)
  const centre = sheet.meta.engrave.centre, spinAt = new THREE.Group();
  const inFace = new THREE.Group(); inFace.position.set(...at); inFace.rotation.x = Math.PI / 2; inFace.add(spinAt);
  spinAt.position.set(centre[0], centre[1], sheet.solid.height);
  // the one way film's mirrors: the inside faces of the four sides, from the front panel back to the board's face (plan frame, cm)
  const T = CASE.T / 10, W = CASE.W / 10, ART = CASE.ART / 10, mid = T + ART / 2, mirrors = [], depth = { now: 0 };
  for (const [panel, pos, rot] of [["left", [T + MIRROR.gap, mid, W / 2], [0, Math.PI / 2, 0]], ["right", [W - T - MIRROR.gap, mid, W / 2], [0, -Math.PI / 2, 0]],
    ["bottom", [W / 2, mid, T + MIRROR.gap], [0, 0, 0]], ["top", [W / 2, mid, W - T - MIRROR.gap], [Math.PI, 0, 0]]]) {
    const m = new Reflector(new THREE.PlaneGeometry(W - 2 * T, ART), { textureWidth: MIRROR.px[0], textureHeight: MIRROR.px[1], shader: MIRROR_SHADER, multisample: 0 });
    m.position.set(...pos); m.rotation.set(...rot); m.raycast = () => null; m.visible = false;
    m.userData.panel = panel; m.userData.base = m.position.clone(); m.userData.explode = meshes.find((x) => x.userData.partId === panel).userData.explode;
    // a mirror seen in a mirror is drawn too, MIRROR.deep deep; past that the mirrors are left out of the picture (the panel behind shows)
    const draw = m.onBeforeRender;
    m.onBeforeRender = (renderer, scene, camera) => {
      depth.now++;
      const out = depth.now === MIRROR.deep ? mirrors.filter((x) => x !== m && x.visible) : [];
      for (const x of out) x.visible = false;
      draw.call(m, renderer, scene, camera);
      for (const x of out) x.visible = true;
      depth.now--;
    };
    mirrors.push(m);
  }
  turned.add(wall, inFace, ...mirrors); root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(solids).union(new THREE.Box3().setFromObject(inFace)), size = box.getSize(new THREE.Vector3());
  const dispose = () => { solids.traverse((o) => { if (o.isMesh || o.isLineSegments) { o.geometry.dispose(); [].concat(o.material).forEach((m) => m.dispose()); } }); wall.geometry.dispose(); wall.material.dispose(); led.dispose(); for (const m of mirrors) { m.geometry.dispose(); m.dispose(); } };
  return { plan, root, meshes, tiles, face, led, wall, spinAt, mirrors, lit: centre, centre: box.getCenter(new THREE.Vector3()), height: size.y, size: Math.max(size.x, size.y, size.z), dispose };
}

// ---- the side panel, in the look of the trophy cabinet's build view (studio-systems' configurator) ----
const INK = "#241f18", LABEL = "#8a8378", LINE = "#ece7dc", RED = "#ef2f31";
const card = { background: "#fff", border: `1px solid ${LINE}`, borderRadius: 12, padding: "14px 14px 12px", marginTop: 12 };
const label = { font: "600 11px 'Barlow Semi Condensed', sans-serif", letterSpacing: ".09em", textTransform: "uppercase", color: LABEL, marginBottom: 8 };
const pill = (on) => ({ border: `1px solid ${on ? INK : LINE}`, background: on ? INK : "#fff", color: on ? "#fff" : INK, borderRadius: 999, padding: "5px 12px", fontWeight: 600, fontSize: 12.5 });
const row = { display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, padding: "6px 0", borderTop: `1px solid ${LINE}` };
const proposed = { font: "600 10px 'Barlow Semi Condensed', sans-serif", letterSpacing: ".08em", textTransform: "uppercase", color: RED, border: `1px solid ${RED}`, borderRadius: 999, padding: "1px 6px", marginLeft: 6, whiteSpace: "nowrap" };
const pills = { display: "flex", flexWrap: "wrap", gap: 6 };

const ROWS = (count, design) => [
  ...[["front", "Front", CASE.W, CASE.W], ["back", "Back", CASE.W, CASE.W], ["top", "Top", CASE.W, CASE.D - 2 * CASE.T], ["bottom", "Bottom", CASE.W, CASE.D - 2 * CASE.T], ["left", "Left", CASE.W - 2 * CASE.T, CASE.D - 2 * CASE.T], ["right", "Right", CASE.W - 2 * CASE.T, CASE.D - 2 * CASE.T]]
    .map(([key, name, a, b]) => ({ key, name: `${name} panel`, what: `${a} × ${b} × ${CASE.T} clear acrylic` })),
  { key: "board", name: "Board", what: `${BRIEF.BOARD} × ${BRIEF.BOARD} × ${BRIEF.BOARD_T} pale wood · pockets for the motor and the mount` },
  { key: "squares", name: `Tiles × ${count}`, what: `${BRIEF.TILE} × ${BRIEF.TILE} × ${BRIEF.TILE_T} iridescent acrylic` },
  { key: "cap", name: "Spinning disc", what: `printed, white, with a separate shade (white ring, black slats) · ${design.disc.across} across, openings cut in its wall` },
  { key: "leds", name: "LEDs", what: `${BRIEF.LEDS} on a strip round the LED mount · a ${design.lights.ring.across} mm ring in its top, lighting the sun` },
  { key: "sleeve", name: "Fixed sleeve, for the moiré", what: "printed · not in the brief · only with the sleeve switched on" },
  { key: "mount", name: "LED mount", what: "printed, white · the strip round its wall, the ring in its top" },
  { key: "motor", name: "Motor", what: `NEMA 17, ${MOTOR.body.join(" × ")} · D shaft ${design.motor.shaft.across} mm, ${design.motor.shaft.out} mm out · in a ${design.board.motorPocket} mm pocket` },
  { key: "wall", name: "Wall behind", what: `not a part · ${WALL.size[0] / 100} × ${WALL.size[1] / 100} m, white (not given)` },
];
const rowOf = (id) => (id.startsWith("sq-") ? "squares" : id);
// The six views (Tom, 2026-12-16), and the parts each shows. Electronics housing has no parts yet: Tom is to list them.
const SECTIONS = {
  all: { name: "Whole piece" },
  box: { name: "Acrylic box", rows: ["front", "back", "top", "bottom", "left", "right"] },
  housing: { name: "Electronics housing", rows: [] },
  electronics: { name: "Electronics", rows: ["leds", "motor"] },
  artwork: { name: "Artwork", rows: ["board", "squares"] },
  print: { name: "3D print", rows: ["cap", "sleeve", "mount"] },
};
const FOCUS = { all: "All printed parts", cap: "Disc", mount: "LED mount", sleeve: "Sleeve" };      // the 3D print view, one part at a time
/** Whether a part shows: in the view, and not hidden by its row. */
const shows = (key, section, focus, hidden, ledsInPrint = false) => !hidden.has(key) && (section === "all" ? true : section === "print" && key === "leds" ? ledsInPrint && focus !== "cap" : SECTIONS[section].rows.includes(key) && (section !== "print" || focus === "all" || focus === key));      // the 3D print view shows the LEDs too when asked (Tom, 2026-12-16: "show the view also with the 10mm strip on it")

// ---- the light and the cap: what the brief asks to be settings. Where it gives no starting value, the slider says "not given". ----
const LIGHT = { mode: "white", intensity: 0.5, chase: 0.2, sun: 0.6, lit: Array(2 * BRIEF.LEDS).fill(true), sequence: "steady", run: 3, chaseRate: 4, randomRate: 2,
  rings: 1, low: 7, high: 17, lowWay: "cw", highWay: "acw", offset: 0,
  apart: false, upMode: "white", upChase: 0.2, upSequence: "steady", upRun: 3, upChaseRate: 4, upRandomRate: 2 };      // apart: the upper strip animated by itself, with its own up* settings (Tom, 2026-12-16: "i want them to be able to be animated seperatly")
/** The settings one ring of LEDs runs on: the upper strip's own when the strips are animated apart. */
const ringLight = (light, upper) => (upper && light.rings === 2 && light.apart ? { ...light, mode: light.upMode, chase: light.upChase, sequence: light.upSequence, run: light.upRun, chaseRate: light.upChaseRate, randomRate: light.upRandomRate } : light);      // rings: one ring (at the brief's 14 mm) or two; low, high: the two rings' heights above the board, mm (not given); lit: the lower ring's 12, then the upper's
/** Each ring's height above the board, mm. */
const ringHeights = (light, design) => { const S = design.lights.strip, n = light.rings;      // each strip's middle: the design's strips, one above the other (Tom, 2026-12-16: two 10 mm strips)
  return Array.from({ length: n }, (_, at) => S.centre + (at - (n - 1) / 2) * S.wide); };      // chase: turns of the rainbow a second; sun: the orange ring under the cap's top; lit: which of the 12 LEDs are on (Tom, 2026-12-15: "give me the ability to vary which are on and off")
const MODES = { white: "All white", rainbow: "Rainbow chase", warm: "Warm orange and gold" };
// Tom, 2026-12-15: "have a chase pattern on the leds and a random on off sequence". Which of the LEDs that are switched on are lit at a moment:
//   chase    a run of `run` LEDs next to each other, stepping clockwise `chaseRate` LEDs a second
//   random   each LED on or off (an even chance), drawn afresh `randomRate` times a second, each LED by itself
// How long the run is and how fast either goes are not given: sliders.
const SEQUENCES = { steady: "Steady", chase: "Chase", random: "Random on and off" };
const fract = (v) => v - Math.floor(v);
// Tom, 2026-12-15: "two rings of leds one above the other with the ability to have them going in different directions or the same
// direction but offset": each ring's chase goes its own way round, and the upper ring's run starts `offset` LEDs on from the lower's.
// "i need a direction control for each set of leds": the two directions are always in the panel, and the rainbow's colours go each ring's way too.
// LED i is LED i % 12 of ring floor(i / 12) (0 the lower ring, 1 the upper).
const WAYS = { cw: "Clockwise", acw: "Anticlockwise" };
const sequenced = (all, i, t) => {
  const light = ringLight(all, i >= BRIEF.LEDS);
  if (light.sequence === "chase") {
    const upper = i >= BRIEF.LEDS, k = i % BRIEF.LEDS, step = Math.floor(t * light.chaseRate), cw = (upper ? light.highWay : light.lowWay) === "cw";
    const head = (cw ? step : -step) + (upper ? light.offset : 0), behind = cw ? head - k : k - head;      // the run trails its head
    return (((behind % BRIEF.LEDS) + BRIEF.LEDS) % BRIEF.LEDS) < light.run;
  }
  if (light.sequence === "random") return fract(Math.sin(Math.floor(t * light.randomRate) * 127.1 + i * 311.7 + 74.7) * 43758.5453) < 0.5;
  return true;
};
const WARM = [DIAGRAM.COLOURS.glow, DIAGRAM.COLOURS.strip];      // orange and gold as the brief's diagram colours them: stand-ins, LEDs alternate
// How the cap turns. Its openings (Tom, 2026-12-15: "can we try different slot shapes please") are part of the printed disc's
// design now, in cad/parts.json: shape; lean, how far a slash, chevron or wavy slot leans, degrees; height, a circle's or star's
// middle above the board, mm; seed, which random pattern; and the fixed sleeve for a moire, with `more` openings than the cap,
// leaning the other way. None of lean, height, the extra counts or the sleeve is given: all are sliders and picks to try.
const CAP = { rpm: 2, paused: false, way: "acw" };      // rpm: the brief says only "turned slowly"; way: which way round the cap turns, seen from the front (Tom, 2026-12-16: "the disc currently only moves anticlockwise")
const COUNTS = [...BRIEF.NOTCHES, 40, 60, 90];      // the brief's four, and more of my own for fine cuts (a moire needs many)
/** The solid skirt left between two openings, at the openings' widest, as the width slider shows it. */
const between = (d) => { const o = d.disc.openings; if (USES.seed.includes(o.shape)) return "sizes vary"; const left = (2 * Math.PI * dims(d).disc.mid) / o.count - o.width; return left > 0 ? `${left.toFixed(1)} mm of skirt between` : "they join up"; };
const PLA = 1.24;      // g a cm3, for the weight of a print (solid: the slicer's infill makes it less)
/** How far the disc's rim could tip up or down, mm, if the shaft sits at one side of its hole at the bottom and the other at the
 *  top: the slack each side, twice over, along the shaft's length in the post, carried out to the disc's edge. */
const wobble = (d, k) => (2 * d.disc.post.slack / Math.max(k.disc.tip - d.disc.post.bottom, 0.1)) * k.disc.r1;
/** The cuts in the board the printed parts and the motor fit, as [what, mm, note]. The motor's face is taken to be where the
 *  shaft's length is measured from, its round boss (21 x 2 mm, Tom 2026-12-16) standing out of it into a recess. */
const boardCuts = (d, k) => {
  const B = d.board, M = d.motor, left = B.thick - B.motorPocket;
  return [
    ["Motor pocket, from the back", B.motorPocket, `${(M.face + 0.4).toFixed(1)} square · ${left} mm of board left in front of it`],
    ["Recess for the motor's boss", M.bossTall + 2 * B.bossSlack, `${+(M.boss + 2 * B.bossSlack).toFixed(2)} across, in the pocket's floor: a snug fit that centres the motor`],
    ["Board in front of the boss", left - M.bossTall - 2 * B.bossSlack, "the shaft's hole goes through it, 7 across"],
    ["Holes for the pins", B.pinHoles, `${d.ledMount.pins.hole} across for ${d.ledMount.pins.across} mm wooden dowels, ${d.ledMount.pins.at} mm from the centre at ${Array.from({ length: d.ledMount.arms.count }, (_, i) => d.ledMount.arms.first + i * d.ledMount.arms.step).join("°, ")}°`],
    ["Hole for the wires, through", B.wireHole, `across, ${B.wireHoleAt} mm from the centre at ${d.ledMount.wires.at}° · ${+(B.wireHoleAt - B.wireHole / 2 - (M.face + 0.4) / 2).toFixed(2)} mm of board between it and the motor pocket`],
    ["Screws for the motor, from the front", M.screws, `apart, square · countersunk M3 × ${Math.ceil(left + 4)}, flush: the mount sits over them`],
  ];
};
const ROOM = 0.2;      // the brief: "dim room lighting, so the board and the engraving stay readable"

// ---- the settings kept between visits (Tom, 2026-12-14: "preserve my settings in the browser, i want to be able to share this") ----
// Kept in this browser's own storage, and packed into a link on request; a link's settings win over the browser's.
const STORE = "orbit-settings";
const pack = (o) => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unpack = (t) => JSON.parse(decodeURIComponent(escape(atob(t.replace(/-/g, "+").replace(/_/g, "/")))));
const KEPT = (() => {
  const [name, packed] = location.hash.slice(1).split("/");
  let from = null;
  if (packed) { try { from = unpack(packed); } catch { from = null; } }
  if (!from) { try { from = JSON.parse(localStorage.getItem(STORE) || "null"); } catch { from = null; } }
  from = from && typeof from === "object" ? from : {};
  if (OPTIONS[name]) from.option = name;
  return from;
})();
const number = (v, otherwise) => (typeof v === "number" && isFinite(v) ? v : otherwise);
// The printed parts' design: cad/parts.json, unless this browser (or a link) holds changes not yet saved to it, made from the
// file as it is now. Changes made from an older file are dropped: the file has moved on since.
const VERSION = VERSIONS[KEPT.version] ? KEPT.version : "two", FILE = JSON.stringify(VERSIONS[VERSION].design);
const KEPT_DESIGN = KEPT.design && KEPT.designFrom === FILE ? sane(KEPT.design) : VERSIONS[VERSION].design, DROPPED = !!KEPT.design && KEPT.designFrom !== FILE && JSON.stringify(sane(KEPT.design)) !== FILE;
/** A value that follows `value` once it has stopped changing for `ms`. */
function useSettled(value, ms) {
  const [settled, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return settled;
}
const download = (name, data, type) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
/** The kept values of a group of settings, where they are of the kind the group holds; the starting values otherwise. */
const kept = (from, start, allowed = {}) => {
  const k = from && typeof from === "object" ? from : {}, out = { ...start };
  for (const key of Object.keys(start)) {
    if (Array.isArray(start[key])) { if (Array.isArray(k[key]) && k[key].length === start[key].length && k[key].every((v) => typeof v === typeof start[key][0])) out[key] = k[key]; }
    else if (typeof k[key] === typeof start[key] && (!allowed[key] || allowed[key].includes(k[key]))) out[key] = k[key];
  }
  return out;
};

function Slide({ name, value, show, min, max, step, onChange, note }) {
  return (
    <div style={{ padding: "7px 0 3px", borderTop: `1px solid ${LINE}` }}>
      <div style={{ display: "flex", justifyContent: "space-between" }}><span>{name}{note && <span style={proposed}>{note}</span>}</span><b style={{ color: INK }}>{show}</b></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)} aria-label={name} />
    </div>
  );
}
function Pick({ name, options, value, onChange, note }) {
  return (
    <div style={{ padding: "7px 0 5px", borderTop: `1px solid ${LINE}` }}>
      <div style={{ marginBottom: 6 }}>{name}{note && <span style={proposed}>{note}</span>}</div>
      <div style={pills}>{options.map(([key, text]) => <button key={String(key)} style={pill(key === value)} onClick={() => onChange(key)} aria-label={`${name} ${text}`}>{text}</button>)}</div>
    </div>
  );
}

/** How the parts fit together: each row a name, a size, the least it should be (null: only shown), a note and the unit (mm unless given). */
function Fits({ rows }) {
  return (
    <div style={{ marginTop: 6 }}>
      {rows.map(([name, value, least, note, unit = " mm"]) => { const short = least !== null && value < least;
        return <div key={name} style={{ ...row, alignItems: "flex-start" }}><span>{name}{note && <div style={{ fontSize: 12, color: LABEL }}>{note}</div>}</span>
          {(least !== null || value) ? <b style={{ color: short ? RED : INK, whiteSpace: "nowrap" }}>{+value.toFixed(2)}{unit}{short ? " · too little" : ""}</b> : null}</div>; })}
    </div>
  );
}

function App() {
  const [option, setOption] = useState(() => (OPTIONS[KEPT.option] ? KEPT.option : FIRST));
  const [explode, setExplode] = useState(() => number(KEPT.explode, 0)), [hidden, setHidden] = useState(() => new Set(Array.isArray(KEPT.hidden) ? KEPT.hidden : []));
  const [light, setLight] = useState(() => kept(KEPT.light, LIGHT, { mode: Object.keys(MODES), sequence: Object.keys(SEQUENCES), rings: [1, 2], upMode: Object.keys(MODES), upSequence: Object.keys(SEQUENCES), lowWay: Object.keys(WAYS), highWay: Object.keys(WAYS) })), [cap, setCap] = useState(() => kept(KEPT.cap, CAP, { way: Object.keys(WAYS) }));
  const [design, setDesign] = useState(KEPT_DESIGN), [file, setFile] = useState(FILE), [version, setVersion] = useState(VERSION);
  useEffect(() => { const n = design.lights.strip.count; if (light.rings !== n) lit({ rings: n }); }, [design.lights.strip.count]);      // the LEDs: one ring per strip in the design
  const pickVersion = (v) => { const d = VERSIONS[v].design; setVersion(v); setDesign(d); setFile(JSON.stringify(d)); };      // one version shown at a time: the other's design is put away
  const [section, setSection] = useState(() => (SECTIONS[KEPT.section] ? KEPT.section : "all")), [focus, setFocus] = useState(() => (FOCUS[KEPT.focus] ? KEPT.focus : "all")), [ledsInPrint, setLedsInPrint] = useState(() => KEPT.ledsInPrint !== false), [measuring, setMeasuring] = useState(() => KEPT.measuring === true);
  const setPart = (part, change) => setDesign((d) => ({ ...d, [part]: { ...d[part], ...change } }));
  const setPartIn = (part, inner, change) => setDesign((d) => ({ ...d, [part]: { ...d[part], [inner]: { ...d[part][inner], ...change } } }));
  const unsaved = JSON.stringify(design) !== file, [saving, setSaving] = useState("");
  const [room, setRoom] = useState(() => number(KEPT.room, ROOM)), [film, setFilm] = useState(() => kept(KEPT.film, ONE_WAY));
  const filmed = (change) => setFilm((f) => { const n = { ...f, ...change }; n.reflect = Math.min(n.reflect, +(1 - n.pass).toFixed(2)); return n; });      // what it lets through and what it reflects cannot come to more than all of the light
  const [stopped, setStopped] = useState(() => KEPT.stopped === true);      // every animation held still: the disc's turning and the LEDs' sequences (Tom, 2026-12-16: "add a stop animation button")
  const [folded, setFolded] = useState(() => KEPT.folded === true);      // the controls put away, so the picture has the whole screen (Tom, 2026-12-15: "i want to be able to collapse the controls as well")
  const lit = (change) => setLight((l) => ({ ...l, ...change })), capped = (change) => setCap((c) => ({ ...c, ...change }));
  const api = useRef(null), shared = useRef(KEPT.camera && Array.isArray(KEPT.camera.position) && Array.isArray(KEPT.camera.target) ? KEPT.camera : null);
  // every setting, and where the camera is, kept in this browser as it changes; and packed into a link to hand on
  const keep = useRef(null), dropped = useRef(false), [copied, setCopied] = useState(false);
  keep.current = { option, explode, hidden: [...hidden], light, cap, room, folded, stopped, film, section, focus, ledsInPrint, version, measuring, ...(unsaved ? { design, designFrom: file } : {}) };
  const save = () => { if (dropped.current) return; try { localStorage.setItem(STORE, JSON.stringify({ ...keep.current, camera: shared.current })); } catch { /* storage full or switched off: nothing kept */ } };
  useEffect(save);
  useEffect(() => {
    let wait; const later = () => { clearTimeout(wait); wait = setTimeout(save, 400); };      // the camera, once it has been moved
    window.addEventListener("pointerup", later); window.addEventListener("wheel", later, { passive: true }); window.addEventListener("beforeunload", save);
    return () => { clearTimeout(wait); window.removeEventListener("pointerup", later); window.removeEventListener("wheel", later); window.removeEventListener("beforeunload", save); };
  }, []);
  const link = () => `${location.origin}${location.pathname}#${option}/${pack({ ...keep.current, camera: shared.current })}`;
  const copy = () => navigator.clipboard.writeText(link()).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  const reset = () => { dropped.current = true; try { localStorage.removeItem(STORE); } catch { /* nothing kept */ } history.replaceState(null, "", location.pathname); location.reload(); };
  const view = useMemo(() => content(option), [option]);
  useEffect(() => () => view.dispose(), [view]);
  // the spinner, made from the printed parts' design and put in its place in the model. Made again only when the parts' sizes
  // change: the openings are a picture laid on the drawn walls (mask, below), so a slider for them redraws at once.
  const sizes = JSON.stringify({ ...design, disc: { ...design.disc, openings: null } });
  const spin = useMemo(() => spinner(design), [sizes]);      // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { view.spinAt.add(spin.group); return () => { view.spinAt.remove(spin.group); spin.dispose(); }; }, [view, spin]);
  // in the 3D print view, the disc and the sleeve as they will be printed (the solids the STL files are), in place of the drawn ones
  // They are cut in a worker (./printWorker.js), off the page, once a slider has stopped; till they come, the drawn ones show.
  const [solids, setSolids] = useState(null), settled = useSettled(design, 150), worker = useRef(null);
  useEffect(() => {
    const w = new Worker(new URL("./printWorker.js", import.meta.url), { type: "module" }), state = { busy: false, next: null, id: 0 };
    w.onmessage = ({ data }) => {
      state.busy = false;
      if (data.id === state.id) {
        const out = { for: state.design };
        for (const [key, p] of Object.entries(data.parts)) if (p) { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.BufferAttribute(p.positions, 3)); g.computeVertexNormals(); out[key] = { geometry: g, volume: p.volume, closed: p.closed }; }
        setSolids(out);
      }
      if (state.next) { const n = state.next; state.next = null; w.send(n); }
    };
    w.send = (design) => { if (state.busy) { state.next = design; return; } state.busy = true; state.id++; state.design = JSON.stringify(design); w.postMessage({ id: state.id, design }); };
    worker.current = w;
    return () => w.terminate();
  }, []);
  useEffect(() => { if (section === "print") worker.current.send(settled); }, [section, settled]);
  useEffect(() => () => { if (solids) Object.values(solids).forEach((x) => x && x.geometry && x.geometry.dispose()); }, [solids]);
  const fresh = !!solids && solids.for === JSON.stringify(design);
  useEffect(() => {
    if (section !== "print" || !fresh) return undefined;
    const material = (colour) => new THREE.MeshStandardMaterial({ color: colour, roughness: 0.6 }), meshes = [];
    const made = { white: material(PRINTED_IN.white), black: material(PRINTED_IN.black), sleeve: material(DIAGRAM.COLOURS.skirt) };
    // no shadow from them: at the studio's shadow resolution it only darkens the mount inside, hiding the openings
    const swap = (part, pieces) => { spin.parts[part].children.forEach((c) => { c.visible = false; }); for (const [key, colour] of pieces) if (solids[key]) { const m = new THREE.Mesh(solids[key].geometry, made[colour]); m.raycast = () => null; spin.parts[part].add(m); meshes.push(m); } };
    swap("cap", [["cap", "white"], ["lining", "black"], ["shadeRing", "white"]]); swap("mount", [["mount", "white"]]);
    if (solids.sleeve) swap("sleeve", [["sleeve", "sleeve"]]);
    return () => { for (const m of meshes) { const p = m.parent; p.remove(m); p.children.forEach((c) => { c.visible = true; }); } Object.values(made).forEach((x) => x.dispose()); };
  }, [solids, spin, fresh, section]);
  const saveParts = async () => {
    setSaving("Saving…");
    try {
      const r = await fetch(`/__orbit/parts?version=${version}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(design) });
      if (!r.ok) throw new Error(await r.text());
      VERSIONS[version].design = design; setFile(JSON.stringify(design)); setSaving(`Saved to ${VERSIONS[version].path}`);
    } catch (e) { setSaving(`Not saved: ${e.message}`); }
  };
  const discard = () => setDesign(JSON.parse(file));
  const printStl = (key) => download(PRINTED[key].file, stl(key, design), "model/stl");
  // where the camera starts: Studio takes it from `shared` (mm, uncentred), the camera state it keeps for its line view
  if (!shared.current) { const c = view.centre, d = new THREE.Vector3(...VIEW_FROM).normalize().multiplyScalar(VIEW_DISTANCE); shared.current = { position: [(d.x + c.x) * 10, (d.y + c.y) * 10, (d.z + c.z) * 10], target: [c.x * 10, c.y * 10, c.z * 10] }; }
  useEffect(() => { history.replaceState(null, "", "#" + option); }, [option]);
  // pull the parts apart, and put away the hidden ones (the Studio canvas redraws every frame)
  useEffect(() => {
    const see = (key) => shows(key, section, focus, hidden, ledsInPrint);
    for (const m of view.meshes) { m.position.copy(m.userData.base).addScaledVector(m.userData.explode, explode); m.visible = see(rowOf(m.userData.partId)); }
    for (const [key, part] of Object.entries(spin.parts)) { part.position.z = OUT[key] * explode; part.visible = see(key) && (key !== "sleeve" || design.sleeve.on); }
    view.wall.position.copy(view.wall.userData.base).addScaledVector(view.wall.userData.explode, explode); view.wall.visible = section === "all" && !hidden.has("wall");
    for (const m of view.mirrors) { m.position.copy(m.userData.base).addScaledVector(m.userData.explode, explode); m.visible = film.on && see(m.userData.panel); }
  }, [view, spin, explode, hidden, design.sleeve.on, film.on, section, focus, ledsInPrint]);
  // the dimensions in the view, with the parts they belong to (Tom, 2026-12-16: check the dimensions before printing)
  const lines = useMemo(() => measureLines(design), [design]);
  useEffect(() => { spin.group.add(lines.mount, lines.cap); return () => { spin.group.remove(lines.mount, lines.cap); lines.dispose(); }; }, [spin, lines]);
  useEffect(() => { for (const key of ["mount", "cap"]) { lines[key].visible = measuring && section === "print" && spin.parts[key].visible; lines[key].position.z = OUT[key] * explode; } }, [spin, lines, measuring, section, focus, explode, hidden, ledsInPrint]);
  // each view framed on what it shows: the camera keeps its direction and backs off until those parts fill the picture
  const [frame, setFrame] = useState(null), [fit, setFit] = useState(0);
  useEffect(() => {
    view.root.updateMatrixWorld(true);
    const box = new THREE.Box3(), part = new THREE.Box3(), shown = (o) => { for (let x = o; x; x = x.parent) if (!x.visible) return false; return true; };
    view.root.traverse((o) => { if (o.isMesh && !o.isReflector && shown(o)) { part.setFromObject(o, false); box.union(part); } });
    if (view.root.parent) box.applyMatrix4(view.root.parent.matrixWorld.clone().invert());      // in the model's own frame (Studio moves it to put its centre at the origin)
    if (section === "all" || box.isEmpty()) { setFrame(null); setFit((f) => f + 1); return; }
    const size = box.getSize(new THREE.Vector3());
    setFrame({ centre: box.getCenter(new THREE.Vector3()), height: size.y, footprint: Math.hypot(size.x, size.z), size: Math.max(size.x, size.y, size.z) });
    setFit((f) => f + 1);
  }, [view, section, focus]);      // only when the view changes: a change to a part keeps the camera where it is
  const framed = useMemo(() => (frame ? { ...view, ...frame } : view), [view, frame]);
  // the one way film as the panels are drawn: a mirror of the room that the inside shows through (two faces to a sheet, as for the clear sheet)
  useEffect(() => {
    for (const m of view.meshes) {
      if (m.userData.surface !== "clear" || m.userData.partId === "back") continue;
      const mat = m.material;
      if (film.on) { mat.color.setScalar(Math.min(1, film.reflect / Math.max(1 - film.pass, 0.01))); mat.metalness = 1; mat.roughness = MIRROR.roughness; mat.opacity = 1 - Math.sqrt(film.pass); }
      else { mat.color.setScalar(0); mat.metalness = 0; mat.roughness = CLEAR.roughness; mat.opacity = 1 - Math.sqrt(1 - CLEAR.opacity); }
    }
    for (const m of view.mirrors) m.material.uniforms.share.value = film.reflect;
  }, [view, film]);
  // the light, every frame: the cap turned on, the LEDs' colours, and the sum in the board's shader (./orbitLight.js); the studio's own
  // lights, softboxes and backdrop go down to the room light (they are the trophy cabinet's rig, changed here from outside)
  const live = useRef({}), spun = useRef(0), clock = useRef(0), colourSets = useMemo(() => [1, 2].map((rings) => Array.from({ length: rings * BRIEF.LEDS }, () => new THREE.Color())), []), warm = useMemo(() => WARM.map((c) => new THREE.Color(c)), []);
  // the openings in the skirt, and in the fixed sleeve when it is switched on, as pictures (./capMask.js): made again when the cut changes
  const k = useMemo(() => dims(design), [design]), walls = useMemo(() => lightWalls(design), [design]);
  const mask = useMemo(() => capMask(discSpec(design), k.disc.mid, k.disc), [design.disc, k]);
  const sleeveMask = useMemo(() => (design.sleeve.on ? capMask(sleeveSpec(design), k.sleeve.mid, k.sleeve) : null), [design.disc, design.sleeve, k]);
  useEffect(() => () => mask.dispose(), [mask]);
  useEffect(() => () => { if (sleeveMask) sleeveMask.dispose(); }, [sleeveMask]);
  live.current = { light, cap, room, explode, hidden, stopped, mask, sleeveMask, film, section, spin, walls, design, ledR: k.mount.ledR / 10 };
  useEffect(() => {
    const rig = new Map(), sq = view.tiles[0];
    let raf, last = performance.now(), scene = null, backdrop = null, ground = [];
    const roomLight = (k) => {
      if (!scene) { let top = view.root; while (top.parent) top = top.parent; if (!top.isScene) return; scene = top;
        scene.traverse((o) => { if (o.userData.notInCapture) ground.push(o); }); }      // the studio's floor and the soft shadow on it (the trophy cabinet marks both as not part of the model)
      for (const o of ground) o.visible = live.current.hidden.has("wall");                                    // a piece on a wall stands on no floor
      for (const o of scene.children) if (o.isLight) { if (!rig.has(o)) rig.set(o, o.intensity); o.intensity = rig.get(o) * k; }
      scene.environmentIntensity = k;
      if (scene.background && scene.background.isColor) { backdrop = backdrop || scene.background.clone(); scene.background.copy(backdrop).multiplyScalar(k); }
    };
    const tick = (now) => {
      raf = requestAnimationFrame(tick);
      const s = live.current;
      if (!s.stopped) clock.current += (now - last) / 1000;      // the LEDs' sequences run on this clock, which stands still while stopped
      const t = clock.current;
      if (!s.stopped && !s.cap.paused) { const turn = 2 * Math.PI, by = ((now - last) / 60000) * s.cap.rpm * turn * (s.cap.way === "cw" ? -1 : 1);      // turning up about the face's outward normal is anticlockwise seen from the front
        spun.current = (((spun.current + by) % turn) + turn) % turn; }
      last = now;
      const colours = colourSets[s.light.rings - 1], heights = ringHeights(s.light, s.design).map((z) => z / 10);
      colours.forEach((c, i) => {
        const upper = i >= BRIEF.LEDS, L = ringLight(s.light, upper);
        if (!s.light.lit[i] || !sequenced(s.light, i, t)) c.setRGB(0, 0, 0);
        else if (L.mode === "rainbow") { const cw = (upper ? s.light.highWay : s.light.lowWay) === "cw", h = ((i % BRIEF.LEDS) - (upper ? s.light.offset : 0)) / BRIEF.LEDS - (cw ? 1 : -1) * t * L.chase; c.setHSL(h - Math.floor(h), 1, 0.5); }
        else if (L.mode === "warm") c.copy(warm[i % warm.length]);
        else c.setRGB(1, 1, 1);
      });
      const on = !s.hidden.has("leds"), capOut = OUT.cap * s.explode;
      s.spin.set({ colours, heights, sunLevel: on ? s.light.sun : 0, turned: spun.current, mask: s.mask, sleeveMask: s.sleeveMask });
      ledUpdate(view.led, view.face, view.lit, {
        colours, perRing: BRIEF.LEDS, intensity: s.light.intensity, on, fan: BRIEF.LED_FAN, r: s.ledR, heights: heights.map((z) => z + OUT.leds * s.explode),
        cap: s.hidden.has("cap") ? null : { r: s.walls.skirt.r, turned: spun.current, mask: s.mask, bottom: s.walls.skirt.bottom + capOut, top: s.walls.skirt.top + capOut },
        sleeve: s.sleeveMask && !s.hidden.has("sleeve") ? { r: s.walls.sleeve.r, mask: s.sleeveMask, bottom: s.walls.sleeve.bottom + OUT.sleeve * s.explode, top: s.walls.sleeve.top + OUT.sleeve * s.explode } : null,
        film: s.film.on ? { pass: s.film.pass, reflect: s.film.reflect, box: [CASE.GROOVE / 10, CASE.GROOVE / 10, (BRIEF.BOARD - CASE.GROOVE) / 10, (BRIEF.BOARD - CASE.GROOVE) / 10], front: CASE.ART / 10 } : null,
        tilesShown: !s.hidden.has("squares"), tileLift: sq ? -sq.userData.explode.y * s.explode : 0,
      }, view.tiles);
      roomLight(s.section === "all" || s.section === "artwork" ? s.room : 1);      // a part on its own is seen in the full studio light; the whole piece and the artwork in the room's
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); roomLight(1); for (const o of ground) o.visible = true; };
  }, [view]);
  const toggle = (key) => setHidden((h) => { const n = new Set(h); n.has(key) ? n.delete(key) : n.add(key); return n; });
  const o = OPTIONS[option], [slotLong, slotWide, slotDeep] = BRIEF.SLOT, lastRing = BRIEF.RING_FIRST + (BRIEF.RINGS - 1) * BRIEF.RING_STEP;
  // the three choices that make up a layout; one that the brief has no layout for keeps the other two and takes what there is
  const choose = (dots, fold, density) => { const id = optionId(dots, fold, density); if (OPTIONS[id]) setOption(id); };
  return (
    <div className={folded ? "ab-page ab-folded" : "ab-page"}>
      <div className="ab-view">
        <Studio content={framed} apiRef={api} shared={shared} fov={35} fit={fit} />
        {section === "housing" && <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "#cfd2d8", pointerEvents: "none", textAlign: "center", padding: 24 }}>No electronics housing yet: it is modeled once the parts that go in it are listed.</div>}
        <button className="ab-fold" style={{ right: 128 }} onClick={() => setStopped((v) => !v)} aria-label={stopped ? "Start animation" : "Stop animation"}>{stopped ? "Start animation" : "Stop animation"}</button>
        <button className="ab-fold" onClick={() => setFolded((f) => !f)} aria-label={folded ? "Show controls" : "Hide controls"}>{folded ? "Show controls" : "Hide controls"}</button>
      </div>
      <div className="ab-panel">
        <div style={{ font: "600 22px 'Barlow Semi Condensed', sans-serif", color: INK }}>Orbit</div>
        <div style={{ color: LABEL, marginTop: 2 }}>{BRIEF.BOARD} × {BRIEF.BOARD} mm board in a clear acrylic case · draft</div>

        <div style={card}>
          <div style={label}>View</div>
          <div style={pills}>{Object.entries(SECTIONS).map(([key, x]) => <button key={key} style={pill(key === section)} onClick={() => setSection(key)} aria-label={`View ${x.name}`}>{x.name}</button>)}</div>
          {section !== "all" && <div style={{ color: LABEL, fontSize: 12, marginTop: 8 }}>Only these parts are shown. Every change here is the same change in the whole piece.</div>}
        </div>

        <div style={card}>
          <div style={label}>Settings</div>
          <div style={{ color: LABEL, marginBottom: 8 }}>Kept in this browser as you change them.</div>
          <div style={pills}>
            <button style={pill(false)} onClick={copy} aria-label="Copy link">{copied ? "Copied" : "Copy link with these settings"}</button>
            <button style={pill(false)} onClick={reset} aria-label="Reset settings">Reset</button>
          </div>
        </div>

        {(section === "all" || section === "artwork") && <div style={card}>
          <div style={label}>Layout · 24 options</div>
          <div style={{ color: INK, fontWeight: 600, marginBottom: 6 }}>{o.name} · {o.tiles} tiles</div>
          <Pick name="Month dots" options={Object.entries(PATTERN_NAMES)} value={o.dots} onChange={(v) => choose(v, o.fold, o.density)} />
          <Pick name="Symmetry" options={[12, 6, 3].map((f) => [f, `${f}-fold`])} value={o.fold} onChange={(v) => choose(o.dots, v, o.density)} />
          <Pick name="Density" options={[["airy", "Airy"], ["fuller", "Fuller"]]} value={o.density} onChange={(v) => choose(o.dots, o.fold, v)} />
          <div style={row}><span>The brief's rough light score</span><b style={{ color: INK }}>{o.light} %</b></div>
        </div>}

        {(section === "all" || section === "electronics") && <div style={card}>
          <div style={label}>Light</div>
          {light.rings === 2 && <Pick name="Strips animated" note="Tom" options={[[false, "Together"], [true, "Separately"]]} value={light.apart} onChange={(v) => lit({ apart: v })} />}
          {(light.rings === 2 && light.apart ? [["Lower strip", "", "lowWay"], ["Upper strip", "up", "highWay"]] : [[light.rings === 2 ? "Both strips" : "", "", "lowWay"]]).map(([title, p, way]) => {
            const key = (k) => (p ? p + k[0].toUpperCase() + k.slice(1) : k), get = (k) => light[key(k)], set = (k, v) => lit({ [key(k)]: v });
            return <div key={title || "one"} style={{ borderTop: title ? `1px solid ${LINE}` : 0, paddingTop: title ? 6 : 0 }}>
              {title && <div style={{ color: LABEL, fontSize: 12, margin: "2px 0 4px" }}>{title}</div>}
              <Pick name="LED colours" options={Object.entries(MODES)} value={get("mode")} onChange={(v) => set("mode", v)} />
              {get("mode") === "rainbow" && <Slide name="How fast the colours chase" note="not given" value={get("chase")} show={`${get("chase")} turns a second`} min={0} max={2} step={0.05} onChange={(v) => set("chase", v)} />}
              <Pick name="LED sequence" options={Object.entries(SEQUENCES)} value={get("sequence")} onChange={(v) => set("sequence", v)} />
              {get("sequence") === "chase" && <>
                <Slide name="LEDs lit in the chase" note="not given" value={get("run")} show={`${get("run")} of ${BRIEF.LEDS}`} min={1} max={BRIEF.LEDS - 1} step={1} onChange={(v) => set("run", v)} />
                <Slide name="Chase speed" note="not given" value={get("chaseRate")} show={`${get("chaseRate")} LEDs a second`} min={0.5} max={30} step={0.5} onChange={(v) => set("chaseRate", v)} />
              </>}
              {get("sequence") === "random" && <Slide name="How often they change" note="not given" value={get("randomRate")} show={`${get("randomRate")} times a second`} min={0.5} max={20} step={0.5} onChange={(v) => set("randomRate", v)} />}
              {(light.rings === 1 || light.apart) && <Pick name="Direction" options={Object.entries(WAYS)} value={light[way]} onChange={(v) => lit({ [way]: v })} />}
            </div>; })}
          {light.rings === 2 && !light.apart && <>
            <Pick name="Lower strip direction" options={Object.entries(WAYS)} value={light.lowWay} onChange={(v) => lit({ lowWay: v })} />
            <Pick name="Upper strip direction" options={Object.entries(WAYS)} value={light.highWay} onChange={(v) => lit({ highWay: v })} />
          </>}
          {light.rings === 2 && <Slide name="Upper strip starts ahead by" value={light.offset} show={`${light.offset} LEDs · ${light.offset * (360 / BRIEF.LEDS)}°`} min={0} max={BRIEF.LEDS - 1} step={1} onChange={(v) => lit({ offset: v })} />}
          {light.sequence !== "chase" && light.mode !== "rainbow" && !(light.rings === 2 && light.apart) && <div style={{ color: LABEL, fontSize: 12, padding: "0 0 6px" }}>Direction shows once something moves: pick the Chase sequence or Rainbow chase colours.</div>}
          <div style={{ padding: "7px 0 5px", borderTop: `1px solid ${LINE}` }}>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}><span>LEDs on · {light.lit.slice(0, light.rings * BRIEF.LEDS).filter(Boolean).length} of {light.rings * BRIEF.LEDS}</span>
              <span style={{ display: "flex", gap: 10 }}>{[["All", true], ["None", false]].map(([name, on]) => <button key={name} style={{ border: 0, background: "none", color: RED, padding: 0, fontWeight: 600 }} onClick={() => lit({ lit: light.lit.map(() => on) })} aria-label={`${name} LEDs`}>{name}</button>)}</span>
            </div>
            {Array.from({ length: light.rings }, (_, ring) => light.rings - 1 - ring).map((ring) => (
              <div key={ring} style={{ marginBottom: 6 }}>
                {light.rings === 2 && <div style={{ color: LABEL, fontSize: 12, marginBottom: 4 }}>{ring ? "Upper strip" : "Lower strip"}</div>}
                <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 6 }}>
                  {light.lit.slice(ring * BRIEF.LEDS, (ring + 1) * BRIEF.LEDS).map((on, k) => { const i = ring * BRIEF.LEDS + k, name = `${light.rings === 2 ? (ring ? "Upper " : "Lower ") : ""}LED ${k + 1}`;
                    return <button key={i} style={{ ...pill(on), padding: "5px 0" }} onClick={() => lit({ lit: light.lit.map((v, j) => (j === i ? !v : v)) })} aria-label={`${name} ${on ? "on" : "off"}`} aria-pressed={on}>{k + 1}</button>; })}
                </div>
              </div>))}
            <div style={{ color: LABEL, fontSize: 12, marginTop: 6 }}>LED 1 is at 12 o'clock; they count clockwise.</div>
          </div>
          <Slide name="LED brightness" value={light.intensity} show={`${Math.round(light.intensity * 100)} %`} min={0} max={1} step={0.01} onChange={(v) => lit({ intensity: v })} />
          <Slide name="Orange sun brightness" value={light.sun} show={`${Math.round(light.sun * 100)} %`} min={0} max={1} step={0.01} onChange={(v) => lit({ sun: v })} />
          <Slide name="Room light" value={room} show={`${Math.round(room * 100)} %`} min={0} max={1} step={0.01} onChange={setRoom} />
        </div>}

        {(section === "all" || section === "electronics") && <div style={card}>
          <div style={label}>Motor · turns the disc</div>
          <Slide name="Speed" note="not given" value={cap.rpm} show={`${cap.rpm} rev/min`} min={0} max={30} step={0.5} onChange={(v) => capped({ rpm: v })} />
          <Pick name="Turning" options={[[false, "Turning"], [true, "Paused"]]} value={cap.paused} onChange={(v) => capped({ paused: v })} />
          <Pick name="Direction" options={Object.entries(WAYS)} value={cap.way} onChange={(v) => capped({ way: v })} />
          {section === "all" && <div style={{ color: LABEL, fontSize: 12, padding: "4px 0 0" }}>The disc's openings are designed in the 3D print view.</div>}
        </div>}

        {(section === "all" || section === "print") && <div style={card}>
          <div style={label}>Disc openings</div>
          <Pick name="Opening shape" options={Object.entries(SHAPES)} value={design.disc.openings.shape} onChange={(v) => setPartIn("disc", "openings", { shape: v })} />
          <Pick name="Openings" note="not decided · the brief: 12, 13, 20 or 27" options={COUNTS.map((n) => [n, String(n)])} value={design.disc.openings.count} onChange={(v) => setPartIn("disc", "openings", { count: v })} />
          <Slide name={USES.height.includes(design.disc.openings.shape) ? "Size across" : "Opening width"} value={design.disc.openings.width} show={`${design.disc.openings.width} mm · ${between(design)}`} min={0.5} max={16} step={0.5} onChange={(v) => setPartIn("disc", "openings", { width: v })} />
          {USES.lean.includes(design.disc.openings.shape) && <Slide name="Lean" note="not given" value={design.disc.openings.lean} show={`${design.disc.openings.lean}° off upright`} min={-70} max={70} step={1} onChange={(v) => setPartIn("disc", "openings", { lean: v })} />}
          {USES.height.includes(design.disc.openings.shape) && <Slide name="Its middle, above the board" note="not given" value={design.disc.openings.height} show={`${design.disc.openings.height} mm`} min={design.disc.rim} max={design.disc.openings.upTo} step={0.5} onChange={(v) => setPartIn("disc", "openings", { height: v })} />}
          {USES.seed.includes(design.disc.openings.shape) && <Slide name="Which random pattern" value={design.disc.openings.seed} show={`no. ${design.disc.openings.seed}`} min={1} max={50} step={1} onChange={(v) => setPartIn("disc", "openings", { seed: v })} />}
          <Pick name="Fixed sleeve outside the disc, for a moiré" note="not in the brief" options={[[false, "Off"], [true, "On"]]} value={design.sleeve.on} onChange={(v) => setPart("sleeve", { on: v })} />
          {design.sleeve.on && <Slide name="Sleeve's openings, more than the disc's" note="not given" value={design.sleeve.more} show={`${design.sleeve.more > 0 ? "+" : ""}${design.sleeve.more} · ${design.disc.openings.count + design.sleeve.more} in all`} min={-5} max={5} step={1} onChange={(v) => setPart("sleeve", { more: v })} />}
          {section === "all" && unsaved && <div style={{ color: RED, fontSize: 12, padding: "6px 0 0" }}>Not saved to the project's parts file yet: save it in the 3D print view.</div>}
        </div>}

        {section === "print" && <>
          <div style={card}>
            <div style={label}>Printed parts · {VERSIONS[version].path}</div>
            <Pick name="LED strips" options={Object.entries(VERSIONS).reverse().map(([key, v]) => [key, v.name])} value={version} onChange={pickVersion} />
            <Pick name="Show" options={Object.entries(FOCUS).filter(([key]) => key !== "sleeve" || design.sleeve.on)} value={focus === "sleeve" && !design.sleeve.on ? "all" : focus} onChange={setFocus} />
            <Pick name="LEDs: the strip and the ring, where they sit" options={[[true, "Shown"], [false, "Hidden"]]} value={ledsInPrint} onChange={setLedsInPrint} />
            <Pick name="Dimensions, mm" options={[[true, "Shown"], [false, "Hidden"]]} value={measuring} onChange={setMeasuring} />
            {measuring && <div style={pills}><button style={pill(false)} onClick={() => { spin.group.updateMatrixWorld(true); const axis = new THREE.Vector3(0, 0, 1).transformDirection(spin.group.matrixWorld), side = new THREE.Vector3().crossVectors(axis, new THREE.Vector3(0, 1, 0)); if (side.lengthSq() < 1e-6) side.set(1, 0, 0); api.current?.lookFrom(side.normalize().addScaledVector(new THREE.Vector3(0, 1, 0), 0.15)); }} aria-label="Side-on view">Side-on view, to read the heights</button></div>}
            <div style={{ ...row, borderTop: 0 }}><span style={{ color: unsaved ? RED : LABEL }}>{unsaved ? "Changed, not saved to the project" : "The same as the project's file"}</span></div>
            <div style={pills}>
              {import.meta.env.DEV && <button style={pill(unsaved)} onClick={saveParts} disabled={!unsaved} aria-label="Save to project">Save to {VERSIONS[version].path}</button>}
              {unsaved && <button style={pill(false)} onClick={discard} aria-label="Discard changes">Discard changes</button>}
              <button style={pill(false)} onClick={() => download("parts.json", JSON.stringify({ about: PARTS_ABOUT, ...design }, null, 2) + "\n", "application/json")} aria-label="Download parts.json">Download parts.json</button>
            </div>
            {saving && <div style={{ color: LABEL, fontSize: 12, marginTop: 6 }}>{saving}</div>}
            {!import.meta.env.DEV && <div style={{ color: LABEL, fontSize: 12, marginTop: 6 }}>Saving to the project works when the viewer runs on this Mac (npm run dev). Here, download parts.json and put it in cad/.</div>}
            {DROPPED && <div style={{ color: RED, fontSize: 12, marginTop: 6 }}>Changes kept in this browser were made to an older cad/parts.json, so the file as it is now is shown.</div>}
            <div style={{ ...label, marginTop: 12 }}>Files to print · STL, mm, as they go on the bed</div>
            {["disc", "lining", "ledMount", ...(design.sleeve.on ? ["sleeve"] : [])].map((key) => { const c = fresh && solids[{ disc: "cap", lining: "lining", ledMount: "mount", sleeve: "sleeve" }[key]];
              return <div key={key} style={row}><span>{PRINTED[key].name}<span style={{ fontSize: 12, color: LABEL }}>{c ? ` · ${c.volume.toFixed(1)} cm³ · ${Math.round(c.volume * PLA)} g solid PLA${c.closed ? "" : " · NOT CLOSED"}` : " · updating…"}</span></span>
                <button style={pill(false)} onClick={() => printStl(key)} aria-label={`Download ${PRINTED[key].name} STL`}>STL</button></div>; })}
            <div style={{ color: LABEL, fontSize: 12, marginTop: 6 }}>{`The disc prints in white. The shade prints ring down: white for its ring, then a colour change to black at ${+k.disc.shade.ring.toFixed(2)} mm, and slides into the disc from the back.`} STEP files for Fusion: run cad/print_parts.py (see cad/README.md).</div>
          </div>
          {measuring && <div style={card}>
            <div style={label}>Dimensions, mm · {VERSIONS[version].name}</div>
            {Object.entries(measures(design)).filter(([key]) => focus === "all" || focus === key).map(([key, list]) => <div key={key}>
              <div style={{ color: LABEL, fontSize: 12, padding: "6px 0 2px" }}>{key === "mount" ? "LED mount" : "Disc"}</div>
              {list.map((x) => <div key={x.name} style={row}><span>{x.name}{x.from !== undefined ? ` · from ${+x.from.toFixed(2)} up` : ""}{x.more ? ` · ${x.more}` : ""}</span><b style={{ color: INK }}>{x.value}</b></div>)}
            </div>)}
          </div>}

          <div style={card}>
            <div style={label}>Spinning disc · white, black inside its wall</div>
            <Slide name="Across" note="the brief" value={design.disc.across} show={`${design.disc.across} mm`} min={50} max={90} step={0.5} onChange={(v) => setPart("disc", { across: v })} />
            <Slide name="White skin, the wall" note="two lines of a 0.4 nozzle" value={design.disc.skin} show={`${design.disc.skin} mm`} min={0.4} max={2} step={0.05} onChange={(v) => setPart("disc", { skin: v })} />
            <Slide name="Shade, black" note="two lines of a 0.4 nozzle" value={design.disc.lining} show={`${design.disc.lining} mm`} min={0.4} max={2} step={0.05} onChange={(v) => setPart("disc", { lining: v })} />
            <Slide name="Front, white only" note="proposed · test print" value={design.disc.front} show={`${design.disc.front} mm`} min={0.4} max={3} step={0.1} onChange={(v) => setPart("disc", { front: v })} />
            <Slide name="Gap over the mount" note="proposed" value={design.disc.gap} show={`${design.disc.gap} mm`} min={0.3} max={4} step={0.1} onChange={(v) => setPart("disc", { gap: v })} />
            <Slide name="Rim, above the board" note="Tom: as small as can be" value={design.disc.rim} show={`${design.disc.rim} mm`} min={0.3} max={8} step={0.1} onChange={(v) => setPart("disc", { rim: v })} />
            <Slide name="Openings reach up to, above the board" note="Tom: not too near the front" value={design.disc.openings.upTo} show={`${design.disc.openings.upTo} mm`} min={design.disc.rim + 2} max={+k.disc.under.toFixed(1)} step={0.5} onChange={(v) => setPartIn("disc", "openings", { upTo: v })} />
            <Slide name="Post across" note="proposed" value={design.disc.post.across} show={`${design.disc.post.across} mm`} min={7} max={14} step={0.5} onChange={(v) => setPartIn("disc", "post", { across: v })} />
            <Slide name="Post's end, above the board" note="proposed" value={design.disc.post.bottom} show={`${design.disc.post.bottom} mm`} min={0} max={10} step={0.5} onChange={(v) => setPartIn("disc", "post", { bottom: v })} />
            <Slide name="Slack round the shaft" note="test print: cad/out/orbit-shaft-fit-test" value={design.disc.post.slack} show={`${design.disc.post.slack} mm a side`} min={0} max={0.3} step={0.01} onChange={(v) => setPartIn("disc", "post", { slack: v })} />
            <Fits rows={[
              ["Front, above the board", k.disc.top, null, `the mount's top ${k.mount.top} + gap ${design.disc.gap} + front ${design.disc.front}`],
              ["Wall, both skins", design.disc.skin + design.disc.lining, null],
              ["Shaft into the post", k.disc.tip - design.disc.post.bottom, 8, `its tip ${+k.disc.tip.toFixed(2)} mm above the board: the disc sits on it`],
              ["Shaft's tip under the front", k.disc.under - k.disc.tip, 1],
              ["Post's end clear of the board", design.disc.post.bottom - wobble(design, k) * design.disc.post.across / 2 / k.disc.r1, 0.5, "it turns over the shaft's hole in the board"],
              ["Lining clear of the LED strip", design.ledMount.clear, 0.5, `strip ${design.lights.strip.thick} mm thick`],
              ["Solid band above the openings", k.disc.under - k.disc.rim - k.disc.cut, 2.5, "between the openings' tops and the front: thinner is hard to print"],
              ["Wobble at the rim, at most", wobble(design, k), null, `the shaft's slack over the ${+(k.disc.tip - design.disc.post.bottom).toFixed(1)} mm it goes into the post, carried out to the rim`],
              ["Rim clear of the board, wobbling", design.disc.rim - wobble(design, k), 0.5],
            ]} />
          </div>

          {design.sleeve.on && <div style={card}>
            <div style={label}>Fixed sleeve · for the moiré</div>
            <Slide name="Inside, across" note="proposed" value={design.sleeve.inside} show={`${design.sleeve.inside} mm`} min={design.disc.across} max={design.disc.across + 10} step={0.5} onChange={(v) => setPart("sleeve", { inside: v })} />
            <Slide name="Wall" note="proposed" value={design.sleeve.wall} show={`${design.sleeve.wall} mm`} min={0.8} max={3} step={0.1} onChange={(v) => setPart("sleeve", { wall: v })} />
            <Fits rows={[["Clear of the turning disc", design.sleeve.inside / 2 - design.disc.across / 2, 0.5]]} />
          </div>}

          <div style={card}>
            <div style={label}>LED mount · white</div>
            <Slide name="Wall" note="proposed" value={design.ledMount.wall} show={`${design.ledMount.wall} mm`} min={0.8} max={4} step={0.1} onChange={(v) => setPart("ledMount", { wall: v })} />
            <Slide name="Strip's LEDs to the disc's lining" note="proposed" value={design.ledMount.clear} show={`${design.ledMount.clear} mm`} min={0.3} max={4} step={0.1} onChange={(v) => setPart("ledMount", { clear: v })} />
            <Slide name="Top, above the board" note="proposed" value={design.ledMount.top} show={`${design.ledMount.top} mm`} min={12} max={24} step={0.1} onChange={(v) => setPart("ledMount", { top: v })} />
            <Slide name="Lip round the foot, to the disc's lining" note="Tom" value={design.ledMount.foot.gap} show={`${design.ledMount.foot.gap} mm gap`} min={0.3} max={3} step={0.05} onChange={(v) => setPartIn("ledMount", "foot", { gap: v })} />
            <Slide name="Lip, thick at its edge" note="proposed" value={design.ledMount.foot.thick} show={`${design.ledMount.foot.thick} mm`} min={0.5} max={3} step={0.1} onChange={(v) => setPartIn("ledMount", "foot", { thick: v })} />
            <Slide name="Rebate deep: the lip out past the strips" note="Tom · 0 for a lip to the lining" value={design.ledMount.foot.out} show={`${design.ledMount.foot.out} mm`} min={0} max={2} step={0.1} onChange={(v) => setPartIn("ledMount", "foot", { out: v })} />
            <Slide name="Step under the strip" note="Tom" value={design.ledMount.stripStep} show={`${design.ledMount.stripStep} mm out`} min={0.3} max={2} step={0.1} onChange={(v) => setPart("ledMount", { stripStep: v })} />
            <Slide name="Round wall inside the ring, above the floor" note="Tom" value={design.ledMount.ringStop} show={`${design.ledMount.ringStop} mm tall`} min={0.5} max={4} step={0.1} onChange={(v) => setPart("ledMount", { ringStop: v })} />
            <Slide name="Collar round the ring" note="proposed" value={design.ledMount.collar} show={`${design.ledMount.collar} mm`} min={0.8} max={3} step={0.1} onChange={(v) => setPart("ledMount", { collar: v })} />
            <Slide name="Flat step at the collar's top" note="Tom" value={design.ledMount.collarStep} show={`${design.ledMount.collarStep} mm`} min={0} max={4} step={0.1} onChange={(v) => setPart("ledMount", { collarStep: v })} />
            <Slide name="Wedges at the ring's inside edge, deep" note="proposed" value={design.ledMount.ringWall} show={`${design.ledMount.ringWall} mm`} min={0.8} max={4} step={0.1} onChange={(v) => setPart("ledMount", { ringWall: v })} />
            <Slide name="Wedges wide" note="Tom" value={design.ledMount.wedge} show={`${design.ledMount.wedge} mm`} min={2} max={10} step={0.5} onChange={(v) => setPart("ledMount", { wedge: v })} />
            <Slide name="Ring's slack, inside" note="Tom: 0.1" value={design.ledMount.ringSlackIn} show={`${design.ledMount.ringSlackIn} mm`} min={0} max={0.5} step={0.05} onChange={(v) => setPart("ledMount", { ringSlackIn: v })} />
            <Slide name="Shelf meets the wall, below its top" note="Tom" value={design.ledMount.shelfDrop} show={`${design.ledMount.shelfDrop} mm`} min={0} max={10} step={0.5} onChange={(v) => setPart("ledMount", { shelfDrop: v })} />
            <Slide name="Shelf, from the collar to the wall" note="Tom: about 1 mm" value={design.ledMount.shelf} show={`${design.ledMount.shelf} mm thick`} min={0.6} max={3} step={0.1} onChange={(v) => setPart("ledMount", { shelf: v })} />
            <Slide name="Slack round the ring" note="proposed · test print" value={design.ledMount.ringSlack} show={`${design.ledMount.ringSlack} mm a side`} min={0} max={1} step={0.05} onChange={(v) => setPart("ledMount", { ringSlack: v })} />
            <Pick name="Dowels" options={[["3/90", "3, the wires' side free"], ["4/90", "4"], ["3/120", "3, even"]]} value={`${design.ledMount.arms.count}/${design.ledMount.arms.step}`} onChange={(v) => { const [count, step] = v.split("/").map(Number); setPartIn("ledMount", "arms", { count, step, first: step === 90 && count === 3 ? 90 : step === 90 ? 0 : 90 }); }} />
            <Slide name="Back's thickness: the ring lies on it" note="proposed" value={design.ledMount.arms.thick} show={`${design.ledMount.arms.thick} mm`} min={1} max={6} step={0.5} onChange={(v) => setPartIn("ledMount", "arms", { thick: v })} />
            <Slide name="Shelf's angle, from flat" note="Tom: less steep" value={design.ledMount.shelfAngle} show={`${design.ledMount.shelfAngle}° · overhangs ${90 - design.ledMount.shelfAngle}° from upright`} min={25} max={75} step={0.1} onChange={(v) => setPart("ledMount", { shelfAngle: v })} />
            <Slide name="Bevel starts, above the ring's floor" note="Tom" value={design.ledMount.bevelAt} show={`${design.ledMount.bevelAt} mm · ${+(design.ledMount.bevelAt - design.lights.ring.thick).toFixed(2)} over the LEDs' tops`} min={3.5} max={10} step={0.1} onChange={(v) => setPart("ledMount", { bevelAt: v })} />
            <Slide name="Pins, from the centre" note="proposed" value={design.ledMount.pins.at} show={`${design.ledMount.pins.at} mm`} min={+(k.mount.hubR + 2).toFixed(1)} max={+(k.mount.r0 - 2).toFixed(1)} step={0.5} onChange={(v) => setPartIn("ledMount", "pins", { at: v })} />
            <Slide name="Dowels, into the board" note="Tom: 6 mm wooden" value={design.ledMount.pins.long} show={`${design.ledMount.pins.long} mm, ${design.ledMount.pins.across} across`} min={1} max={8} step={0.5} onChange={(v) => setPartIn("ledMount", "pins", { long: v })} />
            <Pick name="Opening for the strip's wires" note="Tom · 3 wires" options={[["slot", `slot ${design.ledMount.wires.wide} × ${design.ledMount.wires.tall}`], ["round", `round, ${design.ledMount.wires.round} across`]]} value={design.ledMount.wires.shape} onChange={(v) => setPartIn("ledMount", "wires", { shape: v })} />
            <Slide name="Wires at" note="proposed" value={design.ledMount.wires.at} show={`${design.ledMount.wires.at}°`} min={-180} max={180} step={5} onChange={(v) => setPartIn("ledMount", "wires", { at: v })} />
            <Fits rows={[
              ["Top, above the strip's top", +(k.mount.top - k.mount.strip.z1).toFixed(2), 0, `strip ${k.mount.strip.z0} to ${k.mount.strip.z1} mm; the disc's back face ${+k.disc.under.toFixed(2)} mm`],
              ["LEDs' middle off the slots' middle", +Math.abs(design.lights.strip.centre - (k.disc.rim + k.disc.cut) / 2).toFixed(2), null, `slots open from the board to ${+(k.disc.rim + k.disc.cut).toFixed(2)} mm up, middle ${+((k.disc.rim + k.disc.cut) / 2).toFixed(2)} · LEDs ${design.lights.strip.centre} (Tom, 2026-12-16: line the LEDs up with the slots)`],
              ["The ring's LEDs to the disc's front", k.disc.under - k.mount.ringTop, 8, `for the light to spread: the ring lies ${k.mount.seat} to ${k.mount.ringTop} mm up`],
              ["Strip's LEDs from the centre", k.mount.ledR, null, `the brief: about ${BRIEF.LED_R} mm`],
              ["Collar's top, the flat step, above the board", +holderOutline(design).at(-1)[1].toFixed(2), null, `the shelf goes on up from it at ${design.ledMount.shelfAngle}° to the wall, over the wires' opening`],
              ["Bevel meets the wall above the strip wires' slot", +(k.mount.join - k.mount.w1).toFixed(2), 0.5, `meets it ${+k.mount.join.toFixed(2)} mm up, the slot's top ${k.mount.w1}: steeper, or start it higher, if short`],
              ["Bevel's top under the wall's top", +(k.mount.top - Math.max(...holderOutline(design).map(([, z]) => z))).toFixed(2), 0, "steeper, or start it lower, if short"],
              ["Shelf's overhang, printed as it stands", 90 - design.ledMount.shelfAngle, null, 90 - design.ledMount.shelfAngle > 55 ? "from upright: likely to sag without supports" : "from upright: PLA prints this without supports", "°"],
              ["Dowels' bosses inside the ring's inside edge", +(k.mount.ringIn - design.ledMount.pins.at - design.ledMount.pins.boss / 2).toFixed(2), 0, `the wedges ${+(2 * k.mount.ringIn).toFixed(2)} across, in the ring's ${design.lights.ring.inside} mm inside`],
              ["Collar inside the wall", k.mount.r0 - k.mount.rc, 1],
              ["Lip round the foot, clear of the disc's lining", design.ledMount.foot.gap, 0.5, `the lip reaches ${+(2 * k.mount.foot).toFixed(1)} across, under the disc's rim`],
              ["Post's slack in the hub", k.mount.bore - design.disc.post.across / 2, 0.3],
              ["Wires' opening, above the board", k.mount.w0, null, `${k.mount.w0} to ${k.mount.w1} mm, behind the strip's end, under the shelf`],
            ]} />
          </div>

          <div style={card}>
            <div style={label}>LEDs the mount holds</div>
            <Slide name="Strip's middle, above the board" note="Tom" value={design.lights.strip.centre} show={`${design.lights.strip.centre} mm`} min={3} max={20} step={0.25} onChange={(v) => setPartIn("lights", "strip", { centre: v })} />
            <Slide name={design.lights.strip.count > 1 ? `Each strip wide (${design.lights.strip.count} strips)` : "Strip wide"} note="Tom" value={design.lights.strip.wide} show={`${design.lights.strip.wide} mm`} min={5} max={14} step={0.5} onChange={(v) => setPartIn("lights", "strip", { wide: v })} />
            <Slide name="Strip thick, LEDs and tape" note="to be measured" value={design.lights.strip.thick} show={`${design.lights.strip.thick} mm`} min={1} max={4} step={0.1} onChange={(v) => setPartIn("lights", "strip", { thick: v })} />
            <Slide name="Ring across" note="Tom" value={design.lights.ring.across} show={`${design.lights.ring.across} mm`} min={30} max={56} step={0.5} onChange={(v) => setPartIn("lights", "ring", { across: v })} />
            <Slide name="Ring, inside across" note="to be measured" value={design.lights.ring.inside} show={`${design.lights.ring.inside} mm`} min={16} max={design.lights.ring.across - 6} step={0.5} onChange={(v) => setPartIn("lights", "ring", { inside: v })} />
            <Slide name="Ring thick, board and LEDs" note="to be measured" value={design.lights.ring.thick} show={`${design.lights.ring.thick} mm`} min={1.5} max={6} step={0.1} onChange={(v) => setPartIn("lights", "ring", { thick: v })} />
          </div>

          <div style={card}>
            <div style={label}>Motor, and the cuts in the board</div>
            <Slide name="Pocket for the motor, from the back" note="proposed" value={design.board.motorPocket} show={`${design.board.motorPocket} mm · ${+(design.board.thick - design.board.motorPocket).toFixed(2)} mm of board left`} min={0} max={14} step={0.5} onChange={(v) => setPart("board", { motorPocket: v })} />
            <Slide name="Shaft out of the motor" note="Tom" value={design.motor.shaft.out} show={`${design.motor.shaft.out} mm`} min={10} max={30} step={0.05} onChange={(v) => setPartIn("motor", "shaft", { out: v })} />
            <Slide name="Shaft, flat to far side" note="Tom" value={design.motor.shaft.flat} show={`${design.motor.shaft.flat} mm, ${design.motor.shaft.across} across`} min={3.5} max={5} step={0.05} onChange={(v) => setPartIn("motor", "shaft", { flat: v })} />
            <Fits rows={boardCuts(design, k).map(([name, value, note]) => [name, value, null, note])} />
          </div>
        </>}

        {section === "housing" && <div style={card}>
          <div style={label}>Electronics housing</div>
          <div style={{ color: INK }}>Nothing designed yet. It is waiting for the list of parts that go in it: the controller, the motor driver, the power in and the wiring, with their sizes.</div>
          <div style={{ color: LABEL, fontSize: 12, marginTop: 8 }}>The room behind the board is {CASE.BEHIND} mm (proposed); the motor, in its {design.board.motorPocket} mm pocket, takes {MOTOR.body[2] - design.board.motorPocket} mm of it.</div>
        </div>}

        {(section === "all" || section === "box") && <div style={card}>
          <div style={label}>Case</div>
          <Pick name="One-way film on the inside faces" note="front and four sides" options={[[false, "Off"], [true, "On"]]} value={film.on} onChange={(v) => filmed({ on: v })} />
          {film.on && <>
            <Slide name="Light the film lets through" note="not given" value={film.pass} show={`${Math.round(film.pass * 100)} %`} min={0.05} max={0.6} step={0.01} onChange={(v) => filmed({ pass: v })} />
            <Slide name="Light the film reflects" note="not given" value={film.reflect} show={`${Math.round(film.reflect * 100)} %`} min={0.1} max={0.9} step={0.01} onChange={(v) => filmed({ reflect: v })} />
          </>}
        </div>}

        {section !== "housing" && <div style={card}>
          <div style={label}>Explode</div>
          <input type="range" min="0" max="1" step="0.01" value={explode} onChange={(e) => setExplode(+e.target.value)} aria-label="Explode" />
          <div style={{ display: "flex", justifyContent: "space-between", color: LABEL, fontSize: 12 }}><span>Assembled</span><span>Pulled apart</span></div>
        </div>}

        {["all", "box", "artwork"].includes(section) && <div style={card}>
          <div style={label}>Numbers</div>
          <div style={{ ...row, borderTop: 0 }}><span>Tiles in this layout</span><b style={{ color: INK }}>{o.tiles}</b></div>
          <div style={row}><span>Case, outside</span><b style={{ color: INK }}>{CASE.W} × {CASE.W} × {CASE.D} mm</b></div>
          <div style={row}><span>Room in front of the board</span><b style={{ color: INK }}>{CASE.ART} mm</b></div>
          <div style={row}><span>Room behind the board<span style={proposed}>proposed</span></span><b style={{ color: INK }}>{CASE.BEHIND} mm</b></div>
          <div style={row}><span>Groove the board sits in<span style={proposed}>proposed</span></span><b style={{ color: INK }}>{CASE.GROOVE} mm</b></div>
          <div style={row}><span>Slot for each tile</span><b style={{ color: INK }}>{slotLong} × {slotWide} × {slotDeep} mm deep</b></div>
          <div style={row}><span>Tile standing above the board</span><b style={{ color: INK }}>{BRIEF.TILE - slotDeep} mm</b></div>
          <div style={row}><span>Engraved rings</span><b style={{ color: INK }}>{BRIEF.RINGS} · radius {BRIEF.RING_FIRST} to {+lastRing.toFixed(0)} mm</b></div>
          <div style={row}><span>Month dots</span><b style={{ color: INK }}>{BRIEF.RINGS * BRIEF.DOTS} · {BRIEF.DOT} mm across</b></div>
          <div style={row}><span>Dots step on, ring to ring</span><b style={{ color: INK }}>{+BRIEF.DOT_STEPS[o.dots].toFixed(3)}°</b></div>
          <div style={row}><span>Light a tile passes on</span><b style={{ color: INK }}>{Math.round(BRIEF.PASS * 100)} %</b></div>
          <div style={row}><span>Sun on the cap's top<span style={proposed}>stand-in · no artwork given</span></span></div>
        </div>}

        {section !== "housing" && <div style={card}>
          <div style={{ ...label, display: "flex", justifyContent: "space-between" }}><span>Parts</span>
            {hidden.size > 0 && <button style={{ border: 0, background: "none", color: RED, font: "inherit", letterSpacing: "inherit", textTransform: "inherit", padding: 0 }} onClick={() => setHidden(new Set())}>Show all</button>}
          </div>
          {ROWS(o.tiles, design).filter((r) => section === "all" || SECTIONS[section].rows.includes(r.key)).map((r, i) => (
            <div key={r.key} style={{ ...row, borderTop: i ? row.borderTop : 0, opacity: hidden.has(r.key) ? 0.5 : 1 }}>
              <div><div style={{ color: INK, fontWeight: 600 }}>{r.name}</div><div style={{ fontSize: 12, color: LABEL }}>{r.what}</div></div>
              <button style={pill(false)} onClick={() => toggle(r.key)}>{hidden.has(r.key) ? "Show" : "Hide"}</button>
            </div>))}
        </div>}
        <div style={{ color: LABEL, fontSize: 12, marginTop: 12 }}>Drag to orbit, scroll to zoom, right-drag to pan.</div>
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
