/**
 * BuildPlan -> three.js — product-agnostic.
 *
 * Turns any BuildPlan into a THREE.Group of meshes. It understands the BuildPlan
 * primitive vocabulary (box / extrude / loft) and material keys; it has no idea what
 * a "rack" is. The Fusion importer is the sibling of this file — same input, native
 * solids instead of meshes.
 *
 * Notes:
 *  - Boxes are min-corner anchored: a box occupies [pos, pos+size].
 *  - Extrude profiles are in absolute X-Y and extrude +Z from pos.z.
 *  - Pilot/mounting holes are omitted from the PREVIEW mesh (they are tiny and CSG is
 *    costly); they still travel in the plan for manufacture. Add later if wanted.
 */
import * as THREE from 'three';
import { Evaluator, Brush, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { BuildPlan, Part, Solid, Vec2 } from '@configurator/core';

export type Sheen = 'matt' | 'satin';

/** Finish/material key -> preview colour (used for flat fills + headless fallback). */
const MATERIAL_COLORS: Record<string, number> = {
  Black: 0x2b2b2b,
  White: 0xececec,
  Walnut: 0x5c4b3c, // grey-chocolate, matches the kitchen_wood veneer tone
  Oak: 0xc8a86a,
  Raw: 0xd9c6a0, // pale unfinished birch ply — ready to stain/oil
};
const DEFAULT_COLOR = 0x9a9a9a;

/**
 * Real photographic PBR wood sets (Poly Haven, CC0): colour + normal + roughness (ARM).
 * Loaded from the app's /textures/wood folder; falls back to the flat MATERIAL_COLORS in
 * headless (tests) where there's no DOM/loader.
 */
/**
 * Full PBR sets per wood finish (user-supplied HR seamless textures, 2K):
 * colour + tangent normal + baked AO + specular-intensity. The DISPL maps are unused —
 * flat panels have no tessellation to displace, and three ignores bumpMap when a
 * normalMap is present.
 */
const WOOD_TEX: Record<string, { map: string; normal: string; ao: string; spec: string }> = {
  Oak: {
    map: '/textures/wood/oak_hr_diff.jpg',
    normal: '/textures/wood/oak_hr_norm.jpg',
    ao: '/textures/wood/oak_hr_ao.jpg',
    spec: '/textures/wood/oak_hr_spec.jpg',
  },
  Walnut: {
    map: '/textures/wood/walnut_hr_diff.jpg',
    normal: '/textures/wood/walnut_hr_norm.jpg',
    ao: '/textures/wood/walnut_hr_ao.jpg',
    spec: '/textures/wood/walnut_hr_spec.jpg',
  },
  // Raw birch ply: reuse the oak grain relief (normal + AO) but render it as a flat, pale,
  // UN-tinted solid colour (no diffuse map) with a matte, un-lacquered surface.
  Raw: {
    map: '/textures/wood/oak_hr_diff.jpg',
    normal: '/textures/wood/oak_hr_norm.jpg',
    ao: '/textures/wood/oak_hr_ao.jpg',
    spec: '/textures/wood/oak_hr_spec.jpg',
  },
};
const _woodCache: Record<string, THREE.Texture | null> = {};
const _normalCache: Record<string, THREE.Texture | null> = {};
const _aoCache: Record<string, THREE.Texture | null> = {};
const _specCache: Record<string, THREE.Texture | null> = {};

/**
 * Mobile GPU diet: phones get 1K colour+normal only (a decoded 3K JPEG is ~37MB of
 * VRAM per map — the full desktop set is ~250MB, which flat-out kills mobile Safari).
 */
const MOBILE = typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(pointer: coarse)').matches;

/**
 * One texture repeat spans this many cm of panel. Wood parts get WORLD-SCALE UVs
 * (see applyWoodUVs), so this single number controls grain size everywhere.
 */
const WOOD_SHEET_CM = 90;

function tuneTex(tex: THREE.Texture, srgb: boolean): THREE.Texture {
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  // The source photos run their grain along V; rotating 90° puts it along U, which
  // applyWoodUVs aligns with each face's long axis.
  tex.center.set(0.5, 0.5);
  tex.rotation = Math.PI / 2;
  tex.anisotropy = MOBILE ? 4 : 16;
  return tex;
}

/**
 * Re-UV a wood solid so that on EVERY face:
 *  - u runs along the face's LONGEST axis -> edges show long grain, never end grain,
 *    and grain runs across the cabinet on the big faces;
 *  - UVs are in world units (cm / WOOD_SHEET_CM) -> uniform grain density on every
 *    face regardless of its size (no more whole-sheet-squashed-into-an-edge).
 * Works for box / loft / extrude geometry: vertices are per-face (not shared across
 * faces) in all three, so per-triangle assignment stays consistent.
 */
// grainAxis: the WORLD axis (0=X L-R, 1=Y front-back, 2=Z up) the grain runs along. On any face
// where that axis lies in-plane the grain follows it; on the thin end-grain faces it falls back
// to the longer in-plane axis. Default X (left-to-right) — the house grain for horizontal boards.
function applyWoodUVs(geo: THREE.BufferGeometry, seed = '', grainAxis = 0): void {
  // Deterministic per-part offset into the sheet so panels don't show CLONED grain —
  // every board in a real cabinet is cut from a different part of the veneer.
  // NB: the two offsets must fully decorrelate even when ids differ by a single char
  // (e.g. "divider-0"/"divider-1"/"divider-2" on a multi-bay unit). A weak hash makes
  // those collapse to near-identical offsets and every divider ends up cloned; FNV-1a
  // plus two independent Murmur3-style finalizers avalanches a one-char change across
  // all bits of both u and v.
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  let hu = Math.imul(h ^ (h >>> 16), 0x7feb352d); hu = Math.imul(hu ^ (hu >>> 15), 0x846ca68b); hu ^= hu >>> 16;
  let hv = Math.imul(h ^ (h >>> 13), 0xff51afd7); hv = Math.imul(hv ^ (hv >>> 16), 0xc4ceb9fe); hv ^= hv >>> 15;
  const ou = (hu >>> 0) / 4294967296;
  const ov = (hv >>> 0) / 4294967296;
  const pos = geo.attributes.position as THREE.BufferAttribute;
  geo.computeBoundingBox();
  const bb = geo.boundingBox!;
  const ext = [bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z];
  const uv = new Float32Array(pos.count * 2);
  const idx = geo.index;
  const triCount = (idx ? idx.count : pos.count) / 3;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), n = new THREE.Vector3();
  for (let t = 0; t < triCount; t++) {
    const i0 = idx ? idx.getX(t * 3) : t * 3;
    const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
    a.fromBufferAttribute(pos, i0); b.fromBufferAttribute(pos, i1); c.fromBufferAttribute(pos, i2);
    n.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
    // Dominant normal axis -> the two in-plane axes; grain (u) follows the longer one.
    const an = [Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)];
    const facing = an.indexOf(Math.max(an[0]!, an[1]!, an[2]!));
    const inPlane = [0, 1, 2].filter((ax) => ax !== facing) as [number, number];
    // Grain follows grainAxis when it lies in this face; otherwise (end grain) use the longer axis.
    let longAx: number, shortAx: number;
    if (inPlane[0] === grainAxis || inPlane[1] === grainAxis) {
      longAx = grainAxis; shortAx = inPlane[0] === grainAxis ? inPlane[1]! : inPlane[0]!;
    } else {
      [longAx, shortAx] = (ext[inPlane[0]!]! >= ext[inPlane[1]!]! ? inPlane : [inPlane[1], inPlane[0]]) as [number, number];
    }
    // Thin edge strips: the physically-true slice of the sheet is only a few texels tall
    // and smears. Sample a wider band across the strip (grain slightly compressed, like
    // real edge banding) so edges show crisp long grain instead of stretched streaks.
    const vScale = ext[shortAx!]! < 6 ? WOOD_SHEET_CM / 6 : WOOD_SHEET_CM;
    for (const vi of [i0, i1, i2]) {
      const p = [pos.getX(vi), pos.getY(vi), pos.getZ(vi)];
      uv[vi * 2] = p[longAx!]! / WOOD_SHEET_CM + ou;
      uv[vi * 2 + 1] = p[shortAx!]! / vScale + ov;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

function loadWoodMap(
  cache: Record<string, THREE.Texture | null>,
  finish: string,
  key: 'map' | 'normal' | 'ao' | 'spec',
  srgb: boolean,
): THREE.Texture | null {
  if (!(finish in WOOD_TEX)) return null;
  if (finish in cache) return cache[finish]!;
  if (typeof document === 'undefined') { cache[finish] = null; return null; }
  const url = MOBILE ? WOOD_TEX[finish]![key].replace('.jpg', '_1k.jpg') : WOOD_TEX[finish]![key];
  cache[finish] = tuneTex(new THREE.TextureLoader().load(url), srgb);
  return cache[finish]!;
}

const woodTexture = (finish: string) => loadWoodMap(_woodCache, finish, 'map', true);
const woodNormal = (finish: string) => loadWoodMap(_normalCache, finish, 'normal', false);
// AO + specular maps are desktop-only (VRAM, see MOBILE above).
const woodAO = (finish: string) => (MOBILE ? null : loadWoodMap(_aoCache, finish, 'ao', false));
const woodSpec = (finish: string) => (MOBILE ? null : loadWoodMap(_specCache, finish, 'spec', false));

function shapeFromProfile(profile: Vec2[]): THREE.Shape {
  const shape = new THREE.Shape();
  profile.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)));
  shape.closePath();
  return shape;
}

