// Adjustments to a converted model. The converted GLB is never changed: an adjustment is a short list of operations
// (written by the AI from a typed instruction or from a proposal, see server/ai.js) that is applied on top of it each
// time the model is shown. Kept adjustments live in data/models/<id>/edits.json.
//
// Coordinates are the viewer's: millimetres, x = width, y = up, z = depth (more negative = further back).
// Operations:  hide          { target, own? }                        (own: only the object's own loose faces, not the objects inside it)
//              fit           { target, min, max }                    move / stretch an object so its bounding box becomes min..max
//              paint         { target, color, opacity?, finish?, surface?, emit?, body?, own? }   one flat colour on an object and
//                                                                    everything inside it. surface: light / metal / satin / clear /
//                                                                    matte / gloss (src/surface.js). For a light, emit = which faces shine
//                                                                    (up / down / left / right / front / back - one way; front-left /
//                                                                    front-right / back-left / back-right - level, across a corner:
//                                                                    the round face of a corner profile; out - all its sides; all)
//                                                                    and body = colour of those that do not.
//                                                                    (own: only the object's own faces, not the objects inside it)
//              add_box       { name, min, max, color, opacity?, radius?, outline? }
//              add_cylinder  { name, min, max, axis, color, opacity? }
//              add_frame     { name, min, max, wall, radius?, innerRadius?, color, opacity?, length?, gapAt?, whole? }
//                                                                    a flat rectangular ring - a lip round a cabinet, neon round a
//                                                                    pocket: outer box min..max, walls `wall` wide in plan, outside
//                                                                    corners rounded to radius and inside corners to innerRadius.
//                                                                    A square box with radius = half its side is a circular ring.
//                                                                    length: the ring is a strip cut that long (neon with cut
//                                                                    points); what it falls short of the way round is a gap at
//                                                                    the middle of the back (gapAt: front / left / right for another side).
//                                                                    whole: marked as cut from sheet, it is one part with an opening
//                                                                    through its middle (a panel with a cutout), not four corner pieces
//              add_taper     { name, min, max, top: [x size, z size], color, opacity? }
//                                                                    an upright block whose top face is another size than its
//                                                                    footprint (the bottom of min..max) and centred over it
//              add_turned    { name, base, axis, profile: [[radius, along], ...], color, opacity? }
//                                                                    a turned part - a dart barrel, a spindle: the profile spun
//                                                                    round the line from `base` along `axis`, which may lean
//              add_plate     { name, origin, normal, up?, outline: [[u, v, r?], ...], thickness, color, opacity? }
//                                                                    a flat sheet cut to an outline, at any tilt: its back lies
//                                                                    on `origin`, its front looks along `normal`, v runs along
//                                                                    `up` (default: straight up) and u to the right as seen
//                                                                    from the front; r rounds that corner of the outline
//              add_hardware  { name, part, at: [x, y, z], color, surface? }
//                                                                    a bought-in part drawn from its maker's own CAD file - a drawer
//                                                                    runner, a hinge: `part` names a mesh in public/hardware/ (made
//                                                                    from a STEP file by tools/step-to-hardware.py), stood with the
//                                                                    file's own origin on `at` and the file's axes along the viewer's.
//                                                                    Shown, but not in the build file, which has no way to say its shape
//              (anything painted or added can also carry wood: "Oak" / "Walnut" - drawn as that timber by the studio render)
//              round         { target?, radius, outline? }           round the vertical corners of a part made in the viewer.
//                                                                    No target: every viewer-made block inside the outline box.
//                                                                    outline { min, max } = the footprint whose four corners take the
//                                                                    radius: the part's own (default), or a whole assembly's, so only
//                                                                    the assembly's outside corners round and its joints stay square
//              chamfer       { target, edge, face, lip }             a 45 degree chamfer along the top or bottom edge (edge: "top" /
//                                                                    "bottom") of a block made in the viewer, cut into one of its
//                                                                    upright faces (face: "front" / "back" / "left" / "right"), leaving
//                                                                    `lip` mm of the edge square at the opposite face - a finger pull
//                                                                    along the top of a drawer front. The build file says it
//                                                                    (meta.chamfers, src/buildplan.js); the part is still a plain board
//              stock         { target, board, thickness, finish? }   the part is cut from sheet: `board` ("MDF") `thickness` mm thick.
//                                                                    Changes nothing in the picture. "Export for Fusion" sends a
//                                                                    part so marked as a panel for the add-in's Flatten & Nest,
//                                                                    and where two such parts run into each other, as a rebate
//                                                                    cut in one of them (src/buildplan.js)
//              tongues       { target, into, count, width }          a tongue-and-slot joint: `count` tongues, each `width` mm wide and
//                                                                    evenly spaced, on the edge of board `target` that meets the face
//                                                                    of board `into`, going right through it. Both are parts marked
//                                                                    `stock`. Changes nothing in the picture; "Export for Fusion"
//                                                                    shapes the one board and slots the other (src/buildplan.js)
//              dog_bones     { target, diameter?, radius? }          ease the inside corners of a tongue-and-slot joint on board
//                                                                    `target`, which a round cutter cannot cut square. diameter: a
//                                                                    round hole that size at each corner of the slots cut through it,
//                                                                    its edge passing through the corner. radius: a round bite of
//                                                                    that radius out of the outline at the root of each of its
//                                                                    tongues, on both sides. Changes nothing in the picture
//              set_in        { target, part, width?, depth?, clearance? }   part `part` is let into board `target`: the board is cut away
//                                                                    where the part sits in it (a groove for neon set flush in a
//                                                                    top). Both must already overlap. width (a ring only): how wide
//                                                                    the groove is, centred on the ring, when it is not the ring's
//                                                                    own width. depth: how deep, from the face the part comes in at,
//                                                                    when it is not just as deep as the two overlap. clearance: the
//                                                                    cut stands that far off the part all round. Said again for the
//                                                                    same part, the later one stands. Changes nothing
//                                                                    in the picture; "Export for Fusion" cuts the board (src/buildplan.js)
//              cnc_round     { target }                              the rounded upright corner this board carries is machined on the
//                                                                    CNC, as a round-over along the board's ends, not shaped by hand
//                                                                    after assembly. Changes nothing in the picture; the build file
//                                                                    says so (meta.cncRound) and drops the after-assembly note
//              one_piece     { target, with: [ids], name }           `target` and the parts in `with` are one piece of material that
//                                                                    was drawn as several blocks (the two legs of an aluminium angle).
//                                                                    Changes nothing in the picture. The build view pulls them apart
//                                                                    as one and lists them once; the STEP file makes them one body
//              drill         { target, at: [x, z], diameter, depth?, from?, note? }   a round hole drilled square into the face of board
//                                                                    `target`: at x, z for a board lying flat (x, y, z for one standing
//                                                                    up, or for lettering cut from sheet - into the backs of its
//                                                                    letters), `diameter` mm across, from its top, front or right
//                                                                    face (from: "under" / "back" / "left" = the one opposite),
//                                                                    `depth` mm deep or, with none given, right through. note says what it is
//                                                                    for (a dowel, a screw, a cable). Said again for the same place on
//                                                                    the same board, the later one stands; { target, at, remove: true }
//                                                                    takes the hole at that place away. Changes nothing in the picture;
//                                                                    "Export for Fusion" puts it in the board's holes (src/buildplan.js)
//              not_built     { target }                              the part is shown but is not made with the rest - the thing a
//                                                                    display case is for. Changes nothing in the picture. "Export for
//                                                                    Fusion" leaves it out altogether and says so (src/buildplan.js)
//              graphic       { target, image, width, aspect, face?, offsetRight?, offsetUp?, surface?, relief? }
//                                                                    an image from public/logos/ laid on a face of an object: on the
//                                                                    named side of its bounding box, on the object's own plane
//                                                                    when it is a single flat face, or on the front of a sheet
//                                                                    made here (add_plate). width in mm, height from aspect.
//                                                                    relief (mm): not print but its shapes cut from sheet that thick,
//                                                                    standing proud of the face - for images with vector artwork.
// Object ids are glTF node numbers; parts added by adjustments are numbered from ADDED_ID in the order they were added.
import * as THREE from "three";
import { SVGLoader } from "three/examples/jsm/loaders/SVGLoader.js";
import { mergeGeometries, toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export const ADDED_ID = 100000;
const PRECISE_UP_TO = 50000;     // vertices: below this an object's box is measured from its vertices, above it from its geometry's box
const MAX_OBJECTS = 300;         // objects described to the AI (largest first) when a model has more than this
const MAX_OVERLAPS = 12;
const STOCK_TOL = 0.1;           // mm: how closely a part's thickness must match the board it is said to be cut from
const ARC_TOLERANCE = 0.01;      // mm: a rounded corner is drawn (and exported) as short flats no further than this from the true arc
const ARC_MIN_STEPS = 8;
export const RELIEF_CURVE_STEPS = 24;   // flats per curve in the outline of a cut letter
const GRAPHIC_LIFT = 0.4;        // mm a graphic sits off the face it is on, so the two do not fight for the same pixels
const TURNED_SIDES = 64;         // flats round a turned part
const TURNED_CREASE = Math.PI / 4;   // a step in a turned profile sharper than this is drawn as a hard edge, anything gentler as a curve
/** Timbers the studio render has a real surface for (the render engine's own names), and the flat colour each has elsewhere. */
export const WOODS = { Oak: "#c8a86a", Walnut: "#5c4b3c" };
// parts made here whose bounding box says little about their shape
const SHAPES = { add_taper: "taper", add_turned: "turned", add_plate: "sheet", add_hardware: "hardware" };
const HARDWARE_CREASE = Math.PI / 6;   // faces of a bought-in part meeting more sharply than this show a hard edge; anything gentler is a curve
// side of an object -> [outward normal, the graphic's right, the graphic's up]
const FACES = {
  front: [[0, 0, 1], [1, 0, 0], [0, 1, 0]], back: [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  right: [[1, 0, 0], [0, 0, -1], [0, 1, 0]], left: [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  top: [[0, 1, 0], [1, 0, 0], [0, 0, -1]], bottom: [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
};

/** id -> object for every group / component of a loaded GLB, by walking the file's node tree beside the loaded one.
 *  (The loader's own node bookkeeping cannot be used: copies of one group share a record there, so two different
 *  objects would answer to the same number.) Call before anything is added to or removed from the scene. */
export function buildRegistry(gltf) {
  const json = gltf.parser.json, reg = new Map();
  const walk = (obj, index) => {
    reg.set(index, obj); obj.userData.objectId = index;
    const def = json.nodes[index], prims = def.mesh !== undefined ? json.meshes[def.mesh].primitives.length : 0;
    const kids = obj.children.slice(prims > 1 ? prims : 0);     // the pieces of a several-material mesh come first, then the child objects
    (def.children || []).forEach((c, i) => { if (kids[i]) walk(kids[i], c); });
  };
  json.scenes[json.scene || 0].nodes.forEach((n, i) => walk(gltf.scene.children[i], n));
  return reg;
}

const v = new THREE.Vector3();
function expandByMesh(box, mesh) {
  const g = mesh.geometry, pos = g.attributes.position;
  if (pos.count <= PRECISE_UP_TO) { for (let i = 0; i < pos.count; i++) box.expandByPoint(v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld)); return; }
  if (!g.boundingBox) g.computeBoundingBox();
  box.union(new THREE.Box3().copy(g.boundingBox).applyMatrix4(mesh.matrixWorld));
}
/** Meshes that are an object's own faces (not those of the groups inside it). */
export function ownMeshes(obj) {
  const out = obj.isMesh ? [obj] : [];
  for (const c of obj.children) if (c.isMesh && c.userData.objectId === undefined) out.push(c);
  return out;
}
/** World bounding box of what is visible of an object: everything inside it, or only its own faces. */
export function worldBox(obj, ownOnly = false) {
  const box = new THREE.Box3();
  if (ownOnly) { for (const m of ownMeshes(obj)) if (m.visible) expandByMesh(box, m); return box; }
  const visit = (o) => { if (!o.visible) return; if (o.isMesh) expandByMesh(box, o); o.children.forEach(visit); };
  visit(obj);
  return box;
}
export const shown = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };
const r1 = (n) => Math.round(n * 10) / 10;

/** The model as the AI is told about it: every visible object with its box, plus the pairs of parts that run into each other. */
export function describeModel(model) {
  model.scene.updateMatrixWorld(true); model.extras.updateMatrixWorld(true);
  let rows = [];
  for (const [id, obj] of model.registry) {
    if (!shown(obj)) continue;
    const box = worldBox(obj);
    if (box.isEmpty()) continue;
    let parent = null;
    for (let p = obj.parent; p; p = p.parent) if (p.userData.objectId !== undefined) { parent = p.userData.objectId; break; }
    let triangles = 0; const materials = new Set();
    obj.traverse((o) => { if (!o.isMesh || !shown(o)) return; triangles += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; for (const m of [].concat(o.material)) if (m.name && !/\[back face\]$/.test(m.name)) materials.add(m.name); });
    const own = worldBox(obj, true);
    rows.push({ id, parent, name: parent === null && !obj.userData.added && !obj.userData.graphic ? "Whole model" : obj.name || "Group", ...(obj.userData.graphic ? { graphic: obj.userData.graphic } : {}), ...(obj.userData.relief ? { relief: obj.userData.relief } : {}), ...(obj.userData.definition ? { component: obj.userData.definition } : {}), ...(obj.userData.added ? { added: true } : {}), ...(obj.userData.added && obj.userData.change.op === "add_frame" ? { ring: true } : {}), ...(obj.userData.added && SHAPES[obj.userData.change.op] ? { shape: SHAPES[obj.userData.change.op] } : {}), ...(obj.userData.stock ? { board: `${obj.userData.stock.thickness} mm ${obj.userData.stock.board}` } : {}), ...(obj.userData.notBuilt ? { notBuilt: true } : {}),
      box: [...box.min.toArray(), ...box.max.toArray()].map(r1), ownGeometry: !own.isEmpty(),
      // a container whose own faces are a part in themselves (a loose panel, say): where those faces are
      ...(!own.isEmpty() && !own.equals(box) ? { ownBox: [...own.min.toArray(), ...own.max.toArray()].map(r1) } : {}), triangles: Math.round(triangles), materials: [...materials].slice(0, 4), _own: own, _vol: box.getSize(v).length() });
  }
  const total = rows.length;
  if (rows.length > MAX_OBJECTS) rows = rows.sort((a, b) => b._vol - a._vol).slice(0, MAX_OBJECTS).sort((a, b) => a.id - b.id);
  // parts whose own faces occupy the same space (neither inside the other in the object tree)
  const inside = (a, b) => { for (let p = model.registry.get(a.id).parent; p; p = p.parent) if (p.userData.objectId === b.id) return true; return false; };
  const solid = rows.filter((r) => r.ownGeometry && !r.graphic && !r.ring && (!r.shape || r.shape === "taper")), overlaps = [];        // (a ring's box is mostly opening, a leaning sheet's or dart's mostly air: they say nothing about a clash)
  for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
    const a = solid[i], b = solid[j], x = new THREE.Box3().copy(a._own).intersect(b._own);
    if (x.isEmpty() || inside(a, b) || inside(b, a)) continue;
    const s = x.getSize(new THREE.Vector3());
    if (Math.min(s.x, s.y, s.z) < 2) continue;                      // touching or flat: not a clash
    overlaps.push({ a: a.id, b: b.id, sharedBox: [...x.min.toArray(), ...x.max.toArray()].map(r1), sharedSize: s.toArray().map(r1), _v: s.x * s.y * s.z });
  }
  overlaps.sort((p, q) => q._v - p._v);
  const strip = ({ _own, _vol, _v, ...rest }) => rest;
  return { objects: rows.map(strip), objectsLeftOut: total - rows.length, overlaps: overlaps.slice(0, MAX_OVERLAPS).map(strip) };
}

function paintMaterial(model, c) {
  const { color, opacity, finish, surface, emit, body } = c, wood = WOODS[c.wood] ? c.wood : null;
  const a = typeof opacity === "number" && opacity < 1 ? Math.max(0.05, opacity) : 1, look = color.toLowerCase() + ":" + a, key = [look, finish, surface, emit, body, wood].map((v) => v || "").join("|");
  if (!model.paints.has(key)) model.paints.set(key, new THREE.MeshLambertMaterial({ name: "adjust " + look, userData: { finish: finish || null, surface: surface || null, emit: emit || null, body: body || null, wood }, color, side: THREE.DoubleSide, transparent: a < 1, opacity: a, depthWrite: a === 1, polygonOffset: true, polygonOffsetFactor: a < 1 ? -1 : surface === "light" ? 0 : 1, polygonOffsetUnits: a < 1 ? -1 : surface === "light" ? 0 : 1 }));    // solid faces sit a hair back so outlines draw clean; see-through ones a hair forward, so they never flicker against a face in the same plane (a lit part is not set back: let flush into a face, it shows through it)
  return model.paints.get(key);
}

/** Outline of a rectangle with rounded corners, counter-clockwise in (x, z), arcs as short flats. */
function roundedRect(x0, z0, x1, z1, r) {
  const steps = Math.max(ARC_MIN_STEPS, Math.ceil((Math.PI / 2) / (2 * Math.acos(Math.max(0, 1 - ARC_TOLERANCE / r))))), out = [];
  for (const [cx, cz, from] of [[x1 - r, z1 - r, 0], [x0 + r, z1 - r, 1], [x0 + r, z0 + r, 2], [x1 - r, z0 + r, 3]])
    for (let i = 0; i <= steps; i++) { const a = (from + i / steps) * Math.PI / 2; out.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]); }
  return out;
}
/** Outline of a rectangle, counter-clockwise in (x, z): corners rounded to r, or square when r is 0. */
const cornered = (x0, z0, x1, z1, r) => (r > 0 ? roundedRect(x0, z0, x1, z1, Math.min(r, (x1 - x0) / 2, (z1 - z0) / 2)) : [[x1, z1], [x0, z1], [x0, z0], [x1, z0]])
  .filter((p, i, loop) => { const q = loop[(i + 1) % loop.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });      // a radius of half the side leaves no straight between two arcs: a circle
/** Is a frame a circle - its outside radius as large as its box allows? */
export const frameIsRound = (c) => (c.radius || 0) >= Math.min(c.max[0] - c.min[0], c.max[2] - c.min[2]) / 2 - 1e-6 && Math.abs((c.max[0] - c.min[0]) - (c.max[2] - c.min[2])) < 1e-6;
/** The two outlines of a frame (an add_frame change): its outside and the opening in it. */
export function frameOutlines(c) {
  const [x0, , z0] = c.min, [x1, , z1] = c.max, w = c.wall;
  return { outer: cornered(x0, z0, x1, z1, c.radius || 0), inner: cornered(x0 + w, z0 + w, x1 - w, z1 - w, c.innerRadius || 0) };
}
/** A frame as four corner pieces meeting at the middle of each side, each a single outline in (x, z), counter-clockwise -
 *  the form an extrude with one outline can take. */
export function frameCorners(c) {
  const { outer, inner } = frameOutlines(c), cx = (c.min[0] + c.max[0]) / 2, cz = (c.min[2] + c.max[2]) / 2, gap = frameGap(c), h = gap ? gap.width / 2 : 0;
  // the loop inside one quadrant, from one cut line round to the other, without the quadrant's own inside corner
  const quarter = (loop, x0, z0, x1, z1) => {
    const ix = Math.abs(x0 - cx) < Math.abs(x1 - cx) ? x0 : x1, iz = Math.abs(z0 - cz) < Math.abs(z1 - cz) ? z0 : z1;
    const q = clipToRect(loop, x0, z0, x1, z1), at = q.findIndex((p) => Math.abs(p[0] - ix) < 1e-6 && Math.abs(p[1] - iz) < 1e-6);
    return [...q.slice(at + 1), ...q.slice(0, at)];
  };
  // a strip cut shorter than the way round leaves a gap at the middle of one side: the two pieces that meet there stop short of it
  const side = gap && gap.side, bx = side === "back" || side === "front" ? h : 0, bz = side === "left" || side === "right" ? h : 0;
  const on = (where) => gap && where.split(" ").includes(side);
  return [[cx, cz, c.max[0], c.max[2], "front right"], [c.min[0], cz, cx, c.max[2], "front left"], [c.min[0], c.min[2], cx, cz, "back left"], [cx, c.min[2], c.max[0], cz, "back right"]]
    .map(([x0, z0, x1, z1, where]) => {
      if (on(where)) { if (bx) { if (x0 === cx) x0 += bx; else x1 -= bx; } if (bz) { if (z0 === cz) z0 += bz; else z1 -= bz; } }
      const o = quarter(outer, x0, z0, x1, z1), i = quarter(inner, x0, z0, x1, z1);
      return { where, outline: [...o, ...i.slice().reverse()], outer: o, inner: i };
    });
}
/** The gap left in a ring that is a strip cut to a length (add_frame `length`, e.g. neon with cut points): how wide,
 *  and at the middle of which side (`gapAt`: back - the default - front, left or right). null when it closes. */
export function frameGap(c) {
  if (!(c.length > 0)) return null;
  const w = c.wall, r = ((c.radius || 0) + (c.innerRadius || 0)) / 2, round = 2 * (c.max[0] - c.min[0] - w) + 2 * (c.max[2] - c.min[2] - w) - 8 * r + 2 * Math.PI * r;   // along the middle of the strip
  return round - c.length > 0.01 ? { width: round - c.length, side: ["front", "left", "right"].includes(c.gapAt) ? c.gapAt : "back", round } : null;
}
/** A ring with a gap in it as one outline: out round the outside from one end, back round the inside. */
function gappedOutline(c) {
  const pieces = frameCorners(c), near = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-4;
  let at = pieces.find((p) => !pieces.some((q) => q !== p && near(q.outer[q.outer.length - 1], p.outer[0])));      // the piece that starts at the gap
  const order = [];
  while (at && order.length < 4) { order.push(at); const end = at.outer[at.outer.length - 1]; at = pieces.find((q) => !order.includes(q) && near(q.outer[0], end)); }
  const join = (lines) => lines.flatMap((l, k) => (k ? l.slice(1) : l));
  return [...join(order.map((p) => p.outer)), ...join(order.map((p) => p.inner)).reverse()];
}

/** Convex outline cut down to an axis-aligned rectangle. */
function clipToRect(poly, x0, z0, x1, z1) {
  const cut = (pts, inside, cross) => { const out = []; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length], ia = inside(a), ib = inside(b); if (ia) out.push(a); if (ia !== ib) out.push(cross(a, b)); } return out; };
  const atX = (x) => (a, b) => [x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])], atZ = (z) => (a, b) => [a[0] + (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]), z];
  let p = cut(poly, (q) => q[0] >= x0 - 1e-9, atX(x0)); p = cut(p, (q) => q[0] <= x1 + 1e-9, atX(x1));
  p = cut(p, (q) => q[1] >= z0 - 1e-9, atZ(z0)); p = cut(p, (q) => q[1] <= z1 + 1e-9, atZ(z1));
  return p.filter((q, i) => { const n = p[(i + 1) % p.length]; return Math.hypot(q[0] - n[0], q[1] - n[1]) > 1e-6; });
}
/** Upright prism over a convex outline - or, given a second outline with as many corners for its top, a taper. */
function prism(poly, y0, y1, top = poly) {
  const pos = [], tri = (a, b, c) => pos.push(...a, ...b, ...c), at = (q, y) => [q[0], y, q[1]];
  for (let i = 1; i < poly.length - 1; i++) { tri(at(top[0], y1), at(top[i + 1], y1), at(top[i], y1)); tri(at(poly[0], y0), at(poly[i], y0), at(poly[i + 1], y0)); }
  for (let i = 0; i < poly.length; i++) { const j = (i + 1) % poly.length; tri(at(poly[i], y0), at(top[j], y1), at(poly[j], y0)); tri(at(poly[i], y0), at(top[i], y1), at(top[j], y1)); }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  return g;
}
/** Round the vertical corners of a part made in the viewer. Returns why not, or null when done. */
function roundPart(mesh, radius, outline) {
  mesh.updateMatrixWorld(true);
  const b = new THREE.Box3(); expandByMesh(b, mesh);
  const o = outline ? { x0: outline.min[0], z0: outline.min[2], x1: outline.max[0], z1: outline.max[2] } : { x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z };
  const r = Math.min(radius, (o.x1 - o.x0) / 2, (o.z1 - o.z0) / 2);
  if (!(r > 0)) return "the outline to round has no size";
  const poly = clipToRect(roundedRect(o.x0, o.z0, o.x1, o.z1, r), b.min.x, b.min.z, b.max.x, b.max.z);
  if (poly.length < 3) return "the part lies outside the outline it was to be rounded against";
  if (poly.length === 4 && !mesh.userData.round) return null;       // no corner of the outline falls on this block: it stays as it is
  // (a block rounded before that no longer reaches a corner - shortened to butt against its neighbour - goes back to square)
  const geo = prism(poly, b.min.y, b.max.y);
  mesh.geometry.dispose(); mesh.geometry = geo;
  mesh.children.forEach((e) => { e.geometry.dispose(); e.geometry = new THREE.EdgesGeometry(geo, 30); });
  mesh.position.set(0, 0, 0); mesh.scale.set(1, 1, 1); mesh.matrix.identity(); mesh.matrixAutoUpdate = false; mesh.updateMatrixWorld(true);   // the new shape is in world coordinates
  if (poly.length === 4) delete mesh.userData.round;
  else mesh.userData.round = { radius: r, outline: [o.x0, o.z0, o.x1, o.z1], square: [...b.min.toArray(), ...b.max.toArray()] };   // square: the block before its corners went, in the part's own frame (which is now the world's)
  return null;
}

