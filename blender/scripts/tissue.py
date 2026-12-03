"""Procedural skin textures as Blender shader node graphs.

Three tiles, each seamless so the site can repeat it over any block:

- surface: the skin's top, with the primary and secondary furrows of the skin's microrelief,
  follicle openings, corneocyte flakes and a mottled tone.
- plaque: the silvery scale of a psoriasis plaque, cracked into lifting plates; its coverage
  goes in a separate output so the site can fade it out towards the plaque's rim.
- section: a cut through the layers, by depth below the local skin surface: stratum corneum
  lamellae, the cellular viable epidermis with a pigmented basal layer, rete ridges interlocking
  with dermal papillae, then loose papillary and coarse reticular collagen with a few vessels.

Every graph is a function of tile coordinates (u, v) and returns colour, roughness and height
sockets; bake_textures.py bakes them to images for the site, and skin_material() wires the same
graphs to object coordinates for the stills. Seams vanish because the tile is mapped onto a flat torus in
4D (surface, plaque) or a ring in 3D (section, which only repeats along the cut), and every noise
and Voronoi is sampled there. Lengths are millimetres throughout.

Colours are restrained on purpose (see the design decisions, section 6): the scale is silver
rather than a clinical close-up, and vessels are pale.
"""

import math

import bpy

TAU = 2.0 * math.pi

SURFACE_TILE = 4.0
PLAQUE_TILE = 4.0
SECTION_TILE = 4.0
SECTION_DEPTH = 1.8

# How a view lays the textures on the skin; bake_textures.py writes this to the manifest so the
# site's shader and skin_material() below agree.
LOOK = {
    # On a cut face the light dies away below the surface: the depth (mm) over which it falls
    # about two thirds of the way, and how dark it gets at most.
    "shade": {"falloff": 0.7, "strength": 0.5},
    # The plaque's redness under the scale, as a multiplier on the skin colour; muted on purpose.
    "erythema": [1.0, 0.8, 0.8],
    # Fractions of the plaque radius: where its sharp border falls, and where its scale thins out.
    "rim": [0.94, 1.01],
    "scaleFade": [0.7, 0.93],
    # The range of a face normal's up component over which a cut face turns into the top.
    "topBlend": [0.35, 0.65],
    # Below this depth (mm) the reticular dermis looks the same all the way down, so a cut deeper
    # than the section tile repeats that band mirrored instead of smearing its last row.
    "foldFrom": 0.6,
}


def srgb(*rgb):
    """Linear reflectance from an sRGB triple, for colour constants written as one sees them."""

    def lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return tuple(lin(c) for c in rgb) + (1.0,)