/** A real loft between two equal-length profiles: side quads + fan caps (convex). */
function loftGeometry(bottom: Vec2[], top: Vec2[], z0: number, z1: number): THREE.BufferGeometry {
  const n = Math.min(bottom.length, top.length);
  const B: number[][] = bottom.slice(0, n).map(([x, y]) => [x, y, z0]);
  const T: number[][] = top.slice(0, n).map(([x, y]) => [x, y, z1]);
  const pos: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => pos.push(a[0]!, a[1]!, a[2]!, b[0]!, b[1]!, b[2]!, c[0]!, c[1]!, c[2]!);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tri(B[i]!, B[j]!, T[j]!);
    tri(B[i]!, T[j]!, T[i]!);
  }
  for (let i = 1; i < n - 1; i++) {
    tri(B[0]!, B[i + 1]!, B[i]!); // bottom cap
    tri(T[0]!, T[i]!, T[i + 1]!); // top cap
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * A capping panel with rounded outer edges (fillet op): the W×thickness cross-section
 * gets rounded corners on its top and/or bottom outer edges, extruded along the depth.
 * Box solids only — the angled path's lofts skip rounding in the preview (Fusion still
 * fillets them natively).
 */
function roundedPanelGeometry(size: [number, number, number], edges: 'all' | 'top' | 'bottom', radius: number): THREE.BufferGeometry {
  const [w, d, t] = size;
  const rTop = edges !== 'bottom' ? Math.min(radius, t, w / 2) : 0;
  const rBot = edges !== 'top' ? Math.min(radius, t, w / 2) : 0;
  const s = new THREE.Shape();
  s.moveTo(rBot, 0);
  s.lineTo(w - rBot, 0);
  if (rBot) s.absarc(w - rBot, rBot, rBot, -Math.PI / 2, 0, false);
  s.lineTo(w, t - rTop);
  if (rTop) s.absarc(w - rTop, t - rTop, rTop, 0, Math.PI / 2, false);
  s.lineTo(rTop, t);
  if (rTop) s.absarc(rTop, t - rTop, rTop, Math.PI / 2, Math.PI, false);
  s.lineTo(0, rBot);
  if (rBot) s.absarc(rBot, rBot, rBot, Math.PI, Math.PI * 1.5, false);
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 24 });
  // shape plane (x, thickness) -> world XZ; extrusion -> world Y (depth), min-corner kept
  g.rotateX(Math.PI / 2);
  g.translate(0, d, 0);
  return g;
}

/**
 * A side panel with its OUTER vertical front/back edges rounded (fillet edges: 'sides').
 * Cross-section is thickness(X) × depth(Y) with the two corners on the outer X face
 * rounded, extruded up the panel height (Z). `outer` = which X face is the exposed one.
 * Min-corner anchored to match the plain box path.
 */
function roundedVerticalPanelGeometry(size: [number, number, number], outer: 'min' | 'max', radius: number): THREE.BufferGeometry {
  const [w, d, h] = size; // w = thickness, d = depth, h = height
  const r = Math.min(radius, w, d / 2);
  const rl = outer === 'min' ? r : 0; // round the x=0 corners
  const rr = outer === 'max' ? r : 0; // round the x=w corners
  const s = new THREE.Shape();
  s.moveTo(rl, 0);
  s.lineTo(w - rr, 0);
  if (rr) s.absarc(w - rr, rr, rr, -Math.PI / 2, 0, false);
  s.lineTo(w, d - rr);
  if (rr) s.absarc(w - rr, d - rr, rr, 0, Math.PI / 2, false);
  s.lineTo(rl, d);
  if (rl) s.absarc(rl, d - rl, rl, Math.PI / 2, Math.PI, false);
  s.lineTo(0, rl);
  if (rl) s.absarc(rl, rl, rl, Math.PI, Math.PI * 1.5, false);
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false, curveSegments: 24 });
  // shape plane is already world X-Y; extrusion runs +Z (height), min-corner kept.
  return g;
}

/**
 * A cap panel (top/bottom) with its four VERTICAL corners rounded (fillet edges: 'corners') —
 * the outline in plan becomes a rounded rectangle, extruded through the thickness with the flat
 * top/bottom faces left sharp. This is what makes the cabinet's four vertical side edges continuous
 * with the rounded vertical edges of the side panels. Min-corner anchored to match the plain box.
 */
function roundedCornerPanelGeometry(size: [number, number, number], radius: number): THREE.BufferGeometry {
  const [w, d, t] = size; // w = width (X), d = depth (Y), t = thickness (Z)
  const r = Math.min(radius, w / 2, d / 2);
  const s = new THREE.Shape();
  s.moveTo(r, 0);
  s.lineTo(w - r, 0);
  s.absarc(w - r, r, r, -Math.PI / 2, 0, false);
  s.lineTo(w, d - r);
  s.absarc(w - r, d - r, r, 0, Math.PI / 2, false);
  s.lineTo(r, d);
  s.absarc(r, d - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(0, r);
  s.absarc(r, r, r, Math.PI, Math.PI * 1.5, false);
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false, curveSegments: 24 });
  // shape plane is world X-Y; extrusion runs +Z (thickness), min-corner kept.
  return g;
}

/** A fully rounded slab — ALL edges + corners radiused, min-corner anchored. Used for the 'box'
 * fillet so a panel's outer corners round smoothly and stay continuous with its neighbours'. */
function roundedBoxGeometry(size: [number, number, number], radius: number): THREE.BufferGeometry {
  const [w, d, t] = size;
  const r = Math.max(0.02, Math.min(radius, w / 2 - 0.02, d / 2 - 0.02, t / 2 - 0.02));
  const g = new RoundedBoxGeometry(w, d, t, 4, r);
  g.translate(w / 2, d / 2, t / 2); // min-corner anchored to match the plain box path
  return g;
}

