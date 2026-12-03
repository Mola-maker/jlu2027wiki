"""Section 1's dive below the cut face, for the storyboard: the stratum corneum as a wall of bricks
and mortar and, inside one of its mortar gaps, the lipid bilayers.

Each level is an empty named micro_<name>, with these custom properties (glTF extras):

    micro     1 for a level inside the scene, 2 for a level inside level 1
    clip      the clip the level belongs to
    resolve   [far, near]: as the camera comes from `far` to `near` mm of the empty, the level fades in
    cover     optional: within this many mm of the empty, the level fills the shot and hides the
              scene behind it, which the site then skips drawing

The site draws each level in a pass of its own over what is behind it (site/src/scene/micro.ts),
so a level can lie on the cut face without fighting it for depth. A mesh with the micro_ground
material darkens what is behind it instead of covering it.

Level 1, micro_wall, stands on the cut face (y = 0) across the stratum corneum near x = DIVE_X and
follows the plaque's surface. Its frame: x along the surface, z out of the skin, the viewer at −y.
It holds the corneocytes (bricks), the intercellular lipid behind them (the mortar), drug molecules
in the ointment, and `route`: the corners of a drug's path from the ointment down the mortar to
the viable epidermis, as [x, z] in mm. The mortar's `lamellae` are the bilayers of level 2 as lines
across every gap, which the site draws as a texture on the mortar's UVs.

Level 2, micro_bilayers, sits in a horizontal mortar gap on the route. It is modelled in nanometre
units and scaled so that its gap fills level 1's mortar: the levels are illustrative and not to
scale with each other. It holds the corneocytes' edges above and below with their keratin
filaments, the ground the molecules are seen against, the molecule templates the site draws as
instances (`template` extra), `instances`: where each lipid sits, and `lanes`: the heights at which
molecules travel along the gap.

Labels inside a level are empties with `label` and `clip` extras, like the storyboard's.
Molecule colours are vertex colours on one material, so each molecule is one draw call per kind.
"""

import json
import math
import random

import bpy

import build_skin
import common

# Near the crown of the plaque, where its surface is close to level: the levels follow the surface, and a
# steep wall would tilt the bilayers on screen.
DIVE_X = 0.35

# Level 1, mm. Nine rows of corneocytes with mortar between them and above and below.
ROWS = 9
MORTAR = 0.0004
WALL_HALF_WIDTH = 0.07
BRICK_LENGTH = (0.0085, 0.0125)
# The bricks stand slightly proud of the mortar so the key light models their edges; little enough
# that level 2, which lies in the mortar plane, does not shift against them as the camera closes in.
BRICK_FRONT = -0.00012
BRICK_BACK = 0.0002

# Level 2, nanometre units: three bilayers in a gap GAP wide between two corneocytes.
GAP = 20.0
BILAYERS = (-6.0, 0.0, 6.0)
HEAD = 2.3
SPACING = 0.8
STACK_HALF_WIDTH = 31.0
# The camera never sees the corneocytes' edges far out along the gap, so their detail stops short.
DETAIL_HALF_WIDTH = 26.0
DEPTHS = (0.45, 1.25, 2.05, 2.85)
LIPID_MIX = (("micro_mol_ceramide", 0.4), ("micro_mol_cholesterol", 0.3), ("micro_mol_ffa", 0.3))

# sRGB colours. The three lipid classes are told apart by colour only; the text says so.
COLORS = {
    "keratin": (0.85, 0.71, 0.62),
    "fibre": (0.7, 0.53, 0.43),
    "envelope": (0.8, 0.62, 0.52),
    "lipid": (0.92, 0.85, 0.62),
    "tail": (0.94, 0.89, 0.73),
    "ceramide": (0.91, 0.54, 0.44),
    "ffa": (0.91, 0.71, 0.29),
    "cholesterol": (0.55, 0.78, 0.6),
    "hydroxyl": (0.82, 0.92, 0.8),
    "drug": (0.6, 0.48, 0.88),
    "water": (0.37, 0.7, 0.94),
    "water_h": (0.9, 0.95, 1.0),
    "large": (0.91, 0.45, 0.23),
}


