// The studio render: the model drawn by studio-systems' render engine instead of the SketchUp-style line view.
//
//   engine   @configurator/viewer buildScene (imported from the studio-systems repo, see vite.config.js): BuildPlan ->
//            PBR meshes with eased panel edges, clear-coated paint, wood sets. The BuildPlan is the same one
//            "Export for Fusion" writes (src/buildplan.js), so this view is what Fusion is being asked to build.
//   rig      the configurators' studio lighting, values copied from studio-systems:
//            ProductConfigurator.jsx (background, softbox environment, hemisphere / ambient / key / fill lights,
//            floor, contact shadows) and rack-enclosure/Configurator.jsx (ACES tone mapping + exposure, shadow
//            camera, N8AO + SMAA). The engine and rig work in cm, model centred on the origin; so does this file.
//   the rest parts of the SketchUp file that are not BuildPlan solids (the darts, the ring light, flat faces) are
//            drawn as their meshes under the same lights, so nothing drops out of the picture.
import React, { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls, ContactShadows, Environment, Lightformer } from "@react-three/drei";
import { EffectComposer, N8AO, SMAA, Bloom } from "@react-three/postprocessing";
import { RectAreaLightUniformsLib } from "three/examples/jsm/lights/RectAreaLightUniformsLib.js";
import { buildScene } from "@configurator/viewer";
import { toBuildPlan } from "./buildplan.js";
import { ownMeshes } from "./edits.js";
import { surfaceOf } from "./surface.js";

// ---- studio-systems rig values ----
const BACKGROUND = "#34373d";
const EXPOSURE = 1.15;
const SHADOW = { map: 2048, bias: -0.0004, half: 160, near: 10, far: 500, from: [-60, 150, 60] };   // sized for a rack; scaled up for anything bigger
// The lights of the rig, in one place: drawn below, and written out with the scene for the ray-traced view (raytrace/).
export const RIG = {
  background: BACKGROUND, exposure: EXPOSURE,
  softboxes: [                                                     // rectangles of light around the model, each facing its centre
    { intensity: 5, position: [-6, 7, 4], scale: [8, 5, 1], color: "#fff3e2" },
    { intensity: 1.5, position: [8, 3, -6], scale: [5, 8, 1], color: "#dfe8ff" },
    { intensity: 0.5, position: [0, 3, 8], scale: [10, 4, 1], color: "#ffffff" },
  ],
  hemisphere: { sky: "#ffffff", ground: "#8a857c", intensity: 0.18 }, ambient: 0.05,
  key: { from: SHADOW.from, intensity: 0.9, color: "#ffffff" }, fill: { from: [0, 25, 95], intensity: 0.2, color: "#ffffff" },
};
// ---- render-only choices of this tool (not from the SketchUp file, not from studio-systems) ----
const MESH_ROUGHNESS = 0.7;      // SketchUp's classic materials carry colour and texture only; leftover meshes get a neutral matte surface
const CAPTURE_LONG_SIDE = 1536;  // px, as in the line view
const CAPTURE_ASPECTS = [[1, 1], [2, 3], [3, 2], [3, 4], [4, 3], [4, 5], [5, 4], [9, 16], [16, 9], [21, 9]];
const FIT_MARGIN = 1.15;
const POOL_REACH = 5;            // the shadow pool's square is at least this many times the model's footprint (its diagonal in plan): the pool
                                 // spreads a long way from a wide, low model, and on a smaller square it reached the edges and showed them
