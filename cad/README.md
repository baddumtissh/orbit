# Orbit: the 3D printed parts

Three parts are printed:

- **Spinning disc**, in two colours printed as one. The outside is white PLA to match the board. Its wall has a black PLA lining so the strip's light doesn't glow through the white. The front is white only, so the LED ring behind it lights the engraved sun. It turns on the motor's shaft, and openings are cut through its wall.
- **LED mount**, black PLA. The LED strip goes round its wall. The 44 mm LED ring lies at its foot, inside a collar, so its light spreads before it reaches the disc's front. It is open at the top. Its back is solid (Tom, 2026-12-16), with only a hole for the shaft, one wide opening for the wires and three holes for 6 mm wooden dowels that locate it in holes in the board.
- **Fixed sleeve**. Only for the moiré, and only when it is switched on.

## Where the design lives

`parts.json` in this folder holds the design of all three parts, and what they fit to: the LEDs, the motor and the cuts in the board. Sizes are in mm, and heights are measured from the board's front face. Two things read it:

| | What it does with `parts.json` |
|---|---|
| Web viewer, **3D print** view | Draws the parts, lets you change them, and saves the changes back to `parts.json`. The **Save** button only works when the viewer runs on this Mac (`npm run dev`). It also downloads STL files. |
| `print_parts.py` | Writes STEP files for Fusion and STL files for the slicer into `cad/out/`. |

The whole piece in the viewer is built from the same design. A change in the 3D print view shows up everywhere straight away, including the light coming through the openings.

The shapes of the openings (slot, slash, chevron and the rest) are written once, in `src/capShapes.js`. `print_parts.py` gets them by running `node cad/openings.mjs`. That way the viewer, its STL files and the STEP files are always cut the same way. Checked on 2026-12-16: the two STL makers agree on the volume of each part to within 0.3% (all ten opening shapes, and the mount with each wire opening and arm choice).

### Versions: one strip or two

- `parts.json` is the **two-strip** version: two 10 mm strips, 0–20 mm up from the board. There is no lip under them. The slits run to 20 mm, so their middle is 10 mm. The disc sits 0.7 mm higher. The strip wires' slot is 3.5 wide × 16 tall (2–18 mm).
- `lights.strip.count` is how many strips there are (2 here, 1 in the one-strip version). `wide` is each strip's width (10). In the viewer, the upper strip's LEDs are drawn half a step (15°) round from the lower ones.
- Rebate (supersedes the numbers above): the strips sit 1–21 mm up, on a flat lip 1 mm tall that stands 0.5 mm proud of their seat (`ledMount.foot`: thick 1, out 0.5). There is no step above the strips, so nothing overhangs. The mount top is 22, the slits run 0–22 (middle 11), and the band above them is 1 mm.
- `versions/one-strip/` keeps the **one-strip** version, with its own `parts.json` and `out/` files.
- In the viewer, the **LED strips** choice in the 3D print card shows one version at a time. Save writes to that version's file.

## Making the files

```
cad/.venv/bin/python cad/print_parts.py
```

This needs build123d, which is installed in `cad/.venv`, and node. Output:

- `orbit-disc.step`: the disc's two bodies, coloured white and black, on its front as it prints (no supports).
- `orbit-disc-white.stl`: the disc, white, printed on its front.
- `orbit-shade.stl`: the shade, its own part (2026-12-17). Print it ring down: white for the ring, then one colour change to black where the slats start (1.5 mm; 3.5 mm on the one-strip version). It slides into the disc from the back, its ring into a 0.5 mm rebate in the front's underside, with 0.15 mm slack.
- `orbit-led-mount`: printed **as it stands**, its foot on the bed. The shelf overhangs at 50° from upright, which PLA prints without supports.
- `orbit-sleeve`: only when the sleeve is on.
- `orbit-print-assembly.step`: all the parts in their places over the board.
- `orbit-shaft-fit-test.stl`: four short posts for testing the fit on the shaft. Print it before the disc.
- `orbit-ring-fit-test.stl`: the mount's place for the LED ring on its own: the floor, the round wall inside the ring and the collar (cut off 1 mm above the ring), with the wires' tunnel. About 3 g. Print it to try the ring and its wires before the whole mount.
- `orbit-dowel-fit-test.stl`: five bosses like the mount's on a strip, with holes of 5.8, 5.9, 6.0, 6.1 and 6.2 mm, marked by one to five notches. Push a 6 mm wooden dowel into each and put the tightest one that goes in into `ledMount.pins.hole` (6.1 now).