# --- small vector helpers --------------------------------------------------------------------


def _add(a, b):
    return (a[0] + b[0], a[1] + b[1], a[2] + b[2])


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _mul(a, s):
    return (a[0] * s, a[1] * s, a[2] * s)


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _cross(a, b):
    return (a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])


def _unit(a):
    n = math.sqrt(_dot(a, a))
    return (a[0] / n, a[1] / n, a[2] / n)


def _to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def _to_srgb(c):
    return c * 12.92 if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055


def _icosphere(subdiv):
    t = (1 + 5**0.5) / 2
    verts = [_unit(v) for v in ((-1, t, 0), (1, t, 0), (-1, -t, 0), (1, -t, 0), (0, -1, t), (0, 1, t), (0, -1, -t), (0, 1, -t), (t, 0, -1), (t, 0, 1), (-t, 0, -1), (-t, 0, 1))]
    faces = [
        (0, 11, 5), (0, 5, 1), (0, 1, 7), (0, 7, 10), (0, 10, 11), (1, 5, 9), (5, 11, 4), (11, 10, 2), (10, 7, 6), (7, 1, 8),
        (3, 9, 4), (3, 4, 2), (3, 2, 6), (3, 6, 8), (3, 8, 9), (4, 9, 5), (2, 4, 11), (6, 2, 10), (8, 6, 7), (9, 8, 1),
    ]  # fmt: skip
    for _ in range(subdiv):
        cache = {}

        def mid(a, b):
            key = (min(a, b), max(a, b))
            if key not in cache:
                verts.append(_unit(_mul(_add(verts[a], verts[b]), 0.5)))
                cache[key] = len(verts) - 1
            return cache[key]

        faces = [f for a, b, c in faces for f in ((a, mid(a, b), mid(c, a)), (b, mid(b, c), mid(a, b)), (c, mid(c, a), mid(b, c)), (mid(a, b), mid(b, c), mid(c, a)))]
    return verts, faces


def rounded_rect(length, height, radius, segments=3):
    """Counter-clockwise outline of a rectangle with round corners, centred on the origin."""
    r = min(radius, height / 2, length / 2)
    hx, hz = length / 2 - r, height / 2 - r
    points = []
    for sx, sz, start in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for i in range(segments + 1):
            a = math.radians(start + 90 * i / segments)
            points.append((sx * hx + r * math.cos(a), sz * hz + r * math.sin(a)))
    return points


