/**
 * Per-site configuration — the business-admin layer over a product schema.
 *
 * A site can hide fields, lock them (shown read-only, fixed to a value), and override
 * defaults/ranges — without touching the product's code. Applied as an overlay that
 * produces an "effective" schema: fields keep existing (so validation and the recipe
 * still see every value), but gain `hidden`/`locked` flags and overridden
 * default/min/max. The configurator UI hides `hidden` fields and disables `locked`.
 */
import type { ProductSchema, Value } from './schema';
import type { PricingRules } from './pricing';

export interface FieldOverride {
  hidden?: boolean;
  locked?: boolean;
  default?: Value;
  min?: number;
  max?: number;
}

export interface SiteConfig {
  fieldOverrides?: Record<string, FieldOverride>;
  pricing?: PricingRules;
}

export function effectiveSchema(schema: ProductSchema, cfg?: SiteConfig): ProductSchema {
  const overrides = cfg?.fieldOverrides;
  if (!overrides) return schema;
  const fields = schema.fields.map((f) => {
    const o = overrides[f.id];
    if (!o) return f;
    const nf = { ...f };
    if (o.hidden) nf.hidden = true;
    if (o.locked) nf.locked = true;
    if (o.default !== undefined) (nf as { default: Value }).default = o.default;
    if ((f.type === 'number' || f.type === 'integer')) {
      if (typeof o.min === 'number') (nf as { min?: number }).min = o.min;
      if (typeof o.max === 'number') (nf as { max?: number }).max = o.max;
    }
    return nf;
  });
  return { ...schema, fields };
}
