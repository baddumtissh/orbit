# The 3D printed parts of Orbit as STEP files for Fusion, and STL files for the slicer: the spinning disc (white) and its shade
# (its own part, slid in from the back: a white ring then black slats, one colour change), the black LED mount and (when it is switched on) the fixed sleeve for the moire. All
# of them are made from cad/parts.json, the file the web viewer's 3D print view edits and saves; the openings round the disc and
# the sleeve come from the viewer's own outlines (node runs cad/openings.mjs), so these files and the viewer's cannot disagree.
# Which sizes are given and which are proposed: cad/README.md.
#
# Run (from the project folder):  cad/.venv/bin/python cad/print_parts.py
# Writes into cad/out/:
#   orbit-disc.step / orbit-disc-white.stl   the disc, on its front as it prints (no supports)
#   orbit-shade.step
#   orbit-shade.stl                 the shade: print ring down, white, then change to black where the slats start
#   orbit-led-mount.step / .stl     the mount, as it stands and prints
#   orbit-sleeve.step / .stl        only with the sleeve switched on in parts.json
#   orbit-print-assembly.step       the parts where they stand over the board (z = 0 is the board's face), for Fusion
#   orbit-ring-fit-test.stl         the mount's place for the LED ring alone (floor, round inner wall, collar, wires' tunnel): print it to try the ring in
#   orbit-dowel-fit-test.stl        five bosses like the mount's, holes 5.8 to 6.2 mm: push a 6 mm wooden dowel into each to choose ledMount.pins.hole
#   orbit-shaft-fit-test.stl        four short posts, the shaft's D hole in each a little looser: print it to choose disc.post.slack
# All in mm.
import json
import math
import subprocess
from pathlib import Path

from build123d import (Align, Axis, Box, Color, Compound, Cone, Cylinder, Face, Line, Plane, Polyline, Pos, Rot, Shell, Solid, ThreePointArc, Vector, Wire,
                       export_step, export_stl, extrude, make_face, revolve)

HERE = Path(__file__).parent
OUT = HERE / "out"
LOW = (Align.CENTER, Align.CENTER, Align.MIN)


def dims(d):
    """The same as dims() in src/printParts.js: radii and heights, mm above the board's face."""
    D, S, M, L, B = d["disc"], d["sleeve"], d["ledMount"], d["lights"], d["board"]
    centre, wide, thick = L["strip"]["centre"], L["strip"]["wide"], L["strip"]["thick"]
    wide *= L["strip"].get("count", 1)      # the strips one above the other, all of them together
    r1 = D["across"] / 2
    rl = r1 - D["skin"]
    r0 = rl - D["lining"]
    mo = r0 - M["clear"] - thick
    mi = mo - M["wall"]
    top = M["top"]
    bore = D["post"]["across"] / 2 + M["hub"]["slack"]
    ring_out = L["ring"]["across"] / 2 + M["ringSlack"]
    rc = ring_out + M["collar"]
    seat = M["arms"]["thick"]
    ring_top = seat + L["ring"]["thick"]
    w0 = centre - (M["wires"]["tall"] if M["wires"]["shape"] == "slot" else M["wires"]["round"]) / 2
    w1 = w0 + (M["wires"]["tall"] if M["wires"]["shape"] == "slot" else M["wires"]["round"])
    slope = math.tan(math.radians(M["shelfAngle"]))
    thick = M["shelf"] / math.cos(math.atan(slope))
    join = seat + M["bevelAt"] + (mi - rc) * slope - thick if M.get("bevelAt", 0) > 0 else max(w1 + 0.5, ring_top + (mi - rc) * slope, top - M["shelfDrop"])      # as dims() in src/printParts.js
    mount = dict(r0=mi, r1=mo, top=top, bore=bore, hubR=bore + M["hub"]["wall"], ringIn=L["ring"]["inside"] / 2 - M["ringSlackIn"], ringOut=ring_out, rc=rc, seat=seat,
                 collarTop=join - (mi - rc) * slope, slope=slope, w0=w0, w1=w1, z0=centre - wide / 2, foot=mo + M["foot"]["out"] if M["foot"].get("out", 0) > 0 else r0 - M["foot"]["gap"])
    under = top + D["gap"]
    disc = dict(r0=r0, rl=rl, r1=r1, rim=D["rim"], under=under, top=under + D["front"], cut=min(D["openings"]["upTo"], under) - D["rim"],
                tip=B["motorPocket"] - B["thick"] + d["motor"]["shaft"]["out"])
    H = D["shade"]      # the shade, its own part, its ring in a rebate in the front's underside (as dims() in src/printParts.js)
    disc["shade"] = dict(r0=r0, r1=rl - H["slack"], ring_from=D["rim"] + disc["cut"], top=under + H["rebate"], cut_in=r0 - H["slack"])
    sleeve = dict(r0=S["inside"] / 2, r1=S["inside"] / 2 + S["wall"], rim=D["rim"], under=under)
    return dict(disc=disc, sleeve=sleeve, mount=mount)