/** A rounded box solid spanning min..max (world/local coords), used as a CSG "rounding tool". Inflated
 * by a hair (EPS) on every side so its flat faces never sit coplanar with the panel's own faces —
 * coplanar faces make three-bvh-csg emit z-fighting slivers / torn triangles. The rounded corners
 * still clip the panel correctly (EPS ≪ radius); only the flat faces shift out 0.2mm, which is hidden
 * behind the panel's own faces. */
function roundedEnvelopeBox(min: [number, number, number], max: [number, number, number], radius: number): THREE.BufferGeometry {
  const EPS = 0.02; // 0.2mm
  const w = max[0] - min[0] + 2 * EPS, d = max[1] - min[1] + 2 * EPS, h = max[2] - min[2] + 2 * EPS;
  const r = Math.max(0.02, Math.min(radius, w / 2 - 0.05, d / 2 - 0.05, h / 2 - 0.05));
  const g = new RoundedBoxGeometry(w, d, h, 4, r);
  g.translate((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
  return g;
}

/** Ready a geometry for three-bvh-csg: weld duplicate vertices so it's watertight (raw loft/box
 * output has split verts, which makes the CSG drop triangles → torn holes), then ensure normal + uv. */
function _csgReady(g: THREE.BufferGeometry): THREE.BufferGeometry {
  let out = g;
  if (!out.attributes.uv) out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(out.attributes.position.count * 2), 2));
  try { out = mergeVertices(out, 1e-4); } catch { /* keep un-welded if merge fails */ }
  out.computeVertexNormals();
  return out;
}

/**
 * CSG-intersect an (already-chamfered) panel with a rounding "tool" solid. The tool carries the big
 * radius on the edges that should round; every other edge of `base` keeps its 0.5mm chamfer because
 * the tool is full-size there and clips nothing. Used for ALL fillet modes so rounded panels are
 * still eased on their remaining sharp edges. Falls back to the chamfered base if the CSG fails.
 */
function roundedByTool(base: THREE.BufferGeometry, tool: THREE.BufferGeometry): THREE.BufferGeometry {
  try {
    const a = new Brush(_csgReady(base)); a.updateMatrixWorld();
    const b = new Brush(_csgReady(tool)); b.updateMatrixWorld();
    return (_csg.evaluate(a, b, INTERSECTION) as THREE.Mesh).geometry as THREE.BufferGeometry;
  } catch {
    return base; // rounding not possible — render it chamfered-but-un-rounded rather than crash
  }
}

/**
 * 0.5mm 45° chamfer, applied AS IF ROUTED AFTER ASSEMBLY: every edge segment a router
 * could reach on the finished unit gets eased — the outer silhouette, the inner
 * perimeter of the front/back openings, and any lip an overlap exposes (e.g. the
 * underside of an overhanging top). Where an edge runs into a joint the chamfer STOPS
 * at the mating part, so joints stay crisp — detection is per-segment, not per-edge.
 */
const CHAMFER = 0.05;

type AABB = { min: [number, number, number]; max: [number, number, number] };

/** World-space AABB of a part's solid. Panels are position-only; rotated parts (rails) return null. */
function partAABB(part: Part): AABB | null {
  if (!part.solid || part.transform?.rotationDeg) return null;
  const p = part.transform?.position || [0, 0, 0];
  const s = part.solid;
  let lo: number[], hi: number[];
  if (s.kind === 'box') {
    lo = [0, 0, 0]; hi = [s.size[0], s.size[1], s.size[2]];
  } else if (s.kind === 'extrude') {
    const xs = s.profile.map((q) => q[0]), ys = s.profile.map((q) => q[1]);
    lo = [Math.min(...xs), Math.min(...ys), 0]; hi = [Math.max(...xs), Math.max(...ys), s.height];
  } else if (s.kind === 'loft') {
    const pts = [...s.bottom, ...s.top];
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    lo = [Math.min(...xs), Math.min(...ys), s.z0]; hi = [Math.max(...xs), Math.max(...ys), s.z1];
  } else {
    return null; // cylinder (screw heads) — never a chamfer blocker
  }
  return {
    min: [lo[0]! + p[0], lo[1]! + p[1], lo[2]! + p[2]],
    max: [hi[0]! + p[0], hi[1]! + p[1], hi[2]! + p[2]],
  };
}

/**
 * Box panel with every ROUTER-REACHABLE edge segment chamfered. For each of the 12
 * edges, sample along its length; at each sample, probe the three outside quadrants
 * around the edge (beyond face A, diagonal, beyond face B) against the other parts —
 * if any is occupied, that stretch is a joint and stays sharp. Contiguous exposed
 * stretches become 45° CSG prisms, so a chamfer can STOP at a mating panel (e.g. the
 * opening's top edge runs between the sides), and overlap lips chamfer full-length.
 */
const FACE_NAMES: [string, string][] = [['left', 'right'], ['front', 'back'], ['down', 'up']];

function chamferedPanelGeometry(size: [number, number, number], worldMin: [number, number, number], blockers: AABB[], forced: string[] = []): THREE.BufferGeometry {
  const [sx, sy, sz] = size;
  const box = new THREE.BoxGeometry(sx, sy, sz);
  box.translate(sx / 2, sy / 2, sz / 2); // min-corner anchor
  const c = Math.min(CHAMFER, sx / 3, sy / 3, sz / 3);
  if (c <= 0) return box;
  const d = 0.05; // probe offset (0.5mm) — well under any panel thickness
  const inside = (q: [number, number, number]) => blockers.some((bb) =>
    q[0] > bb.min[0] && q[0] < bb.max[0] &&
    q[1] > bb.min[1] && q[1] < bb.max[1] &&
    q[2] > bb.min[2] && q[2] < bb.max[2]);
  const cutters: THREE.BufferGeometry[] = [];
  const PAIRS: [number, number][] = [[0, 1], [0, 2], [1, 2]];
  for (const [a, b] of PAIRS) {
    const f = (3 - a - b) as 0 | 1 | 2;
    const len = size[f]!;
    if (len < 4 * c) continue; // edge too short to ease
    for (const sa of [0, 1]) {
      for (const sb of [0, 1]) {
        const pa = worldMin[a]! + (sa ? size[a]! : 0), oa = sa ? 1 : -1;
        const pb = worldMin[b]! + (sb ? size[b]! : 0), ob = sb ? 1 : -1;
        // Forced edges (part.meta.chamfer, e.g. 'front-down'): chamfer the full length
        // regardless of the neighbour probes — used where a joint line should still read
        // as an eased edge (drawer reveal edges, the rear infill panel's outline).
        const fa = FACE_NAMES[a]![sa]!, fb = FACE_NAMES[b]![sb]!;
        const isForced = forced.some((e) => { const [p, q] = e.split('-'); return (p === fa && q === fb) || (p === fb && q === fa); });
        // ~2mm segments: fine enough that a stopped chamfer ends at the joint.
        const nSeg = Math.min(256, Math.max(8, Math.ceil(len / 0.2)));
        const step = len / nSeg;
        const runs: Array<[number, number]> = [];
        let runStart = -1;
        if (isForced) runs.push([0, len]);
        else {
        for (let i = 0; i < nSeg; i++) {
          const pf = worldMin[f]! + step * (i + 0.5);
          let exposed = true;
          for (const [da, db] of [[oa * d, -ob * d], [oa * d, ob * d], [-oa * d, ob * d]]) {
            const q: [number, number, number] = [0, 0, 0];
            q[a] = pa + da!; q[b] = pb + db!; q[f] = pf;
            if (inside(q)) { exposed = false; break; }
          }
          if (exposed && runStart < 0) runStart = i;
          if ((!exposed || i === nSeg - 1) && runStart >= 0) {
            const end = exposed ? nSeg : i;
            runs.push([runStart * step, end * step]);
            runStart = -1;
          }
        }
        }
        for (const [r0, r1] of runs) {
          if (r1 - r0 < 0.5) continue; // ignore slivers under 5mm
          // Full-length runs overshoot the ends so corner cuts meet cleanly.
          const g0 = r0 === 0 ? -0.2 : r0, g1 = r1 === len ? len + 0.2 : r1;
          // 45° prism: a c·√2 square rotated 45° covers |u|+|v| <= c around the edge line.
          const g = new THREE.BoxGeometry(c * Math.SQRT2, c * Math.SQRT2, g1 - g0);
          g.rotateZ(Math.PI / 4);
          if (f === 0) g.rotateY(Math.PI / 2);
          else if (f === 1) g.rotateX(Math.PI / 2);
          const ctr = [0, 0, 0];
          ctr[a] = sa ? size[a]! : 0; ctr[b] = sb ? size[b]! : 0; ctr[f] = (g0 + g1) / 2;
          g.translate(ctr[0]!, ctr[1]!, ctr[2]!);
          cutters.push(g);
        }
      }
    }
  }
  if (!cutters.length) return box;
  const brush = new Brush(box);
  brush.updateMatrixWorld();
  const cut = new Brush(cutters.length === 1 ? cutters[0]! : mergeGeometries(cutters, false));
  cut.updateMatrixWorld();
  return (_csg.evaluate(brush, cut, SUBTRACTION) as THREE.Mesh).geometry;
}