/** Which way the faces of a block look, in the viewer's frame: [axis, +1 or -1]. */
export const CHAMFER_FACES = { front: [2, 1], back: [2, -1], left: [0, -1], right: [0, 1] }, CHAMFER_EDGES = { top: [1, 1], bottom: [1, -1] };
/** Chamfer the top or bottom edge of a block made here at 45 degrees, into one upright face, leaving `lip` of the edge
 *  square at the opposite face. Returns why not, or null when done. */
function chamferPart(mesh, c) {
  if (!mesh.userData.added || mesh.userData.change.op !== "add_box" || mesh.userData.round) return "only a plain block made in the viewer can be chamfered";
  const F = CHAMFER_FACES[c.face], E = CHAMFER_EDGES[c.edge];
  if (!F || !E || !(c.lip >= 0)) return "a chamfer needs an edge (top / bottom), a face (front / back / left / right) and a lip";
  if (mesh.userData.chamfer) return "the part is chamfered already";
  mesh.updateMatrixWorld(true);
  const b = new THREE.Box3(); expandByMesh(b, mesh);
  const lo = b.min.toArray(), hi = b.max.toArray(), a = F[0], o = a === 2 ? 0 : 2, s = hi[a] - lo[a] - c.lip;                 // a: across the board's thickness, o: along the edge
  if (!(s > 1e-6) || s > hi[1] - lo[1]) return "the lip leaves nothing to chamfer, or the chamfer is deeper than the part is tall";
  const aF = F[1] > 0 ? hi[a] : lo[a], yE = E[1] > 0 ? hi[1] : lo[1];
  // the board's section, across its thickness and up: the rectangle with that one corner cut off
  // (going round, the corner is reached along the edge it shares with the corner before it: the point on that edge comes first)
  const section = [[lo[a], lo[1]], [hi[a], lo[1]], [hi[a], hi[1]], [lo[a], hi[1]]].flatMap(([p, q], i, rect) => {
    if (p !== aF || q !== yE) return [[p, q]];
    const down = [p, q - E[1] * s], across = [p - F[1] * s, q];
    return rect[(i + 3) % 4][1] === q ? [across, down] : [down, across];
  });
  const at = ([p, q], along) => { const v = [0, q, 0]; v[a] = p; v[o] = along; return v; }, tri = [];
  for (let i = 1; i + 1 < section.length; i++) for (const along of [lo[o], hi[o]]) tri.push(at(section[0], along), at(section[i], along), at(section[i + 1], along));      // the two ends
  section.forEach((p, i) => { const q = section[(i + 1) % section.length]; tri.push(at(p, lo[o]), at(q, lo[o]), at(q, hi[o]), at(p, lo[o]), at(q, hi[o]), at(p, hi[o])); });   // its faces
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(tri.flat(), 3)); geo.computeVertexNormals();
  mesh.geometry.dispose(); mesh.geometry = geo;
  mesh.children.forEach((e) => { e.geometry.dispose(); e.geometry = new THREE.EdgesGeometry(geo, 30); });
  mesh.position.set(0, 0, 0); mesh.scale.set(1, 1, 1); mesh.matrix.identity(); mesh.matrixAutoUpdate = false; mesh.updateMatrixWorld(true);   // the new shape is in world coordinates
  mesh.userData.chamfer = { edge: c.edge, face: c.face, size: s, lip: c.lip };
  return null;
}

