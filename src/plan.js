// Orbit as a BuildPlan (studio-systems' geometry contract, packages/configurator-core/src/buildplan.ts): a flat list of
// parts in cm. X = width, Y = depth from the front, Z = up. Every part is a sheet: its outline in its own X-Y, its
// thickness in its own Z, stood up with ONE turn (the render engine and the Fusion importer apply three turns in
// different orders, so no part here turns about more than one axis).
//
// Everything here is from the brief Tom added on 2026-12-15 ("Claude Code Orbit Update .zip", orbit-renderer-handoff/README.md)
// and its data file, copied unchanged to ./orbit/orbit-options.json. Tom, 2026-12-15: "we are keeping the nema, replace
// everything else." So the motor is his NEMA 17, and the rest is the brief's.
import DATA from "./orbit/orbit-options.json";
import PARTS from "../cad/parts.json" with { type: "json" };

// ---- from the brief (mm) ----
export const BRIEF = {
  BOARD: DATA.board.width,             // 460 x 460, pale wood
  BOARD_T: PARTS.board.thick,          // 18 mm (Tom, 2026-12-16: "the 18mm board"); kept in cad/parts.json with the cuts in it the printed parts fit
  TILE: 30, TILE_T: 3,                 // iridescent (dichroic) acrylic squares, standing on one edge
  SLOT: [30.4, 3.4, 2],                // the laser-engraved slot each stands in: long, wide, deep
  RINGS: DATA.rings.count, RING_FIRST: DATA.rings.first_radius, RING_STEP: DATA.rings.spacing,      // 27 rings, radius 40 to 192
  RING_LINE: 0.5,                      // "lines about 0.5 mm wide"
  DOTS: DATA.dots_per_ring, DOT: 3,    // 12 month dots a ring, "each about 3 mm across"
  DOT_STEPS: DATA.dot_patterns,        // degrees a ring's dots step on from the ring inside it, by pattern
  LEDS: 12, LED_R: 31, LED_Z: 14,      // 12 LEDs facing out, on a circle of "about radius 31", their middle 14 mm above the board
  LED_FAN: 120,                        // "Each LED lights a fan about 120 degrees wide"
  NOTCHES: [12, 13, 20, 27],           // "The notch count isn't decided. Make it a setting"
  PASS: 0.6,                           // "Assume a tile passes on about 60% of the light that hits it."
};
// ---- read off the brief's section diagram (diagram-1-side-section.svg, 4 px = 1 mm), which says of them:
// "Motor, mount, board and cap heights are placeholders." Heights are above the board's top surface. The printed parts' sizes
// (the brief's 70 mm cap, 4 mm notches, and the diagram's mount, holder ring, cap top and skirt) are in cad/parts.json, where
// they are designed now (./printParts.js). ----
export const DIAGRAM = {
  COLOURS: { board: "#e9dcc4", skirt: "#3a3640", top: "#ffffff", strip: "#ffb547", glow: "#ff8a00", plastic: "#f2f2f2" },      // as the diagram is coloured
};
// ---- Tom's motor (his listing, 2026-12-14): NEMA 17, body 42 x 42 x 23 mm. Its shaft as he measured it (2026-12-16: 19.65 mm
// out, 5 mm across, 4.6 mm to the flat) is in cad/parts.json with the pocket in the board it sits in. ----
export const MOTOR = { body: [42, 42, 23] };
// ---- the clear acrylic case. Tom, 2026-12-15, of the first Orbit picture: "the acrylic case is missing". The brief has no
// case, so it is the case he gave for the acrylic box (2026-12-14), built the same way round the brief's board:
// 5 mm clear acrylic, 60 mm of room in front of the board, the board held in a groove in the four side panels. ----
export const CASE = {
  T: 5,                    // clear acrylic (given)
  ART: 60,                 // room in front of the board (given, for the box)
  GROOVE: 2,               // PROPOSED, as it was for the box: depth of the groove in the acrylic that the board sits in
  BEHIND: 25,              // PROPOSED: room behind the board. He gave 20 for the box; the motor's body is 23, so 20 no longer fits
};
CASE.W = BRIEF.BOARD + 2 * CASE.T - 2 * CASE.GROOVE;                       // outside, across and up: the board plus the acrylic, less the grooves
CASE.D = CASE.T + CASE.ART + BRIEF.BOARD_T + CASE.BEHIND + CASE.T;        // outside, front to back

/** The 24 layouts, as the brief lists them. slots: [x, y, angle] of each tile on the board's face, mm from its centre
 *  (x right, y up), angle in radians anticlockwise from x. */
export const OPTIONS = Object.fromEntries(DATA.options.map((o) => [o.id, {
  id: o.id, name: o.name, dots: o.dot_pattern, fold: o.symmetry_fold, density: o.density, tiles: o.tiles, light: o.est_light_pct, inTheWay: o.est_tiles_in_the_way,
  slots: o.pieces_centre.map((p) => [p.x, p.y, (p.angle_deg * Math.PI) / 180]),
}]));
export const FIRST = DATA.options[0].id;
export const PATTERN_NAMES = { golden: "Golden", spiral: "Spiral", spiral2: "Tight spiral", phi: "Phi" };
/** The option with this dot pattern, symmetry and density. */
export const optionId = (dots, fold, density) => `opt-${dots}-${fold}-${density}`;