// Lit parts (surface "light", see src/surface.js). Glow and bloom follow studio-systems' bar-menus scene, which draws
// its LED strip as an unlit colour x 3 under a mipmap bloom (intensity 0.9, smoothing 0.3, radius 0.7).
const GLOW = 3;
const BLOOM = { intensity: 0.9, luminanceSmoothing: 0.3, radius: 0.7 };
const BLOOM_THRESHOLD = 1;       // that scene blooms from 0.25 in a black room; here only what is brighter than white may bloom, or lit paint would haze
// Each lit part also lights what is around it, through point lights with no shadows (so light passes through panels).
const LIGHT_PER_CM = 0.2;        // light strength per cm of lit edge, falling off with distance (decay 1, as the bar-menus scene)
const SHEET_THIN = 1 / 5;        // a lit block this thin against its other two sides is LED tape laid as a sheet or disc: only its rim is lit
const LIGHT_LONG = 30;           // cm: longer than this is a strip (lights along it); two such sides is a sheet or ring (lights round its edge)
const MAX_LIGHTS = 32;
// A flat strip or sheet of light that shines up or down (neon flex in a pocket) is a line of light, not a point: it
// gets area lights as long as it is, so what it shines along is washed from end to end.
const LINE_STRENGTH = 60;        // brightness of a line of light x its width in cm, so a wide strip is no brighter than a narrow one
const RING_SEGMENTS = 8;         // lines of light a ring light is lit with: enough for its light and its reflections to read as a ring
const ROUND_SEGMENTS = 96;       // sides of a cylinder as drawn here; the engine's own cylinder has 24, which shows as facets on anything large
// The other surfaces, on top of the engine's own satin lacquer.
const METAL = { metalness: 1, roughness: 0.25, clearcoat: 0 };
const SATIN = { metalness: 1, roughness: 0.5, clearcoat: 0 };      // satin or brushed metal: the softboxes show as a sheen, not as mirror images
const CLEAR = { opacity: 0.14, roughness: 0.05, metalness: 0 };
// A clear sheet is often drawn as a face with no thickness lying in the very plane of what it touches (glazing against
// the inside of its frame, the edge of a cap, the face of an LED strip). Two surfaces at one depth flicker; nudged a
// hair towards the eye, the clear one always wins and is simply drawn over the other.
const CLEAR_IN_FRONT = { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 };
const MATTE = { roughness: 0.85, clearcoat: 0, envMapIntensity: 0.55 };

/** Make a PBR material look like its surface. Returns the material to use (a lit part gets a new, unlit one). */
function dress(material, surface) {
  // (a hair towards the eye: a lit part let flush into a face shows through it, and does not flicker against it)
  if (surface === "light") return new THREE.MeshBasicMaterial({ name: material.name, color: material.color.clone().multiplyScalar(GLOW), toneMapped: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  if (surface === "metal") Object.assign(material, METAL);
  else if (surface === "satin") Object.assign(material, SATIN);
  else if (surface === "matte") Object.assign(material, MATTE);
  else if (surface === "clear") Object.assign(material, { transparent: true, depthWrite: false, opacity: material.opacity < 1 ? material.opacity : CLEAR.opacity, roughness: CLEAR.roughness, metalness: CLEAR.metalness }, CLEAR_IN_FRONT);
  return material;
}

// The ways a light can face (the viewer's axes: x to the right, y up, z to the front).
const WAYS = { up: new THREE.Vector3(0, 1, 0), down: new THREE.Vector3(0, -1, 0), right: new THREE.Vector3(1, 0, 0), left: new THREE.Vector3(-1, 0, 0), front: new THREE.Vector3(0, 0, 1), back: new THREE.Vector3(0, 0, -1),
  // across a corner, level: the quarter-round face of a corner profile, looking out of the corner it stands in
  "front-right": new THREE.Vector3(1, 0, 1).normalize(), "front-left": new THREE.Vector3(-1, 0, 1).normalize(), "back-right": new THREE.Vector3(1, 0, -1).normalize(), "back-left": new THREE.Vector3(-1, 0, -1).normalize() };
const across = (way) => !!WAYS[way] && WAYS[way].x !== 0 && WAYS[way].z !== 0;
const upOrDown = (way) => way === "up" || way === "down";

/** Which faces of a lit part shine. Given by the chat (emit: up / down / out / all); when it is not, tape modelled as
 *  a thin sheet or disc shines from its rim (the chat only has blocks and cylinders to build with, and what lights
 *  up on the real thing is the strip round the edge), and anything else shines all over. */
const emitOf = (emit, size) => { const [, mid, thin] = [...size].sort((p, q) => q - p); return emit || (mid >= LIGHT_LONG && thin <= mid * SHEET_THIN ? "out" : "all"); };

/** Give a lit mesh two materials: `glow` on the faces that face the way it emits, `body` on the rest. */
function shineFrom(mesh, emit, glow, body) {
  if (emit === "all") { mesh.material = glow; return null; }
  const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry, pos = g.attributes.position;
  const toRoot = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld), on = [], off = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    n.copy(b).sub(a).cross(c.clone().sub(a)).applyMatrix3(toRoot).normalize();
    const d = WAYS[emit], shines = d ? n.dot(d) > 0.7 : Math.abs(n.y) < 0.7;                              // one way, or "out": every face that looks sideways
    (shines ? on : off).push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  }
  const split = new THREE.BufferGeometry();
  split.setAttribute("position", new THREE.Float32BufferAttribute([...on, ...off], 3));
  split.computeVertexNormals();
  split.addGroup(0, on.length / 3, 0); split.addGroup(on.length / 3, off.length / 3, 1);
  mesh.geometry = split; mesh.material = [glow, body];
  return split;
}

