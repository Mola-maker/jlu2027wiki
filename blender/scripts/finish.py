"""Procedural surface finishes of the microneedles, as Blender shader node graphs.

Five tiles, built with the node helpers of tissue.py:

- steel: the side of a ground stainless-steel needle. Fine grinding lines run along the needle
  and close in towards the tip, with a few deeper scratches among them and sparse polishing pits.
- steel_cut: the polished face of a cut-away steel needle, lightly etched so the austenite grains
  and their annealing twins show, with faint lapping scratches.
- polymer: the side of a moulded dissolving needle: the turning rings the mould copied from its
  machined master, a gentle waviness, and small air bubbles and specks inside the clear matrix.
- polymer_cut: a sawn face through that polymer: frosted, with saw marks and opened bubbles.
- coating: the dried drug film of a coated needle: drying ridges around the needle, a granular
  crust and uneven thickness.

A side tile wraps once around the needle: u is the turn, v the distance from the base over ALONG.
A cut tile lies on the cut plane: u is the offset from the axis over CUT_TILE plus one half, v the
distance from the base over CUT_TILE. No needle is longer than ALONG or wider than CUT_TILE, so
only the turn needs to wrap. Each graph returns tone (a multiplier on the material's own colour;
1 leaves it), roughness and height in mm. Detail sizes follow real finishes: grinding lines a
few micrometres apart, grains about 20 micrometres across, bubbles up to 20 micrometres.
"""

import math

import bpy

import tissue

TAU = tissue.TAU

# The tile's length around the needle, mm. The real circumference runs from 0.94 mm at the base
# to nothing at the tip, so features close in towards the tip as grinding lines do.
AROUND = 0.6
ALONG = 1.0
CUT_TILE = 1.0


def around(g, u, along, squash=1.0, seed=0.0):
    """A 3D point on a ring that wraps around the needle; `squash` below 1 draws features out
    along the needle."""
    return tissue.ring(g, u, along, AROUND, squash=squash, seed=seed)


def lines(g, u, count, wobble, ring, seed):
    """sin of `count` lines around the needle, each bending by about `wobble` of its spacing."""
    bend = g.mul(g.sub(g.noise(ring, g.add(0.0, seed), size=0.04), 0.5), TAU * wobble)
    return g.math("SINE", g.add(g.mul(u, TAU * count), bend))


def steel(g, u, v):
    along = g.mul(v, ALONG)
    p = around(g, u, along)
    # Features in `streak` change twelve times slower along the needle than around it.
    streak = around(g, u, along, squash=1.0 / 12.0, seed=5.0)

    fine = g.mul(lines(g, u, 240, 1.5, streak, 1.0), g.noise(streak, g.add(0.0, 2.0), size=0.006))
    medium = g.mul(lines(g, u, 71, 0.8, streak, 3.0), g.smooth(g.noise(streak, g.add(0.0, 4.0), size=0.012), 0.4, 0.7))

    phase = g.add(g.mul(u, 23.0), g.mul(g.sub(g.noise(streak, g.add(0.0, 6.0), size=0.08), 0.5), 0.6))
    offset = g.mul(g.math("ABSOLUTE", g.sub(g.math("FRACT", phase), 0.5)), AROUND / 23.0)
    present = g.smooth(g.noise(streak, g.add(0.0, 7.0), size=0.05), 0.55, 0.7)
    scratch = g.mul(g.invert(g.smooth(offset, 0.0, 0.0012)), present)

    pit_d, pit_id = g.voronoi(p, size=0.012)
    pit_r, _, _ = g.split(pit_id)
    pit = g.mul(g.invert(g.smooth(pit_d, 0.0008, 0.0016)), g.math("LESS_THAN", pit_r, 0.08))

    wave = g.noise(p, size=0.15, detail=2.0)
    height = g.add(
        g.mul(fine, 0.00006),
        g.mul(medium, 0.00018),
        g.mul(scratch, -0.0004),
        g.mul(pit, -0.0006),
        g.mul(wave, 0.0002),
    )
    tone = g.add(1.0, g.mul(medium, 0.015), g.mul(fine, 0.01), g.mul(scratch, -0.06), g.mul(pit, -0.35), g.mul(g.sub(wave, 0.5), 0.05))
    roughness = g.add(0.24, g.mul(g.math("ABSOLUTE", medium), 0.04), g.mul(scratch, 0.12), g.mul(pit, 0.25), g.mul(g.noise(streak, g.add(0.0, 8.0), size=0.03), 0.08))
    return {"tone": tone, "roughness": roughness, "height": height}