def tube(r0, r1, z0, z1):
    return Pos(0, 0, z0) * (Cylinder(r1, z1 - z0, align=LOW) - Cylinder(r0, z1 - z0, align=LOW))


def cutter(opening, mid, ri, ro, z0):
    """An opening's outline wrapped round the wall, as the solid it takes out from radius ri to ro (its faces are flat triangles)."""
    pts = opening["outline"]

    def at(p, r):
        a = p[0] / mid
        return Vector(r * math.cos(a), r * math.sin(a), z0 + p[1])

    # a flat triangle across a wide opening sags inside the round wall: the outer face goes out by as much, so it clears the wall everywhere
    span = max(max(pts[j][0] for j in t) - min(pts[j][0] for j in t) for t in opening["triangles"])
    ro += span * span / (8 * mid)
    o, i, n = [at(p, ro) for p in pts], [at(p, ri) for p in pts], len(pts)
    tri = lambda a, b, c: Face(Wire.make_polygon([a, b, c], close=True))
    faces = [tri(o[a], o[b], o[c]) for a, b, c in opening["triangles"]] + [tri(i[a], i[c], i[b]) for a, b, c in opening["triangles"]]
    for k in range(n):
        m = (k + 1) % n
        faces += [tri(o[k], i[k], i[m]), tri(o[k], i[m], o[m])]
    return Solid(Shell(faces))


def cut_openings(body, wall, r0, r1):
    """body with the wall's openings cut in it (cad/openings.mjs has already cut each off to where it may go)."""
    cutters = [cutter(o, wall["mid"], r0 - 0.4, r1 + 0.4, wall["from"]) for o in wall["openings"]]
    return body - Compound(cutters) if cutters else body


def d_hole(shaft, z0, z1):
    """The D-shaped hole for the motor's shaft, from z0 to z1."""
    R = shaft["across"] / 2 + shaft["slack"]
    flat = min(shaft["flat"] - shaft["across"] / 2 + shaft["slack"], R - 0.01)
    h = math.sqrt(R * R - flat * flat)
    outline = Wire([Line((flat, -h), (flat, h)), ThreePointArc((flat, h), (-R, 0), (flat, -h))])      # the flat, then the arc the long way round
    return Pos(0, 0, z0) * extrude(Face(outline), amount=z1 - z0)


def frustum(ra, rb, z0, z1):
    return Pos(0, 0, z0) * Cone(ra, rb, z1 - z0, align=LOW)


def disc_solid(d, walls):
    """The disc's white skin: the outer wall with its openings, the front, and the post whose D hole ends at the shaft's tip."""
    P, k = d["disc"]["post"], dims(d)["disc"]
    h = k["shade"]
    inside = [(0, k["rim"] - 1), (k["rl"], k["rim"] - 1), (k["rl"], h["top"]), (h["cut_in"], h["top"]), (h["cut_in"], k["under"]), (0, k["under"])]      # with the rebate for the shade's ring
    cup = Pos(0, 0, k["rim"]) * Cylinder(k["r1"], k["top"] - k["rim"], align=LOW) - revolve(Plane.XZ * make_face(Polyline(*inside, close=True)), Axis.Z)
    disc = cut_openings(cup, walls["disc"], k["r0"], k["r1"])
    post = Pos(0, 0, P["bottom"]) * Cylinder(P["across"] / 2, k["under"] + 0.5 - P["bottom"], align=LOW)
    return disc + post - d_hole({**d["motor"]["shaft"], "slack": P["slack"]}, P["bottom"] - 1, min(k["tip"], k["under"] - 0.6))