class Graph:
    """Small helpers over a shader node tree, so the graphs below read as formulas."""

    def __init__(self, tree):
        self.tree = tree

    def node(self, kind, **props):
        node = self.tree.nodes.new(kind)
        for key, value in props.items():
            setattr(node, key, value)
        return node

    @staticmethod
    def _socket(sockets, name, kinds):
        for kind in kinds:
            for socket in sockets:
                if socket.name == name and socket.type == kind and socket.enabled:
                    return socket
        raise KeyError(name)

    def feed(self, node, name, value, kinds=("VALUE", "VECTOR", "RGBA")):
        socket = self._socket(node.inputs, name, kinds)
        if hasattr(value, "is_output"):
            self.tree.links.new(value, socket)
        else:
            socket.default_value = value
        return node

    def out(self, node, name, kinds=("VALUE", "VECTOR", "RGBA")):
        return self._socket(node.outputs, name, kinds)

    # --- scalars ---------------------------------------------------------------------------

    def math(self, op, a, b=0.0, c=0.0, clamp=False):
        node = self.node("ShaderNodeMath", operation=op, use_clamp=clamp)
        for socket, value in zip(node.inputs, (a, b, c)):
            if hasattr(value, "is_output"):
                self.tree.links.new(value, socket)
            else:
                socket.default_value = value
        return node.outputs[0]

    def add(self, *terms):
        total = terms[0]
        for term in terms[1:]:
            total = self.math("ADD", total, term)
        return total

    def mul(self, a, b):
        return self.math("MULTIPLY", a, b)

    def sub(self, a, b):
        return self.math("SUBTRACT", a, b)

    def lerp(self, a, b, t):
        return self.add(a, self.mul(self.sub(b, a), t))

    def smooth(self, x, edge0, edge1):
        """smoothstep(edge0, edge1, x); edges may be sockets."""
        node = self.node("ShaderNodeMapRange", interpolation_type="SMOOTHSTEP", clamp=True)
        self.feed(node, "Value", x, ("VALUE",))
        self.feed(node, "From Min", edge0, ("VALUE",))
        self.feed(node, "From Max", edge1, ("VALUE",))
        return self.out(node, "Result", ("VALUE",))

    def band(self, x, start, end, soft):
        """1 between start and end, falling to 0 over `soft` on either side."""
        return self.mul(self.smooth(x, self.sub(start, soft), start), self.math("SUBTRACT", 1.0, self.smooth(x, end, self.add(end, soft))))

    def invert(self, x):
        return self.math("SUBTRACT", 1.0, x)

    # --- vectors ---------------------------------------------------------------------------

    def vec(self, x, y, z):
        node = self.node("ShaderNodeCombineXYZ")
        for socket, value in zip(node.inputs, (x, y, z)):
            if hasattr(value, "is_output"):
                self.tree.links.new(value, socket)
            else:
                socket.default_value = value
        return node.outputs[0]

    def split(self, vector):
        node = self.node("ShaderNodeSeparateXYZ")
        self.tree.links.new(vector, node.inputs[0])
        return node.outputs[0], node.outputs[1], node.outputs[2]

    def vadd(self, a, b):
        node = self.node("ShaderNodeVectorMath", operation="ADD")
        self.tree.links.new(a, node.inputs[0])
        self.tree.links.new(b, node.inputs[1])
        return node.outputs[0]

    def vscale(self, a, s):
        node = self.node("ShaderNodeVectorMath", operation="SCALE")
        self.tree.links.new(a, node.inputs[0])
        self.feed(node, "Scale", s, ("VALUE",))
        return node.outputs[0]

    # --- colours ---------------------------------------------------------------------------

    def rgb(self, color):
        node = self.node("ShaderNodeRGB")
        node.outputs[0].default_value = color
        return node.outputs[0]

    def mix(self, a, b, t):
        node = self.node("ShaderNodeMix", data_type="RGBA", clamp_factor=True)
        self.feed(node, "Factor", t, ("VALUE",))
        self.feed(node, "A", a, ("RGBA",))
        self.feed(node, "B", b, ("RGBA",))
        return self.out(node, "Result", ("RGBA",))

    def tint(self, color, factor):
        """color · factor, factor a scalar socket or number."""
        node = self.node("ShaderNodeMix", data_type="RGBA", blend_type="MULTIPLY", clamp_factor=True)
        self.feed(node, "Factor", 1.0, ("VALUE",))
        self.feed(node, "A", color, ("RGBA",))
        grey = self.vec(factor, factor, factor) if hasattr(factor, "is_output") else (factor, factor, factor, 1.0)
        self.feed(node, "B", grey, ("RGBA", "VECTOR"))
        return self.out(node, "Result", ("RGBA",))

    # --- textures --------------------------------------------------------------------------

    def noise(self, vector, w=None, size=1.0, detail=2.0, roughness=0.5, distortion=0.0, output="Factor"):
        """fBm noise with features about `size` mm across."""
        node = self.node("ShaderNodeTexNoise", noise_dimensions="4D" if w is not None else "3D")
        self.feed(node, "Vector", vector, ("VECTOR",))
        if w is not None:
            self.feed(node, "W", w, ("VALUE",))
        self.feed(node, "Scale", 1.0 / size, ("VALUE",))
        self.feed(node, "Detail", detail, ("VALUE",))
        self.feed(node, "Roughness", roughness, ("VALUE",))
        self.feed(node, "Distortion", distortion, ("VALUE",))
        return self.out(node, output, ("VALUE",) if output == "Factor" else ("RGBA",))

    def voronoi(self, vector, w=None, size=1.0, feature="F1", randomness=1.0):
        """Voronoi cells about `size` mm across; returns (distance in mm, the cell's random colour,
        or None for DISTANCE_TO_EDGE, which has none)."""
        node = self.node("ShaderNodeTexVoronoi", voronoi_dimensions="4D" if w is not None else "3D", feature=feature)
        self.feed(node, "Vector", vector, ("VECTOR",))
        if w is not None:
            self.feed(node, "W", w, ("VALUE",))
        self.feed(node, "Scale", 1.0 / size, ("VALUE",))
        self.feed(node, "Randomness", randomness, ("VALUE",))
        distance = self.mul(self.out(node, "Distance", ("VALUE",)), size)
        color = next((s for s in node.outputs if s.name == "Color" and s.enabled), None)
        return distance, color

    def wave(self, vector, period, wobble, wobble_size, detail=3.0):
        """Bands across z, `period` mm apart, wobbling by about `wobble` periods over `wobble_size` mm."""
        node = self.node("ShaderNodeTexWave", wave_type="BANDS", bands_direction="Z", wave_profile="SIN")
        scale = TAU / (20.0 * period)
        self.feed(node, "Vector", vector, ("VECTOR",))
        self.feed(node, "Scale", scale, ("VALUE",))
        self.feed(node, "Distortion", TAU * wobble, ("VALUE",))
        self.feed(node, "Detail", detail, ("VALUE",))
        self.feed(node, "Detail Scale", 1.0 / (wobble_size * scale), ("VALUE",))
        return self.out(node, "Factor", ("VALUE",))