Simple openings take a few seconds; fine or random ones take up to about 30 seconds. The openings in the STEP files are made of flat facets, so they import into Fusion as faceted cuts. The rest of each part is true curves.

## How the parts fit (2026-12-16)

Heights are above the board's face. Everything except Tom's own numbers follows from `parts.json`, and the 3D print view shows it under *Fits*.

- **The strip:** its middle is level with the middle of the disc's openings (Tom, 2026-12-16: centred on the straight slots and the chevrons' points). Measured from the board's face (Tom, 2026-12-16), they run up to 17.5 mm, so their middle, and the strip's, is 8.75 mm up. The strip is 10 mm wide, so it runs from 3.75 to 13.75 mm.
- **The mount's top** stays at 19.5 mm, just under the disc, whatever the strip's height. It is open: nothing stands between the LED ring and the disc's front.
- **The disc's underside** is 1 mm above the mount's top, at 20.5 mm. Its front is 1 mm of white, so its face is 21.5 mm above the board.
- **The LED ring** (44 mm across, 38 mm inside, so 3 mm wide each side) lies on a floor 2.5 mm above the board, in a round channel: a round wall inside it, 37.8 mm across (0.1 mm slack to the ring's inner rim) and 1.5 mm tall above the floor, and the collar outside it, 44.3 mm across (0.15 mm slack). With the ring 3.5 mm thick, its LEDs are at 6 mm, **14.5 mm below the disc's front**, so the light spreads.
- **The collar** rises to 13.35 mm. Its top is a flat step 1.2 mm wide at 14.65 mm, then a 1 mm shelf slopes up at 40° to meet the mount's wall at 17.5 mm, 2 mm below its top (Tom, 2026-12-16, a sketch: the wall's top, its inside face, the slope, a flat, the collar's inside face). Under the shelf, where the collar turns into it, the underside starts at 30° from upright for 1 mm, so the overhang doesn't change angle all at once. **Six 1.2 mm ribs** (at 30°, 90°, 150°, 210°, 270° and 330°, none on the wires' side at 0°) fill the space under the shelf from the collar to the wall. Their tops follow the shelf's underside 0.5 mm into it. They print as upright walls from the bed, hold up the shelf as it prints, and stiffen it after. The shelf closes off a dark space underneath it, beside the ring, for the wires, so light from the strip that gets in through the wires' opening can't reach the ring's side.
- **Across the mount and disc,** from the centre out:
  - the disc's post, 9 mm;
  - the hole in the back for the disc's post, 10 mm;
  - the round wall inside the ring, 35.4 to 37.8 mm;
  - the ring's channel, 37.8 to 44.3 mm;
  - the collar, to 46.7 mm;
  - the mount's wall, 56.6 to 59.8 mm (1.6 mm: four 0.4 mm lines);
  - the strip, 2.5 mm thick;
  - 1 mm of air;
  - the disc's black lining and white skin, 0.8 mm each, 70 mm across the outside.
- **The motor** sits in a pocket in the back of the board. Its shaft comes 19.65 mm out of the motor's face. With a 10 mm pocket, 8 mm of board is left and the shaft's tip is 11.65 mm above the board's face. The disc's post reaches down to 1 mm above the board's face. Its D hole stops at the shaft's tip, so the disc rests on the tip, and that sets its height. That puts 10.65 mm of shaft into the post.
- **The disc's rim** is 1 mm above the board (Tom: as small as can be without grazing it). Its openings cut right through the rim (Tom: "the slots need to cut through to the back edge of the disc").
- **The mount's foot** has a black lip that reaches out to 0.75 mm inside the disc's lining (65.3 mm across), under the disc's rim. The strip's light can hardly get out under the disc. The lip's top slopes at 45°, so it prints without supports.
- **The strip** sits on a 0.6 mm step round the mount's wall at 3.75 mm, so you know where to put it.
- **The ring** drops in between the collar round its outside and, at its inside edge, the three round bosses that hold the dowels (4 mm tall).
- **The dowels** are 6 mm wooden dowels, in 6.1 mm holes through a boss on each arm, 11 mm from the centre, at 90°, 180° and 270°. Glue them into the mount; they stand 3 mm out of its foot into holes in the board. The mount lifts off and goes back on with nothing to undo. The board hangs on a wall, so gravity pulls across the dowels, not off them.
- **The back** is solid, 2.5 mm thick: its top is the floor the ring lies on. It has a 10 mm hole for the disc's post on the shaft, the wires' opening, and a 9.2 mm boss round each dowel's hole, 4 mm tall.
- **The openings** stop at 17.5 mm. That leaves a 3 mm solid band below the front, so the black lining is never a thin sliver above them. The panel warns if the band drops under 2.5 mm.
- **The fit on the shaft** sets how straight the disc turns. The disc can tip by up to twice the slack each side, spread over the 10.65 mm of shaft in the post, scaled out to its 35 mm radius. With 0.05 mm of slack, the rim moves up and down by up to 0.3 mm, which leaves it 0.7 mm clear of the board. Print `orbit-shaft-fit-test.stl` first: four short posts with D holes at 0, 0.05, 0.1 and 0.15 mm of slack, marked by one to four notches. Put the snuggest one that goes on into `disc.post.slack`.

### The motor pocket: why 10 mm

| Pocket depth | Board left in front of the motor | Shaft into the post |
|---|---|---|
| 8 mm | 10 mm | 8.65 mm |
| **10 mm** | **8 mm** | **10.65 mm** |
| 12 mm | 6 mm | 12.65 mm |

The shaft never reaches the disc itself: even with the motor flush with the board's front, its tip would be at 19.65 mm, under the disc's underside at 20.5 mm. So the pocket only sets how far the shaft goes into the post. About 10 mm of grip is plenty for a D shaft turning a 12 g disc slowly, and 10 mm leaves 8 mm of board to screw the motor to.

The motor's round boss is 21 mm across and stands 2 mm proud (Tom, 2026-12-16). It goes into a recess in the pocket's floor, 21.2 mm across and 2.2 mm deep: a snug fit that also centres the motor on the shaft's hole. That leaves 5.8 mm of board in front of it. There is no pocket for the mount on the front: Tom asked for a hub going into one, but that left only 2.3 mm of board over the boss, so the three pins locate the mount instead (2026-12-16).

### Cuts in the board

From the back:
- the motor pocket, 42.7 mm square, 10 mm deep;
- in its floor, the boss recess, 21.2 mm across and 2.2 mm deep, a snug fit.

From the front, all centred on the motor's shaft:
- the hole for the shaft, 7 mm across, through the 5.8 mm of board in front of the boss;
- three dowel holes, 6.1 mm across and 3.5 mm deep, 11 mm from the centre at 90°, 180° and 270°;
- one hole for the wires, 6 mm across and right through, 26 mm from the centre at 0°. That leaves 1.65 mm of board between it and the motor pocket;
- four M3 screws through the board into the motor, 31 mm apart on a square at 45°. Countersink them flush: the ring's floor and collar sit over the heads. Countersunk M3 × 12 is long enough.

### The wires

The other session's wiring (see `firmware/README.md`): three wires (5 V, GND, data) come up through the board to the ring's input pads. The strip is chained off the ring's output pads.

- **The wires' opening** is the one wide hole through the mount's back, at 0°, 18 mm wide (Tom, 2026-12-16: the wired bundle is just over 16 mm wide). It runs from just inside the round wall inside the ring (cut through it, Tom: "extrude that opening ... the other direction as well") out to under the shelf, and from the board up to 0.5 mm above the ring's top (6.5 mm), because the wires leave the ring's back above the floor. The ring's wires leave the pads on its back and go down through it; the strip's come in through the wall's slot and go down through it too. Below it is the 6 mm hole through the board.
- **The strip's three wires** go from the ring's output pads to a 3.5 mm wide, 10 mm tall slot in the wall at 0° (Tom, 2026-12-16), 3.75–13.75 mm up, its middle level with the strip's and the disc's openings' middle (8.75 mm), behind the strip's end. It opens under the shelf, not beside the ring.
- **No wire crosses the space between the ring and the disc,** so none can cast a shadow on the sun.

## Where each value comes from

The brief (2026-12-15) gives the disc as **70 mm across**. Tom chose it on 2026-12-16 over the 90 mm disc in his Fusion file. On the same day he gave the LEDs' sizes, the motor's shaft and the board, and asked for the disc's two colours and the mount below.

| Value | Comes from |
|---|---|
| `disc.across` 70 | the brief |
| `lights.strip` middle 8.75 (the openings' middle, from the board), 10 wide; `lights.ring` 44 across, 38 inside | Tom, 2026-12-16 |
| `lights.strip.thick` 2.5; `lights.ring.thick` 3.5 | **assumed: measure them.** A 1.6 mm board and 1.6 mm LEDs is usual. |
| `motor.shaft` 5 across, flat 4.6, 19.65 out | Tom, 2026-12-16. Taken as measured from the motor's flat face, not its boss: if from the boss, add 2 mm to `out`. |
| `motor.boss` 21 × 2 | Tom, 2026-12-16 |
| `motor` face 42.3, screws 31 | the NEMA 17 standard |
| `board.bossSlack` 0.1 a side | proposed: snug. Test it on scrap: wood cut on a CNC or laser varies. |
| `board.thick` 18; `ledMount.pins` 6 mm wooden dowels | Tom, 2026-12-16 |
| `board.motorPocket` 10 | proposed (above) |
| `ledMount.wires` slot 2 wide, or round 6 | Tom, 2026-12-16. The slot is 5 tall: he gave 10 for six wires, and only the strip's three go through it now. |
| `disc.skin` 0.8, `lining` 0.8 | proposed: two lines each of a 0.4 mm nozzle, the thinnest that prints cleanly ("as thin as possible") |
| `disc.front` 1 | proposed: 5 layers at 0.2 mm. **Test print** with the sun engraved, lit by the ring. |
| `disc.gap` 1 | proposed: as small as a slightly wobbly printed disc can run without rubbing |
| `disc.rim` 1, `openings.upTo` 17.5 | Tom, 2026-12-16: the rim as close to the board as can be, no thin sliver above the openings. The numbers are proposed. |
| `ledMount.foot` 0.75 gap, 1 thick; `stripStep` 0.6 | Tom, 2026-12-16: the lip on the mount, not the disc; a step for the strip; a place for the ring; the back solid. The numbers are proposed. |
| `disc.openings` shape, count, width, lean, height, seed | the settings to try. The brief says the count isn't decided (12, 13, 20 or 27) and gives the width as about 4 mm. |
| `ledMount.tunnel` 18 | Tom, 2026-12-16: the wires as wired are just over 16 mm wide |
| `disc.post` 9 across, its end 1 mm up, slack 0.05 | 9 mm is the post in Tom's Fusion file. The slack is tested: Tom printed the shaft fit test on 2026-12-16 and the 0.05 mm post (second tightest) was the perfect fit. |
| `ledMount` shelf 1 at 40°, meeting the wall 2 below its top (`shelfDrop`); a flat step at the collar's top (`collarStep` 1.2); a round wall inside the ring (`ringWall` 1.2, `ringStop` 1.5 tall); ring slack 0.1 inside (`ringSlackIn`), 0.15 outside; the strip centred on the openings | Tom, 2026-12-16 |
| `ledMount` wall 1.6, clear 1, top 19.5, collar 1.2, ribs, back 2.5 thick, dowel positions and bosses | proposed |
| `sleeve` 72 inside, 1 mm wall, 1 more opening | proposed (not in the brief) |

## Not decided yet

- **How the ring is held.** It drops into the channel between the round wall and the collar, 0.1 mm slack inside and 0.15 mm outside, and lies on the floor. If it is loose, a dot of glue holds it.
- **How the mount is held to the board.** Three wooden dowels, glued into the mount, a snug fit in the board.
- **The gap over the mount is 1 mm.** This is the gap where the strip's light could leak towards the sun. If it shows, a thin skirt under the disc's front, dropping just outside the mount's top, would block it without a tighter gap.
- **The light reaches the front up to about 47 mm across.** With the shelf meeting the wall 2 mm below its top, the collar's inside face now rises to 14.65 mm, 8.65 mm above the ring's LEDs. It cuts off the ring's light going outwards, so the front outside about 47 mm across gets much less. Keep the sun inside that. Lowering `shelfDrop` or the shelf's angle brings the collar down and widens it.
- **The two-ring light study** (strips at two heights) is still in the Light card, but the mount holds one strip, at 8.75 mm.

The disc and mount files Tom made from his Fusion file (90 mm disc, 18 slots) are kept in `old/cad-fusion-90mm/`. The first mount designed here, with three arms, gussets and a 10 mm gap in its ring, was replaced on 2026-12-16.