/** Unit normal of an object's own faces when they all lie in one plane (a single flat face, at any tilt); else null. */
function flatNormal(obj) {
  const pts = [], p = new THREE.Vector3();
  for (const m of ownMeshes(obj)) { const pos = m.geometry.attributes.position; if (pos.count > 600) return null; for (let i = 0; i < pos.count; i++) pts.push(p.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld).clone()); }
  if (pts.length < 3) return null;
  const a = pts[0], far = pts.reduce((best, q) => (q.distanceTo(a) > best.distanceTo(a) ? q : best), a), ab = far.clone().sub(a);
  let n = null, most = 0;
  for (const q of pts) { const c = ab.clone().cross(q.clone().sub(a)), l = c.length(); if (l > most) { most = l; n = c.divideScalar(l); } }
  return n && most > 1e-6 && pts.every((q) => Math.abs(q.clone().sub(a).dot(n)) <= 0.05) ? n : null;
}

/** Vector artwork of the images in public/logos/ that have it (manifest "vector"): what cut letters are made from.
 *  Resolves to a Map, name -> { pieces: [{ colour, shapes }], min, max }, in the file's own units with y running
 *  down. Fetched once; a loaded model carries it (model.artwork), so applying adjustments never has to wait. */
let artworkLoading = null;
export function loadArtwork() {
  if (!artworkLoading) artworkLoading = (async () => {
    const artwork = new Map();
    for (const a of await (await fetch("/logos/manifest.json")).json()) {
      if (!a.vector) continue;
      const svg = new SVGLoader().parse(await (await fetch("/logos/" + a.vector)).text());
      const pieces = svg.paths.map((p) => ({ colour: "#" + p.color.getHexString(), shapes: SVGLoader.createShapes(p) })).filter((p) => p.shapes.length);
      const box = new THREE.Box2();
      for (const p of pieces) for (const s of p.shapes) for (const q of s.getPoints(RELIEF_CURVE_STEPS)) box.expandByPoint(q);
      if (!box.isEmpty()) artwork.set(a.name, { pieces, min: box.min, max: box.max });
    }
    return artwork;
  })().catch((e) => { artworkLoading = null; throw e; });
  return artworkLoading;
}