# --- coordinates ---------------------------------------------------------------------------


def torus(g, u, v, tile, seed=0.0):
    """(vector, w) on a flat torus in 4D: arc lengths equal tile lengths, and both axes wrap."""
    r = tile / TAU
    a, b = g.mul(u, TAU), g.mul(v, TAU)
    vector = g.vec(g.mul(g.math("COSINE", a), r), g.mul(g.math("SINE", a), r), g.add(g.mul(g.math("COSINE", b), r), seed))
    return vector, g.mul(g.math("SINE", b), r)


def ring(g, u, depth, tile, stretch=1.0, squash=1.0, tilt=0.0, seed=0.0):
    """A 3D point on a ring that wraps along the cut; `stretch` lengthens features along it and
    `squash` thins them in depth. `tilt` (radians) leans bands across the cut."""
    r = tile / TAU
    a = g.mul(u, TAU)
    x = g.mul(g.math("COSINE", a), r / stretch)
    y = g.mul(g.math("SINE", a), r / stretch)
    z = g.mul(depth, squash)
    if tilt:
        z = g.add(z, g.mul(x, math.tan(tilt) * stretch))
    return g.vec(x, g.add(y, seed), z)


# --- graphs --------------------------------------------------------------------------------


def grooves(g, u, v, p, w, k, tile, wobble, seed):
    """Distance in mm to the nearest of a family of parallel grooves crossing the tile k = (a, b)
    times, so the family wraps; the grooves bend by about `wobble` of their spacing."""
    a, b = k
    spacing = tile / math.hypot(a, b)
    bend = g.mul(g.sub(g.noise(p, g.add(w, seed), size=0.7, detail=2.0), 0.5), wobble)
    # A slow drift on top lets the spacing open and close across the tile.
    drift = g.mul(g.sub(g.noise(p, g.add(w, seed + 1.7), size=1.6, detail=1.0), 0.5), 2.0 * wobble)
    phase = g.add(g.mul(u, float(a)), g.mul(v, float(b)), bend, drift)
    offset = g.math("ABSOLUTE", g.sub(g.math("FRACT", g.add(phase, 0.5)), 0.5))
    return g.mul(offset, spacing)


