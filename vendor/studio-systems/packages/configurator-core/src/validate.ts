/** Validation — fills defaults, then range/type/enum-checks the relevant fields. */
import type { ProductSchema, Values, Value, Field } from './schema';

export interface ValidationError {
  field: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  /** Every field present, defaults filled in. Safe to hand to a recipe when ok. */
  values: Values;
  errors: ValidationError[];
}

export function validate(schema: ProductSchema, input: Partial<Values> = {}): ValidationResult {
  const values: Values = {};
  for (const f of schema.fields) {
    const raw = input[f.id];
    values[f.id] = raw === undefined ? f.default : raw;
  }

  const errors: ValidationError[] = [];
  for (const f of schema.fields) {
    // Skip fields that don't apply given the current values (e.g. a brace height
    // when its brace is off) — the recipe ignores them too.
    if (f.relevantWhen && !f.relevantWhen(values)) continue;
    const message = checkField(f, values[f.id]!);
    if (message) errors.push({ field: f.id, message });
  }

  return { ok: errors.length === 0, values, errors };
}

function checkField(f: Field, val: Value): string | null {
  switch (f.type) {
    case 'bool':
      return typeof val === 'boolean' ? null : `${f.label} must be true or false`;
    case 'enum':
      if (typeof val !== 'string') return `${f.label} must be a value`;
      if (!f.dynamic && !f.options.some((o) => o.value === val)) {
        return `${f.label}: "${val}" is not a valid option`;
      }
      return null;
    case 'number':
    case 'integer': {
      if (typeof val !== 'number' || Number.isNaN(val)) return `${f.label} must be a number`;
      if (f.type === 'integer' && !Number.isInteger(val)) return `${f.label} must be a whole number`;
      if (f.min !== undefined && val < f.min) return `${f.label} must be at least ${f.min}`;
      if (f.max !== undefined && val > f.max) return `${f.label} must be at most ${f.max}`;
      return null;
    }
  }
}