RectAreaLightUniformsLib.init();

const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);
/** One line of light: an area light `length` x `width` cm lying along `along`, shining one way (a key of WAYS). */
function lineLight(color, way, x, y, z, along, length, width) {
  const out = WAYS[way].clone().negate();                             // an area light shines along its own -z
  const l = new THREE.RectAreaLight(color, LINE_STRENGTH / width, length, width);
  l.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(along, out.clone().cross(along), out)); l.position.set(x, y, z);
  return l;
}
/** The four lines of light of a run round a rectangle lo..hi: down the middle of each side, `w` wide. */
const runLines = (color, way, lo, hi, w) => {
  const y = way === "down" ? lo.y : hi.y, cx = (lo.x + hi.x) / 2, cz = (lo.z + hi.z) / 2;
  return [lineLight(color, way, cx, y, lo.z + w / 2, X, hi.x - lo.x, w), lineLight(color, way, cx, y, hi.z - w / 2, X, hi.x - lo.x, w), lineLight(color, way, lo.x + w / 2, y, cz, Z, hi.z - lo.z, w), lineLight(color, way, hi.x - w / 2, y, cz, Z, hi.z - lo.z, w)];
};

/** Lines of light for a block that shines one way. Sideways: one line over the face on that side. Up or down, for a
 *  flat block: one along a strip, one along each side of a sheet (the chat may model neon round a cabinet as one
 *  sheet, and what shines on the real thing is its rim). Null when the block is not that shape. */
function linesFor(box, color, way) {
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  if (WAYS[way] && !upOrDown(way)) {                                // shining sideways - neon in an extrusion: the face on that side is the light
    const a = WAYS[way].x ? 0 : 2, u = a === 0 ? 2 : 0, long = size.y >= size.getComponent(u) ? 1 : u, short = long === 1 ? u : 1;
    if (size.getComponent(long) < LIGHT_LONG) return null;
    const at = c.clone(); at.setComponent(a, WAYS[way].getComponent(a) > 0 ? box.max.getComponent(a) : box.min.getComponent(a));
    return [lineLight(color, way, at.x, at.y, at.z, new THREE.Vector3().setComponent(long, 1), size.getComponent(long), size.getComponent(short))];
  }
  if (!upOrDown(way) || Math.max(size.x, size.z) < LIGHT_LONG || size.y > Math.min(size.x, size.z)) return null;
  const y = way === "down" ? box.min.y : box.max.y;
  if (Math.min(size.x, size.z) < LIGHT_LONG) return [size.x > size.z ? lineLight(color, way, c.x, y, c.z, X, size.x, size.z) : lineLight(color, way, c.x, y, c.z, Z, size.z, size.x)];
  return runLines(color, way, box.min, box.max, Math.max(size.y, 0.1));       // a sheet: the line is drawn as wide as the sheet is thick, just inside each edge
}