def surface(g, u, v):
    """Top of normal skin. Returns dict(color, roughness, height).

    The microrelief is three families of primary furrows about 0.4 mm apart and 60 degrees
    from each other, so they enclose the triangles and rhomboids of real skin, with finer
    secondary furrows inside; each family fades in and out along its length, and follicles open
    where two primary furrows cross.
    """
    tile = SURFACE_TILE
    p, w = torus(g, u, v, tile)

    families = []
    for i, (k, weight) in enumerate((((10, 1), 1.0), ((5, 9), 0.9), ((-5, 9), 0.75))):
        distance = grooves(g, u, v, p, w, k, tile, wobble=0.9, seed=3.0 + 5.0 * i)
        present = g.smooth(g.noise(p, g.add(w, 20.0 + 3.0 * i), size=0.45, detail=2.0), 0.3, 0.55)
        depth = g.mul(g.invert(g.smooth(distance, 0.0, 0.026)), g.mul(present, weight))
        families.append((distance, depth))
    furrow = g.math("MAXIMUM", g.math("MAXIMUM", families[0][1], families[1][1]), families[2][1])
    nearest = g.math("MINIMUM", g.math("MINIMUM", families[0][0], families[1][0]), families[2][0])
    plateau = g.smooth(nearest, 0.0, 0.13)

    # Secondary furrows are short dashes that stop at the primary ones, not ruled lines.
    fine = []
    for i, k in enumerate(((30, 7), (-14, 28))):
        distance = grooves(g, u, v, p, w, k, tile, wobble=1.2, seed=40.0 + 5.0 * i)
        present = g.smooth(g.noise(p, g.add(w, 50.0 + 3.0 * i), size=0.3, detail=2.0), 0.4, 0.62)
        dashes = g.smooth(g.noise(p, g.add(w, 60.0 + 3.0 * i), size=0.07, detail=1.0), 0.47, 0.58)
        fine.append(g.mul(g.invert(g.smooth(distance, 0.0, 0.009)), g.mul(present, dashes)))
    fine_furrow = g.mul(g.math("MAXIMUM", fine[0], fine[1]), g.smooth(nearest, 0.02, 0.06))

    crossing = g.mul(g.invert(g.smooth(families[0][0], 0.0, 0.03)), g.invert(g.smooth(families[1][0], 0.0, 0.03)))
    pit = g.mul(g.smooth(crossing, 0.3, 0.7), g.smooth(g.noise(p, g.add(w, 11.0), size=0.5), 0.55, 0.62))

    flakes, _ = g.voronoi(p, g.add(w, 5.0), size=0.035, feature="DISTANCE_TO_EDGE")
    dry = g.smooth(g.noise(p, g.add(w, 9.0), size=0.3, detail=3.0), 0.5, 0.72)
    # Only some edges of a flake lift, so a dry patch is not a net.
    lifted = g.smooth(g.noise(p, g.add(w, 7.0), size=0.025), 0.45, 0.62)
    flake_edge = g.mul(g.invert(g.smooth(flakes, 0.0, 0.004)), g.mul(dry, lifted))

    grain = g.noise(p, g.add(w, 2.0), size=0.02, detail=3.0)
    swell = g.noise(p, g.add(w, 13.0), size=1.2, detail=2.0)

    height = g.add(
        g.mul(g.math("POWER", furrow, 1.3), -0.028),
        g.mul(fine_furrow, -0.007),
        g.mul(plateau, 0.006),
        g.mul(pit, -0.02),
        g.mul(flake_edge, 0.0012),
        g.mul(grain, 0.0015),
        g.mul(swell, 0.004),
    )

    tone = g.smooth(g.noise(p, g.add(w, 17.0), size=1.5, detail=3.0), 0.3, 0.7)
    color = g.mix(g.rgb(srgb(0.81, 0.65, 0.56)), g.rgb(srgb(0.74, 0.57, 0.47)), tone)
    flush = g.smooth(g.noise(p, g.add(w, 23.0), size=0.8, detail=2.0), 0.5, 0.72)
    color = g.mix(color, g.rgb(srgb(0.80, 0.58, 0.53)), g.mul(flush, 0.35))
    shade = g.add(1.0, g.mul(furrow, -0.12), g.mul(fine_furrow, -0.06), g.mul(plateau, 0.03))
    color = g.tint(color, shade)
    color = g.mix(color, g.rgb(srgb(0.46, 0.34, 0.29)), g.mul(pit, 0.7))
    color = g.mix(color, g.rgb(srgb(0.93, 0.89, 0.85)), g.mul(flake_edge, 0.14))

    roughness = g.add(0.46, g.mul(furrow, 0.12), g.mul(flake_edge, 0.15), g.mul(pit, 0.15), g.mul(grain, 0.06))
    return {"color": color, "roughness": roughness, "height": height}