def lining_solid(d, walls):
    """The shade, inside the white wall from the rim up into the rebate in the front, cut with the same openings, right through the rim.
    Printed ring down: white for the ring, then black."""
    k = dims(d)["disc"]
    h = k["shade"]
    return cut_openings(tube(h["r0"], h["r1"], k["rim"], h["top"]), walls["disc"], k["r0"], k["r1"])


def shaft_test(d, slacks=(0, 0.05, 0.1, 0.15)):
    """A test of the disc's D hole on the motor's shaft: a short post for each slack, on a strip, the post with the first slack
    marked by one notch in the strip, the next by two and so on. Print it like the disc (the holes upright) and keep the
    snuggest one the shaft goes into: that slack goes in parts.json, disc.post.slack."""
    P, sh = d["disc"]["post"], d["motor"]["shaft"]
    step, tall = P["across"] + 3, 10
    out = Pos((len(slacks) - 1) * step / 2, 0, 0) * Box(len(slacks) * step, P["across"] + 2, 1.6, align=LOW)
    for i, slack in enumerate(slacks):
        x = i * step
        out += Pos(x, 0, 0) * Cylinder(P["across"] / 2, tall, align=LOW)
        out -= Pos(x, 0, 0) * d_hole({**sh, "slack": slack}, 0.6, tall + 1)
        for n in range(i + 1):
            out -= Pos(x - 1.5 * i / 2 + 1.5 * n, -(P["across"] + 2) / 2, -1) * Box(0.8, 1.6, 4, align=LOW)
    return out


def sleeve_solid(d, walls):
    k = dims(d)["sleeve"]
    return cut_openings(tube(k["r0"], k["r1"], 0, k["under"]), walls["sleeve"], k["r0"], k["r1"])


def ring_test(d):
    """Just the mount's place for the LED ring, to print and try the ring in: the floor it lies on, the round wall inside it and
    the collar round it, the collar cut off 1 mm above the ring's top, with the wires' tunnel cut through as in the mount."""
    M, k = d["ledMount"], dims(d)["mount"]
    inner, ring_top = k["ringIn"] - M["ringWall"], k["seat"] + d["lights"]["ring"]["thick"]
    t = tube(inner, k["rc"], 0, k["seat"]) + tube(k["ringOut"], k["rc"], 0, ring_top + 1)
    for a in range(M["arms"]["count"]):
        t += spoke(inner, k["ringIn"], M["wedge"], k["seat"] - 0.5, k["seat"] + M["ringStop"] + 0.5, M["arms"]["first"] + a * M["arms"]["step"])
    return t - spoke(inner - 1, k["rc"] + 1, M["tunnel"], -1, ring_top + M["tunnelUp"], M["wires"]["at"])


def rebate_test(out_d=45.5, in_d=31.4, floor=0.8, collar=1.2, collar_up=2.0, wedge=4.0, wedge_up=1.5, wedges=(90, 210, 330)):
    """The LED ring's rebate alone, as small as it can be (Tom, 2026-12-17): a thin floor ring the ring lies on, a collar round the
    ring's outside edge `out_d` across, and wedges `wedge` wide at its inside edge `in_d` across, with gaps between them for the
    ring's wires. Sizes from the 16-LED ring's listings: 44.5 to 45 mm across outside, 31.8 to 33 inside (2026-12-17)."""
    ro, ri = out_d / 2, in_d / 2
    t = tube(ri - 2, ro + collar, 0, floor) + tube(ro, ro + collar, 0, floor + collar_up)
    for a in wedges:
        t += spoke(ri - 2, ri, wedge, 0, floor + wedge_up, a)
    return t


