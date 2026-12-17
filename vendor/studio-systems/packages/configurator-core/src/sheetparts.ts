/**
 * Sheet-part extraction — read a BuildPlan and pull out the parts that are MACHINED
 * FROM SHEET STOCK (panels, braces, shelves, plinths, veneer strips), with their flat
 * footprint, thickness and grain direction.
 *
 * This is the bridge between the BuildPlan contract (which stores geometry, not
 * manufacturing intent) and everything downstream that needs to know "which boards
 * come off a sheet, how big, which way does the grain run": the bill of materials,
 * the costed price, and the web nesting preview. The Fusion "Nest Sheets" button
 * mirrors this same logic in Python.
 *
 * GRAIN. The BuildPlan does not carry a grain vector — the 3D viewer derives it from
 * the part id/role (see packages/viewer/src/buildScene.ts). We replicate that exact
 * rule here so the nest, the BOM and the rendered preview all agree on grain:
 *   • ids starting `side-` or `divider` → grain runs vertically (world Z)
 *   • extrude/loft solids               → grain along the part's local X
 *   • veneer strips                     → grain along their longest edge
 *   • everything else                   → grain runs left-to-right (world X)
 * A part may override all of this by carrying `meta.grainAxis` (0=X,1=Y,2=Z) or
 * `grainAxis` directly, which is treated as the authoritative world grain axis.
 */
import type { BuildPlan, Part, Vec3 } from './buildplan';
import { substrateForFinish } from './materials';

/** Painted / raw MDF is homogeneous — no grain, so it may rotate 90° for a tighter nest. Grain
 *  only constrains veneered boards and plywood (a real-wood face figure). */
const isGrainless = (material: string): boolean => substrateForFinish(material) === 'painted-mdf';

/** Roles that are cut from sheet stock (vs. bought-in hardware / cosmetic screws). */
export const SHEET_KINDS = new Set(['panel', 'brace', 'shelf', 'plinth', 'veneer']);

export type FootprintGrain = 'w' | 'h' | 'none';

export interface SheetPart {
  id: string;
  name: string;
  kind: string;
  /** Finish/material key from the plan (e.g. 'Oak', 'Black', '#FBDD40'). */
  material: string;
  /** Flat footprint in cm (the two non-thickness dimensions of the board). */
  w: number;
  h: number;
  /** Board thickness in cm (the smallest dimension of the solid). */
  thickness: number;
  /** Grain relative to the footprint (which of w/h it runs along), or 'none'. */
  grain: FootprintGrain;
  /** Footprint area in cm². */
  area: number;
}

/** True when a part is machined from sheet stock (has a solid and a sheet-goods role). */
export function isSheetGood(part: Part): boolean {
  if (!part.solid) return false;
  if (part.insert) return false; // an inserted STEP is bought hardware, never sheet stock
  return SHEET_KINDS.has(part.kind);
}

/** The three axis extents of a solid's local bounding box, in cm. */
function solidExtents(part: Part): [number, number, number] | null {
  const s = part.solid;
  if (!s) return null;
  if (s.kind === 'box') return [s.size[0], s.size[1], s.size[2]];
  if (s.kind === 'extrude') {
    const xs = s.profile.map((p) => p[0]);
    const ys = s.profile.map((p) => p[1]);
    return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), s.height];
  }
  if (s.kind === 'loft') {
    const pts = [...s.bottom, ...s.top];
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    return [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), Math.abs(s.z1 - s.z0)];
  }
  return null;
}