class Builder:
    """A mesh built from primitives, with a colour per face, written as vertex colours."""

    def __init__(self):
        self.verts = []
        self.faces = []
        self.colors = []
        self.uvs = []

    def _put(self, verts, faces, color, uvs=None):
        base = len(self.verts)
        self.verts.extend(verts)
        self.uvs.extend(uvs or [(0.0, 0.0)] * len(verts))
        for face in faces:
            self.faces.append(tuple(base + i for i in face))
            self.colors.append(color)

    def sphere(self, centre, radius, color, subdiv=1):
        verts, faces = _icosphere(subdiv)
        self._put([_add(centre, _mul(v, radius)) for v in verts], faces, color)

    def tube(self, points, radius, color, sides=6):
        """A tube along `points` with rounded ends; `radius` is a number or one per point."""
        radii = radius if isinstance(radius, (list, tuple)) else [radius] * len(points)
        n = len(points)
        tangents = [_unit(_sub(points[min(i + 1, n - 1)], points[max(i - 1, 0)])) for i in range(n)]
        ref = (0.0, 1.0, 0.0) if abs(tangents[0][1]) < 0.9 else (1.0, 0.0, 0.0)
        normals = [_unit(_cross(tangents[0], ref))]
        for t in tangents[1:]:
            prev = normals[-1]
            normals.append(_unit(_sub(prev, _mul(t, _dot(prev, t)))))
        verts, faces = [], []
        for p, t, nrm, r in zip(points, tangents, normals, radii, strict=True):
            b = _cross(t, nrm)
            for k in range(sides):
                a = 2 * math.pi * k / sides
                verts.append(_add(p, _add(_mul(nrm, r * math.cos(a)), _mul(b, r * math.sin(a)))))
        for i in range(n - 1):
            for k in range(sides):
                j = (k + 1) % sides
                faces.append((i * sides + k, i * sides + j, (i + 1) * sides + j, (i + 1) * sides + k))
        start = len(verts)
        verts.append(_sub(points[0], _mul(tangents[0], radii[0] * 0.6)))
        verts.append(_add(points[-1], _mul(tangents[-1], radii[-1] * 0.6)))
        last = (n - 1) * sides
        for k in range(sides):
            j = (k + 1) % sides
            faces.append((start, j, k))
            faces.append((start + 1, last + k, last + j))
        self._put(verts, faces, color)

    def prism(self, outline, origin, u, v, thickness, color, inset=0.0, back=True):
        """A convex outline in the plane of `u` and `v` round `origin`, `thickness` deep along u × v.

        With `inset`, the face towards u × v is drawn in by that much and joined to the full
        outline by a bevel, which catches the light along the edge. Without `back`, the face away
        from u × v is left open, for shapes nothing ever sees from behind.
        """
        w = _unit(_cross(u, v))

        def ring(points, depth):
            return [_add(origin, _add(_add(_mul(u, s), _mul(v, t)), _mul(w, depth))) for s, t in points]

        n = len(outline)
        if inset > 0.0:
            cx = sum(s for s, _ in outline) / n
            ct = sum(t for _, t in outline) / n

            def toward(val, centre):
                return val - math.copysign(min(inset, abs(val - centre)), val - centre)

            # Every point moves in by `inset` along both axes: for the round-cornered outlines used
            # here, that is the outline shrunk by `inset` with its corners kept round.
            inner = [(toward(s, cx), toward(t, ct)) for s, t in outline]
            rings = [ring(inner, thickness / 2), ring(outline, thickness / 2 - inset), ring(outline, -thickness / 2)]
        else:
            rings = [ring(outline, thickness / 2), ring(outline, -thickness / 2)]
        verts = [p for r in rings for p in r]
        faces = [tuple(range(n))]
        for k in range(len(rings) - 1):
            for i in range(n):
                j = (i + 1) % n
                faces.append((k * n + i, (k + 1) * n + i, (k + 1) * n + j, k * n + j))
        if back:
            last = (len(rings) - 1) * n
            faces.append(tuple(last + i for i in reversed(range(n))))
        self._put(verts, faces, color)

    def object(self, name, material, smooth_angle=60.0, parent=None):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(self.verts, [], self.faces)
        colors = mesh.color_attributes.new("Col", "BYTE_COLOR", "CORNER")
        for poly, color in zip(mesh.polygons, self.colors, strict=True):
            for loop in poly.loop_indices:
                colors.data[loop].color_srgb = (*color, 1.0)
        mesh.color_attributes.active_color = colors
        if any(uv != (0.0, 0.0) for uv in self.uvs):
            layer = mesh.uv_layers.new(name="UVMap")
            for loop in mesh.loops:
                layer.data[loop.index].uv = self.uvs[loop.vertex_index]
        mesh.update()
        obj = common.new_object(name, mesh, material)
        common.shade_smooth(obj, smooth_angle)
        if parent is not None:
            obj.parent = parent
        return obj


