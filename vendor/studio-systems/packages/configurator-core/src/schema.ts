/**
 * Parameter schema DSL — product-agnostic.
 *
 * A product (rack enclosure, desk, flight case, ...) describes its options as a
 * `ProductSchema`. The same schema drives the customer configurator UI, the
 * business-admin config, validation, and pricing, so there is one source of truth
 * for "what can be configured".
 *
 * Values are held in DISPLAY units (mm, degrees, counts) — the units a customer
 * sees. Recipes convert to internal geometry units when producing a BuildPlan.
 */

export type FieldType = 'number' | 'integer' | 'bool' | 'enum';
export type Unit = 'mm' | 'deg' | 'count' | 'none';

export interface Group {
  id: string;
  label: string;
}

export type Value = number | boolean | string;
export type Values = Record<string, Value>;

export interface BaseField {
  id: string;
  label: string;
  /** Group id this field belongs to (for UI layout). */
  group: string;
  help?: string;
  /** Whether a business admin may lock/override/hide this per-site. */
  adminConfigurable?: boolean;
  /**
   * Predicate over the current values deciding whether this field is relevant.
   * Irrelevant fields are hidden in the UI and skipped by validation (their value
   * is ignored by the recipe). e.g. a brace height is only relevant when its brace
   * is enabled.
   */
  relevantWhen?: (v: Values) => boolean;
  /** Set by a site config: hide from the configurator UI (value still used). */
  hidden?: boolean;
  /** Set by a site config: shown but read-only (fixed to its default/override). */
  locked?: boolean;
}

export interface NumberField extends BaseField {
  type: 'number' | 'integer';
  unit: Unit;
  default: number;
  min?: number;
  max?: number;
  step?: number;
}

export interface BoolField extends BaseField {
  type: 'bool';
  default: boolean;
}

export interface EnumOption {
  value: string;
  label: string;
}

export interface EnumField extends BaseField {
  type: 'enum';
  options: EnumOption[];
  default: string;
  /**
   * Options are supplied at runtime rather than fixed (e.g. castor models listed
   * from Fusion cloud data). Validation then accepts any string.
   */
  dynamic?: boolean;
}

export type Field = NumberField | BoolField | EnumField;

export interface ProductSchema {
  id: string;
  title: string;
  /** Schema version — travels with orders so an order always rebuilds identically. */
  version: string;
  groups: Group[];
  fields: Field[];
}

/** The default value set for a schema (every field at its default). */
export function defaults(schema: ProductSchema): Values {
  const v: Values = {};
  for (const f of schema.fields) v[f.id] = f.default;
  return v;
}

export function fieldById(schema: ProductSchema, id: string): Field | undefined {
  return schema.fields.find((f) => f.id === id);
}
