/**
 * BuildPlan — the engine-agnostic geometry contract.
 *
 * A recipe turns validated params into a BuildPlan: a flat list of self-contained
 * parts. It is deliberately at CAD-primitive level (box / extrude / loft / hole /
 * insert) so that EVERY renderer can reproduce it and EVERY product can target it:
 *
 *   • the web 3D viewer (three.js)         reads a BuildPlan  → meshes
 *   • the 2D plan generator                reads a BuildPlan  → cut sheets
 *   • the Fusion "BuildPlan importer"      reads a BuildPlan  → solids
 *
 * Because each part is fully self-contained (its own solid + placement + material +
 * holes/inserts), the Fusion importer and its order-watcher can stay completely
 * product-agnostic: they render whatever plan arrives without knowing "rack" from
 * "desk". Anything genuinely Fusion-native (a purchased STEP component) rides in as
 * an `insert` part, so the plan never has to choose between portable and native.
 *
 * The vocabulary is intentionally small and grows on demand as products need it.
 */

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

/** Rigid placement of a part in the assembly (local frame). Rotation in degrees.
 * `scale` is per-axis (a negative component mirrors that axis) and also carries the
 * GLB unit conversion (mm→cm = 0.1) for GLB-backed hardware. */
export interface Transform {
  position?: Vec3;
  rotationDeg?: Vec3;
  scale?: Vec3;
}

/** Solid primitives. Profiles are 2D point loops; loft interpolates two loops in Z. */
export type Solid =
  | { kind: 'box'; size: Vec3 }
  | { kind: 'extrude'; profile: Vec2[]; height: number; bevel?: number }
  | { kind: 'loft'; bottom: Vec2[]; top: Vec2[]; z0: number; z1: number }
  // Cylinder: base centre at the part origin, extending `height` along `axis` (default +Z).
  | { kind: 'cylinder'; radius: number; height: number; axis?: Vec3 }
  /**
   * Lathe: a profile revolved about `axis` (default +Z).
   *
   * Profile points are [radius, distanceAlongAxis]; radius must be >= 0. A closed
   * profile (last point back at the first) produces a thin-walled shell, which is how
   * genuinely hollow parts — a speaker cone, a dust cap, a horn flare, a port tube —
   * get modelled. Everything in the vocabulary above is solid, so without this any
   * dished or hollow form has to be faked as a filled block.
   */
  | { kind: 'lathe'; profile: Vec2[]; segments?: number; axis?: Vec3 };

export type HoleKind = 'round' | 'square';

export interface Hole {
  kind: HoleKind;
  center: Vec3;
  /** Drilling direction (unit-ish); the renderer normalises. */
  axis: Vec3;
  /** round → diameter; square → side length. */
  size: number;
  /** Omit for a through hole. */
  depth?: number;
  /** Render as a real blind pocket (CSG-cut to `depth`) rather than a flat surface marker. */
  recess?: boolean;
}

/** A referenced external component (portable proxy on the web, real model in Fusion). */
export interface InsertRef {
  source: 'fusion-data' | 'gltf';
  /** Fusion DataFile name, or a gltf url/key for the web proxy. */
  id: string;
  /** Optional lightweight preview model for the web when source is fusion-data. */
  webProxy?: string;
}

/**
 * Optional post-processing a renderer applies if it supports it (the web may skip or
 * approximate). Kept as an open union that grows with the recipes.
 */
export type PartOp =
  // 'carcass' rounds a panel against the whole assembled carcass's outer envelope (env = its world
  // AABB), so only the fused outer silhouette rounds and internal panel joints stay sharp.
  | { op: 'fillet'; edges: 'all' | 'top' | 'bottom' | 'sides' | 'corners' | 'box' | 'loft' | 'carcass'; radius: number; env?: [Vec3, Vec3] }
  | { op: 'veneerSplit'; faces: Array<'front' | 'back' | 'left' | 'right' | 'up' | 'down'>; thickness: number };

export interface Part {
  id: string;
  name: string;
  /** Free-form role tag ('panel' | 'rail' | 'brace' | 'veneer' | 'plinth' | 'insert' …). */
  kind: string;
  /** The solid to build. Omitted for a pure `insert`. */
  solid?: Solid;
  transform?: Transform;
  holes?: Hole[];
  /** Finish/material key (e.g. 'Oak'); renderers map it to an appearance. */
  material?: string;
  insert?: InsertRef;
  ops?: PartOp[];
  meta?: Record<string, unknown>;
}

export interface BuildPlan {
  /** Version of this BuildPlan format (the importer checks compatibility). */
  contractVersion: string;
  productId: string;
  productVersion: string;
  /** Internal geometry unit for all coordinates/sizes in the plan. */
  units: 'cm';
  /** Overall bounds (for framing/preview). */
  bbox: { min: Vec3; max: Vec3 };
  parts: Part[];
}

export const BUILDPLAN_CONTRACT_VERSION = '0.1.0';
