/**
 * @configurator/core — generic parametric configurator engine.
 *
 * Product-agnostic building blocks shared by the web configurator, 2D plans, and the
 * Fusion BuildPlan importer:
 *   • schema     — the parameter DSL (one source of truth for options)
 *   • validate   — fill defaults + range/type/enum checks
 *   • buildplan  — the engine-agnostic geometry contract that recipes emit
 *
 * A concrete product (e.g. @products/rack-enclosure) supplies a ProductSchema and a
 * recipe `(values) => BuildPlan`; everything else here is reused across products.
 */
export * from './schema';
export * from './validate';
export * from './buildplan';
export * from './pricing';
export * from './siteconfig';
export * from './nesting';
export * from './sheetparts';
export * from './materials';
export * from './bom';
export * from './nestplan';