/**
 * Chamfer the router-reachable edges of a LOFT solid (the angled top/side panels), matching the
 * box chamfer: a 45° ease on each exposed silhouette edge, stopping where a joint (blocker) is
 * detected. The loft's 12 edges come from its 4 bottom + 4 top corners; for each we probe the
 * three outer quadrants around the edge against the neighbours and cut a diamond prism per
 * exposed run.
 */
function chamferedLoftGeometry(
  bottom: [number, number][], top: [number, number][], z0: number, z1: number, blockers: AABB[],
): THREE.BufferGeometry {
  const base = loftGeometry(bottom, top, z0, z1);
  const c = CHAMFER, d = 0.05;
  if (c <= 0 || bottom.length !== 4 || top.length !== 4) return base;
  const B = bottom.map(([x, y]) => new THREE.Vector3(x, y, z0));
  const T = top.map(([x, y]) => new THREE.Vector3(x, y, z1));
  const centroid = new THREE.Vector3();
  [...B, ...T].forEach((v) => centroid.add(v));
  centroid.multiplyScalar(1 / 8);
  const inside = (p: THREE.Vector3) => blockers.some((bb) =>
    p.x > bb.min[0] && p.x < bb.max[0] && p.y > bb.min[1] && p.y < bb.max[1] && p.z > bb.min[2] && p.z < bb.max[2]);
  // Outward normals of the four side faces (face j spans B[j],B[j+1],T[j+1],T[j]).
  const sideN: THREE.Vector3[] = [];
  for (let j = 0; j < 4; j++) {
    const j1 = (j + 1) % 4;
    const n = new THREE.Vector3().crossVectors(
      new THREE.Vector3().subVectors(B[j1]!, B[j]!),
      new THREE.Vector3().subVectors(T[j]!, B[j]!)).normalize();
    const mid = new THREE.Vector3().addVectors(B[j]!, B[j1]!).multiplyScalar(0.5);
    if (n.dot(new THREE.Vector3().subVectors(mid, centroid)) < 0) n.negate();
    sideN.push(n);
  }
  const DN = new THREE.Vector3(0, 0, -1), UP = new THREE.Vector3(0, 0, 1);
  const edges: Array<{ p: THREE.Vector3; q: THREE.Vector3; n1: THREE.Vector3; n2: THREE.Vector3 }> = [];
  for (let j = 0; j < 4; j++) {
    const j1 = (j + 1) % 4, jm = (j + 3) % 4;
    edges.push({ p: B[j]!, q: B[j1]!, n1: DN, n2: sideN[j]! });        // bottom ring
    edges.push({ p: T[j]!, q: T[j1]!, n1: UP, n2: sideN[j]! });        // top ring
    edges.push({ p: B[j]!, q: T[j]!, n1: sideN[jm]!, n2: sideN[j]! }); // vertical corner
  }
  const cutters: THREE.BufferGeometry[] = [];
  for (const { p, q, n1, n2 } of edges) {
    const w = new THREE.Vector3().subVectors(q, p);
    const len = w.length();
    if (len < 4 * c) continue;
    w.normalize();
    const n1n = n1.clone().negate(), n2n = n2.clone().negate();
    const nSeg = Math.min(256, Math.max(8, Math.ceil(len / 0.2)));
    const step = len / nSeg;
    const runs: Array<[number, number]> = [];
    let runStart = -1;
    for (let i = 0; i < nSeg; i++) {
      const s = new THREE.Vector3().copy(p).addScaledVector(w, step * (i + 0.5));
      let exposed = true;
      for (const [a, b] of [[n1, n2n], [n1, n2], [n1n, n2]] as [THREE.Vector3, THREE.Vector3][]) {
        if (inside(new THREE.Vector3().copy(s).addScaledVector(a, d).addScaledVector(b, d))) { exposed = false; break; }
      }
      if (exposed && runStart < 0) runStart = i;
      if ((!exposed || i === nSeg - 1) && runStart >= 0) {
        runs.push([runStart * step, (exposed ? nSeg : i) * step]);
        runStart = -1;
      }
    }
    if (!runs.length) continue;
    const u = n1.clone().sub(w.clone().multiplyScalar(n1.dot(w))).normalize();
    const vv = new THREE.Vector3().crossVectors(w, u).normalize();
    if (vv.dot(n2) < 0) vv.negate();
    for (const [r0, r1] of runs) {
      if (r1 - r0 < 0.5) continue;
      const g0 = r0 === 0 ? -0.2 : r0, g1 = r1 === len ? len + 0.2 : r1;
      const g = new THREE.BoxGeometry(c * Math.SQRT2, c * Math.SQRT2, g1 - g0); // diamond after 45° spin
      g.rotateZ(Math.PI / 4);
      const m = new THREE.Matrix4().makeBasis(u, vv, w);
      m.setPosition(new THREE.Vector3().copy(p).addScaledVector(w, (g0 + g1) / 2));
      g.applyMatrix4(m);
      cutters.push(g);
    }
  }
  if (!cutters.length) return base;
  try {
    // three-bvh-csg needs matching attribute sets on both brushes: the loft has only
    // position+normal (no uv, non-indexed) while the box cutters carry uv — reconcile both to
    // non-indexed position+normal+uv, or the evaluator throws (and would crash the render).
    if (!base.attributes.uv) base.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(base.attributes.position.count * 2), 2));
    const merged = cutters.length === 1 ? cutters[0]!.toNonIndexed() : mergeGeometries(cutters.map((g) => g.toNonIndexed()), false);
    const brush = new Brush(base); brush.updateMatrixWorld();
    const cut = new Brush(merged); cut.updateMatrixWorld();
    return (_csg.evaluate(brush, cut, SUBTRACTION) as THREE.Mesh).geometry;
  } catch {
    return loftGeometry(bottom, top, z0, z1); // never let a chamfer failure break the panel
  }
}

