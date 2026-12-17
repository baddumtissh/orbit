/**
 * Pricing — product-agnostic, config-driven.
 *
 * A `PricingRules` object (editable by a business admin per site) turns a validated
 * configuration into a price with an itemised breakdown. Rules are simple and
 * declarative so non-developers can maintain them: a base, linear per-unit rates on
 * numeric fields, adders for toggles, and adders per enum option. Irrelevant fields
 * (see relevantWhen) never contribute.
 */
import type { ProductSchema, Values } from './schema';
import type { BuildPlan } from './buildplan';
import { computeBom, type Bom } from './bom';
import type { MaterialCatalog, BuildParams } from './materials';

/**
 * A per-item add-on that scales with quantity and size. The item is "present" when its field is a
 * true bool, a positive number, or a non-empty dynamic JSON array (e.g. the drawers list — its
 * length is the count). Cost per instance = base + perU × (units field) + perMm × (mm field); the
 * whole thing is then multiplied by the count and by the quantity field (e.g. bays), so a 24U back
 * rail costs more than a 2U one, and more bays cost proportionally more.
 */
export interface PricingItemRule {
  /** flat £ per instance. */
  base?: number;
  /** £ per unit of `unitsField` (default 'rackUnits'), e.g. taller racks → longer rails. */
  perU?: number;
  /** £ per unit of `mmField` (default 'depth'), e.g. deeper drawers → longer runners. */
  perMm?: number;
  unitsField?: string;
  mmField?: string;
  /** multiply the whole item cost by this field's value, e.g. 'bays' (defaults to ×1). */
  qtyField?: string;
}

export interface PricingRules {
  currency?: string;
  base: number;
  /** fieldId -> price per unit of the field's value (mm or count). */
  perUnit?: Record<string, number>;
  /** fieldId -> adder applied when the bool field is true. */
  toggles?: Record<string, number>;
  /** fieldId -> { optionValue -> adder } for enum fields. */
  options?: Record<string, Record<string, number>>;
  /** fieldId -> per-item rule that scales with size (per-U / per-mm) and quantity (bays). */
  items?: Record<string, PricingItemRule>;
  /**
   * Opt-in cost-based pricing. When `costed.enabled` is true the price is derived from
   * the bill of materials (wholesale sheet + hardware + consumables) plus labour and
   * margin, instead of the declarative rate sheet above. The rate sheet stays as the
   * fallback (and for the inline "+£X" option hints in the builder).
   */
  costed?: {
    enabled: boolean;
    catalog: MaterialCatalog;
    params: BuildParams;
  };
}

export interface PriceLine {
  label: string;
  amount: number;
}