def dowel_test(d, holes=(5.8, 5.9, 6.0, 6.1, 6.2)):
    """A test of the dowels' fit in the mount: a boss like the mount's for each hole size, on a strip as thick as the arms, the
    first marked by one notch in the strip, the next by two and so on. Print it upright like the mount, push a wooden dowel into
    each and keep the tightest that goes in: that size goes in parts.json, ledMount.pins.hole."""
    P, k = d["ledMount"]["pins"], dims(d)["mount"]
    high, boss, step = k["seat"] + d["ledMount"]["ringStop"], P["boss"], P["boss"] + 3
    wide = boss + 4      # the strip wider than the bosses, so the notches stay clear of them
    out = Pos((len(holes) - 1) * step / 2, 0, 0) * Box(len(holes) * step, wide, k["seat"], align=LOW)
    for i, h in enumerate(holes):
        x = i * step
        out += Pos(x, 0, 0) * Cylinder(boss / 2, high, align=LOW)
        out -= Pos(x, 0, -1) * Cylinder(h / 2, high + 2, align=LOW)
        for n in range(i + 1):
            out -= Pos(x - 1.5 * i / 2 + 1.5 * n, -wide / 2, -1) * Box(0.8, 1.6, k["seat"] + 2, align=LOW)
    return out


def spoke(r0, r1, wide, z0, z1, deg):
    """A box radial from r0 to r1, wide across, z0 to z1, turned to deg degrees."""
    return Rot(0, 0, deg) * Pos((r0 + r1) / 2, 0, z0) * Box(r1 - r0, wide, z1 - z0, align=LOW)


def fillet_outline(R, half, f, side):
    """The same as filletOutline() in src/printParts.js: the curve where an arm meets the hub, as a plan's outline."""
    cy = half + f
    cx = math.sqrt((R + f) ** 2 - cy ** 2)
    a0, a1 = -math.pi / 2, math.atan2(-cy, -cx)
    pts = [(cx, half - 0.5), (cx, half)] + [(cx + f * math.cos(a0 + (a1 - a0) * i / 8), cy + f * math.sin(a0 + (a1 - a0) * i / 8)) for i in range(1, 9)]
    tx, ty = pts[-1]
    pts += [(tx * (R - 1) / R, ty * (R - 1) / R), (R - 1, half - 0.5)]
    return [(x, y * side) for x, y in pts]


def holder_outline(d):
    """The same as holderOutline() in src/printParts.js: (radius, height) of the ledge, the collar and the shelf, to turn round the middle."""
    M, k = d["ledMount"], dims(d)["mount"]
    t = k["slope"]
    thick = M["shelf"] / math.cos(math.atan(t))
    out, ct = k["r0"] + 0.2, k["collarTop"]      # 0.2 mm into the wall, as in src/printParts.js
    steep = math.tan(math.pi / 3)
    e = min(M["shelfEase"], ct - k["seat"] - 0.5)
    x = e / (steep - t) if e > 0 and steep > t else 0
    ease = [(k["rc"], ct - e), (k["rc"] + x, ct + x * t)] if x > 0 else [(k["rc"], ct)]
    s = min(max(M["collarStep"], 0), out - k["ringOut"] - 1)
    flat = ct + thick + (k["ringOut"] + s - k["rc"]) * t
    top = [(k["ringOut"] + s, flat), (k["ringOut"], flat)] if s > 0 else [(k["ringOut"], flat)]
    base = k["seat"] - 0.5
    return [(k["ringOut"], base), (k["rc"], base), *ease, (out, ct + (out - k["rc"]) * t), (out, ct + (out - k["rc"]) * t + thick), *top]


def ring_wall_outline(d):
    """The same as ringWallOutline() in src/printParts.js: the round wall inside the ring, standing in the solid back."""
    M, k = d["ledMount"], dims(d)["mount"]
    inner, base, wall_top = k["ringIn"] - M["ringWall"], k["seat"] - 0.5, k["seat"] + M["ringStop"]
    return [(inner, base), (k["ringIn"], base), (k["ringIn"], wall_top), (inner, wall_top)]