def vertex_color_material(name, roughness):
    """A material whose colour is the mesh's vertex colours, so the glTF carries them."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    if hasattr(mat, "use_nodes") and not mat.use_nodes:
        mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = nodes["Principled BSDF"]
    attribute = nodes.new("ShaderNodeVertexColor")
    attribute.layer_name = "Col"
    mat.node_tree.links.new(attribute.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


def empty(name, parent, location, **extras):
    obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent
    obj.location = location
    for key, val in extras.items():
        obj[key] = val
    return obj


def anchor(key, parent, location, accent=False):
    """A label anchor inside a level, like build_story.label."""
    extras = {"label": key, "clip": "s1"}
    if accent:
        extras["accent"] = 1
    return empty(f"micro_label_{key}", parent, location, **extras)


# --- level 1: the wall -----------------------------------------------------------------------


def wall_rows(rng, sc):
    """Each row's joints, the x of the mortar between neighbouring bricks, laid as a running bond.

    The first row starts at a random offset; each later row puts a joint near the middle of each
    brick of the row above, so joints never line up into a straight channel.
    """
    lo, hi = BRICK_LENGTH
    first = [-WALL_HALF_WIDTH - rng.uniform(0, hi)]
    while first[-1] < WALL_HALF_WIDTH + hi:
        first.append(first[-1] + rng.uniform(lo, hi) + MORTAR)
    rows = [first]
    for _ in range(1, ROWS):
        above = rows[-1]
        joints = []
        for a, b in zip(above, above[1:]):
            joints.append((a + b) / 2 + (b - a) * rng.uniform(-0.18, 0.18))
        joints.insert(0, joints[0] - rng.uniform(lo, hi) - MORTAR)
        joints.append(joints[-1] + rng.uniform(lo, hi) + MORTAR)
        rows.append(joints)
    return rows


def row_band(sc, k):
    """Top and bottom z of row k, counted from the skin surface down."""
    brick = (sc - (ROWS + 1) * MORTAR) / ROWS
    top = sc / 2 - MORTAR - k * (brick + MORTAR)
    return top, top - brick


def gap_below(sc, k):
    """Height of the middle of the mortar below row k."""
    return row_band(sc, k)[1] - MORTAR / 2


def route(rows, sc, start_x):
    """The corners of a drug's path: down a joint, along the mortar to the nearest joint of the next row, and so on."""
    x = min(rows[0], key=lambda j: abs(j - start_x))
    points = [(x, sc / 2 + 0.006), (x, sc / 2)]
    for k in range(ROWS):
        z = gap_below(sc, k)
        points.append((x, z))
        if k + 1 < ROWS:
            x = min(rows[k + 1], key=lambda j: abs(j - x))
            points.append((x, z))
    points.append((x, -sc / 2 - 0.004))
    return points