export interface PriceResult {
  total: number;
  currency: string;
  lines: PriceLine[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function computePrice(schema: ProductSchema, values: Values, rules: PricingRules): PriceResult {
  const currency = rules.currency || 'GBP';
  const lines: PriceLine[] = [{ label: 'Base', amount: rules.base || 0 }];

  const byId = new Map(schema.fields.map((f) => [f.id, f]));
  const relevant = (id: string) => {
    const f = byId.get(id);
    return !!f && (!f.relevantWhen || f.relevantWhen(values));
  };
  const labelOf = (id: string) => byId.get(id)?.label || id;

  for (const [id, rate] of Object.entries(rules.perUnit || {})) {
    if (!relevant(id) || !rate) continue;
    const val = Number(values[id]) || 0;
    if (!val) continue;
    lines.push({ label: `${labelOf(id)} (${val} × ${rate})`, amount: round2(val * rate) });
  }
  for (const [id, adder] of Object.entries(rules.toggles || {})) {
    if (!relevant(id) || !adder) continue;
    if (values[id] === true) lines.push({ label: labelOf(id), amount: adder });
  }
  for (const [id, map] of Object.entries(rules.options || {})) {
    if (!relevant(id)) continue;
    const adder = map[String(values[id])];
    if (adder) lines.push({ label: `${labelOf(id)}: ${values[id]}`, amount: adder });
  }
  // Per-item add-ons that scale with size (per-U / per-mm) and quantity (e.g. bays).
  for (const [id, rule] of Object.entries(rules.items || {})) {
    if (!relevant(id)) continue;
    const f = byId.get(id);
    // How many instances of this item are present?
    let instances = 0;
    if (f?.type === 'bool') instances = values[id] === true ? 1 : 0;
    else if (f?.dynamic && typeof values[id] === 'string') {
      try { const a = JSON.parse(values[id] as string); instances = Array.isArray(a) ? a.length : 0; } catch { instances = 0; }
    } else instances = Math.max(0, Math.floor(Number(values[id]) || 0));
    if (!instances) continue;
    const qty = rule.qtyField ? Math.max(1, Math.floor(Number(values[rule.qtyField]) || 1)) : 1;
    const units = Number(values[rule.unitsField || 'rackUnits']) || 0;
    const mmv = Number(values[rule.mmField || 'depth']) || 0;
    const unit = (rule.base || 0) + (rule.perU || 0) * units + (rule.perMm || 0) * mmv;
    const amount = round2(instances * qty * unit);
    if (!amount) continue;
    const n = instances * qty;
    lines.push({ label: n > 1 ? `${labelOf(id)} (×${n})` : labelOf(id), amount });
  }

  return { total: round2(lines.reduce((s, l) => s + l.amount, 0)), currency, lines };
}

/** Physical metrics that drive the build-time estimate (beyond the sheet-good part count). */
export interface BuildMetrics {
  drawers?: number;
  rackUnits?: number;
  /** Override the BOM's sheet-good part count if you have a better number. */
  partCount?: number;
}

export interface CostedPriceResult extends PriceResult {
  /** The bill of materials the price was built from. */
  bom: Bom;
  /** Estimated build time in hours. */
  labourHours: number;
  /** Total cost before margin. */
  cost: number;
  /** Margin amount added (price − cost). */
  marginAmount: number;
}

const roundToNearest = (n: number, step: number) => (step > 0 ? Math.round(n / step) * step : Math.round(n * 100) / 100);

/**
 * Cost-based price: materials (from the BOM) + labour (time × rate) + margin.
 *
 * `metrics` lets the caller supply drawer/rack-U counts that aren't recoverable from the
 * plan alone; the configurator has the validated params, so it passes exact numbers.
 * Server-side (plan only) they default to 0 and the labour estimate leans on part count.
 */
export function computeCostedPrice(
  plan: BuildPlan,
  catalog: MaterialCatalog,
  params: BuildParams,
  metrics: BuildMetrics = {},
): CostedPriceResult {
  const bom = computeBom(plan, catalog, { wasteFactor: params.wasteFactor });
  const currency = catalog.currency || 'GBP';

  const partCount = metrics.partCount ?? bom.partCount;
  const drawers = metrics.drawers ?? 0;
  const rackUnits = metrics.rackUnits ?? 0;
  const labourHours = round2(
    params.setupHours +
      params.hoursPerPart * partCount +
      params.hoursPerDrawer * drawers +
      params.hoursPerRackU * rackUnits,
  );
  const labourCost = round2(labourHours * params.labourRatePerHour);
  const cost = round2(bom.totals.total + labourCost);
  const price = roundToNearest(cost * (1 + params.margin), params.roundTo);
  const marginAmount = round2(price - cost);

  const lines: PriceLine[] = [
    { label: `Sheet material (${bom.totals.sheetsTotal} sheet${bom.totals.sheetsTotal === 1 ? '' : 's'})`, amount: bom.totals.material },
    { label: 'Hardware', amount: bom.totals.hardware },
    { label: 'Consumables & finish', amount: bom.totals.consumables },
    { label: `Labour (${labourHours} h × ${params.labourRatePerHour})`, amount: labourCost },
    { label: `Margin (${Math.round(params.margin * 100)}%)`, amount: marginAmount },
  ].filter((l) => l.amount !== 0);

  return { total: price, currency, lines, bom, labourHours, cost, marginAmount };
}