/** The line of light of an upright corner profile (a strip whose rounded face looks across a corner): one line up its
 *  height at the crown of that face, as wide as the face is across. Null when it is not a tall strip. */
function cornerLine(box, color, way) {
  const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  if (size.y < LIGHT_LONG || size.y < Math.max(size.x, size.z)) return null;
  const at = c.clone().addScaledVector(WAYS[way], Math.min(size.x, size.z) * (1 - Math.SQRT1_2));
  return [lineLight(color, way, at.x, at.y, at.z, new THREE.Vector3(0, 1, 0), size.y, Math.hypot(size.x, size.z))];
}

/** Lines of light for a part whose shining faces (the first group of `split`, see shineFrom) form a ring facing up or
 *  down - a ring light: RING_SEGMENTS lines round the circle, shining only the way the ring does. Null when the faces
 *  are not a ring; none when a ring already in `rings` stands in the same place (a ring light drawn as a body and a
 *  diffuser is one light). */
function ringLines(mesh, split, color, way, rings) {
  const pos = split.attributes.position, n = split.groups[0].count, v = new THREE.Vector3(), box = new THREE.Box3(), pts = [];
  if (n < 3) return null;
  for (let i = 0; i < n; i++) { pts.push(v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld).clone()); box.expandByPoint(pts[i]); }
  const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()), around = new Set();
  let near = Infinity, far = 0;
  for (const p of pts) { const r = Math.hypot(p.x - c.x, p.z - c.z); near = Math.min(near, r); far = Math.max(far, r); around.add(Math.floor((Math.atan2(p.z - c.z, p.x - c.x) + Math.PI) / (Math.PI / 4) - 1e-9)); }
  if (far < LIGHT_LONG / 2 || near < far / 2 || Math.abs(size.x - size.z) > far / 5 || around.size < 8) return null;      // small, filled in, not round, or not all the way round
  const r = (near + far) / 2, y = way === "down" ? box.min.y : box.max.y;
  if (rings.some((k) => Math.hypot(k.x - c.x, k.z - c.z) < 1 && Math.abs(k.r - r) < 2 && Math.abs(k.y - y) < 2)) return [];
  rings.push({ x: c.x, z: c.z, r, y });
  return circleLines(color, way, c.x, y, c.z, r, Math.max(far - near, 0.5));
}
/** A circle of light: RING_SEGMENTS lines of light laid round it, `width` cm wide, shining up or down. */
const circleLines = (color, way, x, y, z, r, width) => Array.from({ length: RING_SEGMENTS }, (_, i) => {
  const a = (i + 0.5) * 2 * Math.PI / RING_SEGMENTS;
  return lineLight(color, way, x + r * Math.cos(a), y, z + r * Math.sin(a), new THREE.Vector3(-Math.sin(a), 0, Math.cos(a)), 2 * r * Math.tan(Math.PI / RING_SEGMENTS), width);
});

/** Point lights for one lit part: along a strip, round the edge of a sheet or ring, or one for something small. */
function lightsFor(box, color) {
  const size = box.getSize(new THREE.Vector3()).toArray(), c = box.getCenter(new THREE.Vector3());
  const [a, b] = [0, 1, 2].sort((i, j) => size[j] - size[i]), at = [];
  const moved = (axis, to) => { const p = c.clone(); p.setComponent(axis, to); return p; };
  if (size[b] >= LIGHT_LONG) for (const [axis, other] of [[a, b], [b, a]]) for (const end of ["min", "max"]) at.push([moved(axis, box[end].getComponent(axis)), size[other]]);
  else if (size[a] >= LIGHT_LONG) for (const t of [0.25, 0.75]) at.push([moved(a, box.min.getComponent(a) + t * size[a]), size[a] / 2]);
  else at.push([c, Math.max(size[a], 5)]);
  return at.map(([p, len]) => { const l = new THREE.PointLight(color, LIGHT_PER_CM * len, 0, 1); l.position.copy(p); return l; });
}

