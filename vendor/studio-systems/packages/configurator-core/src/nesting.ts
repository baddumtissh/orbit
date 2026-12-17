/**
 * Sheet nesting — pack rectangular panels onto stock sheets (e.g. 8'x4' ply),
 * honouring grain direction.
 *
 * This is a PURE, engine-agnostic module: it knows nothing about BuildPlans, Fusion
 * or three.js. It takes a list of rectangular parts (footprint + grain) and a sheet
 * size, and returns which sheet each part lands on and where. Both the web preview
 * and the Fusion "Nest Sheets" button consume the same result so the shop floor and
 * the customer see the same layout.
 *
 * Algorithm: MaxRects (Best-Short-Side-Fit) bin packing with a per-part 90° rotation
 * that is DISALLOWED when the part carries a grain direction — rotating a grained
 * panel 90° would cross the grain, which is exactly what the customer asked us never
 * to do. Parts are placed largest-first; a fresh sheet opens when nothing fits.
 *
 * Units are arbitrary but must be consistent (the BuildPlan is in cm, so callers pass
 * cm). All lengths — sheet, parts, kerf, margin — share that unit.
 */

/** Which footprint axis the wood grain runs along. 'none' = no grain (free to rotate 90°). */
export type Grain = 'w' | 'h' | 'none';

export interface NestPart {
  id: string;
  /** Footprint width and height (the two in-plane dimensions of the flat panel). */
  w: number;
  h: number;
  /** Grain axis in the part's own footprint frame. Grained parts may not rotate 90°. */
  grain?: Grain;
  /** Anything the caller wants echoed back on the placement (material, thickness, name…). */
  meta?: Record<string, unknown>;
}

export interface NestOptions {
  /** Usable sheet size. Default 244 x 122 cm (a nominal 8'x4' sheet). */
  sheet?: { w: number; h: number };
  /** Gap left between parts and around them for the cutter (kerf + clearance). Default 1 cm. */
  kerf?: number;
  /** Clear margin kept in from every sheet edge (clamping / spoilboard). Default 1 cm. */
  margin?: number;
  /** The sheet's grain axis. Grained parts are oriented so their grain runs along this. Default 'w'. */
  sheetGrain?: 'w' | 'h';
  /** Allow 90° rotation of grain-free parts to pack tighter. Default true. */
  allowRotate?: boolean;
}

export interface Placement {
  id: string;
  /** Bottom-left corner of the part on the sheet (part footprint, not including kerf). */
  x: number;
  y: number;
  /** Placed footprint (w/h swapped when `rotated`). */
  w: number;
  h: number;
  /** True when the part was turned 90° from its input footprint. */
  rotated: boolean;
  meta?: Record<string, unknown>;
}

export interface NestSheet {
  index: number;
  placements: Placement[];
  /** Fraction of the usable sheet area occupied by parts (0..1). */
  utilization: number;
}

export interface NestResult {
  sheet: { w: number; h: number };
  sheets: NestSheet[];
  /** Parts that do not fit on a single sheet even alone (too large). */
  unplaced: NestPart[];
}

interface FreeRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const DEFAULT_SHEET = { w: 122, h: 244 }; // PORTRAIT: 1220 along X (machine X), grain along the 2440 edge

/**
 * Decide whether a grained part must be turned so its grain runs along the sheet grain.
 * Returns the footprint to place (possibly swapped) and whether that counts as a 90° rotation.
 * A grain-free part is returned unturned here; free rotation is explored later by the packer.
 */
function orientForGrain(
  part: NestPart,
  sheetGrain: 'w' | 'h',
): { w: number; h: number; rotated: boolean } | null {
  const grain = part.grain ?? 'none';
  if (grain === 'none') return { w: part.w, h: part.h, rotated: false };
  // The part's grain currently runs along whichever of its own axes `grain` names.
  // We need that to line up with the sheet grain. If it already does, keep it; otherwise
  // a 90° turn aligns it (and that turn is mandatory, not optional, for grained stock).
  const alignedAsIs = grain === sheetGrain;
  if (alignedAsIs) return { w: part.w, h: part.h, rotated: false };
  return { w: part.h, h: part.w, rotated: true };
}