/** Bought-in parts drawn from their makers' CAD files: the meshes in public/hardware/ (tools/step-to-hardware.py).
 *  Resolves to a Map, name -> geometry in mm about the file's own origin. Fetched once; a loaded model carries it
 *  (model.hardware), so applying adjustments never has to wait. */
let hardwareLoading = null;
export function loadHardware() {
  if (!hardwareLoading) hardwareLoading = (async () => {
    const hardware = new Map();
    for (const h of await (await fetch("/hardware/manifest.json")).json()) {
      const { bodies } = await (await fetch("/hardware/" + h.file)).json();
      const solids = bodies.map((b) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(b.positions, 3)); g.setIndex(b.indices); return g; });
      hardware.set(h.name, toCreasedNormals(mergeGeometries(solids), HARDWARE_CREASE));
      solids.forEach((g) => g.dispose());
    }
    return hardware;
  })().catch((e) => { hardwareLoading = null; throw e; });
  return hardwareLoading;
}

/** Add a bought-in part: its maker's mesh with the file's own origin stood on `at`. Returns why not, or null when done. */
function addHardware(model, c, id) {
  const geo = model.hardware && model.hardware.get(c.part);
  if (!geo) return `there is no hardware called ${c.part} in public/hardware/`;
  if (!Array.isArray(c.at) || c.at.length !== 3 || !c.color) return "it has no place to stand, or no colour";
  addMade(model, c, id, geo.clone().translate(...c.at), c.part);
  return null;
}

