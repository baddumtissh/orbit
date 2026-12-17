/**
 * Material catalog + build parameters — the wholesale cost basis the shop admin edits.
 *
 * The original pricing model (pricing.ts `computePrice`) is a pure rate-markup sheet with
 * no notion of what anything actually costs. This module adds the missing cost basis so a
 * rack can be priced from the materials it consumes:
 *
 *   • sheet stock   — £ per 8'x4' sheet, by substrate + thickness
 *   • hardware      — £ per unit, by insert id / part role (rails, runners, handles, feet…)
 *   • edge veneer   — £ per linear metre
 *   • consumables   — glue, screws, finish, per job / per part
 *   • build params  — labour £/hour + a time-to-build estimate + margin + waste
 *
 * Everything here is data the admin can override; `defaultCatalog` and `defaultBuildParams`
 * are sensible starting points, not hard-coded prices.
 */

export type Substrate = 'birch-ply' | 'veneered-mdf' | 'painted-mdf';

/** Which board substrate a finish is cut from (see rack schema notes). */
export function substrateForFinish(finish: string): Substrate {
  const f = (finish || '').toLowerCase();
  if (f === 'raw' || f === 'unfinished') return 'birch-ply';
  if (/oak|walnut|birch|ash|maple|ply|veneer/.test(f)) return 'veneered-mdf';
  // Black/White/Pantone/#hex and anything else → painted MDF.
  return 'painted-mdf';
}

export interface SheetStock {
  substrate: Substrate;
  /** Nominal board thickness in mm. */
  thicknessMm: number;
  /** Usable sheet size in cm (nominal 8'x4' held portrait = 122 x 244). */
  sheet: { w: number; h: number };
  /** Wholesale cost of one full sheet, in the catalog currency. */
  costPerSheet: number;
  /** The sheet's grain axis for nesting — sheets are held PORTRAIT (1220 along w/X), so grain runs along 'h' (the 2440 edge). */
  sheetGrain?: 'w' | 'h';
}

export interface HardwareRate {
  /**
   * Match key: a plan part's `insert.id` (case/format tolerant), or a `kind:<role>` tag,
   * or an `id:<prefix>` tag matched against the start of the part id. First match wins.
   */
  match: string;
  label: string;
  costPerUnit: number;
}

export interface MaterialCatalog {
  currency: string;
  sheets: SheetStock[];
  hardware: HardwareRate[];
  /** Edge-banding / lipping cost per linear metre. */
  edgeVeneerCostPerM: number;
  /** Fixed consumables per job (glue, sandpaper, packaging). */
  consumablesPerJob: number;
  /** Consumables that scale per sheet-good part (biscuits, dominoes, glue). */
  consumablesPerPart: number;
  /** Paint/lacquer cost per m² of finished surface (painted/veneered finishes). */
  finishCostPerM2: number;
}

export interface BuildParams {
  /** Shop labour cost, per hour. */
  labourRatePerHour: number;
  /** Fixed setup/handling time per job, in hours. */
  setupHours: number;
  /** Machining + assembly time added per sheet-good part, in hours. */
  hoursPerPart: number;
  /** Extra assembly time per drawer, in hours. */
  hoursPerDrawer: number;
  /** Extra time per rack-U (rail fitting, alignment), in hours. */
  hoursPerRackU: number;
  /** Waste/offcut allowance added to sheet material cost, as a fraction (0.15 = +15%). */
  wasteFactor: number;
  /** Gross margin applied to total cost, as a fraction (0.4 = +40% → price = cost×1.4). */
  margin: number;
  /** Round the final price to this nearest amount (e.g. 1 → whole pounds, 0 → no rounding). */
  roundTo: number;
}

/**
 * Illustrative UK wholesale-ish defaults (GBP). These are starting numbers the admin is
 * expected to tune to their actual supplier invoices — not authoritative prices.
 */