function geometryForSolid(solid: Solid): THREE.BufferGeometry {
  switch (solid.kind) {
    case 'box': {
      const [x, y, z] = solid.size;
      const g = new THREE.BoxGeometry(x, y, z);
      g.translate(x / 2, y / 2, z / 2); // min-corner anchor
      return g;
    }
    case 'extrude': {
      const b = solid.bevel || 0; // rounds the profile perimeter at BOTH ends (rail end corners)
      const g = new THREE.ExtrudeGeometry(shapeFromProfile(solid.profile), {
        depth: b > 0 ? solid.height - 2 * b : solid.height, // keep overall height when bevelled
        bevelEnabled: b > 0,
        bevelThickness: b, bevelSize: b, bevelOffset: 0, bevelSegments: 1,
      });
      if (b > 0) { g.computeBoundingBox(); g.translate(0, 0, -g.boundingBox!.min.z); } // keep z start at 0 (holes align)
      return g;
    }
    case 'loft':
      return loftGeometry(solid.bottom, solid.top, solid.z0, solid.z1);
    case 'cylinder': {
      const g = new THREE.CylinderGeometry(solid.radius, solid.radius, solid.height, 24);
      g.translate(0, solid.height / 2, 0); // base centre at origin, extends +Y
      const axis = solid.axis ? new THREE.Vector3(solid.axis[0], solid.axis[1], solid.axis[2]).normalize() : new THREE.Vector3(0, 0, 1);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis));
      return g;
    }
    case 'lathe': {
      // LatheGeometry revolves about +Y with points as (radius, height); our profile is
      // [radius, distanceAlongAxis], so it maps straight across before the axis rotation.
      const pts = solid.profile.map((p) => new THREE.Vector2(Math.max(p[0], 0), p[1]));
      const g = new THREE.LatheGeometry(pts, solid.segments ?? 64);
      const axis = solid.axis ? new THREE.Vector3(solid.axis[0], solid.axis[1], solid.axis[2]).normalize() : new THREE.Vector3(0, 0, 1);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis));
      // Crease the normals rather than averaging them everywhere. A revolved profile
      // mixes genuinely smooth runs (a cone flank, a dome) with genuinely sharp ones
      // (the 90-degree corner where a mounting face meets an outer diameter).
      // computeVertexNormals() averages across both, which shades a sharp rim as if it
      // were filleted — the geometry is correct, it just does not look it.
      return toCreasedNormals(g, Math.PI / 4); // 45 degrees
    }
  }
}

type Handle = { shape: 'circle' | 'slot'; cx: number; cz: number; d?: number; w?: number; h?: number; r?: number };

/**
 * CSG-subtract a finger-hole handle from a box panel's LOCAL geometry (the box occupies
 * [0,size] on each axis; the hole is drilled through the Y thickness). A round hole is one
 * cylinder; a slot is a stadium built from a centre box + two round ends.
 */
function cutHandle(geo: THREE.BufferGeometry, hnd: Handle, size: [number, number, number]): THREE.BufferGeometry {
  const ty = size[1], through = ty + 0.4;
  const cyl = (dia: number, cx: number, cz: number) => {
    const g = new THREE.CylinderGeometry(dia / 2, dia / 2, through, 28); // native axis +Y → drills through the thickness
    g.translate(cx, ty / 2, cz);
    return g;
  };
  const cutters: THREE.BufferGeometry[] = [];
  if (hnd.shape === 'circle') {
    cutters.push(cyl(hnd.d || 3.0, hnd.cx, hnd.cz));
  } else {
    const w = hnd.w || 10.0, h = hnd.h || 3.0, r = hnd.r || 1.5, flat = Math.max(0, w - 2 * r);
    if (flat > 0) { const b = new THREE.BoxGeometry(flat, through, h); b.translate(hnd.cx, ty / 2, hnd.cz); cutters.push(b); }
    cutters.push(cyl(2 * r, hnd.cx - flat / 2, hnd.cz));
    cutters.push(cyl(2 * r, hnd.cx + flat / 2, hnd.cz));
  }
  // Subtract each cutter in turn — the slot's box + end-cylinders OVERLAP, and merging
  // overlapping solids into one cutter confuses the CSG (leaves the overlap uncut).
  let acc = geo;
  for (const c of cutters) {
    const base = new Brush(acc); base.updateMatrixWorld();
    const cut = new Brush(c); cut.updateMatrixWorld();
    acc = (_csg.evaluate(base, cut, SUBTRACTION) as THREE.Mesh).geometry as THREE.BufferGeometry;
  }
  return acc;
}

type Cut = { pos: [number, number, number]; size: [number, number, number]; rot?: number };

/** CSG-subtract a min-corner-anchored box from a panel's LOCAL geometry (used to notch/house
 * dividers so a continuous brace passes through instead of looking subdivided). `rot` rolls the
 * box in-plane about its local Z (depth) axis — the tilted top-front brace's side mortise. */
function cutBox(geo: THREE.BufferGeometry, c: Cut): THREE.BufferGeometry {
  const b = new THREE.BoxGeometry(c.size[0], c.size[1], c.size[2]);
  if (c.rot) b.rotateZ(c.rot);   // BoxGeometry is centred at the origin, so this rolls about its centre
  b.translate(c.pos[0] + c.size[0] / 2, c.pos[1] + c.size[1] / 2, c.pos[2] + c.size[2] / 2);
  const base = new Brush(geo); base.updateMatrixWorld();
  const cut = new Brush(b); cut.updateMatrixWorld();
  return (_csg.evaluate(base, cut, SUBTRACTION) as THREE.Mesh).geometry as THREE.BufferGeometry;
}

/** CSG-subtract blind cylindrical pockets (feet stacking recesses) from a panel's LOCAL geometry.
 * Holes carry WORLD-space centre/axis, so we map them into the part's local frame via the inverse
 * of its transform, then punch a cylinder `depth` deep from the surface inward. */
function cutRecesses(geo: THREE.BufferGeometry, part: Part): THREE.BufferGeometry {
  const recesses = (part.holes || []).filter((h) => h.recess && h.depth);
  if (!recesses.length) return geo;
  const t = part.transform || {};
  const pos = t.position || [0, 0, 0];
  const rot = t.rotationDeg || [0, 0, 0];
  const D = Math.PI / 180;
  const euler = new THREE.Euler(rot[0] * D, rot[1] * D, rot[2] * D, 'XYZ');
  const invM = new THREE.Matrix4().compose(new THREE.Vector3(pos[0], pos[1], pos[2]), new THREE.Quaternion().setFromEuler(euler), new THREE.Vector3(1, 1, 1)).invert();
  const invRot = new THREE.Matrix4().makeRotationFromEuler(euler).invert();
  let acc = geo;
  for (const h of recesses) {
    const depth = h.depth!;
    const c = new THREE.Vector3(h.center[0], h.center[1], h.center[2]).applyMatrix4(invM); // surface point, local
    const a = new THREE.Vector3(h.axis[0], h.axis[1], h.axis[2]).applyMatrix4(invRot).normalize(); // drill dir, local
    const g = new THREE.CylinderGeometry(h.size / 2, h.size / 2, depth + 0.2, 28); // native +Y
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), a);
    const centre = c.add(a.clone().multiplyScalar(depth / 2 - 0.1)); // pokes 0.1 above surface for a clean boolean
    g.applyMatrix4(new THREE.Matrix4().compose(centre, q, new THREE.Vector3(1, 1, 1)));
    const base = new Brush(acc); base.updateMatrixWorld();
    const cut = new Brush(g); cut.updateMatrixWorld();
    acc = (_csg.evaluate(base, cut, SUBTRACTION) as THREE.Mesh).geometry as THREE.BufferGeometry;
  }
  return acc;
}

/** Bent veneer strip (angled front edge): the extrude profile's first `outerCount` points are
 * the OUTER polyline. Ease the two long edges where the outer face meets the sweep caps (the
 * cabinet's front corner edges) with 45° prisms laid along each polyline segment. */