/** A graphic's shapes cut from sheet `relief` mm thick, `width` mm wide, centred: back on z = 0, face at z = relief.
 *  One material group per colour of the artwork. */
function reliefGeometry(art, width, relief) {
  const k = width / (art.max.x - art.min.x), cx = (art.min.x + art.max.x) / 2, cy = (art.min.y + art.max.y) / 2;
  // artwork y runs down: turned over about x (y and z both flipped, so no face turns inside out), then the back moved to 0
  const place = new THREE.Matrix4().makeTranslation(0, 0, relief).multiply(new THREE.Matrix4().makeScale(k, -k, -1)).multiply(new THREE.Matrix4().makeTranslation(-cx, -cy, 0));
  return mergeGeometries(art.pieces.map((p) => new THREE.ExtrudeGeometry(p.shapes, { depth: relief, bevelEnabled: false, curveSegments: RELIEF_CURVE_STEPS }).applyMatrix4(place)), true);
}

/** Where a graphic sits: on the asked-for face of its object as that object stands now. Returns the matrix, or why not. */
function graphicMatrix(model, c) {
  const target = model.registry.get(c.target);
  if (!target) return { why: `no object ${c.target} in the model` };
  model.scene.updateMatrixWorld(true); model.extras.updateMatrixWorld(true);
  const box = worldBox(target);
  if (box.isEmpty()) return { why: "the object has nothing visible to put a graphic on" };
  const [fn, fr, fu] = (FACES[c.face] || FACES.front).map((a) => new THREE.Vector3(...a));
  let n = fn, r = fr, u = fu;
  const sheet = target.userData.added && target.userData.change.op === "add_plate" ? plateFace(target) : null;
  const plane = sheet ? null : flatNormal(target), at = sheet ? sheet.at : (plane ? worldBox(target, true) : box).getCenter(new THREE.Vector3());
  if (sheet) ({ r, u, n } = sheet);                                // a sheet made here: on its front, square to its own outline
  else if (plane) {                                                // a flat face: lie in its own plane, upright, facing the side that was asked for
    n = plane.dot(fn) < 0 ? plane.negate() : plane;
    u = new THREE.Vector3(0, 1, 0).addScaledVector(n, -n.y); if (u.lengthSq() < 1e-6) u = fu.clone().addScaledVector(n, -fu.dot(n)); u.normalize();
    r = u.clone().cross(n);
  } else at.addScaledVector(n, Math.abs(box.getSize(new THREE.Vector3()).dot(new THREE.Vector3(Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)))) / 2);
  at.addScaledVector(r, c.offsetRight || 0).addScaledVector(u, c.offsetUp || 0);
  if (c.relief > 0) return { matrix: new THREE.Matrix4().makeBasis(r, u, n).setPosition(at) };      // cut letters stand on the face, at their own size
  at.addScaledVector(n, GRAPHIC_LIFT);                             // print: a unit square stretched to size, a hair off the face
  return { matrix: new THREE.Matrix4().makeBasis(r.clone().multiplyScalar(c.width), u.clone().multiplyScalar(c.width * c.aspect), n).setPosition(at) };
}