export const defaultCatalog: MaterialCatalog = {
  currency: 'GBP',
  sheets: [
    { substrate: 'birch-ply', thicknessMm: 12, sheet: { w: 122, h: 244 }, costPerSheet: 48, sheetGrain: 'h' },
    { substrate: 'birch-ply', thicknessMm: 18, sheet: { w: 122, h: 244 }, costPerSheet: 68, sheetGrain: 'h' },
    { substrate: 'painted-mdf', thicknessMm: 12, sheet: { w: 122, h: 244 }, costPerSheet: 22, sheetGrain: 'h' },
    { substrate: 'painted-mdf', thicknessMm: 18, sheet: { w: 122, h: 244 }, costPerSheet: 30, sheetGrain: 'h' },
    { substrate: 'painted-mdf', thicknessMm: 22, sheet: { w: 122, h: 244 }, costPerSheet: 38, sheetGrain: 'h' },
    { substrate: 'veneered-mdf', thicknessMm: 18, sheet: { w: 122, h: 244 }, costPerSheet: 82, sheetGrain: 'h' },
    { substrate: 'veneered-mdf', thicknessMm: 19, sheet: { w: 122, h: 244 }, costPerSheet: 88, sheetGrain: 'h' },
    { substrate: 'veneered-mdf', thicknessMm: 38, sheet: { w: 122, h: 244 }, costPerSheet: 140, sheetGrain: 'h' },
  ],
  hardware: [
    { match: 'kind:rail', label: '19" rack rail', costPerUnit: 9.5 },
    { match: 'kind:runner', label: 'Drawer runner (pair side)', costPerUnit: 7.5 },
    { match: 'kind:handle', label: 'Handle / pull', costPerUnit: 4.5 },
    { match: 'kind:foot', label: 'Levelling foot', costPerUnit: 2.2 },
    { match: 'idre:^castor-\\d+$', label: 'Castor', costPerUnit: 6.0 },
    { match: 'kind:insert', label: 'Threaded insert / shelf pin', costPerUnit: 0.35 },
    { match: 'kind:screw', label: 'Screw / bolt', costPerUnit: 0.08 },
    // Acoustic panel consumable stock.
    { match: 'kind:absorber', label: 'Rockwool 50mm slab', costPerUnit: 8.5 },
    { match: 'kind:fabric', label: 'Acoustic fabric face', costPerUnit: 12.0 },
  ],
  edgeVeneerCostPerM: 1.2,
  consumablesPerJob: 6,
  consumablesPerPart: 0.4,
  finishCostPerM2: 8,
};

export const defaultBuildParams: BuildParams = {
  labourRatePerHour: 35,
  setupHours: 1.0,
  hoursPerPart: 0.15,
  hoursPerDrawer: 0.6,
  hoursPerRackU: 0.05,
  wasteFactor: 0.15,
  margin: 0.4,
  roundTo: 1,
};

/**
 * Look up the sheet stock for a substrate + thickness. Falls back to the closest
 * thickness within the substrate, then to any sheet, so pricing never divides by an
 * absent rate. Returns null only for a totally empty catalog.
 */
export function findSheetStock(
  catalog: MaterialCatalog,
  substrate: Substrate,
  thicknessMm: number,
): SheetStock | null {
  const inSub = catalog.sheets.filter((s) => s.substrate === substrate);
  const pool = inSub.length ? inSub : catalog.sheets;
  if (!pool.length) return null;
  return pool.reduce((best, s) =>
    Math.abs(s.thicknessMm - thicknessMm) < Math.abs(best.thicknessMm - thicknessMm) ? s : best,
  );
}

/** Find the hardware rate that matches a part, or null. */
export function matchHardwareRate(
  catalog: MaterialCatalog,
  part: { id: string; kind: string; insert?: { id?: string } },
): HardwareRate | null {
  const norm = (s: string) => (s || '').toLowerCase().replace(/[\s_]+/g, '-').replace(/-+/g, '-');
  const insertId = part.insert?.id ? norm(part.insert.id) : '';
  const id = norm(part.id);
  const kind = norm(part.kind);
  for (const r of catalog.hardware) {
    let m = r.match.trim();
    // Back-compat: 'id:castor' shipped in early saved catalogs and greedily matched the
    // castor bolts/inserts too — treat it as the precise castor-body pattern.
    if (m === 'id:castor') m = 'idre:^castor-\\d+$';
    if (m.startsWith('kind:')) {
      if (kind === norm(m.slice(5))) return r;
    } else if (m.startsWith('idre:')) {
      // Anchored regex over the part id — for families where a prefix is too greedy
      // (id:castor also swallowed castor-insert-* / castor-bolt-*: "78 castors").
      try { if (new RegExp(m.slice(5), 'i').test(part.id)) return r; } catch { /* bad pattern */ }
    } else if (m.startsWith('id:')) {
      if (id.startsWith(norm(m.slice(3)))) return r;
    } else {
      // Bare match → the insert id, exact (tolerant) match.
      if (insertId && insertId === norm(m)) return r;
    }
  }
  return null;
}