def build_wall(params):
    rng = random.Random(11)
    sc = common.mm(params, "skin.stratum_corneum_um")

    def surface(x):
        return build_skin.plaque_height(params, abs(x))

    slope = (surface(DIVE_X + 1e-4) - surface(DIVE_X - 1e-4)) / 2e-4
    tilt = math.atan(slope)
    origin = (DIVE_X, 0.0, surface(DIVE_X) - sc / 2)

    def bend(x):
        """How far the curved surface drops below its tangent at the dive point, x along the tangent."""
        wx = DIVE_X + x * math.cos(tilt)
        return surface(wx) - (surface(DIVE_X) + slope * (wx - DIVE_X))

    level = empty("micro_wall", None, origin, micro=1, clip="s1", resolve=[0.35, 0.14], cover=0.006)
    # Turning about y by −tilt keeps local x along the surface.
    level.rotation_euler = (0.0, -tilt, 0.0)

    rows = wall_rows(rng, sc)
    bricks = Builder()
    brick_height = row_band(sc, 0)[0] - row_band(sc, 0)[1]
    for k, joints in enumerate(rows):
        top, bottom = row_band(sc, k)
        for a, b in zip(joints, joints[1:]):
            left, right = a + MORTAR / 2, b - MORTAR / 2
            if right < -WALL_HALF_WIDTH or left > WALL_HALF_WIDTH:
                continue
            left, right = max(left, -WALL_HALF_WIDTH), min(right, WALL_HALF_WIDTH)
            cx = (left + right) / 2
            shade = rng.uniform(0.9, 1.05)
            color = tuple(min(1.0, c * shade) for c in COLORS["keratin"])
            outline = [(cx + s, (top + bottom) / 2 + t + bend(cx + s)) for s, t in rounded_rect(right - left, brick_height, brick_height * 0.42, 2)]
            depth = BRICK_BACK - BRICK_FRONT
            bricks.prism(outline, (0.0, (BRICK_FRONT + BRICK_BACK) / 2, 0.0), (1.0, 0.0, 0.0), (0.0, 0.0, 1.0), depth, color, inset=0.00009, back=False)
    bricks.object("micro_wall_bricks", vertex_color_material("micro_keratin", 0.55), smooth_angle=50.0, parent=level)

    # The mortar's v counts rows, 0.5 at the middle of each gap between them, so the site can draw
    # the lamellae of level 2 into every gap with one repeating texture (`lamellae`).
    pitch = brick_height + MORTAR
    first_gap = gap_below(sc, 0)
    mortar = Builder()
    steps = 40
    for i in range(steps):
        x0 = -WALL_HALF_WIDTH + 2 * WALL_HALF_WIDTH * i / steps
        x1 = -WALL_HALF_WIDTH + 2 * WALL_HALF_WIDTH * (i + 1) / steps
        u0, u1 = (x0 / WALL_HALF_WIDTH + 1) / 2, (x1 / WALL_HALF_WIDTH + 1) / 2
        v0, v1 = (-sc / 2 - first_gap) / pitch + 0.5, (sc / 2 - first_gap) / pitch + 0.5
        mortar._put(
            [(x0, 0.0, -sc / 2 + bend(x0)), (x1, 0.0, -sc / 2 + bend(x1)), (x1, 0.0, sc / 2 + bend(x1)), (x0, 0.0, sc / 2 + bend(x0))],
            [(0, 1, 2, 3)],
            COLORS["lipid"],
            [(u0, v0), (u1, v0), (u1, v1), (u0, v1)],
        )
    mortar_obj = mortar.object("micro_wall_mortar", vertex_color_material("micro_lipid", 0.4), parent=level)
    # The head-group planes of level 2's bilayers, as [v, half width] in rows, and the colour that
    # turns the mortar's into the head groups' (sRGB, for multiplying in linear light).
    nm = MORTAR / GAP
    # Cholesterol's hydroxyl is too small to colour the plane.
    shares = [(COLORS[name.removeprefix("micro_mol_")], share) for name, share in LIPID_MIX if name != "micro_mol_cholesterol"]
    heads = [sum(color[i] * share for color, share in shares) / sum(share for _, share in shares) for i in range(3)]
    tint = [_to_srgb(_to_linear(h) / _to_linear(m)) for h, m in zip(heads, COLORS["lipid"], strict=True)]
    mortar_obj["lamellae"] = json.dumps(
        {
            "lines": [[round(0.5 + (b + side * HEAD) * nm / pitch, 5), round(0.42 * nm / pitch, 5)] for b in BILAYERS for side in (-1, 1)],
            "tint": [round(c, 4) for c in tint],
        },
        separators=(",", ":"),
    )

    drug = Builder()
    for _ in range(26):
        x = rng.uniform(-0.035, 0.035)
        drug.sphere((x, rng.uniform(-0.0012, -0.0003), sc / 2 + bend(x) + rng.uniform(0.0007, 0.009)), rng.uniform(0.00016, 0.00024), COLORS["drug"])
    drug.object("micro_wall_drug", vertex_color_material("micro_drug", 0.35), parent=level)

    straight = route(rows, sc, -0.004)
    corners = [(x, z + bend(x)) for x, z in straight]
    level["route"] = json.dumps([[round(x, 6), round(z, 6)] for x, z in corners], separators=(",", ":"))

    # Level 2 goes in the middle of the longest run of the route along a gap in the middle rows.
    runs = [(abs(b[0] - a[0]), a, b) for a, b in zip(straight, straight[1:]) if a[1] == b[1] and 2 <= _row_of(sc, a[1]) <= 5]
    _, a, b = max(runs)
    middle = (a[0] + b[0]) / 2
    gap = (middle, a[1] + bend(middle))

    near = min((abs((p + q) / 2 - 0.004), (p, q)) for p, q in zip(rows[2], rows[2][1:]))[1]
    centre = (near[0] + near[1]) / 2
    anchor("corneocyte", level, (centre, BRICK_FRONT - 0.0001, sum(row_band(sc, 2)) / 2 + bend(centre)))
    joint = min(rows[4], key=lambda j: abs(j + 0.012))
    anchor("mortar", level, (joint, BRICK_FRONT - 0.0001, sum(row_band(sc, 4)) / 2 + bend(joint)))
    lengths = [math.dist(p, q) for p, q in zip(corners, corners[1:])]
    goal, walked = sum(lengths) * 0.62, 0.0
    for p, q, d in zip(corners, corners[1:], lengths, strict=True):
        if walked + d >= goal:
            f = (goal - walked) / d
            anchor("route", level, (p[0] + (q[0] - p[0]) * f, BRICK_FRONT - 0.0001, p[1] + (q[1] - p[1]) * f))
            break
        walked += d
    return level, gap