/** Lay an image on a face of an object. Returns why not, or null when done. */
function addGraphic(model, c, id) {
  const place = graphicMatrix(model, c);
  if (place.why) return place.why;
  if (c.relief > 0) {
    const art = model.artwork.get(c.image);
    if (!art) return `there is no vector artwork for ${c.image}, so it cannot be cut as letters`;
    const geo = reliefGeometry(art, c.width, c.relief), cut = new THREE.Mesh(geo, art.pieces.map((p) => paintMaterial(model, { color: p.colour })));
    cut.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), model.edges));
    cut.matrix.copy(place.matrix); cut.matrixAutoUpdate = false;
    cut.name = `${c.image}, cut ${c.relief} mm, on #${c.target}`;
    cut.userData = { graphic: c.image, relief: c.relief, objectId: id, change: c };
    model.extras.add(cut); model.registry.set(id, cut);
    return null;
  }
  if (!model.graphics) model.graphics = new Map();
  if (!model.graphics.has(c.image)) {
    const map = new THREE.TextureLoader().load(`/logos/${c.image}.png`); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    model.graphics.set(c.image, new THREE.MeshBasicMaterial({ name: "graphic " + c.image, map, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  }
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), model.graphics.get(c.image));
  mesh.matrix.copy(place.matrix); mesh.matrixAutoUpdate = false;
  mesh.name = `${c.image} on #${c.target}`;
  mesh.userData = { graphic: c.image, objectId: id, change: c };
  model.extras.add(mesh); model.registry.set(id, mesh);
  return null;
}

function addPart(model, c, id) {
  const min = new THREE.Vector3(...c.min), max = new THREE.Vector3(...c.max), size = max.clone().sub(min), centre = min.clone().add(max).multiplyScalar(0.5);
  let geo;
  if (c.op === "add_box") geo = new THREE.BoxGeometry(1, 1, 1);
  else { geo = new THREE.CylinderGeometry(0.5, 0.5, 1, 64); if (c.axis === "x") geo.rotateZ(Math.PI / 2); else if (c.axis === "z") geo.rotateX(Math.PI / 2); }
  const mesh = new THREE.Mesh(geo, paintMaterial(model, c));
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), model.edges));    // drawn with edges, like the rest of the model
  mesh.position.copy(centre); mesh.scale.copy(size);
  mesh.name = c.name || "Added part";
  mesh.userData = { added: true, objectId: id, change: c };
  model.extras.add(mesh); model.registry.set(id, mesh);
  if (c.op === "add_box" && c.radius > 0) { model.extras.updateMatrixWorld(true); roundPart(mesh, c.radius, c.outline); }
}

/** A part made here from a geometry in world coordinates: drawn with edges and numbered, like the rest. */
function addMade(model, c, id, geo, name) {
  const mesh = new THREE.Mesh(geo, paintMaterial(model, c));
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), model.edges));
  mesh.name = c.name || name;
  mesh.userData = { added: true, objectId: id, change: c };
  model.extras.add(mesh); model.registry.set(id, mesh);
}

/** Add a taper: the footprint of its box below, a rectangle of another size centred over it above. */
function addTaper(model, c, id) {
  const [x0, y0, z0] = c.min, [x1, y1, z1] = c.max, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, [tx, tz] = Array.isArray(c.top) ? c.top.map((v) => v / 2) : [];
  if (!(x1 > x0 && y1 > y0 && z1 > z0 && tx > 0 && tz > 0)) return "it has no size, or no top face";
  addMade(model, c, id, prism(cornered(x0, z0, x1, z1, 0), y0, y1, cornered(cx - tx, cz - tz, cx + tx, cz + tz, 0)), "Added taper");
  return null;
}

/** Add a turned part: its profile ([radius, distance along the axis], from the base onwards) spun round its axis. */
function addTurned(model, c, id) {
  const axis = new THREE.Vector3(...(c.axis || [0, 1, 0]));
  if (!Array.isArray(c.profile) || c.profile.length < 2 || !c.profile.every((p) => p[0] >= 0) || !(axis.lengthSq() > 0) || !Array.isArray(c.base)) return "it has no profile, no axis or no base point";
  const geo = toCreasedNormals(new THREE.LatheGeometry(c.profile.map(([r, d]) => new THREE.Vector2(r, d)), TURNED_SIDES), TURNED_CREASE);
  addMade(model, c, id, geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis.normalize())).translate(...c.base), "Added turned part");
  return null;
}

