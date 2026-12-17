// The openings cut in a wall that stands round the LEDs (the cap's skirt, or a fixed sleeve), as a picture of the wall
// unrolled: white where it is cut away, black where it is solid. One picture is used three ways, so they cannot disagree:
// the light's shader reads it to tell whether a ray gets out (./orbitLight.js), the wall is drawn with it (./spinner.js),
// and the tiles' own glow reads it here. The openings themselves are the outlines of ./capShapes.js, which the printed
// parts are cut with too (./printParts.js).
//
// Across the picture is once round the wall (angles anticlockwise from +x seen from the front); up the picture is from the
// wall's bottom edge to the underside of the cap's top. Openings are kept below the solid band at the top of the skirt.
import * as THREE from "three";
import { outlines } from "./capShapes.js";

export { SHAPES, USES } from "./capShapes.js";
const W = 2048, H = 256;                                             // the picture: about 0.1 mm a pixel round a 70 mm cap

/** The picture for a wall of this radius (mm). spec: { shape, count, width (mm), lean (degrees), height (mm up from the wall's
 *  bottom edge: a circle's or star's middle), seed }; wall: { tall, cut } (mm: the wall from its bottom edge to the underside of
 *  the cap's top, and how far up it the openings may go). Returns { texture, at(u, v), any(u0, u1), dispose() }: u is turns round
 *  the wall, v is 0 at its bottom edge and 1 at its top. */
export function capMask(spec, radius, wall) {
  const round = 2 * Math.PI * radius, c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.fillStyle = "#000"; g.fillRect(0, 0, W, H);
  g.setTransform(W / round, 0, 0, -H / wall.tall, 0, H);             // from here on: mm, y up from the bottom edge
  g.beginPath(); g.rect(-round, -1, 3 * round, wall.cut + 1); g.clip();
  g.fillStyle = "#fff";
  for (const outline of outlines(spec, round, wall.cut)) for (const lap of [-round, 0, round]) {      // drawn on the laps either side too, so openings join across the seam
    g.beginPath(); outline.forEach(([x, y], i) => g[i ? "lineTo" : "moveTo"](x + lap, y)); g.closePath(); g.fill();
  }
  const px = g.getImageData(0, 0, W, H).data, data = new Uint8Array(W * H * 2), sums = new Uint32Array(W + 1);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const open = px[((H - 1 - j) * W + i) * 4]; data[(j * W + i) * 2] = open; data[(j * W + i) * 2 + 1] = 255 - open; }      // row 0 is the bottom edge; red: how open, green: how solid
  for (let i = 0; i < W; i++) { let open = 0; for (let j = 0; j < H && !open; j++) open = data[(j * W + i) * 2] ? 1 : 0; sums[i + 1] = sums[i] + open; }
  const texture = new THREE.DataTexture(data, W, H, THREE.RGFormat, THREE.UnsignedByteType);      // red for the light's shader; green for the drawn wall's alphaMap (a material reads green, and draws where it is high)
  texture.wrapS = THREE.RepeatWrapping; texture.wrapT = THREE.ClampToEdgeWrapping; texture.minFilter = texture.magFilter = THREE.LinearFilter; texture.generateMipmaps = false; texture.needsUpdate = true;
  const upTo = (i) => Math.floor(i / W) * sums[W] + sums[((i % W) + W) % W];      // open columns before column i, counting on round and round
  return {
    texture,
    /** How open the wall is at u turns round, v of the way up: 0 solid .. 1 open. */
    at: (u, v) => data[(Math.min(H - 1, Math.max(0, Math.floor(v * H))) * W + Math.floor((u - Math.floor(u)) * W)) * 2] / 255,
    /** Whether the wall is open at any height anywhere from u0 to u1 turns round (never says no when it is). */
    any: (u0, u1) => upTo(Math.ceil(u1 * W) + 2) - upTo(Math.floor(u0 * W) - 1) > 0,
    dispose: () => texture.dispose(),
  };
}
