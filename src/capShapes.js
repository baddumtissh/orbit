// The openings cut in a wall that stands round the LEDs (the cap's skirt, or the fixed sleeve), as outlines: the one
// description of them. Everything else is made from these, so nothing can disagree:
//   ./capMask.js       the picture of the wall the light's shader and the drawn wall read
//   ./printParts.js    the solid parts for the STL files
//   ../cad/openings.mjs  the same outlines for the Python CAD (cad/print_parts.py), which makes the STEP files
// No DOM and no three.js here, so node can run it.
//
// Tom, 2026-12-15: "can we try different slot shapes please" - of the cap's skirt, and which: "Slanted slit, V shape, Arch,
// Round hole, anything interesting you can think of, moire patter, more random stuff", then "circles, stars, slashed lines
// instead of vertical". The brief's own opening is the straight slot: 4 mm wide, cut up from the skirt's bottom edge.
// Chevron, wavy slot, random mix and scattered holes are mine, under "anything interesting".
//
// An outline is a list of [s, y] points, mm, anticlockwise: s round the wall's middle circle from angle 0 (anticlockwise
// from +x seen from the front, so angle = s / radius), y up from the wall's bottom edge. Openings cut up from the bottom
// edge start at y = -1, below the wall. Openings are kept below `cut`: whatever reaches above it is clipped off by the user
// of the outlines (the solid band the brief's diagram leaves at the top of the skirt).

export const SHAPES = { slot: "Straight slot", slash: "Slash", chevron: "Chevron", wave: "Wavy slot", vee: "V", arch: "Arch", circle: "Circle", star: "Star", mix: "Random mix", holes: "Scattered holes" };
/** Which shapes each extra setting does anything for. */
export const USES = { lean: ["slash", "chevron", "wave"], height: ["circle", "star"], seed: ["mix", "holes"] };
const MIXED = ["slot", "slash", "chevron", "vee", "arch", "circle", "star"];
const STAR = 0.4;                                                    // a star's inner corners, as a share of its points' radius
const ROUND_STEPS = 24;                                              // straight pieces to a circle

const random = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

/** A slot from below the bottom edge to the top of the cut, `w` wide, whose middle at height y is x + off(y). */
function band(x, w, off, cut, kinks = []) {
  const n = 32, left = [], right = [];
  const ys = [...Array.from({ length: n + 1 }, (_, i) => -1 + ((cut + 1) * i) / n), ...kinks.filter((y) => y > -1 && y < cut)].sort((a, b) => a - b);      // kinks: heights where the outline turns, so a point stays a point (Tom, 2026-12-16: the chevron's tip)
  for (const y of ys) { left.push([x + off(y) - w / 2, y]); right.push([x + off(y) + w / 2, y]); }
  return [...right, ...left.reverse()];      // up the right side, down the left: anticlockwise
}
/** One opening: x round the wall, w its width (a circle's or a star's size across), lean degrees off upright, y the middle of a circle or star. */
function opening(kind, x, w, lean, y, cut) {
  const slope = Math.tan((lean * Math.PI) / 180);
  if (kind === "slot") return band(x, w, () => 0, cut);
  if (kind === "slash") return band(x, w, (h) => (h - cut / 2) * slope, cut);
  if (kind === "chevron") return band(x, w, (h) => (Math.abs(h - cut / 2) - cut / 4) * slope, cut, [cut / 2]);
  if (kind === "wave") return band(x, w, (h) => ((slope * cut) / (2 * Math.PI)) * Math.sin((2 * Math.PI * h) / cut), cut);      // its steepest lean is `lean`
  if (kind === "vee") return [[x - w / 2, -1], [x + w / 2, -1], [x + w / 2, 0], [x, cut], [x - w / 2, 0]];
  if (kind === "arch") {
    const out = [[x - w / 2, -1], [x + w / 2, -1]], top = cut - w / 2;
    for (let i = 0; i <= ROUND_STEPS / 2; i++) { const a = (Math.PI * i) / (ROUND_STEPS / 2); out.push([x + (w / 2) * Math.cos(a), top + (w / 2) * Math.sin(a)]); }
    return out;
  }
  if (kind === "circle") return Array.from({ length: ROUND_STEPS }, (_, i) => { const a = (2 * Math.PI * i) / ROUND_STEPS; return [x + (w / 2) * Math.cos(a), y + (w / 2) * Math.sin(a)]; });
  if (kind === "star") return Array.from({ length: 10 }, (_, i) => { const a = (-i * Math.PI) / 5, r = (i % 2 ? STAR : 1) * (w / 2); return [x + r * Math.sin(a), y + r * Math.cos(a)]; });
  throw new Error(`no such opening: ${kind}`);
}

/** The outlines of every opening round a wall. spec: { shape, count, width (mm), lean (degrees), height (mm up from the
 *  wall's bottom edge: a circle's or star's middle), seed }; round: mm once round the wall's middle; cut: mm up the wall
 *  the openings may go. Each outline is given once: one that crosses s = 0 or s = round goes on past it (the caller wraps). */
export function outlines(spec, round, cut) {
  const rnd = random(spec.seed * 7919 + spec.count), period = round / spec.count, each = [];
  if (spec.shape === "mix") for (let i = 0; i < spec.count; i++) { const w = spec.width * (0.5 + rnd()); each.push([MIXED[Math.floor(rnd() * MIXED.length)], (i + 0.4 * (rnd() - 0.5)) * period, w, 90 * (rnd() - 0.5), w / 2 + rnd() * Math.max(cut - w, 0)]); }
  else if (spec.shape === "holes") for (let i = 0; i < 4 * spec.count; i++) each.push(["circle", rnd() * round, spec.width * (0.2 + 0.5 * rnd()), 0, cut * (0.1 + 0.8 * rnd())]);
  else for (let i = 0; i < spec.count; i++) each.push([spec.shape, i * period, spec.width, spec.lean, spec.height]);
  return each.map(([kind, x, w, lean, y]) => opening(kind, x, w, lean, y, cut));
}
