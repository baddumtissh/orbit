// The LEDs' light on the board, worked out outright in the board's own shader - no path tracing.
//
// The brief (2026-12-15): 12 LEDs stand still on a ring in the middle, each lighting a fan straight out; a cap with a
// skirt turns round them, so light gets out only through the openings cut in it (./capMask.js), as beams that sweep. The tiles are flat and
// an LED is close to a point, so for a point P on the board the light reaching it is a short sum, per pixel, every frame:
//   direct      the LED's fan on P, if the line from the LED to P goes out through a notch, less what each tile between
//               them holds back: what passes a tile is tinted;
//   reflected   for each tile, the LED mirrored in the tile's plane shines on P if the line from that mirror image to P
//               goes through the tile (a flat mirror throws exactly this patch) and the line from the LED to the tile
//               goes out through a notch; tinted by what the film reflects.
// First order only: a reflected beam is not followed through further tiles.
//
// The dichroic film is a stand-in, not measured from Tom's sheet: it reflects a band of colour that moves with the angle
// the light meets it at, and passes the rest, so the two colours are complementary (the brief's words). FILM.reflect is
// set so that a tile passes on 60 % of white light, the brief's figure. Every tile is the same film; colours differ by angle.
// Everything here is in the board's own frame, cm: x, y across its face, z out of the face (the face is z = faceZ).
import * as THREE from "three";

export const FILM = { hue: 0.55, shift: 0.9, reflect: 0.8, pass: 1 };      // band at face-on, how far it moves by grazing, share reflected at the band's peak (0.8: 60 % of white passes), share of the rest that passes
export const LED_MAX = 24;       // the LEDs the shader is built for: two rings of 12 (Tom, 2026-12-15: "two rings of leds one above the other")
const LED_GAIN = 400;            // light strength at 100 % (a value that exposes well under the studio rig, not a measured one)
const EDGE_SOFT = 0.07;          // softness of a patch's edge, as a share of the tile's half size
const INNER = 0.9;               // the fan is at full strength inside this share of its angle
const TILE_CATCH = [14, 1.2];    // how strongly a tile in a beam lights up itself, in its own colour, and the most it does: a stand-in for its edges and surface catching the light
// Tom, 2026-12-14: "can we also have the light coming out the sides of the acrylic case" and "have it mounted onto a wall behind so
// we can see the rays continuing": the same sum is done for a point on the wall and on the case's clear side panels. Light gets
// to the wall only past the board's edge and loses a little going through the clear side (ACRYLIC_PASS); a clear panel shows a
// faint patch where a beam goes through it (PANEL_SCATTER: a stand-in for what its surfaces scatter).
const ACRYLIC_PASS = 0.92;       // share of light a clear 5 mm sheet lets through, met square on (clear acrylic's usual figure)
const PANEL_SCATTER = 0.02;      // share of the light meeting a clear panel that it scatters to the eye; a stand-in
const BAKE = { face: [640, 640], bounce: [224, 224], wall: [384, 288], panel: 256, least: 16 };      // texels of each surface's picture of its light (the panels: along their longer side)
// Tom, 2026-12-15: "add the one way film as an option" (one way privacy film on the inside faces of the acrylic). With the film on,
// the case's four sides and its front are mirrors to the light inside: the board is lit a second time by each LED as seen in each of
// the five (the same sum, done for the point's mirror image), times the share the film reflects; and the wall gets only the share the
// film lets through. One bounce only, and the bounced light is not followed through the tiles after it turns.
const ENGRAVED = 0.72;           // engraving is drawn as the wood times this (the brief: "just a little darker than the wood")