def _row_of(sc, z):
    """Which row a mortar gap's height lies under."""
    return min(range(ROWS), key=lambda k: abs(gap_below(sc, k) - z))


# --- level 2: the bilayers -------------------------------------------------------------------


def lipid_templates(level):
    """Molecules with the head group at the origin and the tails along −z, in nanometres.

    Some two thousand lipids are drawn at once, so they are kept to about 200 triangles each: at
    the size they reach on screen, finer spheres and tubes would not show.
    """
    tail = COLORS["tail"]

    def chain(x0, length, wave, steps=6):
        return [(x0 + wave * math.sin(i / steps * math.pi * 2.2), 0.0, -0.26 - length * i / steps) for i in range(steps + 1)]

    radii = [0.105] * 6 + [0.08]
    ceramide = Builder()
    ceramide.sphere((0.0, 0.0, 0.0), 0.36, COLORS["ceramide"], subdiv=1)
    ceramide.tube(chain(-0.14, 1.78, 0.035), radii, tail, sides=5)
    ceramide.tube(chain(0.14, 1.62, -0.03), radii, tail, sides=5)

    ffa = Builder()
    ffa.sphere((0.0, 0.0, 0.0), 0.27, COLORS["ffa"], subdiv=1)
    ffa.tube(chain(0.0, 1.7, 0.03), radii, tail, sides=5)

    cholesterol = Builder()
    cholesterol.sphere((0.0, 0.0, 0.0), 0.17, COLORS["hydroxyl"], subdiv=0)
    hexagon = [(0.155 * math.cos(math.radians(30 + 60 * i)), 0.155 * math.sin(math.radians(30 + 60 * i))) for i in range(6)]
    pentagon = [(0.14 * math.cos(math.radians(90 + 72 * i)), 0.14 * math.sin(math.radians(90 + 72 * i))) for i in range(5)]
    # Four fused rings down the molecule, staggered like a steroid's.
    for (s, t), ring in zip(((0.03, -0.34), (-0.03, -0.6), (0.03, -0.86), (-0.02, -1.1)), (hexagon, hexagon, hexagon, pentagon), strict=True):
        cholesterol.prism(ring, (s, 0.0, t), (1.0, 0.0, 0.0), (0.0, 0.0, 1.0), 0.1, COLORS["cholesterol"])
    cholesterol.tube([(-0.02, 0.0, -1.22), (0.04, 0.0, -1.42), (-0.03, 0.0, -1.6), (0.03, 0.0, -1.8)], 0.075, COLORS["cholesterol"], sides=5)

    material = vertex_color_material("micro_molecule", 0.45)
    out = []
    for name, builder in (("micro_mol_ceramide", ceramide), ("micro_mol_ffa", ffa), ("micro_mol_cholesterol", cholesterol)):
        obj = builder.object(name, material, smooth_angle=70.0, parent=level)
        obj["template"] = 1
        out.append(obj)

    # The travelling molecules are drawn a little larger than the lipids' proportions would make
    # them, so the eye can follow them through the crowd.
    water = Builder()
    water.sphere((0.0, 0.0, 0.0), 0.42, COLORS["water"], subdiv=2)
    for i in range(3):
        a = math.radians(90 + 120 * i)
        water.sphere((0.46 * math.cos(a), 0.15 * (i - 1), 0.46 * math.sin(a)), 0.19, COLORS["water_h"], subdiv=1)

    oil = Builder()
    big = [(0.27 * math.cos(math.radians(30 + 60 * i)), 0.27 * math.sin(math.radians(30 + 60 * i))) for i in range(6)]
    for s in (-0.24, 0.24):
        oil.prism(big, (s, 0.0, 0.0), (1.0, 0.0, 0.0), (0.0, 0.0, 1.0), 0.16, COLORS["drug"], inset=0.03)
    oil.tube([(0.46, 0.0, 0.06), (0.68, 0.0, 0.2), (0.9, 0.0, 0.1)], 0.09, COLORS["drug"], sides=6)

    rng = random.Random(5)
    large = Builder()
    for _ in range(12):
        p = (rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1))
        p = _mul(_unit(p), 1.45 * rng.random() ** 0.5)
        shade = rng.uniform(0.88, 1.06)
        large.sphere(p, rng.uniform(0.8, 1.15), tuple(min(1.0, c * shade) for c in COLORS["large"]), subdiv=2)

    for name, builder in (("micro_mol_hydrophilic", water), ("micro_mol_lipophilic", oil), ("micro_mol_large", large)):
        obj = builder.object(name, material, smooth_angle=70.0, parent=level)
        obj["template"] = 1
        out.append(obj)
    return out