def rib_outline(d):
    """The same as ribOutline() in src/printParts.js: one rib, its top 0.5 mm inside the shelf, its ends into the collar and the wall."""
    M, k = d["ledMount"], dims(d)["mount"]
    t, ct, a, b, up = k["slope"], k["collarTop"], k["rc"] - 0.3, k["r0"] + 0.3, 0.5
    steep = math.tan(math.pi / 3)
    e = min(M["shelfEase"], ct - k["seat"] - 0.5)
    x = e / (steep - t) if e > 0 and steep > t else 0
    top = [(k["rc"] + x, ct + x * t + up), (a, ct - e - 0.3 * steep + up)] if x > 0 else [(a, ct - 0.3 * t + up)]
    return [(a, k["seat"] - 0.5), (b, k["seat"] - 0.5), (b, ct + (b - k["rc"]) * t + up), *top]


def mount_solid(d):
    """The same as mountSolid() in src/printParts.js: the wall, open at the top, with a step under the strip and a lip round its foot;
    the solid back, its top the floor the ring lies on; the round wall inside the ring, the collar and the shelf; a boss round each
    dowel's hole; the hole for the shaft, the wide opening for the wires and the wall's opening for the strip's wires."""
    M, k = d["ledMount"], dims(d)["mount"]
    F, P = M["foot"], M["pins"]
    high = k["seat"] + M["ringStop"]
    m = Cylinder(k["r1"], k["top"], align=LOW) - Pos(0, 0, k["seat"]) * Cylinder(k["r0"], k["top"], align=LOW)      # the wall and the solid back as one cup
    if F["thick"] > 0 and F.get("out", 0) > 0:      # the rebate: a flat lip `out` past the strips' seat, on the back side only
        m += tube(k["r1"] - 0.6, k["foot"], 0, F["thick"])
    elif F["thick"] > 0:      # a lip with its top at 45 degrees
        cone_top = F["thick"] + k["foot"] - (k["r1"] - 1.5)
        m += (frustum(k["foot"] + F["thick"], k["r1"] - 1.5, 0, cone_top) & tube(0, k["foot"], -1, cone_top + 1)) - tube(0, k["r1"] - 0.6, -1, cone_top + 2)
    if k["z0"] > F["thick"] + 0.5:      # no step when the strip's bottom is on the board
        m += tube(k["r1"] - 0.3, k["r1"] + M["stripStep"], max(F["thick"], 0.5), k["z0"])
    m += revolve(Plane.XZ * make_face(Polyline(*holder_outline(d), close=True)), Axis.Z)
    for a in range(M["arms"]["count"]):      # the wedges at the ring's inside edge, one at each dowel (ringWedges() in src/printParts.js)
        m += spoke(k["ringIn"] - M["ringWall"], k["ringIn"], M["wedge"], k["seat"] - 0.5, k["seat"] + M["ringStop"] + 0.5, M["arms"]["first"] + a * M["arms"]["step"])
    R = M["ribs"]
    rib = make_face(Polyline(*rib_outline(d), close=True))
    for i in range(R["count"]):
        a = R["first"] + i * 360 / R["count"]
        if abs(((a - M["wires"]["at"] + 540) % 360) - 180) >= 25:
            m += Rot(0, 0, a) * extrude(Plane.XZ * rib, amount=R["thick"] / 2, both=True)
    A = M["arms"]
    for i in range(A["count"]):
        a = math.radians(A["first"] + i * A["step"])
        m += Pos(P["at"] * math.cos(a), P["at"] * math.sin(a), k["seat"] - 0.5) * Cylinder(P["boss"] / 2, high - k["seat"] + 0.5, align=LOW)
    m -= tube(0, k["bore"], -1, k["top"] + 1)
    for i in range(A["count"]):
        a = math.radians(A["first"] + i * A["step"])
        m -= Pos(P["at"] * math.cos(a), P["at"] * math.sin(a), -1) * Cylinder(P["hole"] / 2, high + 2, align=LOW)
    W = M["wires"]
    tunnel_end = math.sqrt(k["r0"] ** 2 - (M["tunnel"] / 2) ** 2) - 0.1
    m -= spoke(k["ringIn"] - M["ringWall"] - 1, tunnel_end, M["tunnel"], -1, k["seat"] + d["lights"]["ring"]["thick"] + M["tunnelUp"], W["at"])
    if W["shape"] == "slot":
        m -= spoke(k["r0"] - 0.5, k["r1"] + M["stripStep"] + 1, W["wide"], k["w0"], k["w1"], W["at"])
    else:
        m -= Rot(0, 0, W["at"]) * Pos(k["r0"] - 0.5, 0, (k["w0"] + k["w1"]) / 2) * Rot(0, 90, 0) * Cylinder(W["round"] / 2, k["r1"] - k["r0"] + 1.5, align=LOW)
    return m