function chamferedBentStripGeometry(profile: [number, number][], height: number, outerCount: number): THREE.BufferGeometry {
  const base = geometryForSolid({ kind: 'extrude', profile, height } as never);
  const c = Math.min(CHAMFER, height / 3);
  if (c <= 0) return base;
  const cutters: THREE.BufferGeometry[] = [];
  for (let i = 0; i < outerCount - 1; i++) {
    const [x0, y0] = profile[i]!, [x1, y1] = profile[i + 1]!;
    const dx = x1 - x0, dy = y1 - y0;
    const L = Math.hypot(dx, dy);
    if (L < 4 * c) continue;
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(dx / L, dy / L, 0));
    for (const ze of [0, height]) {
      const g = new THREE.BoxGeometry(c * Math.SQRT2, c * Math.SQRT2, L + 0.2);
      g.rotateZ(Math.PI / 4);
      g.applyQuaternion(q);
      g.translate((x0 + x1) / 2, (y0 + y1) / 2, ze);
      cutters.push(g);
    }
  }
  if (!cutters.length) return base;
  const brush = new Brush(base);
  brush.updateMatrixWorld();
  const cut = new Brush(cutters.length === 1 ? cutters[0]! : mergeGeometries(cutters, false));
  cut.updateMatrixWorld();
  return (_csg.evaluate(brush, cut, SUBTRACTION) as THREE.Mesh).geometry as THREE.BufferGeometry;
}

function meshForPart(part: Part, sheen: Sheen = 'satin', blockers: AABB[] = []): THREE.Mesh | null {
  if (!part.solid) return null; // pure inserts handled elsewhere
  const isRail = part.kind === 'rail';
  const isMetal = part.kind === 'runner'; // Blum drawer runners: steel
  const fillet = part.ops?.find((o) => o.op === 'fillet') as { op: 'fillet'; edges: 'all' | 'top' | 'bottom' | 'sides' | 'corners' | 'box' | 'loft' | 'carcass'; radius: number; env?: [[number, number, number], [number, number, number]] } | undefined;
  let geometry: THREE.BufferGeometry;
  if (fillet && (part.solid.kind === 'box' || (part.solid.kind === 'loft' && fillet.edges === 'carcass' && fillet.env))) {
    // Rounded panels: build the normally-CHAMFERED panel first (0.5mm eased on every reachable edge),
    // then CSG-intersect with a rounding "tool" solid. The tool carries the big radius on the edges
    // that round; everywhere else it's full-size so the 0.5mm chamfer survives.
    const worldMin = (part.transform?.position || [0, 0, 0]) as [number, number, number];
    // Boxes chamfer first then round; lofts (angled) use the PLAIN loft as the CSG base — chaining
    // the chamfered loft's CSG output into a second CSG was producing torn/non-manifold triangles.
    const base = part.solid.kind === 'loft'
      ? loftGeometry(part.solid.bottom, part.solid.top, part.solid.z0, part.solid.z1)
      : chamferedPanelGeometry(part.solid.size, worldMin, blockers, (part.meta?.chamfer as string[]) || []);
    let tool: THREE.BufferGeometry | null = null;
    if (fillet.edges === 'carcass' && fillet.env) {
      // Rounding tool = the whole fused carcass's outer envelope, shifted into this panel's local frame.
      const lo: [number, number, number] = [fillet.env[0][0] - worldMin[0], fillet.env[0][1] - worldMin[1], fillet.env[0][2] - worldMin[2]];
      const hi: [number, number, number] = [fillet.env[1][0] - worldMin[0], fillet.env[1][1] - worldMin[1], fillet.env[1][2] - worldMin[2]];
      tool = roundedEnvelopeBox(lo, hi, fillet.radius);
    } else if (part.solid.kind === 'box') {
      const size = part.solid.size;
      tool = fillet.edges === 'box' ? roundedBoxGeometry(size, fillet.radius)
        : fillet.edges === 'corners' ? roundedCornerPanelGeometry(size, fillet.radius)
          : fillet.edges === 'sides' ? roundedVerticalPanelGeometry(size, part.id.includes('left') ? 'min' : 'max', fillet.radius)
            : roundedPanelGeometry(size, fillet.edges as 'all' | 'top' | 'bottom', fillet.radius);
    }
    geometry = tool ? roundedByTool(base, tool) : base;
  } else if (part.kind === 'veneer' && part.solid.kind === 'extrude' && (part.meta as { outerCount?: number } | undefined)?.outerCount) {
    // Bent veneer strip on an angled front edge: one piece covering the vertical + angled
    // sections. Chamfer its OUTER long edges (the cabinet's front corners) — the bend line
    // itself stays crisp, as a real bent strip would.
    geometry = chamferedBentStripGeometry(
      (part.solid as { profile: [number, number][] }).profile,
      (part.solid as { height: number }).height,
      (part.meta as { outerCount: number }).outerCount);
  } else if (part.kind === 'veneer' && part.solid.kind === 'box') {
    // Veneer strips are thin edge banding — a 0.5mm chamfer on them is invisible and the CSG is a
    // big share of the rebuild cost on veneered builds, so render them as plain boxes (perf).
    geometry = geometryForSolid(part.solid);
  } else if (!isRail && part.solid.kind === 'box') {
    // Chamfer every router-reachable edge segment (see chamferedPanelGeometry).
    geometry = chamferedPanelGeometry(part.solid.size, (part.transform?.position || [0, 0, 0]) as [number, number, number], blockers, (part.meta?.chamfer as string[]) || []);
  } else if (!isRail && !isMetal && part.solid.kind === 'loft') {
    // Angled top/side panels are lofts — ease their exposed edges too (see chamferedLoftGeometry).
    geometry = chamferedLoftGeometry(part.solid.bottom, part.solid.top, part.solid.z0, part.solid.z1, blockers);
  } else {
    geometry = geometryForSolid(part.solid);
  }
  const handle = (part.meta as { handle?: Handle } | undefined)?.handle;
  if (handle && part.solid.kind === 'box') geometry = cutHandle(geometry, handle, part.solid.size);
  const cuts = (part.meta as { cuts?: Cut[] } | undefined)?.cuts;
  // Cuts (domino mortises, rebates, housings) are LOCAL boxes. Boxes, extrudes (angled sides)
  // and lofts (angled top) all carry their geometry in the same local frame the cut is given
  // in — the part transform (incl. the sides' -90° Y rotation) is applied to the mesh afterwards
  // — so an axis-aligned local subtraction lands correctly on all three. Cylinders never carry cuts.
  if (cuts && (part.solid.kind === 'box' || part.solid.kind === 'extrude' || part.solid.kind === 'loft'))
    for (const c of cuts) geometry = cutBox(geometry, c);
  // Blind pockets (feet stacking recesses): real CSG cuts so they read as recesses, not decals.
  if ((part.holes || []).some((h) => h.recess)) geometry = cutRecesses(geometry, part);
  const finish = part.material || '';
  const isRaw = finish === 'Raw';
  const grainTex = isRail || isMetal ? null : woodTexture(finish);
  const tex = isRaw ? null : grainTex;   // Raw: a flat pale birch colour, no diffuse map
  const isWood = !!grainTex;             // ...but Raw keeps the grain relief (normal + AO)
  // Long-grain, world-scale UVs on every wood face (lofts have no UVs at all otherwise).
  // Grain direction by role: cabinet sides & dividers run vertically (top-to-bottom); every other
  // wooden board (top, bottom, shelves, drawer cover/front, braces) runs left-to-right.
  // VENEER STRIPS always grain along their own longest dimension — edge veneer comes off a
  // long-grain roll, so the grain runs down the strip whichever way the strip is oriented.
  if (isWood) {
    let grainAxis = /^(side-|divider)/.test(part.id) ? 2 : 0;
    // Angled sides are EXTRUDES rotated -90° about Y: local X is world Z, so "vertical grain"
    // means local axis 0 there. Bent front veneer strips (also rotated extrudes) grain along
    // their own length — local X too. Both would otherwise show grain across the face.
    if (part.solid?.kind === 'extrude') grainAxis = 0;
    if (part.kind === 'veneer' && part.solid?.kind === 'box') {
      const sz = part.solid.size;
      grainAxis = sz.indexOf(Math.max(sz[0], sz[1], sz[2]));
    }
    applyWoodUVs(geometry, part.id, grainAxis);
  }
  const satin = sheen !== 'matt' && !isRaw; // Raw is un-lacquered — always matte, whatever the sheen
  const ns = isRaw ? 1.5 : satin ? 1.2 : 1.4; // push the grain a touch harder on bare wood
  // Rails (e.g. angled rails that skip the CSG path): reflective steel. Cabinet: physically
  // based with a grain normal map. Satin = a clear varnish coat that catches the softbox
  // reflections; Matt/Raw = flat, no coat, higher roughness.
  const material = isRail || isMetal
    ? railMaterial()
    : new THREE.MeshPhysicalMaterial({
        // A '#rrggbb' material is a custom (Pantone) paint colour — use it directly.
        color: tex ? 0xffffff : (finish.charAt(0) === '#' ? finish : (MATERIAL_COLORS[finish] ?? DEFAULT_COLOR)),
        map: tex || null,
        normalMap: isWood ? woodNormal(finish) : null,
        // Grain relief driven hard so the highlight streaks along the grain (matches the
        // vendor's preview spheres); AO at full depth keeps the pores dark.
        normalScale: isWood ? new THREE.Vector2(ns, ns) : new THREE.Vector2(1, 1),
        aoMap: isWood ? woodAO(finish) : null,
        aoMapIntensity: 1.0,
        specularIntensityMap: isWood && !isRaw ? woodSpec(finish) : null,
        roughness: isRaw ? 0.9 : satin ? (isWood ? 0.38 : 0.42) : (isWood ? 0.8 : 0.82),
        metalness: 0,
        clearcoat: satin ? 1.0 : 0.0,
        clearcoatRoughness: satin ? 0.12 : 0.6,
        envMapIntensity: satin ? 1.25 : (isRaw ? 0.4 : 0.55),
        side: THREE.DoubleSide,
      });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = part.name;
  mesh.userData.partId = part.id;      // admin element inspector: identify the part under the cursor
  mesh.userData.partKind = part.kind;
  // Cabinet panels cast/receive real shadows (rails opt out — CSG geometry + tiny holes
  // produce noisy shadow maps for no visual gain).
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const t = part.transform;
  if (t?.position) mesh.position.set(t.position[0], t.position[1], t.position[2]);
  if (t?.rotationDeg) {
    const [rx, ry, rz] = t.rotationDeg;
    mesh.rotation.set((rx * Math.PI) / 180, (ry * Math.PI) / 180, (rz * Math.PI) / 180);
  }
  return mesh;
}

