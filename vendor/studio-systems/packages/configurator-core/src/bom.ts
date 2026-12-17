/**
 * Bill of materials — turn a BuildPlan into an itemised list of everything a job
 * consumes: sheet stock (nested onto 8'x4' sheets), bought-in hardware, edge veneer,
 * and consumables, each costed against the material catalog.
 *
 * The BOM is the single source of truth for both the customer-facing "what's in this
 * rack" list and the costed price (see pricing.ts `computeCostedPrice`, which sums the
 * BOM's material/hardware/consumable totals and adds labour + margin).
 */
import type { BuildPlan, Part } from './buildplan';
import { nest, type NestPart } from './nesting';
import { toSheetPart, veneerEdgeLengthCm, cm2ToM2 } from './sheetparts';
import {
  type MaterialCatalog,
  type Substrate,
  substrateForFinish,
  findSheetStock,
  matchHardwareRate,
} from './materials';

/** Sheet-good roles that are actually nested onto stock sheets (veneer is edge banding). */
const NEST_KINDS = new Set(['panel', 'brace', 'shelf', 'plinth']);

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface BomSheetLine {
  substrate: Substrate;
  thicknessMm: number;
  /** Distinct finish keys that share this substrate+thickness group. */
  finishes: string[];
  partCount: number;
  areaM2: number;
  sheetsRequired: number;
  /** Mean fraction of each sheet actually used by parts (0..1). */
  utilization: number;
  costPerSheet: number;
  cost: number;
}

export interface BomHardwareLine {
  key: string;
  label: string;
  qty: number;
  costPerUnit: number;
  cost: number;
}

export interface BomConsumableLine {
  label: string;
  detail: string;
  cost: number;
}

export interface Bom {
  currency: string;
  sheetGoods: BomSheetLine[];
  hardware: BomHardwareLine[];
  consumables: BomConsumableLine[];
  edgeVeneerMetres: number;
  /** Sheet-good part count (for labour estimates). */
  partCount: number;
  totals: {
    material: number;
    hardware: number;
    consumables: number;
    /** Grand material subtotal (material + hardware + consumables), before labour/margin. */
    total: number;
    sheetsTotal: number;
  };
}

export interface BomOptions {
  /** Kerf between nested parts, cm (default from catalog sheet / 1cm). */
  kerf?: number;
  /** Margin in from every sheet edge, cm. */
  margin?: number;
  /** Waste allowance applied to sheet cost (fraction). Usually taken from BuildParams. */
  wasteFactor?: number;
}

/**
 * Group sheet-good parts by substrate + rounded thickness, nest each group, and cost it.
 */
function sheetGoodLines(
  plan: BuildPlan,
  catalog: MaterialCatalog,
  opts: BomOptions,
): { lines: BomSheetLine[]; partCount: number; edgeVeneerMetres: number } {
  const groups = new Map<
    string,
    { substrate: Substrate; thicknessMm: number; finishes: Set<string>; parts: NestPart[]; areaCm2: number }
  >();
  let partCount = 0;
  let edgeVeneerCm = 0;

  for (const part of plan.parts) {
    if (part.kind === 'veneer') {
      edgeVeneerCm += veneerEdgeLengthCm(part);
      continue;
    }
    if (!NEST_KINDS.has(part.kind)) continue;
    const sp = toSheetPart(part);
    if (!sp) continue;
    partCount++;
    const substrate = substrateForFinish(sp.material);
    const thicknessMm = Math.round(sp.thickness * 10);
    const key = `${substrate}@${thicknessMm}`;
    let g = groups.get(key);
    if (!g) {
      g = { substrate, thicknessMm, finishes: new Set(), parts: [], areaCm2: 0 };
      groups.set(key, g);
    }
    if (sp.material) g.finishes.add(sp.material);
    g.parts.push({ id: sp.id, w: sp.w, h: sp.h, grain: sp.grain, meta: { name: sp.name } });
    g.areaCm2 += sp.area;
  }

  const waste = opts.wasteFactor ?? 0;
  const lines: BomSheetLine[] = [];
  for (const g of groups.values()) {
    const stock = findSheetStock(catalog, g.substrate, g.thicknessMm);
    const sheet = stock?.sheet ?? { w: 122, h: 244 };
    const result = nest(g.parts, {
      sheet,
      kerf: opts.kerf ?? 1,
      margin: opts.margin ?? 1,
      sheetGrain: stock?.sheetGrain ?? 'w',
    });
    // A part too large to nest still needs (at least) its own sheet — never lose it.
    const sheetsRequired = result.sheets.length + result.unplaced.length;
    const utilization =
      result.sheets.length > 0
        ? result.sheets.reduce((s, x) => s + x.utilization, 0) / result.sheets.length
        : 0;
    const costPerSheet = stock?.costPerSheet ?? 0;
    const cost = round2(sheetsRequired * costPerSheet * (1 + waste));
    lines.push({
      substrate: g.substrate,
      thicknessMm: g.thicknessMm,
      finishes: [...g.finishes],
      partCount: g.parts.length,
      areaM2: round2(cm2ToM2(g.areaCm2)),
      sheetsRequired,
      utilization: round2(utilization),
      costPerSheet,
      cost,
    });
  }
  lines.sort((a, b) => b.cost - a.cost);
  return { lines, partCount, edgeVeneerMetres: round2(edgeVeneerCm / 100) };
}