def steel_cut(g, u, v):
    x, y = g.mul(u, CUT_TILE), g.mul(v, CUT_TILE)
    p = g.vec(x, y, 0.0)
    edge, _ = g.voronoi(p, size=0.022, feature="DISTANCE_TO_EDGE")
    _, cell = g.voronoi(p, size=0.022)
    cell_r, cell_g, cell_b = g.split(cell)
    boundary = g.invert(g.smooth(edge, 0.0, 0.0007))

    # Annealing twins: straight parallel bands across about a third of the grains, each grain at
    # its own angle.
    angle = g.mul(cell_r, math.pi)
    across = g.add(g.mul(x, g.math("COSINE", angle)), g.mul(y, g.math("SINE", angle)))
    twin = g.mul(g.smooth(g.math("SINE", g.add(g.mul(across, TAU / 0.009), g.mul(cell_g, TAU))), 0.75, 0.9), g.math("LESS_THAN", cell_g, 0.33))

    lapping = g.wave(g.vec(x, y, g.add(g.mul(x, 0.5), g.mul(y, 0.87))), period=0.0035, wobble=0.3, wobble_size=0.05)
    scratches = g.mul(g.smooth(lapping, 0.85, 1.0), g.smooth(g.noise(p, size=0.04), 0.5, 0.65))

    height = g.add(g.mul(boundary, -0.0002), g.mul(scratches, -0.00005))
    tone = g.add(1.0, g.mul(g.sub(cell_b, 0.5), 0.05), g.mul(boundary, -0.08), g.mul(twin, 0.03), g.mul(scratches, -0.02))
    roughness = g.add(0.32, g.mul(boundary, 0.08), g.mul(g.sub(cell_b, 0.5), 0.04), g.mul(scratches, 0.05))
    return {"tone": tone, "roughness": roughness, "height": height}


def bubbles(g, p, size, share):
    """Round bubbles in about `share` of the Voronoi cells, up to a third of a cell across.
    Returns (inside, rim): 1 inside a bubble and 1 on its rim."""
    distance, cell = g.voronoi(p, size=size)
    cell_r, cell_g, _ = g.split(cell)
    radius = g.mul(g.add(0.08, g.mul(cell_g, 0.2)), size)
    present = g.math("LESS_THAN", cell_r, share)
    inside = g.mul(g.invert(g.smooth(distance, g.mul(radius, 0.8), radius)), present)
    rim = g.mul(g.band(distance, g.mul(radius, 0.72), radius, 0.0008), present)
    return inside, rim


def opened(g, p, size, share):
    """Bubbles the cut has opened: shallow bowls, 1 at the bottom, in about `share` of the cells."""
    distance, cell = g.voronoi(p, size=size)
    cell_r, cell_g, _ = g.split(cell)
    radius = g.mul(g.add(0.06, g.mul(cell_g, 0.14)), size)
    reach = g.math("DIVIDE", distance, radius)
    bowl = g.math("MAXIMUM", g.sub(1.0, g.mul(reach, reach)), 0.0)
    return g.mul(bowl, g.math("LESS_THAN", cell_r, share))


def specks(g, p, size, share, radius):
    distance, cell = g.voronoi(p, size=size)
    cell_r, _, _ = g.split(cell)
    return g.mul(g.invert(g.smooth(distance, radius * 0.5, radius)), g.math("LESS_THAN", cell_r, share))


def polymer(g, u, v):
    along = g.mul(v, ALONG)
    p = around(g, u, along)
    wobble = g.mul(g.sub(g.noise(p, size=0.08), 0.5), 0.6)
    rings = g.math("SINE", g.add(g.mul(along, TAU / 0.006), wobble))
    coarse = g.math("SINE", g.add(g.mul(along, TAU / 0.031), g.mul(wobble, 3.0)))
    waviness = g.noise(p, g.add(0.0, 3.0), size=0.04, detail=2.0)
    inside, rim = bubbles(g, around(g, u, along, seed=11.0), 0.05, 0.15)
    speck = specks(g, around(g, u, along, seed=13.0), 0.01, 0.2, 0.0012)

    height = g.add(g.mul(rings, 0.00005), g.mul(coarse, 0.00015), g.mul(waviness, 0.0003))
    tone = g.add(1.0, g.mul(rim, 0.25), g.mul(inside, -0.04), g.mul(g.sub(waviness, 0.5), 0.04), g.mul(speck, -0.12))
    roughness = g.add(0.05, g.mul(g.noise(p, g.add(0.0, 5.0), size=0.02), 0.04), g.mul(g.math("ABSOLUTE", coarse), 0.01))
    return {"tone": tone, "roughness": roughness, "height": height}