/** A closed outline with some of its corners rounded: points [x, y] or [x, y, radius], arcs as short flats. */
export function filleted(points) {
  const out = [], n = points.length;
  points.forEach((p, i) => {
    const a = points[(i + n - 1) % n], b = points[(i + 1) % n], d1 = [a[0] - p[0], a[1] - p[1]], d2 = [b[0] - p[0], b[1] - p[1]], l1 = Math.hypot(...d1), l2 = Math.hypot(...d2);
    const half = Math.acos(Math.max(-1, Math.min(1, (d1[0] * d2[0] + d1[1] * d2[1]) / (l1 * l2)))) / 2;       // half the angle at the corner
    const t = Math.min((p[2] || 0) / Math.tan(half), l1 / 2, l2 / 2), r = t * Math.tan(half);                  // the arc starts t along each side: never past the middle of one
    if (!(r > 1e-6) || half > Math.PI / 2 - 1e-6) { out.push([p[0], p[1]]); return; }
    const u1 = [d1[0] / l1, d1[1] / l1], u2 = [d2[0] / l2, d2[1] / l2], bis = [u1[0] + u2[0], u1[1] + u2[1]], k = r / Math.sin(half) / Math.hypot(...bis), c = [p[0] + bis[0] * k, p[1] + bis[1] * k];
    const from = Math.atan2(p[1] + u1[1] * t - c[1], p[0] + u1[0] * t - c[0]);
    let sweep = Math.atan2(p[1] + u2[1] * t - c[1], p[0] + u2[0] * t - c[0]) - from;
    if (sweep > Math.PI) sweep -= 2 * Math.PI; else if (sweep < -Math.PI) sweep += 2 * Math.PI;
    const steps = Math.max(2, Math.ceil(Math.abs(sweep) / (2 * Math.acos(Math.max(0, 1 - ARC_TOLERANCE / r)))));
    for (let s = 0; s <= steps; s++) { const at = from + sweep * s / steps; out.push([c[0] + r * Math.cos(at), c[1] + r * Math.sin(at)]); }
  });
  return out.filter((p, i, loop) => { const q = loop[(i + 1) % loop.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
}
/** The frame a sheet (an add_plate change) is drawn in: where its outline's (0, 0) lies, on its back face, and which way
 *  u (right, seen from the front), v (up) and its front run. */
export function plateFrame(c) {
  const n = new THREE.Vector3(...c.normal).normalize(), v = new THREE.Vector3(...(c.up || [0, 1, 0]));
  v.addScaledVector(n, -v.dot(n));                                   // up, as far as it lies in the sheet
  if (v.lengthSq() < 1e-9) v.set(0, 0, -1).addScaledVector(n, n.z);  // a sheet lying flat: its outline's up runs to the back
  v.normalize();
  return { o: new THREE.Vector3(...c.origin), u: v.clone().cross(n), v, n };
}
/** The front of a sheet as it stands now (a later change may have moved it): its middle, and its right, up and outward. */
function plateFace(mesh) {
  const c = mesh.userData.change, f = plateFrame(c), us = c.outline.map((p) => p[0]), vs = c.outline.map((p) => p[1]);
  const at = f.o.addScaledVector(f.u, (Math.min(...us) + Math.max(...us)) / 2).addScaledVector(f.v, (Math.min(...vs) + Math.max(...vs)) / 2).addScaledVector(f.n, c.thickness).applyMatrix4(mesh.matrixWorld);
  const r = f.u.transformDirection(mesh.matrixWorld), u = f.v.transformDirection(mesh.matrixWorld);
  return { at, r, u, n: r.clone().cross(u).normalize() };
}
/** Add a sheet: its outline cut from material `thickness` thick, stood in its frame. */
function addPlate(model, c, id) {
  if (!Array.isArray(c.outline) || c.outline.length < 3 || !(c.thickness > 0) || !Array.isArray(c.origin) || !Array.isArray(c.normal) || !(new THREE.Vector3(...c.normal).lengthSq() > 0)) return "it has no outline, no thickness, or no place to stand";
  const f = plateFrame(c), geo = new THREE.ExtrudeGeometry(new THREE.Shape(filleted(c.outline).map(([x, y]) => new THREE.Vector2(x, y))), { depth: c.thickness, bevelEnabled: false });
  addMade(model, c, id, geo.applyMatrix4(new THREE.Matrix4().makeBasis(f.u, f.v, f.n).setPosition(f.o)), "Added sheet");
  return null;
}
const MAKERS = { graphic: addGraphic, add_frame: addFrame, add_taper: addTaper, add_turned: addTurned, add_plate: addPlate, add_hardware: addHardware };

/** Add a frame: the outside outline with the opening cut out of it, as tall as its box. Returns why not, or null when done. */
function addFrame(model, c, id) {
  if (!(c.wall > 0) || c.max[0] - c.min[0] <= 2 * c.wall || c.max[2] - c.min[2] <= 2 * c.wall || c.max[1] <= c.min[1]) return "its walls leave no opening, or it has no height";
  const { outer, inner } = frameOutlines(c), flat = (loop) => loop.map(([x, z]) => new THREE.Vector2(x, -z));
  const shape = frameGap(c) ? new THREE.Shape(flat(gappedOutline(c))) : new THREE.Shape(flat(outer)); if (!frameGap(c)) shape.holes.push(new THREE.Path(flat(inner)));
  // drawn in (x, -z) and stood up: the extrusion then runs up y, from the bottom of the box
  const geo = new THREE.ExtrudeGeometry(shape, { depth: c.max[1] - c.min[1], bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, c.min[1], 0);
  const mesh = new THREE.Mesh(geo, paintMaterial(model, c));
  mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), model.edges));
  mesh.name = c.name || "Added frame";
  mesh.userData = { added: true, objectId: id, change: c };
  model.extras.add(mesh); model.registry.set(id, mesh);
  return null;
}

/** Put the model back as converted, then apply the adjustment sets in order. Returns the changes that could not be applied. */
export function applyEdits(model, sets) {
  for (const [o, was] of model.touched) { o.visible = was.visible; o.matrix.copy(was.matrix); o.matrixAutoUpdate = was.matrixAutoUpdate; if (was.material) o.material = was.material; }
  model.touched.clear();
  for (const o of [...model.extras.children]) { model.extras.remove(o); o.geometry.dispose(); o.children.forEach((e) => e.geometry.dispose()); model.registry.delete(o.userData.objectId); }
  for (const o of model.registry.values()) { delete o.userData.stock; delete o.userData.notBuilt; delete o.userData.tongues; delete o.userData.dogBones; delete o.userData.setIn; delete o.userData.drills; delete o.userData.pieceOf; delete o.userData.cncRound; }
  model.scene.updateMatrixWorld(true);
  const remember = (o) => { if (!model.touched.has(o)) model.touched.set(o, { visible: o.visible, matrix: o.matrix.clone(), matrixAutoUpdate: o.matrixAutoUpdate, material: o.isMesh ? o.material : null }); };
  const skipped = [];
  let added = 0;
  for (const set of sets) for (const c of set.changes) {
    if (c.op === "add_box" || c.op === "add_cylinder") { addPart(model, c, ADDED_ID + added++); continue; }
    if (MAKERS[c.op]) { const why = MAKERS[c.op](model, c, ADDED_ID + added++); if (why) { added--; skipped.push({ change: c, why }); } continue; }
    if (c.op === "round" && c.target === undefined) {             // an assembly: every viewer-made block inside the outline box, rounded against it
      model.extras.updateMatrixWorld(true);
      const o = new THREE.Box3(new THREE.Vector3(...c.outline.min).subScalar(0.5), new THREE.Vector3(...c.outline.max).addScalar(0.5));
      let done = 0;
      for (const m of model.extras.children) {
        if (!m.visible || m.userData.change.op !== "add_box") continue;
        const b = new THREE.Box3(); expandByMesh(b, m);
        if (!o.containsBox(b)) continue;
        const before = m.geometry; roundPart(m, c.radius, c.outline); if (m.geometry !== before) done++;
      }
      if (!done) skipped.push({ change: c, why: "no block made in the viewer lies inside that outline and reaches one of its corners" });
      continue;
    }
    const obj = model.registry.get(c.target);
    if (!obj) { skipped.push({ change: c, why: `no object ${c.target} in the model` }); continue; }
    if (c.op === "round") {
      const why = !obj.userData.added || obj.userData.change.op !== "add_box" ? "only a block made in the viewer can be rounded" : roundPart(obj, c.radius, c.outline);
      if (why) skipped.push({ change: c, why });
    } else if (c.op === "tongues") {
      if (!model.registry.get(c.into)) skipped.push({ change: c, why: `no object ${c.into} in the model` });
      else if (!(Number.isInteger(c.count) && c.count > 0 && c.width > 0)) skipped.push({ change: c, why: "tongues need a whole number of them and a width" });
      else obj.userData.tongues = [...(obj.userData.tongues || []), { into: c.into, count: c.count, width: c.width }];
    } else if (c.op === "dog_bones") {
      if (!(c.diameter > 0) && !(c.radius > 0)) skipped.push({ change: c, why: "dog bones need a diameter (for slots) or a radius (for tongues)" });
      else obj.userData.dogBones = { ...(obj.userData.dogBones || {}), ...(c.diameter > 0 ? { diameter: c.diameter } : {}), ...(c.radius > 0 ? { radius: c.radius } : {}) };
    } else if (c.op === "chamfer") { const why = chamferPart(obj, c); if (why) skipped.push({ change: c, why });
    } else if (c.op === "cnc_round") { obj.userData.cncRound = true;
    } else if (c.op === "one_piece") {
      const all = [c.target, ...(Array.isArray(c.with) ? c.with : [])], missing = all.find((t) => !model.registry.get(t));
      if (missing !== undefined) skipped.push({ change: c, why: `no object ${missing} in the model` });
      else for (const t of all) model.registry.get(t).userData.pieceOf = { of: c.target, name: c.name || obj.name };
    } else if (c.op === "drill" && c.remove) {                      // a hole taken away again: whatever was drilled at that place
      if (!Array.isArray(c.at)) skipped.push({ change: c, why: "say where the hole was (x, z - or x, y, z)" });
      else obj.userData.drills = (obj.userData.drills || []).filter((h) => h.at.length !== c.at.length || Math.hypot(...h.at.map((v, k) => v - c.at[k])) > 0.01);
    } else if (c.op === "drill") {
      if (!(c.diameter > 0) || !Array.isArray(c.at) || ![2, 3].includes(c.at.length)) skipped.push({ change: c, why: "a hole needs a diameter and a place (x, z - or x, y, z)" });
      else obj.userData.drills = [...(obj.userData.drills || []).filter((h) => h.at.length !== c.at.length || Math.hypot(...h.at.map((v, k) => v - c.at[k])) > 0.01), { at: c.at, diameter: c.diameter, ...(c.depth > 0 ? { depth: c.depth } : {}), ...(["under", "back", "left"].includes(c.from) ? { from: c.from } : {}), ...(c.note ? { note: c.note } : {}) }];
    } else if (c.op === "set_in") {
      if (!model.registry.get(c.part)) skipped.push({ change: c, why: `no object ${c.part} in the model` }); else obj.userData.setIn = [...(obj.userData.setIn || []).filter((x) => x.part !== c.part), { part: c.part, ...(c.width > 0 ? { width: c.width } : {}), ...(c.depth > 0 ? { depth: c.depth } : {}), ...(c.clearance > 0 ? { clearance: c.clearance } : {}) }];   // said again for the same part: the later one stands
    } else if (c.op === "not_built") { obj.userData.notBuilt = true;
    } else if (c.op === "stock") {
      obj.updateMatrixWorld(true);                                  // a part added a moment ago has not been placed yet
      const size = worldBox(obj).getSize(new THREE.Vector3()), thin = Math.min(size.x, size.y, size.z);
      if (!(c.thickness > 0) || !c.board) skipped.push({ change: c, why: "a board needs a name and a thickness" });
      else if (Math.abs(thin - c.thickness) > STOCK_TOL) skipped.push({ change: c, why: `the part is ${r1(thin)} mm thick, not ${c.thickness} mm` });
      else obj.userData.stock = { board: c.board, thickness: c.thickness, ...(c.finish ? { finish: c.finish } : {}) };
    } else if (c.op === "hide") { for (const o of c.own ? ownMeshes(obj) : [obj]) { remember(o); o.visible = false; } }
    else if (c.op === "paint") {
      const mat = paintMaterial(model, c);
      const meshes = c.own ? ownMeshes(obj) : []; if (!c.own) obj.traverse((o) => { if (o.isMesh) meshes.push(o); });
      for (const o of meshes) { remember(o); o.material = mat; }
    } else if (c.op === "fit") {
      const box = worldBox(obj);
      if (box.isEmpty()) { skipped.push({ change: c, why: "the object has nothing visible to fit" }); continue; }
      const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
      const to = new THREE.Box3(new THREE.Vector3(...c.min), new THREE.Vector3(...c.max)), toSize = to.getSize(new THREE.Vector3()), toCentre = to.getCenter(new THREE.Vector3());
      const scale = new THREE.Vector3(size.x > 1e-6 ? toSize.x / size.x : 1, size.y > 1e-6 ? toSize.y / size.y : 1, size.z > 1e-6 ? toSize.z / size.z : 1);
      // the stretch happens in world axes, so it goes in as a matrix in front of the object's own placement
      const world = new THREE.Matrix4().makeTranslation(toCentre.x, toCentre.y, toCentre.z).multiply(new THREE.Matrix4().makeScale(scale.x, scale.y, scale.z))
        .multiply(new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z)).multiply(obj.matrixWorld);
      remember(obj);
      obj.matrix.copy(new THREE.Matrix4().copy(obj.parent.matrixWorld).invert().multiply(world)); obj.matrixAutoUpdate = false;
      obj.updateMatrixWorld(true);
    }
  }
  // a graphic belongs to a part: once every change is in, it goes where its part ended up (a later change may have
  // moved or resized the part), and it goes out of sight with a part that was removed
  for (const m of model.extras.children) {
    if (!m.userData.graphic) continue;
    const place = graphicMatrix(model, m.userData.change);
    if (place.why) m.visible = false;                               // (one removed by a change of its own stays removed)
    else { m.matrix.copy(place.matrix); m.updateMatrixWorld(true); }
  }
  return skipped;
}