const GLSL = (n, two) => /* glsl */`
  #define LED_SQUARES ${n}
  #define LED_PANEL ${two ? 1 : 0}
  #define LED_MAX ${LED_MAX}
  uniform vec3 ledPos[LED_MAX]; uniform vec3 ledDir[LED_MAX]; uniform vec3 ledColor[LED_MAX]; uniform int ledCount;
  uniform float ledCosOuter, ledCosInner, ledFaceZ, ledLift, ledOn;
  uniform vec2 ledSqHalf, ledSlab; uniform vec4 ledFilm;
  // the tiles, and each LED's list of them, are kept in one small picture and not as uniforms (a phone allows few uniforms):
  // column k of rows 0, 1, 2 is tile k's middle, the way it runs and the way it faces; row 3 + l is LED l's list of tiles
  uniform highp sampler2D ledData; uniform int ledLitN[LED_MAX];
  vec3 ledSqC(int k) { return texelFetch(ledData, ivec2(k, 0), 0).xyz; }
  vec3 ledSqU(int k) { return texelFetch(ledData, ivec2(k, 1), 0).xyz; }
  vec3 ledSqN(int k) { return texelFetch(ledData, ivec2(k, 2), 0).xyz; }
  int ledLitK(int l, int q) { return int(texelFetch(ledData, ivec2(q, 3 + l), 0).x + 0.5); }
  uniform vec4 ledCap;        // the cap's skirt: centre x, y, radius, how far it has turned
  uniform vec4 ledNotch;      // x: 1 with the cap in the light's way (0: no cap); z, w: the skirt's bottom edge and the underside of the cap's top (z)
  uniform sampler2D ledMask;  // the skirt's openings: across is once round, up is the bottom edge to the top; 1 where it is cut away (./capMask.js)
  uniform vec4 ledSleeve;     // a fixed sleeve outside the cap: radius (0: none), the top of its solid foot (z), its top (z)
  uniform sampler2D ledSleeveMask;
  vec3 ledBand(float cosIn) { return ledFilm.z * (0.5 + 0.5 * cos(6.2831853 * (ledFilm.x + ledFilm.y * (1.0 - cosIn) + vec3(0.0, 0.33, 0.67)))); }
  // how much of tile k the line O -> O + D passes through (0 none .. 1 well inside), the cosine it meets it at, and where along the line
  float ledCross(vec3 O, vec3 D, int k, out float cosIn, out float t) {
    vec3 n = ledSqN(k), c = ledSqC(k) + vec3(0.0, 0.0, ledLift);
    float dn = dot(D, n);
    cosIn = 0.0; t = 0.0;
    if (abs(dn) < 1e-6) return 0.0;
    t = dot(c - O, n) / dn;
    if (t <= 0.001 || t >= 0.999) return 0.0;
    vec3 h = O + t * D - c;
    cosIn = abs(dn) / length(D);
    return clamp((1.0 - abs(dot(h, ledSqU(k))) / ledSqHalf.x) / ${EDGE_SOFT.toFixed(3)}, 0.0, 1.0) * clamp((1.0 - abs(h.z) / ledSqHalf.y) / ${EDGE_SOFT.toFixed(3)}, 0.0, 1.0);
  }
  // where the line from L along D leaves a wall of radius r round the cap's centre: how far along it (1 = at the point lit), and the angle round
  float ledMeet(vec3 L, vec3 D, float r, out float turn) {
    vec2 a = L.xy - ledCap.xy, d = D.xy;
    float qa = dot(d, d), qb = dot(a, d), qc = dot(a, a) - r * r;
    turn = 0.0;
    if (qa < 1e-10) return 2.0;
    float t = (-qb + sqrt(max(qb * qb - qa * qc, 0.0))) / qa;
    vec2 x = a + t * d;
    turn = atan(x.y, x.x);
    return t;
  }
  // how much of the light leaving an LED at L towards L + D gets out: all of it under the skirt's bottom edge or through an
  // opening, none through the solid skirt or the cap's top; then the same again through the fixed sleeve, where there is one
  float ledGate(vec3 L, vec3 D) {
    float open = 1.0, turn, t;
    if (ledNotch.x > 0.5) {
      t = ledMeet(L, D, ledCap.z, turn);
      if (t < 1.0) {                                               // (otherwise the point lit is inside the cap)
        float z = L.z + t * D.z;
        if (z > ledNotch.w) return 0.0;
        if (z >= ledNotch.z) open = textureLod(ledMask, vec2((turn - ledCap.w) / 6.2831853, (z - ledNotch.z) / (ledNotch.w - ledNotch.z)), 0.0).r;
      }
    }
    if (open > 0.0 && ledSleeve.x > 0.0) {
      t = ledMeet(L, D, ledSleeve.x, turn);
      if (t < 1.0) {
        float z = L.z + t * D.z;
        if (z < ledSleeve.y) return 0.0;                           // its solid foot
        if (z <= ledSleeve.z) open *= textureLod(ledSleeveMask, vec2(turn / 6.2831853, (z - ledSleeve.y) / (ledSleeve.z - ledSleeve.y)), 0.0).r;
      }
    }
    return open;
  }
  // 0 where the board stands between A (in front of its face) and P (behind its face)
  float ledOpen(vec3 A, vec3 P) {
    if (P.z >= ledFaceZ - 0.001) return 1.0;
    if (A.z <= ledFaceZ) return 0.0;
    vec3 X = A + (P - A) * ((ledFaceZ - A.z) / (P.z - A.z));
    return (X.x > 0.0 && X.x < ledSlab.x && X.y > 0.0 && X.y < ledSlab.y) ? 0.0 : 1.0;
  }
  // how squarely light travelling along dirn meets a surface facing N (a clear panel is lit from either side)
  float ledFall(vec3 dirn, vec3 N) {
    #if LED_PANEL
      return abs(dot(dirn, N));
    #else
      return max(-dot(dirn, N), 0.0);
    #endif
  }
  float ledBeam(float c) { return smoothstep(ledCosOuter, ledCosInner, c); }  // how strong the light is at the cosine c off the LED's aim
  // LED l's light at P on a surface facing N, for a colour of 1
  vec3 ledOne(int l, vec3 P, vec3 N) {
    vec3 sum = vec3(0.0), L = ledPos[l], d = P - L;
    float d2 = max(dot(d, d), 1e-6), ci, t;
    vec3 dir = d * inversesqrt(d2);
    float cone = ledBeam(dot(dir, ledDir[l])), down = cone > 0.0 ? ledFall(dir, N) * ledOpen(L, P) : 0.0;
    if (down > 0.0) {
      float gate = ledGate(L, d);
      if (gate > 0.0) {
        vec3 through = vec3(1.0);
        for (int q = 0; q < ledLitN[l]; q++) { int k = ledLitK(l, q); float cover = ledCross(L, d, k, ci, t); if (cover > 0.0) through *= mix(vec3(1.0), ledFilm.w * (1.0 - ledBand(ci)), cover); }
        sum += through * cone * down * gate / d2;
      }
    }
    for (int q = 0; q < ledLitN[l]; q++) {
      int k = ledLitK(l, q);
      vec3 n = ledSqN(k), c = ledSqC(k) + vec3(0.0, 0.0, ledLift);
      float sL = dot(L - c, n);
      // the tile throws the fan as if it came from the LED's mirror image, along the fan's mirrored aim: outside that, nothing (most pixels stop here)
      vec3 image = L - 2.0 * sL * n, dm = P - image;
      float along = dot(dm, ledDir[l] - 2.0 * dot(ledDir[l], n) * n), far = length(dm);
      if (along < ledCosOuter * far) continue;
      if (sL * dot(P - c, n) <= 0.0) continue;                     // a mirror lights only its own side
      float cover = ledCross(image, dm, k, ci, t);
      if (cover <= 0.0) continue;
      vec3 H = image + t * dm;                                     // where on the tile the light turns
      float gate = ledGate(L, H - L);
      if (gate <= 0.0) continue;
      float dm2 = dot(dm, dm);
      sum += ledBand(ci) * cover * ledBeam(along / far) * gate * ledFall(dm * inversesqrt(dm2), N) * ledOpen(H, P) / dm2;
    }
    return sum;
  }
  vec3 ledLight(vec3 P, vec3 N) {
    vec3 sum = vec3(0.0);
    for (int l = 0; l < ledCount; l++) if (ledColor[l].r + ledColor[l].g + ledColor[l].b > 0.0) sum += ledColor[l] * ledOne(l, P, N);
    return sum;
  }
`;
// The engraving, drawn in the board's shader: 27 rings and the 12 month dots on each. Ring k (from 0) has radius first + k * step;
// its dots sit at bearings m * 30 degrees + k * (the pattern's step), clockwise from 12 o'clock. How much of a pixel is engraved, 0..1.
const ENGRAVE = /* glsl */`
  uniform vec4 ledRings;      // centre x, y, the first ring's radius, how far apart
  uniform vec4 ledMarks;      // how many rings, the line's width, a dot's radius, the dots' step from ring to ring (radians)
  float ledEngraved(vec2 p) {
    float r = length(p), soft = max(fwidth(r), 1e-5), k = clamp(floor((r - ledRings.z) / ledRings.w + 0.5), 0.0, ledMarks.x - 1.0), rk = ledRings.z + k * ledRings.w;
    float mark = clamp((0.5 * ledMarks.y - abs(r - rk)) / soft + 0.5, 0.0, 1.0) * min(1.0, ledMarks.y / soft);
    if (ledMarks.z > 0.0) {
      float turn = k * ledMarks.w, b = floor((atan(p.x, p.y) - turn) / 0.5235988 + 0.5) * 0.5235988 + turn;
      mark = max(mark, 1.0 - smoothstep(ledMarks.z - soft, ledMarks.z + soft, length(p - rk * vec2(sin(b), cos(b)))));
    }
    return mark;
  }
`;