/** Best-Short-Side-Fit score for a rect in a free node, or null if it does not fit. */
function bssf(free: FreeRect, w: number, h: number): number | null {
  if (w > free.w + 1e-9 || h > free.h + 1e-9) return null;
  const leftoverH = Math.abs(free.w - w);
  const leftoverV = Math.abs(free.h - h);
  return Math.min(leftoverH, leftoverV);
}

/** Split a free node around a just-placed rect (MaxRects guillotine-free split). */
function splitFree(free: FreeRect, used: FreeRect): FreeRect[] {
  // No overlap → the node survives whole.
  if (
    used.x >= free.x + free.w - 1e-9 ||
    used.x + used.w <= free.x + 1e-9 ||
    used.y >= free.y + free.h - 1e-9 ||
    used.y + used.h <= free.y + 1e-9
  ) {
    return [free];
  }
  const out: FreeRect[] = [];
  // Left slab
  if (used.x > free.x + 1e-9) out.push({ x: free.x, y: free.y, w: used.x - free.x, h: free.h });
  // Right slab
  if (used.x + used.w < free.x + free.w - 1e-9)
    out.push({ x: used.x + used.w, y: free.y, w: free.x + free.w - (used.x + used.w), h: free.h });
  // Bottom slab
  if (used.y > free.y + 1e-9) out.push({ x: free.x, y: free.y, w: free.w, h: used.y - free.y });
  // Top slab
  if (used.y + used.h < free.y + free.h - 1e-9)
    out.push({ x: free.x, y: used.y + used.h, w: free.w, h: free.y + free.h - (used.y + used.h) });
  return out;
}

/** Drop any free rect fully contained by another (MaxRects prune). */
function prune(rects: FreeRect[]): FreeRect[] {
  const contained = (a: FreeRect, b: FreeRect) =>
    a.x >= b.x - 1e-9 &&
    a.y >= b.y - 1e-9 &&
    a.x + a.w <= b.x + b.w + 1e-9 &&
    a.y + a.h <= b.y + b.h + 1e-9;
  const keep: FreeRect[] = [];
  for (let i = 0; i < rects.length; i++) {
    let dead = false;
    for (let j = 0; j < rects.length; j++) {
      if (i !== j && contained(rects[i]!, rects[j]!)) {
        // Tie-break so two identical rects don't annihilate each other.
        if (
          rects[i]!.w === rects[j]!.w &&
          rects[i]!.h === rects[j]!.h &&
          rects[i]!.x === rects[j]!.x &&
          rects[i]!.y === rects[j]!.y &&
          j < i
        ) {
          dead = true;
          break;
        }
        if (!(rects[i]!.w === rects[j]!.w && rects[i]!.h === rects[j]!.h)) {
          dead = true;
          break;
        }
      }
    }
    if (!dead) keep.push(rects[i]!);
  }
  return keep;
}

class Bin {
  free: FreeRect[];
  placements: Placement[] = [];
  parts: NestPart[] = []; // originals, placement-ordered — the backfill pass re-places them
  constructor(public w: number, public h: number, margin: number) {
    this.free = [{ x: margin, y: margin, w: w - 2 * margin, h: h - 2 * margin }];
  }

  /**
   * Try to place a part. `orient` gives the grain-forced footprint; when the part is
   * grain-free the packer may also try the 90°-swapped footprint. Kerf is added around
   * the placed rect so neighbours never share an edge.
   */
  tryPlace(part: NestPart, sheetGrain: 'w' | 'h', kerf: number, allowRotate: boolean): boolean {
    const forced = orientForGrain(part, sheetGrain);
    if (!forced) return false;
    const candidates: Array<{ w: number; h: number; rotated: boolean }> = [forced];
    if ((part.grain ?? 'none') === 'none' && allowRotate && part.w !== part.h) {
      candidates.push({ w: part.h, h: part.w, rotated: true });
    }

    let best: { node: number; x: number; y: number; w: number; h: number; rotated: boolean; score: number } | null =
      null;
    for (const c of candidates) {
      const fw = c.w + kerf;
      const fh = c.h + kerf;
      for (let n = 0; n < this.free.length; n++) {
        const score = bssf(this.free[n]!, fw, fh);
        if (score === null) continue;
        if (!best || score < best.score) {
          best = { node: n, x: this.free[n]!.x, y: this.free[n]!.y, w: c.w, h: c.h, rotated: c.rotated, score };
        }
      }
    }
    if (!best) return false;

    // Placed rect footprint (part only); the kerf-inflated rect is what we carve from free space.
    const usedInflated: FreeRect = { x: best.x, y: best.y, w: best.w + kerf, h: best.h + kerf };
    const next: FreeRect[] = [];
    for (const f of this.free) next.push(...splitFree(f, usedInflated));
    this.free = prune(next);
    this.placements.push({
      id: part.id,
      x: best.x,
      y: best.y,
      w: best.w,
      h: best.h,
      rotated: best.rotated,
      meta: part.meta,
    });
    this.parts.push(part);
    return true;
  }
}