if __name__ == "__main__":
    d = json.loads((HERE / "parts.json").read_text())
    walls = json.loads(subprocess.run(["node", str(HERE / "openings.mjs")], capture_output=True, text=True, check=True, cwd=HERE.parent).stdout)
    OUT.mkdir(exist_ok=True)
    k = dims(d)
    white, black = Color(0.95, 0.95, 0.93), Color(0.11, 0.11, 0.12)
    disc, lining, mount = disc_solid(d, walls), lining_solid(d, walls), mount_solid(d)
    disc.label, disc.color, lining.label, lining.color, mount.label, mount.color = "Orbit disc, white", white, "Orbit shade", black, "Orbit LED mount", black
    upside_down = lambda s, top: Pos(0, 0, top) * Rot(180, 0, 0) * s      # the disc prints on its front; the mount as it stands
    files = {"disc-white": (disc, k["disc"]["top"]), "shade": (lining, k["disc"]["shade"]["top"]), "led-mount": (mount, 0)}
    placed = [disc, lining, mount]
    if d["sleeve"]["on"]:
        sleeve = sleeve_solid(d, walls)
        sleeve.label = "Orbit sleeve"
        files["sleeve"] = (sleeve, 0)
        placed.append(sleeve)
    on_bed = {}
    for name, (solid, top) in files.items():
        bed = upside_down(solid, top) if top else solid
        bed.label, bed.color = solid.label, solid.color
        on_bed[name] = bed
        export_stl(bed, str(OUT / f"orbit-{name}.stl"), tolerance=0.01, angular_tolerance=0.1)
        box = solid.bounding_box()
        print(f"{name}: valid {solid.is_valid}  solids {len(solid.solids())}  {box.size.X:.1f} x {box.size.Y:.1f} x {box.size.Z:.1f} mm  {solid.volume / 1000:.2f} cm3")
    export_step(on_bed["disc-white"], str(OUT / "orbit-disc.step"))
    export_step(on_bed["shade"], str(OUT / "orbit-shade.step"))
    export_step(on_bed["led-mount"], str(OUT / "orbit-led-mount.step"))
    if "sleeve" in on_bed:
        export_step(on_bed["sleeve"], str(OUT / "orbit-sleeve.step"))
    export_step(Compound(label="Orbit printed parts", children=placed), str(OUT / "orbit-print-assembly.step"))
    test = shaft_test(d)
    export_stl(test, str(OUT / "orbit-shaft-fit-test.stl"), tolerance=0.01, angular_tolerance=0.1)
    print(f"shaft fit test: valid {test.is_valid}  solids {len(test.solids())}")
    dowels = dowel_test(d)
    export_stl(dowels, str(OUT / "orbit-dowel-fit-test.stl"), tolerance=0.01, angular_tolerance=0.1)
    print(f"dowel fit test: valid {dowels.is_valid}  solids {len(dowels.solids())}")
    ring = ring_test(d)
    export_stl(ring, str(OUT / "orbit-ring-fit-test.stl"), tolerance=0.01, angular_tolerance=0.1)
    box = ring.bounding_box()
    print(f"ring fit test: valid {ring.is_valid}  solids {len(ring.solids())}  {box.size.X:.1f} x {box.size.Y:.1f} x {box.size.Z:.1f} mm  {ring.volume / 1000:.2f} cm3")
    print("written to", OUT)