/** Everything the studio render draws, for the model as it stands (adjustments already applied to it). */
export function studioContent(model) {
  const { plan, report } = toBuildPlan(model, model.meta.source);
  const solids = buildScene(plan, { sheen: "satin" });
  // what the BuildPlan cannot say but this tool knows: unpainted SketchUp faces are the file's default face colour,
  // and a part painted see-through stays see-through
  const parts = new Map(plan.parts.map((p) => [p.id, p]));
  const lit = [];                                                   // [mesh, colour] of every part that emits light
  solids.traverse((o) => {
    const part = o.isMesh && parts.get(o.userData.partId);
    if (!part) return;
    if (!part.material) o.material.color.set(model.meta.style.faceFront);
    const opacity = part.meta && part.meta.opacity, surface = (part.meta && part.meta.surface) || "gloss";
    if (part.solid.kind === "cylinder") {                            // the same cylinder as the engine's, with enough sides to read as round
      const s = part.solid, round = new THREE.CylinderGeometry(s.radius, s.radius, s.height, ROUND_SEGMENTS).translate(0, s.height / 2, 0);
      round.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...(s.axis || [0, 0, 1])).normalize()));
      o.geometry.dispose(); o.geometry = round;
    }
    // (a clear sheet with thickness is looked through twice, its near face and its far one: each is given what makes the pair as see-through as the sheet is said to be)
    if (typeof opacity === "number" && opacity < 1) o.material.opacity = surface === "clear" ? 1 - Math.sqrt(1 - opacity) : opacity;
    if (surface === "light") {
      const glow = dress(o.material, "light"), body = o.material;
      if (part.meta.body) body.color.set(part.meta.body);
      lit.push({ mesh: o, colour: glow.color.clone().multiplyScalar(1 / GLOW), emit: part.meta.emit, glow, body, own: true, flat: part.solid.kind === "box", frame: part.meta.frame });
    } else if (surface === "clear") {
      // A clear sheet with thickness. Not the engine's painted board made see-through: a board has a colour of its own
      // that every light falls on, and a clear sheet standing among LEDs then glows like frosted glass. Clear
      // material has no such colour: it only reflects (the softboxes, the lines of light), so its colour is black
      // and its opacity is how much of a reflection it carries.
      const was = o.material; o.material = dress(new THREE.MeshStandardMaterial({ name: was.name, color: 0x000000, side: THREE.DoubleSide, transparent: true, opacity: was.opacity, depthWrite: false, roughness: MESH_ROUGHNESS, metalness: 0 }), "clear"); was.dispose();
    } else dress(o.material, surface);
    if (surface === "light" || surface === "clear") o.castShadow = false;
  });
  // the parts left out of the BuildPlan, as meshes
  if (!model.pbr) model.pbr = new Map();
  const pbr = (m, surface) => {
    const key = m.uuid + ":" + surface;
    if (!model.pbr.has(key)) model.pbr.set(key, dress(new THREE.MeshStandardMaterial({ name: m.name, color: m.color, map: m.map, side: m.side, transparent: m.transparent, opacity: m.opacity, depthWrite: !m.transparent, roughness: MESH_ROUGHNESS, metalness: 0 }), surface));
    return model.pbr.get(key);
  };
  const rest = new THREE.Group();
  model.scene.updateMatrixWorld(true); model.extras.updateMatrixWorld(true);
  for (const p of report.leftOut) for (const m of ownMeshes(model.registry.get(p.object))) {
    if (!m.visible) continue;
    // a mesh with one material per side keeps both; a painted one has a single material and takes the part's surface
    const one = (x) => pbr(x, surfaceOf({ surface: x.userData.surface, name: p.name, finish: x.userData.finish, opacity: x.opacity }));
    const copy = new THREE.Mesh(m.geometry, Array.isArray(m.material) ? m.material.map(one) : one(m.material));
    copy.matrixAutoUpdate = false; copy.matrix.copy(m.matrixWorld);
    const first = Array.isArray(m.material) ? m.material[0] : m.material;
    copy.castShadow = !first.transparent && p.surface !== "light" && p.surface !== "clear"; copy.receiveShadow = true;
    if (p.surface === "light") lit.push({ mesh: copy, colour: first.color.clone(), emit: p.emit, glow: one(first), own: false,
      body: pbr({ uuid: first.uuid + ":body:" + (p.body || ""), name: first.name, color: new THREE.Color(p.body || first.color), map: null, side: THREE.DoubleSide, transparent: false, opacity: 1 }, "matte") });
    rest.add(copy);
  }
  // graphics (logos laid on faces): printed ones take the studio light, lit ones glow. (Ones cut as letters are
  // parts: they came through with the leftover meshes above.)
  for (const m of model.extras.children) {
    if (!m.userData.graphic || m.userData.relief || !m.visible) continue;
    const key = "graphic:" + m.userData.graphic + ":" + (m.userData.change.surface || "");
    if (!model.pbr.has(key)) model.pbr.set(key, m.userData.change.surface === "light"
      ? new THREE.MeshBasicMaterial({ map: m.material.map, color: new THREE.Color(1, 1, 1).multiplyScalar(GLOW / 2), transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
      : new THREE.MeshStandardMaterial({ map: m.material.map, transparent: true, depthWrite: false, roughness: 0.6, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    const copy = new THREE.Mesh(m.geometry, model.pbr.get(key));
    copy.matrixAutoUpdate = false; copy.matrix.copy(m.matrixWorld);
    rest.add(copy);
  }
  // one object in the engine's frame: BuildPlan Z-up turned to Y-up, leftover meshes brought from mm to cm
  const turned = new THREE.Group(); turned.rotation.x = -Math.PI / 2; turned.add(solids);
  const scaled = new THREE.Group(); scaled.scale.setScalar(0.1); scaled.add(rest);
  const root = new THREE.Group(); root.add(turned, scaled); root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  // every lit part lights its surroundings: lines of light where it is one, else point lights (the strongest
  // MAX_LIGHTS of those if there are more)
  const made = [], lines = [], framed = new Set(), rings = [];                  // geometries created here (the leftover meshes' own are the model's)
  const lights = lit.flatMap(({ mesh, colour, emit, glow, body, own, flat, frame }) => {
    const b = new THREE.Box3().setFromObject(mesh), before = mesh.geometry, way = emitOf(emit, b.getSize(new THREE.Vector3()).toArray());
    const split = shineFrom(mesh, way, glow, body);
    if (split) { made.push(split); if (own) before.dispose(); }
    if (frame && upOrDown(way)) {                 // a ring comes as four corner pieces: lit once, as the whole run (its box is in mm)
      if (!framed.has(frame.of)) {
        framed.add(frame.of);
        const lo = new THREE.Vector3(...frame.min).multiplyScalar(0.1), hi = new THREE.Vector3(...frame.max).multiplyScalar(0.1), w = frame.wall / 10;
        lines.push(...(frame.round ? circleLines(colour, way, (lo.x + hi.x) / 2, way === "down" ? lo.y : hi.y, (lo.z + hi.z) / 2, (hi.x - lo.x) / 2 - w / 2, w) : runLines(colour, way, lo, hi, w)));
      }
      return [];
    }
    const line = across(way) ? cornerLine(b, colour, way) : flat && linesFor(b, colour, way);
    if (line) { lines.push(...line); return []; }
    const ring = split && upOrDown(way) && ringLines(mesh, split, colour, way, rings);       // a ring light shines one way: no lamps that would light the ceiling it hangs from
    if (ring) { lines.push(...ring); return []; }
    return lightsFor(b, colour);
  }).sort((p, q) => q.intensity - p.intensity);
  for (const l of [...lines, ...lights.slice(0, MAX_LIGHTS)]) root.add(l);
  if (box.isEmpty()) box.set(new THREE.Vector3(-50, -50, -50), new THREE.Vector3(50, 50, 50));
  const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
  const dispose = () => { made.forEach((g) => g.dispose()); solids.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); [].concat(o.material).forEach((m) => m.dispose()); } }); };   // wood maps are shared by the engine: left alone
  return { plan, report, root, centre, height: size.y, footprint: Math.hypot(size.x, size.z), size: Math.max(size.x, size.y, size.z), counts: { solids: plan.parts.length, meshes: report.leftOut.length, lit: lit.length, lines: lines.length, lights: Math.min(lights.length, MAX_LIGHTS), lightsDropped: Math.max(0, lights.length - MAX_LIGHTS) }, dispose };
}