/** A dark marker flush at a hole (visual proxy — not a real cut). */
function holeMarker(hole: { kind: string; center: [number, number, number]; axis: [number, number, number]; size: number }): THREE.Mesh {
  const s = hole.size;
  const geo = hole.kind === 'square'
    ? new THREE.BoxGeometry(s, s, 0.3)
    : new THREE.CylinderGeometry(s / 2, s / 2, 0.3, 14);
  const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 1 }));
  m.name = '__hole';
  const axis = new THREE.Vector3(hole.axis[0], hole.axis[1], hole.axis[2]).normalize();
  // Sit the marker just proud of the surface (along the drilling axis) so it never
  // z-fights with the rail face and always reads as a dark square/round hole.
  m.position.set(
    hole.center[0] + axis.x * 0.06,
    hole.center[1] + axis.y * 0.06,
    hole.center[2] + axis.z * 0.06,
  );
  // cylinder's native axis is +Y; the box's thin axis is +Z.
  const from = new THREE.Vector3(0, hole.kind === 'square' ? 0 : 1, hole.kind === 'square' ? 1 : 0);
  m.quaternion.setFromUnitVectors(from, axis);
  return m;
}

/** Matt-black powder-coated rails (the real product's finish). */
function railMaterial(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color: 0x1b1b1d, roughness: 0.78, metalness: 0.35, envMapIntensity: 0.6, side: THREE.DoubleSide });
}

const _csg = new Evaluator();

/**
 * A rail with its square mounting holes CSG-subtracted, so they are REAL openings you can
 * see through — not dark squares stuck on the face. Straight rails only (angled rails carry
 * no square holes). Returns null if there's nothing to cut.
 */
const _railGeoCache = new Map<string, THREE.BufferGeometry>();
function perforatedRailMesh(part: Part): THREE.Mesh | null {
  if (!part.solid) return null;
  const drills = (part.holes || []).filter((h) => h.kind === 'square' || h.kind === 'round');
  if (!drills.length) return null;

  // Perforating a rail is the single most expensive op in a rebuild. Cache the result — and cache
  // it in a Z-RELATIVE frame for straight rails (the z-offset removed) so a vertical shift (drawer/
  // shelf/brace height change, which is what moves the rails) REUSES the perforated geometry
  // instead of re-cutting all the holes. The removed offset is re-applied to the fresh mesh.
  const t = part.transform || {};
  const pos = t.position || [0, 0, 0];
  const rot = t.rotationDeg || [0, 0, 0];
  const D = Math.PI / 180;
  const straight = !rot[0] && !rot[1] && !rot[2];
  const zOff = straight ? pos[2] : 0;
  // Round to a micron so floating-point drift in (hole.z − railZ) doesn't defeat the cache.
  const rnd = (n: number) => Math.round(n * 1e4) / 1e4;
  const relHoles = drills.map((h) => ({ kind: h.kind, size: h.size, axis: h.axis, center: [rnd(h.center[0]), rnd(h.center[1]), rnd(h.center[2] - zOff)] as [number, number, number] }));
  const solidKey = JSON.stringify(part.solid, (_k, val) => (typeof val === 'number' ? rnd(val) : val));
  const cacheKey = solidKey + '|' + JSON.stringify(relHoles) + '|' + JSON.stringify([rnd(pos[0]), rnd(pos[1]), rot]);
  let cachedGeo = _railGeoCache.get(cacheKey);
  if (!cachedGeo) {
    const geo = geometryForSolid(part.solid);
    const worldM = new THREE.Matrix4().compose(
      new THREE.Vector3(pos[0], pos[1], straight ? 0 : pos[2]),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0] * D, rot[1] * D, rot[2] * D, 'XYZ')),
      new THREE.Vector3(1, 1, 1),
    );
    geo.applyMatrix4(worldM);
    const railBrush = new Brush(geo, railMaterial());
    railBrush.updateMatrixWorld();
    // One cutter per hole, oriented along the (possibly tilted) drill axis so it punches through.
    const cutters = relHoles.map((h) => {
      const axis = new THREE.Vector3(h.axis[0], h.axis[1], h.axis[2]).normalize();
      let g: THREE.BufferGeometry, from: THREE.Vector3;
      if (h.kind === 'round') {
        g = new THREE.CylinderGeometry(h.size / 2, h.size / 2, 1.0, 12); from = new THREE.Vector3(0, 1, 0);
      } else {
        g = new THREE.BoxGeometry(h.size, h.size, 1.0); from = new THREE.Vector3(0, 0, 1);
      }
      const q = new THREE.Quaternion().setFromUnitVectors(from, axis);
      g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(h.center[0], h.center[1], h.center[2]), q, new THREE.Vector3(1, 1, 1)));
      return g;
    });
    const holeGeo = cutters.length === 1 ? cutters[0] : mergeGeometries(cutters, false);
    const holeBrush = new Brush(holeGeo);
    holeBrush.updateMatrixWorld();
    cachedGeo = (_csg.evaluate(railBrush, holeBrush, SUBTRACTION) as THREE.Mesh).geometry;
    if (_railGeoCache.size > 240) _railGeoCache.clear(); // simple bound
    _railGeoCache.set(cacheKey, cachedGeo);
  }
  const mesh = new THREE.Mesh(cachedGeo, railMaterial());
  mesh.position.z = zOff; // re-apply the removed z-offset (0 for angled — baked into the geometry)
  mesh.name = part.name;
  mesh.castShadow = mesh.receiveShadow = false;
  return mesh;
}

