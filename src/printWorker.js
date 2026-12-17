// The printed parts' exact solids (./printParts.js), made away from the page so a slider never waits on them: a solid takes from
// a tenth of a second to two seconds to cut. Takes { id, design }; answers { id, parts: { cap, lining, shadeRing, mount, sleeve } }, each the
// solid's triangles (positions, cm, as the viewer draws it) with its volume and whether it is closed. The mount is made again only
// when something it is sized from changes (not the disc's openings or the sleeve).
import { discSolid, liningSolid, shadeRingSolid, mountSolid, sleeveSolid, check } from "./printParts.js";

let mount = { key: null, part: null };
const take = (g) => { g.scale(0.1, 0.1, 0.1); const positions = new Float32Array(g.attributes.position.array); return { positions, ...check(g) }; };

self.onmessage = ({ data: { id, design } }) => {
  const key = JSON.stringify({ ...design, disc: { ...design.disc, openings: null }, sleeve: null });
  if (mount.key !== key) mount = { key, part: take(mountSolid(design)) };
  const parts = { cap: take(discSolid(design)), lining: take(liningSolid(design)), shadeRing: take(shadeRingSolid(design)), mount: { ...mount.part, positions: mount.part.positions.slice() }, sleeve: design.sleeve.on ? take(sleeveSolid(design)) : null };
  self.postMessage({ id, parts }, Object.values(parts).filter(Boolean).map((p) => p.positions.buffer));
};