/** Camera state shared with the line view (which works in mm, uncentred). */
const toStudio = (p, centre) => new THREE.Vector3(p[0] / 10, p[1] / 10, p[2] / 10).sub(centre);
const fromStudio = (v, centre) => v.clone().add(centre).multiplyScalar(10).toArray();

function Api({ apiRef, shared, centre, size, fit, start }) {
  const { gl, scene, camera, size: canvas, controls } = useThree();
  useLayoutEffect(() => { if (controls && start.target) { controls.target.copy(start.target); controls.update(); } }, [controls]);
  useEffect(() => {
    if (!controls) return undefined;
    const save = () => { shared.current = { position: fromStudio(camera.position, centre), target: fromStudio(controls.target, centre) }; };
    controls.addEventListener("change", save);
    return () => controls.removeEventListener("change", save);
  }, [controls, camera, centre, shared]);
  useEffect(() => {
    if (!fit || !controls) return;                                    // "Zoom to fit": keep the direction, back off until the model is in
    const half = THREE.MathUtils.degToRad(camera.fov) / 2, halfH = Math.atan(Math.tan(half) * camera.aspect);
    const dir = camera.getWorldDirection(new THREE.Vector3());
    controls.target.set(0, 0, 0); camera.position.copy(dir.multiplyScalar(-(size * 0.87) * FIT_MARGIN / Math.sin(Math.min(half, halfH)))); controls.update();
  }, [fit, controls]);
  useEffect(() => {
    apiRef.current = {
      /** Look from the direction `dir` (world), keeping the target and the distance. */
      lookFrom(dir) { if (!controls) return; const far = camera.position.distanceTo(controls.target); camera.position.copy(controls.target).addScaledVector(dir.clone().normalize(), far); controls.update(); controls.dispatchEvent({ type: "change" }); },
      /** The view as a clean plate for the AI: the model alone on white, no floor or shadow pool. */
      capture() {
        const want = canvas.width / canvas.height;
        const [aw, ah] = CAPTURE_ASPECTS.reduce((best, a) => (Math.abs(Math.log(a[0] / a[1] / want)) < Math.abs(Math.log(best[0] / best[1] / want)) ? a : best));
        const k = CAPTURE_LONG_SIDE / Math.max(aw, ah), W = Math.round(aw * k), H = Math.round(ah * k);
        const hidden = [];
        scene.traverse((o) => { if (o.userData.notInCapture && o.visible) { o.visible = false; hidden.push(o); } });
        const prev = { size: gl.getSize(new THREE.Vector2()), ratio: gl.getPixelRatio(), aspect: camera.aspect, background: scene.background };
        scene.background = new THREE.Color("#ffffff");
        gl.setPixelRatio(1); gl.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix();
        gl.render(scene, camera);
        const dataUrl = gl.domElement.toDataURL("image/png");
        scene.background = prev.background; hidden.forEach((o) => { o.visible = true; });
        gl.setPixelRatio(prev.ratio); gl.setSize(prev.size.x, prev.size.y, false); camera.aspect = prev.aspect; camera.updateProjectionMatrix();
        return { dataUrl, view: { aspect: `${aw}:${ah}`, width: W, height: H, render: "studio", camera: { position: fromStudio(camera.position, centre), target: controls ? fromStudio(controls.target, centre) : null, fovDeg: camera.fov, up: [0, 1, 0], units: "mm, Y up" } } };
      },
    };
    return () => { apiRef.current = null; };
  }, [apiRef, gl, scene, camera, canvas, controls, centre]);
  return null;
}