const IRIDESCENT = "3 mm iridescent acrylic", WOOD = "18 mm pale wood (birch or maple)", CLEAR = "5 mm clear acrylic";
const rect = (a, b) => [[0, 0], [a, 0], [a, b], [0, b]];
const deg = (r) => (r * 180) / Math.PI;

/** The case, the board and its tiles for one of the layouts. `explode` on a part (cm, plan axes) is where the viewer pulls it to; it is not part of the contract. */
export function makePlan(id) {
  const o = OPTIONS[id], B = BRIEF.BOARD / 10, BT = BRIEF.BOARD_T / 10, FIN = BRIEF.TILE / 10, FIN_T = BRIEF.TILE_T / 10, [SL, SW, SD] = BRIEF.SLOT.map((v) => v / 10);
  const T = CASE.T / 10, G = CASE.GROOVE / 10, ART = CASE.ART / 10, W = CASE.W / 10, D = CASE.D / 10;
  const FRONT = T + ART;                      // where the board's front face is, along the plan's Y
  const side = D - 2 * T;                     // depth of the four side panels, which sit between front and back
  const in0 = T - G;                          // where the board starts, across and up: in the grooves
  const sheet = (pid, name, profile, height, position, rotationDeg, material, meta) =>
    ({ id: pid, name, kind: "panel", solid: { kind: "extrude", profile, height }, transform: { position, rotationDeg }, material, meta });
  const clear = (explode, cuts) => ({ board: CLEAR, thicknessMm: CASE.T, surface: "clear", group: "Case", explode, ...(cuts ? { cuts } : {}) });
  const parts = [
    sheet("front", "Front panel", rect(W, W), T, [0, T, 0], [90, 0, 0], "#cfe6ee", clear([0, -30, 0])),
    sheet("back", "Back panel", rect(W, W), T, [0, D, 0], [90, 0, 0], "#cfe6ee", clear([0, 14, 0])),
    sheet("top", "Top panel", rect(W, side), T, [0, T, W - T], [0, 0, 0], "#cfe6ee", clear([0, 0, 10], [{ pos: [in0, ART, 0], size: [B, BT, G] }])),
    sheet("bottom", "Bottom panel", rect(W, side), T, [0, T, 0], [0, 0, 0], "#cfe6ee", clear([0, 0, -10], [{ pos: [in0, ART, T - G], size: [B, BT, G] }])),
    sheet("left", "Left panel", rect(W - 2 * T, side), T, [0, T, W - T], [0, 90, 0], "#cfe6ee", clear([-10, 0, 0], [{ pos: [0, ART, T - G], size: [W - 2 * T, BT, G] }])),
    sheet("right", "Right panel", rect(W - 2 * T, side), T, [W - T, T, W - T], [0, 90, 0], "#cfe6ee", clear([10, 0, 0], [{ pos: [0, ART, 0], size: [W - 2 * T, BT, G] }])),
    sheet("board", "Board", rect(B, B), BT, [in0, FRONT + BT, in0], [90, 0, 0], DIAGRAM.COLOURS.board, {
      board: WOOD, thicknessMm: BRIEF.BOARD_T, surface: "matte", group: "Board", explode: [0, 0, 0],
      // engraved in the front face, not cut (the board's own x, y; cm), for the viewer and the laser file: ring k (from 0) has radius
      // first + k * step, and its 12 dots sit at bearings (m * 30 + k * dotStep) degrees clockwise from 12 o'clock
      engrave: { centre: [B / 2, B / 2], first: BRIEF.RING_FIRST / 10, step: BRIEF.RING_STEP / 10, count: BRIEF.RINGS, line: BRIEF.RING_LINE / 10,
        dot: { across: BRIEF.DOT / 10, each: BRIEF.DOTS, stepDeg: BRIEF.DOT_STEPS[o.dots] } },
      // one slot per tile, in the front face (the board's own z = its thickness; its front face is z = BT)
      cuts: o.slots.map(([x, y, a]) => ({ pos: [B / 2 + x / 10 - SL / 2, B / 2 + y / 10 - SW / 2, BT - SD], size: [SL, SW, SD], rot: a })),
    }),
    // each tile: its outline is length x depth, its own z is its 3 mm; one turn about the depth axis lays its length along its slot
    ...o.slots.map(([x, y, a], i) => {
      const b = -a, cx = in0 + B / 2 + x / 10, cz = in0 + B / 2 + y / 10, cy = FRONT + SD - FIN / 2, lx = FIN / 2, lz = FIN_T / 2;
      return sheet(`sq-${String(i + 1).padStart(2, "0")}`, `Tile ${i + 1}`, rect(FIN, FIN), FIN_T,
        [cx - (lx * Math.cos(b) + lz * Math.sin(b)), cy - FIN / 2, cz - (-lx * Math.sin(b) + lz * Math.cos(b))], [0, deg(b), 0], "#c9b8ff",
        { board: IRIDESCENT, thicknessMm: BRIEF.TILE_T, surface: "iridescent", group: "Tiles", explode: [0, -7, 0] });
    }),
  ];
  return { contractVersion: "0.1.0", productId: `orbit-${id}`, productVersion: "draft 2026-12-15", units: "cm", bbox: { min: [0, 0, 0], max: [W, D, W] }, parts };
}