/** What the lit surfaces' shaders need, for the slots in the board's face. slots: [{ x, y, angle }] in the board's frame (cm);
 *  half: half the length and half the standing height of a tile; slab: the face's width and height. */
export function ledSetup(slots, faceZ, half, slab) {
  const n = slots.length, v = () => new THREE.Vector3(), each = () => Array.from({ length: LED_MAX }, v);
  // the tiles as they stand: each one's middle, the way it runs, the way it faces
  const tiles = { c: slots.map((s) => new THREE.Vector3(s.x, s.y, faceZ + half[1])), u: slots.map((s) => new THREE.Vector3(Math.cos(s.angle), Math.sin(s.angle), 0)), n: slots.map((s) => new THREE.Vector3(-Math.sin(s.angle), Math.cos(s.angle), 0)) };
  // ... and as the shader reads them, with each LED's list of tiles under them (see GLSL): one float picture, n wide
  const wide = Math.max(n, 1), cells = new Float32Array(wide * (3 + LED_MAX) * 4), data = new THREE.DataTexture(cells, wide, 3 + LED_MAX, THREE.RGBAFormat, THREE.FloatType);
  data.minFilter = data.magFilter = THREE.NearestFilter; data.generateMipmaps = false;
  [tiles.c, tiles.u, tiles.n].forEach((list, rowAt) => list.forEach((q, k) => cells.set([q.x, q.y, q.z, 0], (rowAt * wide + k) * 4)));
  data.needsUpdate = true;
  /** LED l's list of tiles, for the shader. */
  const list = (l, ks) => { ks.forEach((k, q) => { cells[((3 + l) * wide + q) * 4] = k; }); uniforms.ledLitN.value[l] = ks.length; data.needsUpdate = true; };
  const blank = new THREE.DataTexture(new Uint8Array([255, 255]), 1, 1, THREE.RGFormat, THREE.UnsignedByteType); blank.needsUpdate = true;      // stands in until a wall's picture is given
  const uniforms = {
    ledPos: { value: each() }, ledDir: { value: each() }, ledColor: { value: each() }, ledCount: { value: 0 },
    ledCosOuter: { value: 0 }, ledCosInner: { value: 0 }, ledCap: { value: new THREE.Vector4() }, ledNotch: { value: new THREE.Vector4() }, ledMask: { value: blank }, ledSleeve: { value: new THREE.Vector4() }, ledSleeveMask: { value: blank },
    ledData: { value: data }, ledLitN: { value: new Int32Array(LED_MAX) },
    ledFaceZ: { value: faceZ }, ledLift: { value: 0 }, ledOn: { value: 0 }, ledSlab: { value: new THREE.Vector2(slab[0], slab[1]) }, ledToFace: { value: new THREE.Matrix4() },
    ledRings: { value: new THREE.Vector4(0, 0, 1, 1) }, ledMarks: { value: new THREE.Vector4() },
    ledGlass: { value: new THREE.Vector4(1, 0, 0, 0) },      // the one way film: the share of light it lets out (1: no film), the share its inside face reflects (0: no film)
    ledBox: { value: new THREE.Vector4() }, ledFront: { value: 0 },      // the case's inside faces: its sides at x0, y0, x1, y1, and its front at this z
    ledSqHalf: { value: new THREE.Vector2(half[0], half[1]) }, ledFilm: { value: new THREE.Vector4(FILM.hue, FILM.shift, FILM.reflect, FILM.pass) },
  };
  // The sum is not done for every pixel of the screen. Once a frame it is done for a picture of each lit surface (the board's
  // face, the wall, each clear side of the case), and the surfaces' own shaders read their light from that picture. The cost is
  // then the same however big the screen is, which is what lets two rings of LEDs run on a phone. A beam's edge is as sharp as
  // the picture is fine: BAKE gives the texels (the face's are 0.7 mm).
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), stage = new THREE.Scene(), eye = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  quad.frustumCulled = false; stage.add(quad);
  const rect = { rectO: { value: v() }, rectU: { value: v() }, rectV: { value: v() }, rectN: { value: v() } };
  const maker = (two) => new THREE.ShaderMaterial({ uniforms: { ...uniforms, ...rect }, vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }", depthTest: false, depthWrite: false,
    fragmentShader: GLSL(n, two) + "\nuniform vec3 rectO, rectU, rectV, rectN; varying vec2 vUv;\nvoid main() { gl_FragColor = vec4(ledLight(rectO + vUv.x * rectU + vUv.y * rectV, rectN), 1.0); }" });
  const make = { one: maker(false), two: maker(true) }, surfaces = [], state = { fresh: false, gone: false };
  // the light that comes back off the film: the sum at the point's mirror image in each of the case's four sides and its front
  make.bounce = new THREE.ShaderMaterial({ uniforms: { ...uniforms, ...rect }, vertexShader: make.one.vertexShader, depthTest: false, depthWrite: false,
    fragmentShader: GLSL(n, false) + `
      uniform vec3 rectO, rectU, rectV, rectN; uniform vec4 ledBox; uniform float ledFront; varying vec2 vUv;
      void main() {
        vec3 P = rectO + vUv.x * rectU + vUv.y * rectV, N = rectN, acrossX = vec3(-N.x, N.yz), acrossY = vec3(N.x, -N.y, N.z);
        vec3 sum = ledLight(vec3(2.0 * ledBox.x - P.x, P.yz), acrossX) + ledLight(vec3(2.0 * ledBox.z - P.x, P.yz), acrossX)
          + ledLight(vec3(P.x, 2.0 * ledBox.y - P.y, P.z), acrossY) + ledLight(vec3(P.x, 2.0 * ledBox.w - P.y, P.z), acrossY)
          + ledLight(vec3(P.xy, 2.0 * ledFront - P.z), vec3(N.xy, -N.z));
        gl_FragColor = vec4(sum, 1.0);
      }` });
  /** Where a surface lies, as a rectangle in the board's frame: a corner, its two edges, the way it faces; and its picture's size. */
  const place = (f) => {
    if (f.kind === "face" || f.kind === "bounce") return { o: new THREE.Vector3(0, 0, faceZ), u: new THREE.Vector3(slab[0], 0, 0), v: new THREE.Vector3(0, slab[1], 0), n: new THREE.Vector3(0, 0, 1), px: BAKE[f.kind] };
    const g = f.mesh.geometry; if (!g.boundingBox) g.computeBoundingBox();
    f.mesh.updateWorldMatrix(true, false);
    const m = uniforms.ledToFace.value.clone().multiply(f.mesh.matrixWorld), lo = g.boundingBox.min, size = g.boundingBox.getSize(new THREE.Vector3()).toArray();
    const thin = size.indexOf(Math.min(...size)), [a, b] = [0, 1, 2].filter((i) => i !== thin);      // a sheet: the rectangle through the middle of its thickness
    const corner = lo.clone().setComponent(thin, lo.getComponent(thin) + size[thin] / 2), o = corner.clone().applyMatrix4(m);
    const u = corner.clone().setComponent(a, corner.getComponent(a) + size[a]).applyMatrix4(m).sub(o), w = corner.clone().setComponent(b, corner.getComponent(b) + size[b]).applyMatrix4(m).sub(o);
    const nrm = new THREE.Vector3().crossVectors(u, w).normalize(); if (f.kind === "wall" && nrm.z < 0) nrm.negate();
    const lu = u.length(), lw = w.length(), most = Math.max(lu, lw), across = (l) => Math.max(BAKE.least, Math.round((BAKE.panel * l) / most));
    return { o, u, v: w, n: nrm, px: f.kind === "wall" ? (lu >= lw ? BAKE.wall : [BAKE.wall[1], BAKE.wall[0]]) : [across(lu), across(lw)] };
  };
  /** Makes this frame's pictures. Called as the first lit surface is about to be drawn (it needs the renderer), once a frame. */
  const bake = (renderer, camera) => {
    if (!state.fresh || state.gone) return;
    state.fresh = false;
    const was = { target: renderer.getRenderTarget(), face: renderer.getActiveCubeFace(), mip: renderer.getActiveMipmapLevel(), xr: renderer.xr.enabled, shadows: renderer.shadowMap.autoUpdate };
    renderer.xr.enabled = false; renderer.shadowMap.autoUpdate = false;
    for (const f of surfaces) {
      if (!f.mesh.visible || (f.kind === "bounce" && uniforms.ledGlass.value.y <= 0)) continue;
      const r = place(f);
      if (!f.target || f.target.width !== r.px[0] || f.target.height !== r.px[1]) {
        if (f.target) f.target.dispose();
        f.target = new THREE.WebGLRenderTarget(r.px[0], r.px[1], { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
        f.own[f.kind === "bounce" ? "ledBounce" : "ledMap"].value = f.target.texture;
      }
      f.own.ledRectO.value.copy(r.o); f.own.ledRectU.value.copy(r.u).divideScalar(r.u.lengthSq()); f.own.ledRectV.value.copy(r.v).divideScalar(r.v.lengthSq());
      rect.rectO.value.copy(r.o); rect.rectU.value.copy(r.u); rect.rectV.value.copy(r.v); rect.rectN.value.copy(r.n);
      quad.material = f.kind === "panel" ? make.two : f.kind === "bounce" ? make.bounce : make.one;
      renderer.setRenderTarget(f.target); renderer.render(stage, eye);
    }
    renderer.xr.enabled = was.xr; renderer.shadowMap.autoUpdate = was.shadows; renderer.setRenderTarget(was.target, was.face, was.mip);
    if (camera && camera.viewport !== undefined) renderer.state.viewport(camera.viewport);
  };
  /** Adds the LEDs' light to a mesh's material (the material's own shading is kept: this is added to what it already does).
   *  kind: "face" the board (its front face only, with the engraving), "wall" the wall behind the case, "panel" a clear panel of the case. */
  const SHINE = "uniform sampler2D ledMap, ledBounce; uniform vec3 ledRectO, ledRectU, ledRectV; uniform float ledOn, ledFaceZ; uniform vec4 ledGlass;\n  vec3 ledShine() { vec3 q = vLedLocal - ledRectO; return texture2D(ledMap, vec2(dot(q, ledRectU), dot(q, ledRectV))).rgb; }\n  vec3 ledBounced() { vec3 q = vLedLocal - ledRectO; return texture2D(ledBounce, vec2(dot(q, ledRectU), dot(q, ledRectV))).rgb; }\n";
  const ADD = {
    face: "if (ledOn > 0.5 && vLedLocal.z > ledFaceZ - 0.001) { vec3 ledLit = ledShine(); if (ledGlass.y > 0.0) ledLit += ledGlass.y * ledBounced(); reflectedLight.directDiffuse += ledLit * BRDF_Lambert(material.diffuseColor); }",
    wall: `if (ledOn > 0.5) reflectedLight.directDiffuse += ledShine() * ${ACRYLIC_PASS.toFixed(3)} * ledGlass.x * BRDF_Lambert(material.diffuseColor);`,
    panel: `if (ledOn > 0.5) totalEmissiveRadiance += ledShine() * ${PANEL_SCATTER.toFixed(4)} / max(diffuseColor.a, 0.01);`,      // (the panel is drawn nearly see-through: its patch is not)
  };
  const dress = (mesh, kind) => {
    const material = mesh.material, own = { ledMap: { value: null }, ledBounce: { value: null }, ledRectO: { value: v() }, ledRectU: { value: v() }, ledRectV: { value: v() } };
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { ledToFace: uniforms.ledToFace, ledOn: uniforms.ledOn, ledFaceZ: uniforms.ledFaceZ, ledRings: uniforms.ledRings, ledMarks: uniforms.ledMarks, ledGlass: uniforms.ledGlass }, own);
      shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nuniform mat4 ledToFace; varying vec3 vLedLocal;").replace("#include <begin_vertex>", "#include <begin_vertex>\nvLedLocal = (ledToFace * modelMatrix * vec4(position, 1.0)).xyz;");
      if (kind === "face") shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>
        if (vLedLocal.z > ledFaceZ - 0.001) diffuseColor.rgb *= mix(1.0, ${ENGRAVED.toFixed(2)}, ledEngraved(vLedLocal.xy - ledRings.xy));`);
      shader.fragmentShader = shader.fragmentShader.replace("void main() {", "varying vec3 vLedLocal;\n" + SHINE + (kind === "face" ? ENGRAVE : "") + "\nvoid main() {").replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\n" + ADD[kind]);
    };
    material.customProgramCacheKey = () => `orbit-${kind}`;
    material.needsUpdate = true;
    surfaces.push({ mesh, kind, own, target: null });
    if (kind === "face") surfaces.push({ mesh, kind: "bounce", own, target: null });      // what comes back to the board off the one way film, when it is on
    mesh.onBeforeRender = (renderer, scene, camera) => bake(renderer, camera);
  };
  /** The engraving: `e` is the board's meta.engrave (cm, the board's frame). */
  const engrave = (e) => {
    uniforms.ledRings.value.set(e.centre[0], e.centre[1], e.first, e.step);
    uniforms.ledMarks.value.set(e.count, e.line, e.dot.across / 2, (e.dot.stepDeg * Math.PI) / 180);
  };
  /** The tiles a fan from `pos` along `dir` reaches: their numbers. */
  const reach = Math.hypot(half[0], half[1]), to = v();
  const reached = (pos, dir, halfAngle, lift) => {
    const list = [];
    for (let k = 0; k < n; k++) {
      to.copy(tiles.c[k]); to.z += lift; to.sub(pos);
      const far = to.length();
      if (far <= reach || Math.acos(THREE.MathUtils.clamp(to.dot(dir) / far, -1, 1)) - Math.asin(reach / far) <= halfAngle) list.push(k);
    }
    return list;
  };
  return { uniforms, dress, engrave, reached, list, tiles, slots, faceZ, half, key: "", fans: [], mask: null, sleeve: null, state, dispose: () => { state.gone = true; data.dispose(); blank.dispose(); make.one.dispose(); make.two.dispose(); make.bounce.dispose(); quad.geometry.dispose(); for (const f of surfaces) { if (f.target) f.target.dispose(); f.mesh.onBeforeRender = () => {}; } } };
}

const TURN = 2 * Math.PI;
/** Where the line from L along (dx, dy) leaves a wall of radius r round the cap's centre: how far along it (1 = at the point lit), and the angle round. */
function leaves(cap, L, dx, dy, r) {
  const ax = L.x - cap.x, ay = L.y - cap.y, qa = dx * dx + dy * dy, qb = ax * dx + ay * dy, qc = ax * ax + ay * ay - r * r;
  if (qa < 1e-10) return [2, 0];
  const t = (-qb + Math.sqrt(Math.max(qb * qb - qa * qc, 0))) / qa;
  return [t, Math.atan2(ay + t * dy, ax + t * dx)];
}
/** The same gate as the shader's ledGate, for the tiles' own glow: 1 where light from L towards L + D gets out. */
function gate(led, L, D) {
  const u = led.uniforms, cap = u.ledCap.value, nt = u.ledNotch.value, sl = u.ledSleeve.value;
  let open = 1;
  if (nt.x > 0.5) {
    const [t, at] = leaves(cap, L, D.x, D.y, cap.z);
    if (t < 1) { const z = L.z + t * D.z; if (z > nt.w) return 0; if (z >= nt.z) open = led.mask.at((at - cap.w) / TURN, (z - nt.z) / (nt.w - nt.z)); }
  }
  if (open > 0 && sl.x > 0) {
    const [t, at] = leaves(cap, L, D.x, D.y, sl.x);
    if (t < 1) { const z = L.z + t * D.z; if (z < sl.y) return 0; if (z <= sl.z) open *= led.sleeve.at(at / TURN, (z - sl.y) / (sl.z - sl.y)); }
  }
  return open;
}
/** Whether any light from the LED at L can get to tile k past the skirt as it stands now (never says no when some can). foot: z of the tile's bottom edge. */
function mayReach(led, L, k, foot) {
  const u = led.uniforms, tiles = led.tiles, cap = u.ledCap.value, nt = u.ledNotch.value, c = tiles.c[k], along = tiles.u[k], hx = u.ledSqHalf.value.x;
  const [t1, p1] = leaves(cap, L, c.x - along.x * hx - L.x, c.y - along.y * hx - L.y, cap.z), [t2, p2] = leaves(cap, L, c.x + along.x * hx - L.x, c.y + along.y * hx - L.y, cap.z);
  if (t1 >= 1 || t2 >= 1) return true;                                          // the tile reaches inside the cap
  if (L.z + Math.max(t1, t2) * (foot - L.z) < nt.z) return true;               // light gets to it under the skirt's bottom edge
  let turn = p2 - p1; turn -= TURN * Math.round(turn / TURN);                   // the tile takes up the angles from p1 to p1 + turn round the cap
  return led.mask.any((Math.min(p1, p1 + turn) - cap.w) / TURN, (Math.max(p1, p1 + turn) - cap.w) / TURN);      // the skirt is cut somewhere within them
}

/** Puts the light where things are now, once a frame.
 *  led: from ledSetup. face: the board's mesh. centre: [x, y] of the rings on the face (cm).
 *  s: { colours: THREE.Color[] (a ring's LEDs, then the next ring's), perRing, intensity 0..1, on, fan (degrees), r (cm, the LEDs' circle),
 *       heights: each ring's height (cm above the face, with any lift),
 *       cap: null (no cap in the light's way) or { r, turned (radians), mask (from ./capMask.js), bottom, top } (cm; the skirt's bottom edge and the
 *            underside of the cap's top, above the face, with any lift),
 *       sleeve: null or { r, mask, bottom, top }: a fixed sleeve outside the cap (bottom: the top of its solid foot),
 *       film: null or { pass, reflect, box: [x0, y0, x1, y1], front }: one way film on the case's inside faces: the shares of light it lets
 *            through and reflects, where the four sides' inside faces are (cm, the board's frame) and how far the front's is above the face,
 *       tilesShown, tileLift (cm) }
 *  tiles: the tiles' meshes in slot order. Returns nothing; the tiles' own glow is set on their materials. */
export function ledUpdate(led, face, centre, s, tiles) {
  const u = led.uniforms, half = THREE.MathUtils.degToRad(s.fan / 2), count = s.colours.length;
  u.ledToFace.value.copy(face.matrixWorld).invert();      // every lit surface is worked out in the board's frame
  u.ledOn.value = s.on ? 1 : 0; u.ledLift.value = s.tileLift; u.ledCount.value = count;
  u.ledCosOuter.value = Math.cos(half); u.ledCosInner.value = Math.cos(half * INNER);
  for (let i = 0; i < count; i++) {                        // a ring's LED k at bearing k * 30 degrees, clockwise from 12 o'clock, facing straight out
    const b = (2 * Math.PI * ((i % s.perRing) + Math.floor(i / s.perRing) / 2)) / s.perRing,      // the upper ring staggered half a step
      out = u.ledDir.value[i].set(Math.sin(b), Math.cos(b), 0);
    u.ledPos.value[i].set(centre[0] + s.r * out.x, centre[1] + s.r * out.y, led.faceZ + s.heights[Math.floor(i / s.perRing)]);
    u.ledColor.value[i].set(s.colours[i].r, s.colours[i].g, s.colours[i].b).multiplyScalar(s.intensity * LED_GAIN);
  }
  if (s.cap) { u.ledCap.value.set(centre[0], centre[1], s.cap.r, s.cap.turned); u.ledNotch.value.set(1, 0, led.faceZ + s.cap.bottom, led.faceZ + s.cap.top); u.ledMask.value = s.cap.mask.texture; led.mask = s.cap.mask; }
  else { u.ledCap.value.set(centre[0], centre[1], 1, 0); u.ledNotch.value.set(0, 0, 0, 0); }
  if (s.sleeve) { u.ledSleeve.value.set(s.sleeve.r, led.faceZ + s.sleeve.bottom, led.faceZ + s.sleeve.top, 0); u.ledSleeveMask.value = s.sleeve.mask.texture; led.sleeve = s.sleeve.mask; }
  else u.ledSleeve.value.set(0, 0, 0, 0);
  if (s.film) { u.ledGlass.value.set(s.film.pass, s.film.reflect, 0, 0); u.ledBox.value.set(...s.film.box); u.ledFront.value = led.faceZ + s.film.front; }
  else u.ledGlass.value.set(1, 0, 0, 0);
  // the tiles each fan reaches: found again only when the LEDs or the tiles have moved ...
  const key = [count, s.r, s.heights, s.fan, s.tileLift, s.tilesShown].join("|");
  if (key !== led.key) {
    led.key = key;
    led.fans = Array.from({ length: count }, (_, i) => (s.tilesShown ? led.reached(u.ledPos.value[i], u.ledDir.value[i], half, s.tileLift) : []));
  }
  // ... and of those, every frame, the ones an opening in the skirt lets the LED's light reach now. A line from the LED that crosses a tile leaves
  // the cap where the line to some point of that tile does, so a tile wholly behind a tooth can neither be lit nor shade anything.
  for (let i = 0; i < count; i++) led.list(i, s.cap ? led.fans[i].filter((k) => mayReach(led, u.ledPos.value[i], k, led.faceZ + s.tileLift)) : led.fans[i]);
  led.state.fresh = true;                                  // this frame's pictures of the light are still to be made (see bake)
  // a tile standing in a beam lights up a little itself
  const d = new THREE.Vector3();
  tiles.forEach((mesh, k) => {
    const e = mesh.material.emissive; e.setRGB(0, 0, 0);
    if (!s.on) return;
    for (let i = 0; i < count; i++) {
      const col = s.colours[i];
      if (col.r + col.g + col.b === 0) continue;
      d.copy(led.tiles.c[k]); d.z += s.tileLift; d.sub(u.ledPos.value[i]);
      const open = gate(led, u.ledPos.value[i], d);
      if (open <= 0) continue;
      const d2 = d.lengthSq(), cone = THREE.MathUtils.smoothstep(d.normalize().dot(u.ledDir.value[i]), u.ledCosOuter.value, u.ledCosInner.value);
      if (cone > 0) { const g = Math.min((s.intensity * TILE_CATCH[0] * cone * open) / Math.max(d2, 1), TILE_CATCH[1]), sq = mesh.material.color; e.r += col.r * sq.r * g; e.g += col.g * sq.g * g; e.b += col.b * sq.b * g; }
    }
  });
}