def polymer_cut(g, u, v):
    x, y = g.mul(u, CUT_TILE), g.mul(v, CUT_TILE)
    p = g.vec(x, y, 0.0)
    frost = g.noise(p, size=0.002, detail=3.0)
    saw = g.wave(g.vec(x, y, g.add(y, g.mul(x, 0.05))), period=0.02, wobble=0.25, wobble_size=0.1)
    pit = opened(g, g.vec(x, y, 0.37), 0.06, 0.08)
    speck = specks(g, g.vec(x, y, 0.53), 0.01, 0.2, 0.0012)

    height = g.add(g.mul(frost, 0.0004), g.mul(saw, 0.00012), g.mul(pit, -0.0008))
    tone = g.add(1.0, g.mul(pit, -0.08), g.mul(speck, -0.1), g.mul(g.sub(frost, 0.5), 0.04))
    roughness = g.add(0.38, g.mul(frost, 0.08), g.mul(pit, -0.15))
    return {"tone": tone, "roughness": roughness, "height": height}


def coating(g, u, v):
    along = g.mul(v, ALONG)
    p = around(g, u, along)
    wobble = g.mul(g.sub(g.noise(p, size=0.06, detail=2.0), 0.5), 2.0)
    # Ridges stand where the drying front paused, so they come and go around the needle.
    patches = g.smooth(g.noise(around(g, u, along, squash=2.0, seed=23.0), size=0.05), 0.45, 0.65)
    ridge = g.mul(g.smooth(g.math("SINE", g.add(g.mul(along, TAU / 0.022), wobble)), 0.6, 0.95), patches)
    crust_d, crust = g.voronoi(around(g, u, along, seed=17.0), size=0.004)
    crust_r, _, crust_b = g.split(crust)
    grain = g.mul(g.smooth(crust_d, 0.0, 0.002), crust_b)
    thickness = g.noise(p, g.add(0.0, 19.0), size=0.06, detail=2.0)

    height = g.add(g.mul(ridge, 0.0003), g.mul(grain, 0.0003), g.mul(thickness, 0.0008))
    tone = g.add(1.0, g.mul(ridge, -0.03), g.mul(g.sub(crust_r, 0.5), 0.1), g.mul(g.sub(thickness, 0.5), -0.16))
    roughness = g.add(0.4, g.mul(grain, 0.1), g.mul(ridge, -0.08))
    return {"tone": tone, "roughness": roughness, "height": height}


SIDES = {"steel": steel, "polymer": polymer, "coating": coating}
CUTS = {"steel": steel_cut, "polymer": polymer_cut, "coating": coating}


def needle_material(name, kind, color, metallic=0.0, cut_metallic=None, transmission=0.0, alpha=1.0, ior=1.45):
    """A needle material for renders: the finish of `kind` ("steel", "polymer" or "coating") on
    object coordinates, laid out as the site lays the baked tiles. The needle's axis is the
    object's z axis with its base at z = 0; a half needle's cut face lies in the plane y = 0."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    g = tissue.Graph(tree)
    coords = g.node("ShaderNodeTexCoord")
    x, y, z = g.split(g.out(coords, "Object", ("VECTOR",)))
    _, ny, _ = g.split(g.out(coords, "Normal", ("VECTOR",)))
    along = g.math("ABSOLUTE", z)

    turn = g.add(g.mul(g.math("ARCTAN2", y, x), 1.0 / TAU), 0.5)
    side = SIDES[kind](g, turn, g.mul(along, 1.0 / ALONG))
    cut = CUTS[kind](g, g.add(g.mul(x, 1.0 / CUT_TILE), 0.5), g.mul(along, 1.0 / CUT_TILE))
    is_cut = g.mul(g.math("LESS_THAN", g.math("ABSOLUTE", y), 0.002), g.math("GREATER_THAN", g.math("ABSOLUTE", ny), 0.9))

    def pick(key):
        return g.add(side[key], g.mul(g.sub(cut[key], side[key]), is_cut))

    bump = g.node("ShaderNodeBump")
    g.feed(bump, "Height", pick("height"), ("VALUE",))
    g.feed(bump, "Distance", 1.0, ("VALUE",))
    bsdf = g.node("ShaderNodeBsdfPrincipled")
    g.feed(bsdf, "Base Color", g.tint(g.rgb((*color, 1.0)), pick("tone")), ("RGBA",))
    g.feed(bsdf, "Roughness", pick("roughness"), ("VALUE",))
    metal = metallic if cut_metallic is None else g.add(metallic, g.mul(is_cut, cut_metallic - metallic))
    g.feed(bsdf, "Metallic", metal, ("VALUE",))
    g.feed(bsdf, "Transmission Weight", transmission, ("VALUE",))
    g.feed(bsdf, "IOR", ior, ("VALUE",))
    g.feed(bsdf, "Alpha", alpha, ("VALUE",))
    tree.links.new(g.out(bump, "Normal", ("VECTOR",)), bsdf.inputs["Normal"])
    tree.links.new(bsdf.outputs["BSDF"], g.node("ShaderNodeOutputMaterial").inputs["Surface"])
    if alpha < 1.0 and hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "BLENDED"
    mat.diffuse_color = (*color, alpha)
    return mat