/**
 * Pack `parts` onto as many sheets as needed. Parts should already be a single
 * material + thickness group (you cannot nest 12mm ply and 18mm MDF on one sheet);
 * callers group upstream and call `nest` once per group.
 */
export function nest(parts: NestPart[], opts: NestOptions = {}): NestResult {
  const sheet = opts.sheet ?? DEFAULT_SHEET;
  const kerf = opts.kerf ?? 1;
  const margin = opts.margin ?? 1;
  const sheetGrain = opts.sheetGrain ?? 'w';
  const allowRotate = opts.allowRotate ?? true;
  const usableW = sheet.w - 2 * margin;
  const usableH = sheet.h - 2 * margin;

  const unplaced: NestPart[] = [];
  const fits = (p: NestPart): boolean => {
    // Does the part fit on an empty sheet in EITHER of its allowed orientations?
    const forced = orientForGrain(p, sheetGrain);
    if (!forced) return false;
    const orients = [forced];
    if ((p.grain ?? 'none') === 'none') orients.push({ w: forced.h, h: forced.w, rotated: true });
    return orients.some((o) => o.w <= usableW + 1e-9 && o.h <= usableH + 1e-9);
  };

  // Largest area first — the classic MaxRects ordering; big parts define the sheet, offcuts fill in.
  const queue = parts
    .filter((p) => {
      if (fits(p)) return true;
      unplaced.push(p);
      return false;
    })
    .sort((a, b) => b.w * b.h - a.w * a.h);

  const bins: Bin[] = [];
  for (const part of queue) {
    let placed = false;
    for (const bin of bins) {
      if (bin.tryPlace(part, sheetGrain, kerf, allowRotate)) {
        placed = true;
        break;
      }
    }
    if (!placed) {
      const bin = new Bin(sheet.w, sheet.h, margin);
      bin.tryPlace(part, sheetGrain, kerf, allowRotate);
      bins.push(bin);
    }
  }

  // Backfill (mirror of studio_nesting.py): a late small part can strand a whole sheet when
  // earlier placements fragmented the free space. Try — on clones — to relocate every part of
  // the LAST sheet into the earlier sheets; commit and drop the sheet only if ALL of them fit.
  const cloneBin = (b: Bin): Bin => {
    const nb = new Bin(sheet.w, sheet.h, margin);
    nb.free = b.free.map((f) => ({ ...f }));
    nb.placements = b.placements.map((p) => ({ ...p }));
    nb.parts = b.parts.slice();
    return nb;
  };
  while (bins.length > 1) {
    const trial = bins.slice(0, -1).map(cloneBin);
    let ok = true;
    for (const part of bins[bins.length - 1]!.parts) {
      let done = false;
      for (const b of trial) {
        if (b.tryPlace(part, sheetGrain, kerf, allowRotate)) { done = true; break; }
      }
      if (!done) { ok = false; break; }
    }
    if (!ok) break;
    bins.splice(0, bins.length, ...trial);
  }

  const usableArea = usableW * usableH;
  const sheets: NestSheet[] = bins.map((b, i) => ({
    index: i,
    placements: b.placements,
    utilization: usableArea > 0 ? b.placements.reduce((s, p) => s + p.w * p.h, 0) / usableArea : 0,
  }));

  return { sheet, sheets, unplaced };
}