def lipid_layout():
    """Where each lipid sits: [x, y, z, up, spin, lean, lean direction] per template, nanometres and degrees.

    `up` is 1 for the upper leaflet of a bilayer, head up, and −1 for the lower one.
    """
    rng = random.Random(23)
    names = [name for name, _ in LIPID_MIX]
    weights = [w for _, w in LIPID_MIX]
    out = {name: [] for name in names}
    count = int(2 * STACK_HALF_WIDTH / SPACING) + 1
    for centre in BILAYERS:
        for up in (1, -1):
            for d, y in enumerate(DEPTHS):
                for i in range(count):
                    x = -STACK_HALF_WIDTH + i * SPACING + rng.uniform(-0.12, 0.12) + (SPACING / 2 if d % 2 else 0.0)
                    name = rng.choices(names, weights)[0]
                    z = centre + up * (HEAD - (0.25 if name == "micro_mol_cholesterol" else 0.0)) + rng.uniform(-0.07, 0.07)
                    entry = [x, y + rng.uniform(-0.1, 0.1), z, up, rng.uniform(0, 360), rng.uniform(0, 9), rng.uniform(0, 360)]
                    out[name].append([round(v, 2) for v in entry])
    return out


def build_bilayers(wall, gap):
    level = empty("micro_bilayers", wall, (gap[0], 0.0, gap[1]), micro=2, clip="s1", resolve=[0.0085, 0.0026])
    level.scale = (MORTAR / GAP,) * 3

    # What the molecules are seen against: the site draws it as a shade over the wall behind, so
    # the gap darkens between the envelopes and the wall round the level stays as it was.
    ground = Builder()
    reach = STACK_HALF_WIDTH + 1.5
    ground._put([(-reach, 3.6, -GAP / 2), (reach, 3.6, -GAP / 2), (reach, 3.6, GAP / 2), (-reach, 3.6, GAP / 2)], [(0, 1, 2, 3)], (0.0, 0.0, 0.0))
    ground.object("micro_bilayers_ground", vertex_color_material("micro_ground", 1.0), parent=level)

    rng = random.Random(29)
    edges = Builder()
    for side in (1, -1):
        face = side * GAP / 2
        outline = [(-STACK_HALF_WIDTH - 1.5, face), (STACK_HALF_WIDTH + 1.5, face), (STACK_HALF_WIDTH + 1.5, face + side * 14), (-STACK_HALF_WIDTH - 1.5, face + side * 14)]
        if side < 0:
            outline.reverse()
        edges.prism(outline, (0.0, 2.2, 0.0), (1.0, 0.0, 0.0), (0.0, 0.0, 1.0), 4.4, COLORS["envelope"], inset=0.25, back=False)
        # Cross-linked keratin: filaments along the cut, joined by short rungs. Only the three
        # nearest the gap: the level's shots do not reach further into the corneocytes.
        heights = [face + side * h for h in (1.6, 3.9, 6.2)]
        for h in heights:
            phase = rng.uniform(0, math.tau)
            points = [(x, -0.28, h + 0.28 * math.sin(x * 0.45 + phase)) for x in [-DETAIL_HALF_WIDTH + 0.9 * i for i in range(int(2 * DETAIL_HALF_WIDTH / 0.9) + 1)]]
            edges.tube(points, 0.34, COLORS["fibre"], sides=6)
        for a, b in zip(heights, heights[1:]):
            x = -DETAIL_HALF_WIDTH + rng.uniform(0, 2.5)
            while x < DETAIL_HALF_WIDTH:
                edges.tube([(x, -0.3, a), (x + rng.uniform(-0.4, 0.4), -0.3, b)], 0.11, COLORS["fibre"], sides=5)
                x += rng.uniform(1.8, 3.4)
        # The edge facing the gap is lumpy, not machined.
        x = -DETAIL_HALF_WIDTH
        while x < DETAIL_HALF_WIDTH:
            edges.sphere((x, rng.uniform(0.2, 0.8), face + side * rng.uniform(0.05, 0.25)), rng.uniform(0.4, 0.6), COLORS["envelope"])
            x += rng.uniform(1.0, 1.5)
    edges.object("micro_bilayers_edges", vertex_color_material("micro_keratin", 0.55), smooth_angle=75.0, parent=level)

    templates = lipid_templates(level)
    level["instances"] = json.dumps(lipid_layout(), separators=(",", ":"))
    # Hydrophilic molecules move where the head groups of neighbouring bilayers meet, lipophilic ones among the tails.
    level["lanes"] = json.dumps(
        [
            {"template": "micro_mol_hydrophilic", "label": "hydrophilic", "z": 3.0, "y": 0.5},
            {"template": "micro_mol_hydrophilic", "z": -3.0, "y": 2.3},
            {"template": "micro_mol_lipophilic", "label": "lipophilic", "z": 0.0, "y": 0.5},
            {"template": "micro_mol_lipophilic", "z": 6.0, "y": 1.7},
            {"template": "micro_mol_large", "label": "large", "z": -3.0, "y": 1.1, "accent": 1},
        ],
        separators=(",", ":"),
    )
    # Right of the middle, where the captions on the left of the page leave the shot clear.
    anchor("bilayer", level, (13.0, -0.6, 6.0))
    anchor("heads", level, (2.0, -0.6, HEAD))
    anchor("tails", level, (8.0, -0.6, -1.1))
    return level, templates


def build(params):
    """Builds both levels; returns every object to export.

    Prints where the levels sit in the scene, for aiming the dive's camera keys in
    shared/story_shots.json.
    """
    wall, gap = build_wall(params)
    bilayers, _ = build_bilayers(wall, gap)
    objects = [wall]
    pending = [wall]
    while pending:
        obj = pending.pop()
        for child in obj.children:
            objects.append(child)
            pending.append(child)
    bpy.context.view_layer.update()
    for obj in (wall, bilayers):
        x, y, z = obj.matrix_world.translation
        print(f"{obj.name} at [{x:.6f}, {y:.6f}, {z:.6f}]")
    return objects