/** True if the polygon is convex (all cross-products share a sign). */
function isConvex(poly: Array<[number, number]>): boolean {
  const n = poly.length;
  if (n < 3) return false;
  let sign = 0;
  for (let i = 0; i < n; i++) {
    const [ax, ay] = [poly[(i + 1) % n]![0] - poly[i]![0], poly[(i + 1) % n]![1] - poly[i]![1]];
    const [bx, by] = [poly[(i + 2) % n]![0] - poly[(i + 1) % n]![0], poly[(i + 2) % n]![1] - poly[(i + 1) % n]![1]];
    const cross = ax * by - ay * bx;
    if (Math.abs(cross) < 1e-9) continue;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/**
 * A board extruded along its WIDTH with a slanted end-profile (the full-height top-front brace)
 * has a THICK bounding box, but its real board thickness is the profile's minimum width, not an
 * axis extent. Returns { thickness, length } for such a board, or null. A convex polygon's minimum
 * width is always flush with an edge, so scanning the edges suffices.
 */
function slantedBoardExtrude(part: Part): { thickness: number; length: number } | null {
  const s = part.solid;
  if (!s || s.kind !== 'extrude') return null;
  const prof = s.profile.map((p) => [p[0], p[1]] as [number, number]);
  if (prof.length < 3 || !isConvex(prof)) return null;
  let best: { width: number; length: number } | null = null;
  for (let i = 0; i < prof.length; i++) {
    const [x1, y1] = prof[i]!;
    const [x2, y2] = prof[(i + 1) % prof.length]!;
    let [ex, ey] = [x2 - x1, y2 - y1];
    const L = Math.hypot(ex, ey);
    if (L < 1e-9) continue;
    ex /= L; ey /= L;
    const [nx, ny] = [-ey, ex];
    const pn = prof.map(([px, py]) => px * nx + py * ny);
    const width = Math.max(...pn) - Math.min(...pn);
    if (!best || width < best.width) {
      const pe = prof.map(([px, py]) => px * ex + py * ey);
      best = { width, length: Math.max(...pe) - Math.min(...pe) };
    }
  }
  if (!best || !(best.width > 0) || best.width >= s.height - 1e-6) return null;
  return { thickness: best.width, length: best.length };
}

/**
 * World axis (0=X,1=Y,2=Z) the grain runs along, replicating the viewer's rule. An
 * explicit `grainAxis` / `meta.grainAxis` on the part wins.
 */
export function grainWorldAxis(part: Part): 0 | 1 | 2 {
  const explicit =
    (part as { grainAxis?: number }).grainAxis ??
    ((part.meta as { grainAxis?: number } | undefined)?.grainAxis);
  if (explicit === 0 || explicit === 1 || explicit === 2) return explicit;
  if (part.solid?.kind === 'extrude') return 0;
  if (part.kind === 'veneer' && part.solid?.kind === 'box') {
    const sz = part.solid.size;
    const i = sz.indexOf(Math.max(sz[0], sz[1], sz[2]));
    return (i < 0 ? 0 : i) as 0 | 1 | 2;
  }
  if (/^(side-|divider)/.test(part.id)) return 2;
  return 0;
}

/**
 * Convert a plan part into a flat SheetPart, or null if it is not sheet stock or its
 * geometry is degenerate. The footprint is the two largest local extents; thickness is
 * the smallest. Grain is mapped from the world grain axis onto the footprint.
 *
 * Only handles axis-aligned or lightly-rotated boards precisely; for a rotated solid the
 * local extents still give the correct board size, and grain falls back to the longer
 * footprint edge when the world axis can't be mapped cleanly — a safe, conservative
 * choice (never rotates a grained board the wrong way, just may forbid a 90° turn).
 */
export function toSheetPart(part: Part): SheetPart | null {
  if (!isSheetGood(part)) return null;

  // A board extruded along its width with a slanted end-profile (the full-height top-front brace):
  // its true thickness is the profile's min-width, not the smallest bbox axis. Flatten to the real
  // board (width × length × min-width) so it groups with 18mm stock instead of stranding.
  const slanted = slantedBoardExtrude(part);
  if (slanted && part.solid?.kind === 'extrude') {
    const boardW = part.solid.height;            // the extrude sweep = the board's width
    const w = Math.min(boardW, slanted.length);
    const h = Math.max(boardW, slanted.length);
    return {
      id: part.id, name: part.name, kind: part.kind, material: part.material ?? '',
      w, h, thickness: slanted.thickness,
      grain: isGrainless(part.material ?? '') ? 'none' : (Math.abs(h - boardW) < 1e-6 ? 'h' : 'w'),
      area: w * h,
    };
  }

  const ext = solidExtents(part);
  if (!ext || ext.some((e) => !(e > 0))) return null;

  // Thickness = smallest extent; the other two axes form the footprint.
  const idx = [0, 1, 2].sort((a, b) => ext[a]! - ext[b]!);
  const tAxis = idx[0]!;
  const faceAxes = [idx[1]!, idx[2]!].sort((a, b) => a - b) as [number, number]; // keep axis order stable
  const thickness = ext[tAxis]!;
  const w = ext[faceAxes[0]]!;
  const h = ext[faceAxes[1]]!;

  // Map the world grain axis onto the footprint. If it lands on the thickness axis (a
  // grain running through the board — nonsensical for a flat panel), treat as no grain.
  const rot = part.transform?.rotationDeg;
  const rotated = !!rot && rot.some((r) => Math.abs(r) > 1e-6);
  let grain: FootprintGrain;
  if (rotated) {
    // Cannot map world→local reliably; play safe and lock the grain to the longer edge.
    grain = w >= h ? 'w' : 'h';
  } else {
    const g = grainWorldAxis(part);
    if (g === tAxis) grain = 'none';
    else if (g === faceAxes[0]) grain = 'w';
    else if (g === faceAxes[1]) grain = 'h';
    else grain = 'none';
  }
  if (isGrainless(part.material ?? '')) grain = 'none';   // painted/raw MDF rotates freely

  return {
    id: part.id,
    name: part.name,
    kind: part.kind,
    material: part.material ?? '',
    w,
    h,
    thickness,
    grain,
    area: w * h,
  };
}

/** All sheet-good parts in a plan, flattened. */
export function sheetParts(plan: BuildPlan): SheetPart[] {
  return plan.parts.map(toSheetPart).filter((p): p is SheetPart => p !== null);
}

/** Round-2 helper shared with cm→m conversions. */
export const cm2ToM2 = (cm2: number): number => cm2 / 10_000;

/** Total edge length (cm) of a veneer strip part — its longest footprint edge. */
export function veneerEdgeLengthCm(part: Part): number {
  const sp = toSheetPart(part);
  if (!sp || part.kind !== 'veneer') return 0;
  return Math.max(sp.w, sp.h);
}

export type { Vec3 };