def plaque(g, u, v):
    """Psoriatic scale. Returns dict(color, roughness, height, coverage)."""
    p, w = torus(g, u, v, PLAQUE_TILE, seed=31.0)
    warp = g.vscale(g.vadd(g.noise(p, w, size=0.5, detail=2.0, output="Color"), g.vec(-0.5, -0.5, -0.5)), 0.08)
    q = g.vadd(p, warp)

    plates, _ = g.voronoi(q, w, size=0.32, feature="DISTANCE_TO_EDGE", randomness=1.0)
    crack = g.invert(g.smooth(plates, 0.004, 0.02))
    lift = g.invert(g.smooth(plates, 0.0, 0.09))

    layers = g.noise(q, g.add(w, 4.0), size=0.25, detail=2.0)
    terrace = g.add(g.mul(g.math("FLOOR", g.mul(layers, 5.0)), 0.16), g.mul(layers, 0.2))

    fissures, _ = g.voronoi(q, g.add(w, 8.0), size=0.09, feature="DISTANCE_TO_EDGE")
    fissure = g.mul(g.invert(g.smooth(fissures, 0.0, 0.006)), g.smooth(g.noise(p, g.add(w, 6.0), size=0.4), 0.45, 0.6))

    shed = g.smooth(g.noise(p, g.add(w, 12.0), size=0.7, detail=2.0), 0.62, 0.7)
    coverage = g.mul(g.mul(g.invert(g.mul(crack, 0.92)), g.invert(shed)), g.add(0.85, g.mul(g.noise(p, g.add(w, 2.0), size=0.1), 0.15)))

    solid = g.invert(crack)
    height = g.add(g.mul(solid, 0.035), g.mul(g.mul(lift, solid), 0.012), g.mul(terrace, 0.01), g.mul(fissure, -0.006))

    color = g.mix(g.rgb(srgb(0.90, 0.89, 0.87)), g.rgb(srgb(0.85, 0.81, 0.72)), g.smooth(g.noise(p, g.add(w, 15.0), size=0.6), 0.35, 0.7))
    color = g.tint(color, g.add(0.94, g.mul(lift, 0.06), g.mul(terrace, 0.05), g.mul(fissure, -0.18)))
    roughness = g.add(0.8, g.mul(g.noise(p, g.add(w, 19.0), size=0.15), 0.12))
    return {"color": color, "roughness": roughness, "height": height, "coverage": coverage}