/** Black powder-coated screw hardware. */
// One material per screw colour: named materials render as dark metal; a '#hex' material
// (Minifix cover caps) renders as coloured plastic so oak/walnut caps really read brown.
const _screwMats = new Map<string, THREE.MeshStandardMaterial>();
function screwMaterial(mat?: string): THREE.MeshStandardMaterial {
  const key = mat || '';
  let m = _screwMats.get(key);
  if (!m) {
    m = key.charAt(0) === '#'
      ? new THREE.MeshStandardMaterial({ color: key, roughness: 0.65, metalness: 0.05, side: THREE.DoubleSide })
      : new THREE.MeshStandardMaterial({ color: 0x161618, roughness: 0.5, metalness: 0.45, envMapIntensity: 0.7, side: THREE.DoubleSide });
    _screwMats.set(key, m);
  }
  return m;
}

/** A pan-head screw from a cylinder part: a slightly tapered head with a POZIDRIV drive (a
 * main cross plus four shorter diagonal marks) cut into the top face, in black. The (identical)
 * head geometry is CSG-built ONCE per size and SHARED across every screw — the drive CSG × dozens
 * of rail screws / castor bolts was otherwise a big rebuild cost. Orientation goes on the mesh. */
const _screwGeoCache = new Map<string, THREE.BufferGeometry>();
function screwMesh(part: Part): THREE.Mesh {
  const s = part.solid as { kind: 'cylinder'; radius: number; height: number; axis?: [number, number, number] };
  const r = s.radius, h = s.height;
  const isCap = !!(part.meta as { cap?: boolean } | undefined)?.cap; // cover cap: smooth disc, no drive
  const key = r + '|' + h + (isCap ? '|cap' : '');
  let g = _screwGeoCache.get(key);
  if (!g) {
    g = new THREE.CylinderGeometry(isCap ? r * 0.96 : r * 0.86, r, h, 24); // pan head / near-flat cap, native +Y
    g.translate(0, h / 2, 0);
    if (!isCap) {
      const cut = (rot: number, len: number, wide: number, deep: number) => {
        const slot = new THREE.BoxGeometry(len, deep, wide);
        slot.rotateY(rot); slot.translate(0, h, 0);
        const base = new Brush(g!); base.updateMatrixWorld();
        const cb = new Brush(slot); cb.updateMatrixWorld();
        g = (_csg.evaluate(base, cb, SUBTRACTION) as THREE.Mesh).geometry as THREE.BufferGeometry;
      };
      cut(0, r * 1.55, r * 0.26, h * 1.1); cut(Math.PI / 2, r * 1.55, r * 0.26, h * 1.1); // main cross
      cut(Math.PI / 4, r * 0.9, r * 0.16, h * 0.7); cut(-Math.PI / 4, r * 0.9, r * 0.16, h * 0.7); // Pozidriv
    }
    if (_screwGeoCache.size > 40) _screwGeoCache.clear();
    _screwGeoCache.set(key, g);
  }
  const mesh = new THREE.Mesh(g, screwMaterial(part.material));
  const axis = s.axis ? new THREE.Vector3(s.axis[0], s.axis[1], s.axis[2]).normalize() : new THREE.Vector3(0, 0, 1);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis); // orient on the mesh, not the shared geo
  const p = part.transform?.position || [0, 0, 0];
  mesh.position.set(p[0], p[1], p[2]);
  mesh.name = part.name; mesh.castShadow = false; mesh.receiveShadow = false;
  return mesh;
}

/** Build a THREE.Group for the whole plan. `sheen` picks the cabinet finish coat. */
export function buildScene(plan: BuildPlan, opts: { sheen?: Sheen } = {}): THREE.Group {
  const sheen = opts.sheen || 'satin';
  const group = new THREE.Group();
  group.name = `${plan.productId}@${plan.productVersion}`;
  // Chamfer blockers: what each panel's edges are probed against. Rails don't block —
  // they're fitted after the cabinet is finished.
  // Perf: rails and (numerous, thin) veneer strips are NOT blockers — the O(n²) edge probe over
  // every part is what makes big veneered builds lag, and neither meaningfully stops a chamfer.
  const aabbs = new Map<Part, AABB | null>();
  for (const part of plan.parts) aabbs.set(part, part.kind === 'rail' || part.kind === 'veneer' ? null : partAABB(part));
  for (const part of plan.parts) {
    // Rails: cut real holes; everything else: normal mesh.
    // A rail with a GLB is drawn from the real STEP-derived model in the R3F layer (RailGLB),
    // matching the Fusion insert — skip the procedural proxy here. Rails without a GLB (or any
    // viewer that didn't ship the asset) still get the holed extrude below.
    if (part.kind === 'rail' && !(part.meta as { glb?: string } | undefined)?.glb) {
      const perf = perforatedRailMesh(part);
      if (perf) { group.add(perf); continue; }
    }
    if (part.kind === 'screw' && part.solid?.kind === 'cylinder') { group.add(screwMesh(part)); continue; }
    // Any GLB-backed hardware (drawer runners, feet, thread inserts) renders as real STEP-derived
    // geometry in the R3F layer (Configurator), so skip the proxy here.
    if ((part.meta as { glb?: string } | undefined)?.glb) continue;
    // A drawer front is a loose part — every edge is exposed, so chamfer them all (no
    // blockers). Everything else probes its neighbours so chamfers stop at joints.
    // Loose/edge parts (drawer fronts, veneer strips) chamfer every edge with NO neighbour probe.
    // Otherwise probe only ADJACENT parts (AABBs within a few mm) — a panel's chamfer can only be
    // stopped by something it touches, so this culls the O(n²) probe to a handful of neighbours.
    const blockers: AABB[] = [];
    if (part.kind !== 'drawer' && part.kind !== 'veneer') {
      const pb = aabbs.get(part), P = 0.4;
      for (const [other, bb] of aabbs) {
        if (other === part || !bb) continue;
        if (pb && (bb.max[0] < pb.min[0] - P || bb.min[0] > pb.max[0] + P || bb.max[1] < pb.min[1] - P || bb.min[1] > pb.max[1] + P || bb.max[2] < pb.min[2] - P || bb.min[2] > pb.max[2] + P)) continue;
        blockers.push(bb);
      }
    }
    const mesh = meshForPart(part, sheen, blockers);
    if (mesh) group.add(mesh);
    // Only non-square holes still need a marker (round pilot holes in the wood); the rail
    // square holes are now real cutouts.
    // Drawer fronts: the round holes are handle-bolt fixings, hidden behind the handle — no marker.
    for (const hole of part.holes || []) if (hole.kind !== 'square' && !hole.recess && part.kind !== 'drawer') group.add(holeMarker(hole));
  }
  return group;
}

export { MATERIAL_COLORS };
