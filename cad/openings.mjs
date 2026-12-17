// The openings round the disc's skirt and the sleeve, for the Python CAD (cad/print_parts.py runs this): the same outlines the
// viewer draws and its STL files are cut with (src/capShapes.js), from cad/parts.json, so the STEP files cannot disagree with them.
// Prints JSON: for the disc and the sleeve, the wall (mm: its middle radius, the height its openings start at, how far up they
// may go) and each opening, cut off to where it may go, as an outline of [s, y] points (s round the middle circle from angle 0 anticlockwise, y up from the
// start) with its triangles (indices into the outline), anticlockwise.
// Run: node cad/openings.mjs
import * as THREE from "three";
import { outlines } from "../src/capShapes.js";
import { DESIGN, dims, discSpec, sleeveSpec } from "../src/printParts.js";

/** Points along a straight run of an outline left out, where the run is upright or short: the wall is round, so a long
 *  sloping run has to keep its points to stay on it. */
function fewer(outline) {
  const out = [];
  for (let i = 0; i < outline.length; i++) {
    const a = outline[(i - 1 + outline.length) % outline.length], b = outline[i], c = outline[(i + 1) % outline.length];
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(cross) < 1e-9 && Math.abs(c[0] - a[0]) < 1e-9) continue;      // on an upright straight run
    out.push(b);
  }
  return out;
}
/** An outline cut off below y = lo and above y = hi (Sutherland-Hodgman, one edge of the band at a time). */
function clip(outline, lo, hi) {
  let pts = outline;
  for (const [keep, y0] of [[(p) => p[1] >= lo, lo], [(p) => p[1] <= hi, hi]]) {
    const out = [];
    pts.forEach((b, i) => {
      const a = pts[(i - 1 + pts.length) % pts.length], meet = () => [a[0] + ((b[0] - a[0]) * (y0 - a[1])) / (b[1] - a[1]), y0];
      if (keep(b)) { if (!keep(a)) out.push(meet()); out.push(b); } else if (keep(a)) out.push(meet());
    });
    pts = out.filter((p, i) => { const q = out[(i - 1 + out.length) % out.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6; });
  }
  return pts;
}
/** The openings of a wall, kept between y = lo and the top of the cut. */
function wall(k, spec, lo) {
  const round = 2 * Math.PI * k.mid;
  return { mid: k.mid, from: k.rim, cut: k.cut, openings: outlines(spec, round, k.cut).map((o) => clip(o, lo, k.cut)).filter((o) => o.length >= 3).map((o) => {
    let pts = fewer(o);
    if (THREE.ShapeUtils.isClockWise(pts.map(([x, y]) => new THREE.Vector2(x, y)))) pts = pts.reverse();
    return { outline: pts, triangles: THREE.ShapeUtils.triangulateShape(pts.map(([x, y]) => new THREE.Vector2(x, y)), []) };
  }) };
}
const k = dims(DESIGN);
console.log(JSON.stringify({ disc: wall(k.disc, discSpec(DESIGN), -1), sleeve: wall(k.sleeve, sleeveSpec(DESIGN), 0) }));      // the disc's openings run out under its rim; the sleeve's stop at the top of its foot
