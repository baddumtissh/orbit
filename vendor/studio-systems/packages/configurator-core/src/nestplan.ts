/**
 * Nest a whole BuildPlan for preview — group its sheet-good panels by substrate +
 * thickness (exactly as the BOM and the Fusion nester do) and pack each group onto
 * sheets. Returns per-group nest results ready to draw as a 2D layout on the web, so
 * the customer and the shop see the same sheet plan the CNC will cut.
 */
import type { BuildPlan } from './buildplan';
import { nest, type NestPart, type NestResult } from './nesting';
import { toSheetPart } from './sheetparts';
import {
  type MaterialCatalog,
  type Substrate,
  defaultCatalog,
  substrateForFinish,
  findSheetStock,
} from './materials';

/** Sheet-good roles nested onto stock (veneer is edge banding, handled by the BOM). */
const NEST_KINDS = new Set(['panel', 'brace', 'shelf', 'plinth']);

export interface PlanNestGroup {
  key: string;
  substrate: Substrate;
  thicknessMm: number;
  finishes: string[];
  sheet: { w: number; h: number };
  parts: NestPart[];
  result: NestResult;
}

export interface NestPlanOptions {
  kerf?: number;
  margin?: number;
}

export function nestBuildPlan(
  plan: BuildPlan,
  catalog: MaterialCatalog = defaultCatalog,
  opts: NestPlanOptions = {},
): PlanNestGroup[] {
  const groups = new Map<
    string,
    { substrate: Substrate; thicknessMm: number; finishes: Set<string>; parts: NestPart[] }
  >();

  for (const part of plan.parts) {
    if (!NEST_KINDS.has(part.kind)) continue;
    const sp = toSheetPart(part);
    if (!sp) continue;
    const substrate = substrateForFinish(sp.material);
    const thicknessMm = Math.round(sp.thickness * 10);
    const key = `${substrate}@${thicknessMm}`;
    let g = groups.get(key);
    if (!g) {
      g = { substrate, thicknessMm, finishes: new Set(), parts: [] };
      groups.set(key, g);
    }
    if (sp.material) g.finishes.add(sp.material);
    g.parts.push({ id: sp.id, w: sp.w, h: sp.h, grain: sp.grain, meta: { name: sp.name } });
  }

  const out: PlanNestGroup[] = [];
  for (const [key, g] of groups) {
    const stock = findSheetStock(catalog, g.substrate, g.thicknessMm);
    const sheet = stock?.sheet ?? { w: 244, h: 122 };
    const result = nest(g.parts, {
      sheet,
      kerf: opts.kerf ?? 1,
      margin: opts.margin ?? 1,
      sheetGrain: stock?.sheetGrain ?? 'w',
    });
    out.push({ key, substrate: g.substrate, thicknessMm: g.thicknessMm, finishes: [...g.finishes], sheet, parts: g.parts, result });
  }
  // Biggest jobs first.
  out.sort((a, b) => b.result.sheets.length - a.result.sheets.length);
  return out;
}
