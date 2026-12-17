// Dimensions to check before printing (Tom, 2026-12-16: "can you add in an option to view /inspect dimensions in the viewport").
// measures(d): the sizes, mm, for the panel's list and the lines in the view. measureLines(d): the lines and their labels, cm,
// as the spinner's parts stand (z up from the board's face, r out from the shaft), turned each frame to face the camera.
import * as THREE from "three";
import { dims } from "./printParts.js";

const f = (v) => +v.toFixed(2);

/** The sizes, mm. Each: name, value, and where its line goes (r, z pairs, mm) or no line (in the list only). */
export function measures(d) {
  const k = dims(d), m = k.mount, c = k.disc, M = d.ledMount, F = M.foot, P = M.pins, W = M.wires;
  const mount = [
    { name: "Mount Ø", value: 2 * m.r1, line: [[-m.r1, m.top + 4], [m.r1, m.top + 4]], at: 0.85 },
    { name: "Mount tall", value: m.top, line: [[m.foot + 13, 0], [m.foot + 13, m.top]] },
    ...(F.thick > 0 ? [{ name: "Lip Ø", value: 2 * m.foot, line: [[-m.foot, -3], [m.foot, -3]], at: 0.15 }, { name: "Lip tall", value: F.thick, line: [[m.foot + 3, 0], [m.foot + 3, F.thick]] }] : []),
    ...(F.out > 0 ? [{ name: "Rebate deep", value: F.out }] : []),
    { name: "Strips", value: m.strip.z1 - m.strip.z0, line: [[m.foot + 8, m.strip.z0], [m.foot + 8, m.strip.z1]], from: m.strip.z0 },
    { name: "Strip wire slot", value: m.w1 - m.w0, line: [[-m.r1 - 4, m.w0], [-m.r1 - 4, m.w1]], from: m.w0, more: W.shape === "slot" ? `${W.wide} wide` : "round" },
    { name: "Ring channel Ø", value: 2 * m.ringOut, line: [[-m.ringOut, m.ringTop + 1], [m.ringOut, m.ringTop + 1]], at: 0.2 },
    { name: "Ring's inner wall Ø", value: 2 * m.ringIn },
    { name: "Ring seat, above the board", value: m.seat },
    { name: "Spindle hole Ø", value: 2 * m.bore, line: [[-m.bore, m.seat + 0.5], [m.bore, m.seat + 0.5]] },
    { name: "Dowel holes Ø", value: P.hole, more: `${P.at} mm from the middle` },
    { name: "Wall", value: m.r1 - m.r0 },
  ];
  const cap = [
    { name: "Disc Ø", value: 2 * c.r1, line: [[-c.r1, c.top + 3], [c.r1, c.top + 3]], at: 0.85 },
    { name: "Disc tall", value: c.top - c.rim, line: [[-c.r1 - 10, c.rim], [-c.r1 - 10, c.top]], from: c.rim },
    { name: "Slits", value: c.cut, line: [[-c.r1 - 4, c.rim], [-c.r1 - 4, c.rim + c.cut]], from: c.rim },
    { name: "Band above the slits", value: c.under - c.rim - c.cut },
    { name: "Front", value: c.top - c.under },
    { name: "Lining inside Ø", value: 2 * c.r0 },
    { name: "Post Ø", value: d.disc.post.across },
    { name: "Disc clear of the mount's top", value: c.under - m.top },
    { name: "Shaft into the post", value: c.tip - d.disc.post.bottom },
  ];
  for (const x of [...mount, ...cap]) x.value = f(x.value);
  return { mount, cap };
}

function label(text) {
  const px = 44, can = document.createElement("canvas"), g = can.getContext("2d");
  g.font = `600 ${px}px system-ui, sans-serif`;
  const w = Math.ceil(g.measureText(text).width) + 28, h = px + 20;
  can.width = w; can.height = h;
  g.fillStyle = "rgba(255,255,255,0.92)"; g.beginPath(); g.roundRect(0, 0, w, h, 12); g.fill();
  g.font = `600 ${px}px system-ui, sans-serif`; g.fillStyle = "#c0262d"; g.textBaseline = "middle"; g.fillText(text, 14, h / 2 + 2);
  const tex = new THREE.CanvasTexture(can); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, sizeAttenuation: false, toneMapped: false }));
  const tall = 0.02; s.scale.set((tall * w) / h, tall, 1); s.renderOrder = 1001;
  return s;
}

/** The lines and labels, cm: { mount, cap } groups (to follow those parts), dispose(). */
export function measureLines(d) {
  const all = measures(d), out = {}, made = [];
  for (const [key, list] of Object.entries(all)) {
    const group = new THREE.Group(), pts = [];
    for (const x of list) {
      if (!x.line) continue;
      const [[r0, z0], [r1, z1]] = x.line.map(([r, z]) => [r / 10, z / 10]), across = z0 === z1, t = 0.12;
      pts.push(r0, 0, z0, r1, 0, z1);
      if (across) pts.push(r0, 0, z0 - t, r0, 0, z0 + t, r1, 0, z1 - t, r1, 0, z1 + t);
      else pts.push(r0 - t, 0, z0, r0 + t, 0, z0, r1 - t, 0, z1, r1 + t, 0, z1);
      const s = label(`${x.name} ${x.value}${x.from !== undefined ? ` (from ${f(x.from)})` : ""}`);
      const at = x.at ?? 0.5; s.center.set(0.5, -0.25);      // the label just off its line, where `at` along it says
      s.position.set(r0 + (r1 - r0) * at, 0, z0 + (z1 - z0) * at); group.add(s); made.push(s);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: "#c0262d", depthTest: false, depthWrite: false, toneMapped: false }));
    lines.renderOrder = 1000; lines.frustumCulled = false; lines.raycast = () => null; group.add(lines); made.push(lines);
    lines.onBeforeRender = (renderer, scene, camera) => {      // the lines' plane faces the camera, turned about the shaft
      if (!group.parent) return;
      const p = group.parent.worldToLocal(camera.getWorldPosition(new THREE.Vector3()));
      group.rotation.z = Math.atan2(p.y, p.x) + Math.PI / 2; group.updateMatrix(); group.updateMatrixWorld(true);      // this scene does not update matrices by itself
    };
    group.traverse((o) => { o.raycast = () => null; });
    out[key] = group;
  }
  return { ...out, dispose: () => made.forEach((m) => { m.geometry?.dispose(); m.material.map?.dispose(); m.material.dispose(); }) };
}