/** Count bought-in hardware, grouped by the catalog rate that matches each part. */
function hardwareLines(plan: BuildPlan, catalog: MaterialCatalog): BomHardwareLine[] {
  const byLabel = new Map<string, BomHardwareLine>();
  for (const part of plan.parts) {
    const isHardware = !!part.insert || part.kind === 'screw' || isBoughtRole(part);
    if (!isHardware) continue;
    const rate = matchHardwareRate(catalog, part);
    const label = rate?.label ?? `${part.kind} (unpriced)`;
    const costPerUnit = rate?.costPerUnit ?? 0;
    let line = byLabel.get(label);
    if (!line) {
      line = { key: rate?.match ?? part.kind, label, qty: 0, costPerUnit, cost: 0 };
      byLabel.set(label, line);
    }
    line.qty += 1;
  }
  const lines = [...byLabel.values()];
  for (const l of lines) l.cost = round2(l.qty * l.costPerUnit);
  lines.sort((a, b) => b.cost - a.cost || b.qty - a.qty);
  return lines;
}

const BOUGHT_ROLES = new Set(['rail', 'runner', 'handle', 'foot', 'castor', 'insert', 'absorber', 'fabric']);
function isBoughtRole(part: Part): boolean {
  if (BOUGHT_ROLES.has(part.kind)) return true;
  return /^castor-\d/.test(part.id);
}

/**
 * Full bill of materials for a plan, costed against the catalog.
 */
export function computeBom(plan: BuildPlan, catalog: MaterialCatalog, opts: BomOptions = {}): Bom {
  const { lines: sheetGoods, partCount, edgeVeneerMetres } = sheetGoodLines(plan, catalog, opts);
  const hardware = hardwareLines(plan, catalog);

  const materialTotal = round2(sheetGoods.reduce((s, l) => s + l.cost, 0));
  const hardwareTotal = round2(hardware.reduce((s, l) => s + l.cost, 0));

  // Consumables: fixed per job + per part + edge veneer + finish over the board area.
  const finishArea = sheetGoods.reduce((s, l) => s + l.areaM2, 0);
  const consumables: BomConsumableLine[] = [];
  if (catalog.consumablesPerJob > 0)
    consumables.push({ label: 'Consumables', detail: 'per job (glue, abrasives, packaging)', cost: round2(catalog.consumablesPerJob) });
  if (catalog.consumablesPerPart > 0 && partCount > 0)
    consumables.push({ label: 'Assembly consumables', detail: `${partCount} parts`, cost: round2(catalog.consumablesPerPart * partCount) });
  if (catalog.edgeVeneerCostPerM > 0 && edgeVeneerMetres > 0)
    consumables.push({ label: 'Edge veneer', detail: `${edgeVeneerMetres} m`, cost: round2(catalog.edgeVeneerCostPerM * edgeVeneerMetres) });
  if (catalog.finishCostPerM2 > 0 && finishArea > 0)
    consumables.push({ label: 'Finish', detail: `${round2(finishArea)} m²`, cost: round2(catalog.finishCostPerM2 * finishArea) });
  const consumablesTotal = round2(consumables.reduce((s, l) => s + l.cost, 0));

  const sheetsTotal = sheetGoods.reduce((s, l) => s + l.sheetsRequired, 0);

  return {
    currency: catalog.currency,
    sheetGoods,
    hardware,
    consumables,
    edgeVeneerMetres,
    partCount,
    totals: {
      material: materialTotal,
      hardware: hardwareTotal,
      consumables: consumablesTotal,
      total: round2(materialTotal + hardwareTotal + consumablesTotal),
      sheetsTotal,
    },
  };
}