def section(g, u, depth, sc, ve):
    """A cut through the skin at `depth` mm below the local surface; `sc` and `ve` are the layer
    thicknesses. Returns dict(color, roughness, height)."""
    dej0 = sc + ve

    # Rete ridges: 32 per tile so the pattern wraps; their width and phase wander.
    wander = g.noise(ring(g, u, 0.0, SECTION_TILE, seed=40.0), size=0.35, detail=2.0)
    swing = g.math("SINE", g.add(g.mul(u, TAU * 32.0), g.mul(wander, 7.0)))
    # Pegs with steep sides and rounded ends (a half ellipse), of uneven width and reach.
    width = g.add(-0.1, g.mul(g.noise(ring(g, u, 0.0, SECTION_TILE, seed=42.0), size=0.15), 0.5))
    peg = g.math("POWER", g.math("MAXIMUM", g.math("DIVIDE", g.sub(swing, width), g.sub(1.0, width)), 0.0), 0.5)
    reach = g.add(0.45, g.mul(g.smooth(g.noise(ring(g, u, 0.0, SECTION_TILE, seed=44.0), size=0.18, detail=2.0), 0.3, 0.7), 0.9))
    ripple = g.mul(g.sub(g.noise(ring(g, u, 0.0, SECTION_TILE, seed=46.0), size=0.05), 0.5), 0.006)
    dej = g.add(dej0 - 0.012, g.mul(g.mul(peg, reach), 0.04), ripple)

    in_sc = g.invert(g.smooth(depth, sc - 0.002, sc + 0.001))
    in_epidermis = g.invert(g.smooth(depth, g.sub(dej, 0.002), dej))
    basal = g.mul(g.smooth(depth, g.sub(dej, 0.011), g.sub(dej, 0.007)), in_epidermis)
    granular = g.mul(g.band(depth, sc, sc + 0.008, 0.002), g.invert(in_sc))
    papillary = g.invert(g.smooth(depth, g.add(dej, 0.09), g.add(dej, 0.16)))

    # Stratum corneum: compacted lamellae.
    lamellae = g.noise(ring(g, u, depth, SECTION_TILE, stretch=6.0, squash=1.0, seed=50.0), size=0.05, detail=2.0)
    sc_color = g.tint(g.rgb(srgb(0.87, 0.79, 0.64)), g.add(0.95, g.mul(lamellae, 0.1)))

    # Viable epidermis: cells flatten towards the surface; nuclei sit at the cell centres.
    flatten = g.add(1.0, g.mul(g.invert(g.smooth(depth, sc, dej0)), 1.2))
    cells_at = ring(g, u, g.mul(depth, flatten), SECTION_TILE, seed=60.0)
    membrane, _ = g.voronoi(cells_at, size=0.011, feature="DISTANCE_TO_EDGE")
    centre, _ = g.voronoi(cells_at, size=0.011, feature="F1")
    nucleus = g.invert(g.smooth(centre, 0.0018, 0.0032))
    wall = g.invert(g.smooth(membrane, 0.0, 0.0012))
    ve_color = g.rgb(srgb(0.81, 0.64, 0.59))
    ve_color = g.tint(ve_color, g.add(1.0, g.mul(wall, 0.06), g.mul(nucleus, -0.14)))
    ve_color = g.mix(ve_color, g.rgb(srgb(0.71, 0.58, 0.55)), g.mul(granular, 0.6))
    ve_color = g.mix(ve_color, g.rgb(srgb(0.62, 0.46, 0.40)), g.mul(basal, 0.75))

    # Papillary dermis: loose, fine fibres.
    fine = g.noise(ring(g, u, depth, SECTION_TILE, stretch=1.5, squash=1.5, seed=70.0), size=0.012, detail=3.0)
    papillary_color = g.tint(g.rgb(srgb(0.87, 0.73, 0.70)), g.add(0.95, g.mul(fine, 0.1)))

    # Reticular dermis: coarse collagen bundles, two families leaning across each other.
    along = ring(g, u, depth, SECTION_TILE, seed=80.0)
    across = ring(g, u, depth, SECTION_TILE, tilt=0.26, seed=90.0)
    # Bundles break off and restart, and vary in thickness, so the cut does not read as wood grain.
    breaks = g.smooth(g.noise(ring(g, u, depth, SECTION_TILE, stretch=2.5, squash=1.0, seed=85.0), size=0.12, detail=2.0), 0.32, 0.58)
    bundles = g.math(
        "MAXIMUM",
        g.mul(g.smooth(g.wave(along, period=0.03, wobble=2.2, wobble_size=0.18), 0.3, 0.75), breaks),
        g.mul(g.smooth(g.wave(across, period=0.052, wobble=1.6, wobble_size=0.26), 0.45, 0.8), 0.6),
    )
    fibroblast, _ = g.voronoi(ring(g, u, depth, SECTION_TILE, stretch=1.0, squash=4.0, seed=95.0), size=0.06)
    spot = g.invert(g.smooth(fibroblast, 0.004, 0.009))
    reticular_color = g.mix(g.rgb(srgb(0.80, 0.64, 0.62)), g.rgb(srgb(0.89, 0.77, 0.72)), bundles)
    reticular_color = g.mix(reticular_color, g.rgb(srgb(0.64, 0.50, 0.52)), g.mul(spot, 0.6))

    # A few vessels, cut across, below the papillary dermis.
    vessel_d, vessel_id = g.voronoi(ring(g, u, depth, SECTION_TILE, seed=100.0), size=0.35)
    id_r, id_g, _ = g.split(vessel_id)
    has_vessel = g.mul(g.math("LESS_THAN", id_r, 0.3), g.smooth(depth, 0.3, 0.4))
    radius = g.add(0.012, g.mul(id_g, 0.02))
    lumen = g.mul(g.invert(g.smooth(vessel_d, radius, g.add(radius, 0.002))), has_vessel)
    vessel_wall = g.mul(g.band(vessel_d, radius, g.add(radius, 0.007), 0.002), has_vessel)

    dermis_color = g.mix(reticular_color, papillary_color, papillary)
    dermis_color = g.mix(dermis_color, g.rgb(srgb(0.82, 0.62, 0.61)), g.mul(vessel_wall, 0.8))
    dermis_color = g.mix(dermis_color, g.rgb(srgb(0.60, 0.42, 0.44)), g.mul(lumen, 0.85))

    color = g.mix(dermis_color, ve_color, in_epidermis)
    color = g.mix(color, sc_color, in_sc)

    height = g.add(
        g.mul(lamellae, 0.0006),
        g.mul(g.mul(wall, in_epidermis), 0.0005),
        g.mul(g.mul(bundles, g.invert(in_epidermis)), 0.0009),
        g.mul(lumen, -0.01),
    )
    roughness = g.add(0.55, g.mul(in_sc, -0.1), g.mul(in_epidermis, -0.05), g.mul(lumen, -0.2), g.mul(fine, 0.04))
    return {"color": color, "roughness": roughness, "height": height}