export default function Studio({ content, apiRef, shared, fov, fit }) {
  const { root, centre, size, height, footprint } = content;
  // start where the line view was looking, or at the rig's own three-quarter view
  const start = useMemo(() => (shared.current
    ? { position: toStudio(shared.current.position, centre), target: toStudio(shared.current.target, centre) }
    : { position: new THREE.Vector3(size * 1.2, size * 0.7, size * 1.5), target: new THREE.Vector3() }), []);
  const k = Math.max(1, size / SHADOW.half), gy = -height / 2;
  return (
    <Canvas shadows dpr={[1, 2]} gl={{ preserveDrawingBuffer: true, antialias: true }}
      camera={{ position: start.position, fov, near: Math.max(1, size / 500), far: Math.max(5000, size * 30) }}
      onCreated={({ gl }) => { gl.toneMapping = THREE.ACESFilmicToneMapping; gl.toneMappingExposure = EXPOSURE; }}>
      <color attach="background" args={[BACKGROUND]} />
      <Environment resolution={256} frames={1}>
        {RIG.softboxes.map((b, i) => <Lightformer key={i} form="rect" intensity={b.intensity} position={b.position} scale={b.scale} color={b.color} />)}
      </Environment>
      <hemisphereLight args={[RIG.hemisphere.sky, RIG.hemisphere.ground, RIG.hemisphere.intensity]} />
      <ambientLight intensity={RIG.ambient} />
      <directionalLight position={RIG.key.from.map((v) => v * k)} intensity={RIG.key.intensity} color={RIG.key.color} castShadow shadow-mapSize={[SHADOW.map, SHADOW.map]} shadow-bias={SHADOW.bias}
        shadow-camera-left={-SHADOW.half * k} shadow-camera-right={SHADOW.half * k} shadow-camera-top={SHADOW.half * k} shadow-camera-bottom={-SHADOW.half * k}
        shadow-camera-near={SHADOW.near} shadow-camera-far={SHADOW.far * k} />
      <directionalLight position={RIG.fill.from} intensity={RIG.fill.intensity} color={RIG.fill.color} />
      <group position={[-centre.x, -centre.y, -centre.z]}><primitive object={root} /></group>
      {/* the ground lies a hair under the model and the shadow pool a hair over its foot. Both gaps grow with the model, and the
          ground is drawn a few depth steps further off still: from far away the depth buffer cannot tell 1 mm apart, and the
          pool tore against the ground (seen on a 3.7 m room, 2026-12-15) */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, gy - 0.12 * k, 0]} receiveShadow userData={{ notInCapture: true }}>
        <planeGeometry args={[6000 * k, 6000 * k]} />
        <meshStandardMaterial color={BACKGROUND} roughness={0.95} polygonOffset polygonOffsetFactor={2} polygonOffsetUnits={8} />
      </mesh>
      <group userData={{ notInCapture: true }}>
        <ContactShadows position={[0, gy + 0.02 * k, 0]} scale={Math.max(size * 3, footprint * POOL_REACH)} far={height * 1.4} blur={2.2} opacity={0.62} resolution={512} color="#0a0a0a" />
      </group>
      <OrbitControls makeDefault minDistance={size * 0.05} maxDistance={size * 8} />
      <Api apiRef={apiRef} shared={shared} centre={centre} size={size} fit={fit} start={start} />
      <EffectComposer multisampling={0} enableNormalPass>
        <N8AO aoRadius={7} intensity={3} distanceFalloff={1} color="#000000" halfRes />
        <Bloom mipmapBlur intensity={BLOOM.intensity} luminanceThreshold={BLOOM_THRESHOLD} luminanceSmoothing={BLOOM.luminanceSmoothing} radius={BLOOM.radius} />
        <SMAA />
      </EffectComposer>
    </Canvas>
  );
}