def skin_material(name, layer, sc, ve, spot=None):
    """A skin layer's material for renders: the graphs above on object coordinates, laid out as
    the site lays the baked tiles. `layer` is "top" for the stratum corneum, whose up-facing faces
    show the surface, or "cut" for the layers below; `spot` is the plaque's (x, y, radius) in mm.
    The mesh needs a `skin_depth` point attribute, its depth below the local skin surface."""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    g = Graph(tree)
    x, y, _ = g.split(g.out(g.node("ShaderNodeTexCoord"), "Object", ("VECTOR",)))
    nx, ny, nz = g.split(g.out(g.node("ShaderNodeNewGeometry"), "Normal", ("VECTOR",)))
    attribute = g.node("ShaderNodeAttribute", attribute_type="GEOMETRY", attribute_name="skin_depth")
    below = g.math("MAXIMUM", g.out(attribute, "Factor", ("VALUE",)), 0.0)
    fold = LOOK["foldFrom"]
    depth = g.add(g.math("MINIMUM", below, fold), g.math("PINGPONG", g.math("MAXIMUM", g.sub(below, fold), 0.0), SECTION_DEPTH - fold))

    # Along the cut: x on the faces that look along y, y on the side faces.
    side = g.math("GREATER_THAN", g.math("ABSOLUTE", nx), g.math("ABSOLUTE", ny))
    along = g.add(g.mul(x, g.invert(side)), g.mul(y, side))
    cut = section(g, g.mul(along, 1.0 / SECTION_TILE), depth, sc, ve)
    shade = LOOK["shade"]
    light = g.add(1.0 - shade["strength"], g.mul(g.math("EXPONENT", g.mul(depth, -1.0 / shade["falloff"])), shade["strength"]))
    color, roughness, height = g.tint(cut["color"], light), cut["roughness"], cut["height"]

    if layer == "top":
        skin = surface(g, g.mul(x, 1.0 / SURFACE_TILE), g.mul(y, 1.0 / SURFACE_TILE))
        top_color, top_roughness, top_height = skin["color"], skin["roughness"], skin["height"]
        if spot is not None and spot[2] > 0.0:
            px, py, radius = spot
            scale = plaque(g, g.mul(x, 1.0 / PLAQUE_TILE), g.mul(y, 1.0 / PLAQUE_TILE))
            rho = g.math("SQRT", g.add(g.math("POWER", g.sub(x, px), 2.0), g.math("POWER", g.sub(y, py), 2.0)))
            border = g.invert(g.smooth(rho, LOOK["rim"][0] * radius, LOOK["rim"][1] * radius))
            cover = g.mul(scale["coverage"], g.invert(g.smooth(rho, LOOK["scaleFade"][0] * radius, LOOK["scaleFade"][1] * radius)))
            flushed = g.node("ShaderNodeMix", data_type="RGBA", blend_type="MULTIPLY", clamp_factor=True)
            g.feed(flushed, "Factor", border, ("VALUE",))
            g.feed(flushed, "A", top_color, ("RGBA",))
            g.feed(flushed, "B", (*LOOK["erythema"], 1.0), ("RGBA",))
            top_color = g.mix(g.out(flushed, "Result", ("RGBA",)), scale["color"], cover)
            top_roughness = g.add(top_roughness, g.mul(g.sub(scale["roughness"], top_roughness), cover))
            top_height = g.add(top_height, g.mul(g.sub(scale["height"], top_height), cover))
        is_top = g.smooth(nz, *LOOK["topBlend"])
        color = g.mix(color, top_color, is_top)
        roughness = g.add(roughness, g.mul(g.sub(top_roughness, roughness), is_top))
        height = g.add(height, g.mul(g.sub(top_height, height), is_top))

    bump = g.node("ShaderNodeBump")
    g.feed(bump, "Height", height, ("VALUE",))
    g.feed(bump, "Distance", 1.0, ("VALUE",))
    bsdf = g.node("ShaderNodeBsdfPrincipled")
    g.feed(bsdf, "Base Color", color, ("RGBA",))
    g.feed(bsdf, "Roughness", roughness, ("VALUE",))
    g.feed(bsdf, "Sheen Weight", 0.3, ("VALUE",))
    tree.links.new(g.out(bump, "Normal", ("VECTOR",)), bsdf.inputs["Normal"])
    tree.links.new(bsdf.outputs["BSDF"], g.node("ShaderNodeOutputMaterial").inputs["Surface"])
    mat.diffuse_color = (0.8, 0.6, 0.55, 1.0)
    return mat
