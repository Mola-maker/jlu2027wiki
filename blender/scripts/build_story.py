"""Builds the scroll storyboard: one scene, one animation clip per section, exported to story.glb.

    python blender/scripts/export.py          # writes story.glb with the other models

Every clip keys every story object at its first and last frame, so a clip alone fixes the whole
scene: scrolling back and forth between sections never leaves an object where another clip put it.
Visibility is a scale key, 0 or 1. The exporter samples it linearly, so the site shows an object
while its scale is at least 0.5 and draws it at full size. Section 5 has no clip: its scene is the
interactive bench, driven by the physics model.

Section 4 drapes a flexible backing over the plaque with Blender's cloth solver and stores a few
frames of the drape as shape keys. The site blends through them on the frames in DRAPE_FRAMES,
places needles on the draped backing and colours the ones that miss the skin.

Labels are empties named label_<clip>_<key>. The site writes the text for `key` next to the
empty's position while its clip is between the `from` and `to` frames.

Section 1 then dives below its cut face, into the stratum corneum's bricks and mortar and on into
the lipid bilayers of the mortar. build_micro.py builds those levels; no clip keys them, the site
fades them in as the camera comes close.

The camera is not part of the file: its moves are written in shared/story_shots.json, which the
site reads directly and preview_story.py samples through shots.py.
"""

import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bpy  # noqa: E402
from mathutils import Euler, Matrix, Quaternion, Vector  # noqa: E402

import build_micro  # noqa: E402
import build_needles  # noqa: E402
import build_skin  # noqa: E402
import common  # noqa: E402

FRAMES = 100
CLOTH_FRAMES = 48
CLOTH_KEYS = (6, 14, 22, 32, 48)
# Section 4 frames of the drape: the flat sheet appears at the first, then reaches each cloth key in
# turn. The site sets the morph weights from these, because the glTF exporter samples shape-key
# tracks as constant.
DRAPE_FRAMES = (56, 60, 69, 78, 87, 96)
LINEUP_X = 40.0

# Objects keyed in every clip, and label anchors, filled in by build().
STORY = []
LABELS = []


def label(key, clip, start, end, location, accent=False):
    """An anchor for an HTML label; the site shows it while `clip` is between `start` and `end`."""
    obj = bpy.data.objects.new(f"label_{clip}_{key}", None)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    obj["label"] = key
    obj["clip"] = clip
    obj["from"] = start
    obj["to"] = end
    if accent:
        obj["accent"] = 1
    LABELS.append(obj)


# --- geometry -------------------------------------------------------------------------------


def place(mesh, location, rotation=(0.0, 0.0, 0.0)):
    """Rotates, then moves, the mesh's vertices."""
    mesh.transform(Matrix.Translation(location) @ Euler(rotation).to_matrix().to_4x4())


def bake_object(obj, name, location=(0.0, 0.0, 0.0), rotation=(0.0, 0.0, 0.0)):
    """A standalone copy of `obj` with its shape-key mix applied and the given transform baked in."""
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    mesh.name = name
    place(mesh, location, rotation)
    return common.new_object(name, mesh)


def join(objects, name):
    """Joins meshes into one object named `name`, keeping each source's materials."""
    for obj in objects:
        obj.data = obj.data.copy()
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    joined.name = name
    joined.data.name = name
    return joined


def assign(obj, mat):
    obj.data.materials.clear()
    obj.data.materials.append(mat)


def set_shape(obj, params, length=None, tip=None):
    keys = obj.data.shape_keys.key_blocks
    if length is not None:
        lo, hi = common.mm(params, "needle.length_um", "min"), common.mm(params, "needle.length_um", "max")
        keys["length"].value = (length - lo) / (hi - lo)
    if tip is not None:
        lo, hi = common.mm(params, "needle.tip_radius_um", "min"), common.mm(params, "needle.tip_radius_um", "max")
        keys["tip"].value = (tip - lo) / (hi - lo)


def grid(rows, cols, pitch, y_shift=0.0):
    for r in range(rows):
        for c in range(cols):
            yield (c - (cols - 1) / 2) * pitch, (r - (rows - 1) / 2) * pitch + y_shift


def plate(name, w, d, thickness, y_range=None, resolution=(8, 8)):
    y_range = y_range or (-d / 2, d / 2)
    mesh = common.solid_between(name, lambda x, y: thickness, lambda x, y: 0.0, (-w / 2, w / 2), y_range, resolution)
    return common.new_object(name, mesh, build_skin.skin_materials()["backing"])


def patch(params, name, cut, rows, cols, pitch, templates, accent_if=None):
    """A patch backing with its underside at z = 0; the needles are listed, not built.

    The site draws the needles as instances of the template meshes, from the node's `needles`
    extra: [template, x, y, accent] per needle, in the patch's frame. `templates` is
    (full, half): with `cut`, the array is shifted so one row sits on y = 0, that row uses the
    half template, and the rows in front of it are left out, like the cut-away stills.
    `accent_if(x, y)` marks needles the site draws in the accent colour.
    """
    import json

    thickness = common.mm(params, "backing.thickness_um")
    margin = common.mm(params, "backing.margin_um")
    shift = pitch / 2 if cut and rows % 2 == 0 else 0.0
    w = (cols - 1) * pitch + 2 * margin
    d = (rows - 1) * pitch + 2 * margin
    y_lo = -d / 2 + shift
    backing = plate(name, w, d, thickness, (0.0, y_lo + d) if cut else (y_lo, y_lo + d))
    needles = []
    for x, y in grid(rows, cols, pitch, shift):
        if cut and y < -1e-9:
            continue
        template = templates[1] if cut and abs(y) < 1e-9 else templates[0]
        accent = 1 if accent_if is not None and accent_if(x, y) else 0
        needles.append([template.name, round(x, 5), round(y, 5), accent])
    backing["needles"] = json.dumps(needles, separators=(",", ":"))
    return backing


def front_half(back, name):
    """The half in front of the cut: the same mesh as `back`, turned half a turn about z."""
    front = common.new_object(name, back.data)
    front.rotation_euler.z = math.pi
    return front


def skin_halves(params, width, depth, resolution):
    """The skin block split at y = 0: the back half keeps its cut face, the front half slides away."""
    back = build_skin.build_skin(params, width=width, depth=depth, half=True, resolution=resolution, prefix="skin_back")
    front = [front_half(obj, obj.name.replace("skin_back", "skin_front")) for obj in back.values()]
    return list(back.values()), front


def ointment_halves(params):
    back = build_skin.build_ointment(params, half=True, segments=48)
    back.name = "ointment_back"
    return back, front_half(back, "ointment_front")


def drug_particles(params, count=36, seed=3):
    """Drug particles in a thin slab just behind the cut, resting on the ointment's underside at z = 0."""
    import random

    rng = random.Random(seed)
    radius = common.mm(params, "plaque.radius_um")
    parts = []
    for i in range(count):
        x = rng.uniform(-0.8, 0.8) * radius
        y = rng.uniform(0.02, 0.35)
        z = build_skin.plaque_height(params, math.hypot(x, y)) + rng.uniform(0.012, 0.045)
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=rng.uniform(0.008, 0.014), location=(x, y, z))
        # The clips key the drug's location from the world origin, so the joined mesh must keep its origin there.
        bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
        parts.append(bpy.context.view_layer.objects.active)
    mat = common.material("drug", (0.95, 0.66, 0.2), roughness=0.4)
    for obj in parts:
        assign(obj, mat)
    drug = join(parts, "drug")
    common.shade_smooth(drug, 80.0)
    return drug


def lineup(params):
    """Section 3: the four types cut away and inserted in a flat skin slab, far to the side of the plaque."""
    skin = build_skin.build_skin(params, width=4.8, depth=3.0, half=True, plaque=False, resolution=48, prefix="s3_skin")
    half = build_needles.build_needles(params, sweep=math.pi, start=0.0)
    section = common.material("steel_section", (0.72, 0.73, 0.75), metallic=0.35, roughness=0.32)
    coating = common.material("coating_section", (0.25, 0.48, 0.78), roughness=0.3)
    fluid = common.material("hollow_fluid", (0.3, 0.55, 0.85), roughness=0.05, transmission=0.4, alpha=0.9)
    length = common.mm(params, "needle.length_um")
    thickness = common.mm(params, "backing.thickness_um")
    base = length * 0.03
    pitch = 1.1
    objects = list(skin.values())
    for i, kind in enumerate(("solid", "coated", "dissolving", "hollow")):
        x = (i - 1.5) * pitch
        rotation = (0.0, math.pi, 0.0)
        needle = bake_object(half[f"needle_{kind}"], f"s3_{kind}", (x, -0.001, base), rotation)
        assign(needle, half[f"needle_{kind}"].data.materials[0] if kind == "dissolving" else section)
        objects.append(needle)
        if kind == "coated":
            shell = bake_object(half["needle_coated_coating"], "s3_coating", (x, -0.0005, base), rotation)
            assign(shell, coating)
            objects.append(shell)
        if kind == "hollow":
            lumen = common.mm(params, "needle.lumen_radius_um") * 0.92
            profile = [(0.0, 0.0), (lumen, 0.0), (lumen, length), (0.0, length)]
            mesh = common.revolve("s3_fluid", profile, 24, sweep=math.pi, closed=True)
            place(mesh, (x, -0.0005, base), rotation)
            objects.append(common.new_object("s3_fluid", mesh, fluid))
        chip = plate(f"s3_chip_{i}", 0.6, 0.8, thickness, (0.0, 0.4), (2, 2))
        place(chip.data, (x, 0.0, base))
        objects.append(chip)
    for obj in half.values():
        bpy.data.objects.remove(obj)
    for obj in objects:
        obj.location.x += LINEUP_X
    return objects


def cloth_patch(params, template):
    """Drapes a flexible backing over the plaque with the cloth solver and keeps frames as shape keys.

    The sheet is a grid of n x n quads over w x d, listed in its `grid` extra, so the site can
    find the sheet's height under each needle in `needles` (as in `patch`).
    """
    import json

    margin = common.mm(params, "backing.margin_um")
    pitch = common.mm(params, "array.pitch_um")
    cols = common.value(params, "array.cols")
    rows = common.value(params, "array.rows")
    w = (cols - 1) * pitch + 2 * margin
    d = (rows - 1) * pitch + 2 * margin
    n = 52
    top = common.mm(params, "plaque.height_um")
    verts = [(-w / 2 + w * i / n, -d / 2 + d * j / n, top + 0.35) for j in range(n + 1) for i in range(n + 1)]
    faces = [
        (j * (n + 1) + i, j * (n + 1) + i + 1, (j + 1) * (n + 1) + i + 1, (j + 1) * (n + 1) + i)
        for j in range(n)
        for i in range(n)
    ]
    mesh = bpy.data.meshes.new("patch_flex")
    mesh.from_pydata(verts, [], faces)
    film = common.material("backing_film", (0.82, 0.88, 0.93), roughness=0.25, transmission=0.6, alpha=0.55)
    sheet = common.new_object("patch_flex", mesh, film)
    common.shade_smooth(sheet, 80.0)

    # One unit is a millimetre here, which the solver reads as a metre: the drape behaves like a
    # sheet a few metres across, a scale the solver handles well.
    surface = lambda x, y: build_skin.plaque_height(params, math.hypot(x, y))
    collider = common.new_object(
        "collider", common.solid_between("collider", surface, lambda x, y: -0.5, (-6, 6), (-6, 6), (96, 96))
    )
    collider.modifiers.new("collision", "COLLISION")
    collider.collision.thickness_outer = 0.02
    cloth = sheet.modifiers.new("cloth", "CLOTH")
    s = cloth.settings
    s.quality = 8
    s.mass = 0.3
    s.bending_stiffness = 5.0
    s.tension_stiffness = 80.0
    s.compression_stiffness = 80.0
    s.shear_stiffness = 40.0
    s.air_damping = 2.0
    cloth.collision_settings.distance_min = 0.01
    cloth.point_cache.frame_end = CLOTH_FRAMES
    scene = bpy.context.scene
    scene.frame_start, scene.frame_end = 1, CLOTH_FRAMES

    sheet.shape_key_add(name="Basis", from_mix=False)
    frames = {}
    for frame in range(1, CLOTH_FRAMES + 1):
        scene.frame_set(frame)
        if frame in CLOTH_KEYS:
            evaluated = sheet.evaluated_get(bpy.context.evaluated_depsgraph_get())
            frames[frame] = [v.co.copy() for v in evaluated.to_mesh().vertices]
            evaluated.to_mesh_clear()
    sheet.modifiers.remove(cloth)
    for frame in CLOTH_KEYS:
        key = sheet.shape_key_add(name=f"drape_{frame}", from_mix=False)
        for point, co in zip(key.data, frames[frame]):
            point.co = co
    bpy.data.objects.remove(collider)
    scene.frame_set(1)
    sheet["grid"] = json.dumps([n, round(w, 5), round(d, 5)])
    needles = [[template.name, round(x, 5), round(y, 5), 0] for x, y in grid(rows, cols, pitch)]
    sheet["needles"] = json.dumps(needles, separators=(",", ":"))
    return sheet


def ideas(params, patch_z):
    """Section 6: the four routes of the outlook, as simple shapes the site draws as wireframe.

    In the order the section lists them: materials in the backing, a "fermenter" inside the
    needles, a readout ring around the patch, organisms carried below the tips. Positions are
    for the patch resting at `patch_z`; every object's origin is the world origin.
    """
    import random

    rng = random.Random(6)
    thickness = common.mm(params, "backing.thickness_um")
    length = common.mm(params, "needle.length_um")
    pitch = common.mm(params, "array.pitch_um")
    rows, cols = common.value(params, "array.rows"), common.value(params, "array.cols")
    w, d = build_skin.patch_extent(params)

    def capsules(name, centres, size):
        parts = []
        for x, y, z in centres:
            bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=size, location=(x, y, z))
            obj = bpy.context.view_layer.objects.active
            obj.scale = (1.0, 1.0, 1.8)
            obj.rotation_euler = (rng.uniform(0, math.pi), rng.uniform(0, math.pi), 0.0)
            bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
            parts.append(obj)
        joined = join(parts, name)
        common.shade_smooth(joined, 80.0)
        return joined

    half_w, half_d = w / 2 - 0.15, d / 2 - 0.15
    materials = capsules(
        "idea_materials",
        [
            (rng.uniform(-half_w, half_w), rng.uniform(-half_d, half_d), patch_z + rng.uniform(0.3, 0.7) * thickness)
            for _ in range(40)
        ],
        0.05,
    )
    inside = [(x, y, patch_z - 0.3 * length) for x, y in grid(rows, cols, pitch)]
    delivery = capsules("idea_delivery", rng.sample(inside, 20), 0.03)
    bpy.ops.mesh.primitive_torus_add(
        major_radius=max(w, d) / 2 + 0.6,
        minor_radius=0.04,
        major_segments=72,
        minor_segments=6,
        location=(0, 0, patch_z + thickness),
    )
    sensing = bpy.context.view_layer.objects.active
    sensing.name = "idea_sensing"
    common.shade_smooth(sensing, 80.0)
    tips = patch_z - length
    organisms = capsules(
        "idea_organisms",
        [(rng.uniform(-1.6, 1.6), rng.uniform(-1.6, 1.6), tips - rng.uniform(0.02, 0.2)) for _ in range(24)],
        0.04,
    )
    mat = common.material("idea", (0.6, 0.75, 0.95), roughness=0.5)
    out = [materials, delivery, sensing, organisms]
    for obj in out:
        assign(obj, mat)
    return out


# --- animation ------------------------------------------------------------------------------


class Clip:
    """Keys for one section, collected per object and written as one NLA track per object."""

    def __init__(self, name):
        self.name = name
        self.keys = {}

    def key(self, obj, frame, location=None, visible=None, rotation=None):
        entry = self.keys.setdefault(obj.name, {})
        if location is not None:
            entry.setdefault("location", []).append((frame, tuple(location)))
        if visible is not None:
            entry.setdefault("scale", []).append((frame, (1.0, 1.0, 1.0) if visible else (0.0, 0.0, 0.0)))
        if rotation is not None:
            entry.setdefault("rotation_quaternion", []).append((frame, tuple(rotation)))


def write_clip(clip, home):
    """Keys every story object at frame 0 and FRAMES with its home state unless the clip says otherwise."""
    for obj in STORY:
        entry = clip.keys.setdefault(obj.name, {})
        loc, visible = home[obj.name]
        for path, default in (("location", loc), ("scale", (1.0, 1.0, 1.0) if visible else (0.0, 0.0, 0.0))):
            keys = entry.setdefault(path, [])
            frames = {f for f, _ in keys}
            if 0 not in frames:
                keys.append((0, default if not keys else min(keys)[1]))
            if FRAMES not in frames:
                keys.append((FRAMES, max(keys)[1]))
    for name, entry in clip.keys.items():
        _write_object(bpy.data.objects[name], clip.name, entry)


def _push(datablock, name, action):
    track = datablock.animation_data.nla_tracks.new()
    track.name = name
    strip = track.strips.new(name, 0, action)
    if hasattr(strip, "action_slot") and len(action.slots) > 0:
        strip.action_slot = action.slots[0]
    datablock.animation_data.action = None


def _write_object(obj, name, entry):
    obj.animation_data_create()
    action = bpy.data.actions.new(f"{name}_{obj.name}")
    obj.animation_data.action = action
    for path, keys in entry.items():
        last = None
        for frame, val in sorted(keys):
            if path == "rotation_quaternion":
                q = Quaternion(val)
                if last is not None and last.dot(q) < 0:
                    q.negate()
                last = q
                val = tuple(q)
            setattr(obj, path, val)
            obj.keyframe_insert(path, frame=frame)
    for fcurve in _fcurves(action):
        interpolation = "CONSTANT" if fcurve.data_path == "scale" else "BEZIER"
        for point in fcurve.keyframe_points:
            point.interpolation = interpolation
    _push(obj, name, action)


def _fcurves(action):
    if hasattr(action, "fcurves") and len(action.fcurves) > 0:
        return list(action.fcurves)
    curves = []
    for layer in getattr(action, "layers", []):
        for strip in layer.strips:
            for bag in strip.channelbags:
                curves.extend(bag.fcurves)
    return curves


# --- build ----------------------------------------------------------------------------------


def build(params):
    """Builds the story scene and its clips; returns the objects to export."""
    STORY.clear()
    LABELS.clear()
    plaque_h = common.mm(params, "plaque.height_um")
    length = common.mm(params, "needle.length_um")
    pitch = common.mm(params, "array.pitch_um")
    rows = common.value(params, "array.rows")
    cols = common.value(params, "array.cols")

    back, front = skin_halves(params, 10.0, 10.0, 64)
    oint_back, oint_front = ointment_halves(params)
    drug = drug_particles(params)

    full = build_needles.build_needles(params)
    half = build_needles.build_needles(params, sweep=math.pi)
    section = common.material("polymer_section", (0.7, 0.82, 0.92), roughness=0.2, transmission=0.5, alpha=0.95)
    dissolving_full, dissolving_half = full["needle_dissolving"], half["needle_dissolving"]

    def templates(prefix):
        down = bake_object(dissolving_full, f"{prefix}_full", (0, 0, 0), (math.pi, 0.0, 0.0))
        assign(down, dissolving_full.data.materials[0])
        cut = bake_object(dissolving_half, f"{prefix}_half", (0, -0.001, 0), (0.0, math.pi, 0.0))
        assign(cut, section)
        return down, cut

    tpl = templates("tpl")
    patch_full = patch(params, "patch_full", False, rows, cols, pitch, tpl)
    patch_cut = patch(params, "patch_cut", True, rows, cols, pitch, tpl)

    # Section 4 uses the shortest needle and a 0.9 mm pitch, both inside their ranges, like the still:
    # the patch is then wider than the plaque's crown and its outer needles hang over the falling edge.
    short = common.mm(params, "needle.length_um", "min")
    for obj in (dissolving_full, dissolving_half):
        set_shape(obj, params, length=short)
    tpl_short = templates("tpl_short")
    rigid_pitch, rigid_z = 0.9, plaque_h + 0.02

    def misses(x, y):
        return rigid_z - short > build_skin.plaque_height(params, math.hypot(x, y))

    patch_rigid = patch(params, "patch_rigid", True, 8, 8, rigid_pitch, tpl_short, misses)
    for obj in list(full.values()) + list(half.values()):
        bpy.data.objects.remove(obj)

    flex = cloth_patch(params, tpl[0])
    lineup_objects = lineup(params)

    home = {}
    for obj in back + front + [oint_back, oint_front, drug]:
        home[obj.name] = (tuple(obj.location), True)
    for obj in (patch_full, patch_cut, patch_rigid):
        home[obj.name] = ((0.0, 0.0, 0.0), False)
    home[flex.name] = ((0.0, 0.0, 0.0), False)
    for obj in lineup_objects:
        home[obj.name] = (tuple(obj.location), False)
    STORY.extend(back + front + [oint_back, oint_front, drug, patch_full, patch_cut, patch_rigid, flex])
    STORY.extend(lineup_objects)

    # The cut row's outermost needles, 2.1 mm from the centre, still cross the stratum corneum;
    # the corners of the full patch miss, which section 4 then shows.
    patch_rest = plaque_h + length - 0.3
    idea_objects = ideas(params, patch_rest)
    for obj in idea_objects:
        home[obj.name] = ((0.0, 0.0, 0.0), False)
    STORY.extend(idea_objects)
    away = Vector((0.0, -9.0, -2.0))
    clips = []

    # 1. The problem: the ointment lands on the plaque, then the block opens to a cross-section.
    c = Clip("s1")
    for obj in (oint_back, oint_front):
        c.key(obj, 10, location=(0, 0, 1.4))
        c.key(obj, 35, location=(0, 0, 0))
    c.key(drug, 10, location=(0, 0, 1.4 + 0.12))
    c.key(drug, 35, location=(0, 0, 0.12))
    c.key(drug, 55, location=(0, 0, 0))
    for obj in front + [oint_front]:
        c.key(obj, 58, location=tuple(obj.location))
        c.key(obj, 80, location=tuple(Vector(obj.location) + away))
        c.key(obj, 81, visible=False)
        c.key(obj, 0, visible=True)
    clips.append(c)

    # 2. The idea: a patch lands on the plaque and its needles enter the skin.
    c = Clip("s2")
    c.key(patch_full, 0, location=(0, 0, patch_rest + 3.0), visible=True)
    c.key(patch_full, 30, location=(0, 0, patch_rest))
    c.key(patch_full, 60, visible=False)
    c.key(patch_cut, 0, location=(0, 0, patch_rest), visible=False)
    c.key(patch_cut, 60, visible=True)
    for obj in front + [oint_front]:
        c.key(obj, 0, visible=True)
        c.key(obj, 60, visible=False)
    clips.append(c)

    # 3. The four types, cut away side by side.
    c = Clip("s3")
    xs = [LINEUP_X + (i - 1.5) * 1.1 for i in range(4)]
    for obj in lineup_objects:
        c.key(obj, 0, visible=True)
    clips.append(c)

    # 4. The sticking point: a rigid patch rocks on the crown, then a flexible one drapes and wrinkles.
    c = Clip("s4")
    for obj in front + [oint_front, oint_back, drug]:
        c.key(obj, 0, visible=False)
    for obj in front:
        c.key(obj, 54, visible=True)
    c.key(patch_rigid, 0, location=(0, 0, rigid_z + 2.5), visible=True)
    c.key(patch_rigid, 26, location=(0, 0, rigid_z))
    c.key(patch_rigid, 50, location=(0, 0, rigid_z))
    c.key(patch_rigid, 56, location=(0, 0, rigid_z + 4.0))
    c.key(patch_rigid, 57, visible=False)
    c.key(flex, 0, visible=False)
    c.key(flex, DRAPE_FRAMES[0], visible=True)
    clips.append(c)

    # 6. Outlook: the whole patch rests on the skin; the ideas appear as wireframe one after another.
    c = Clip("s6")
    c.key(patch_full, 0, location=(0, 0, patch_rest), visible=True)
    for obj in (oint_front, oint_back, drug):
        c.key(obj, 0, visible=False)
    for i, obj in enumerate(idea_objects):
        c.key(obj, 0, visible=False)
        c.key(obj, 30 + i * 15, visible=True)
    clips.append(c)

    for clip in clips:
        write_clip(clip, home)

    # Label anchors sit just in front of the cut face (y < 0) and only show while their object is still.
    def surface(rho):
        return build_skin.plaque_height(params, rho)

    sc = common.mm(params, "skin.stratum_corneum_um")
    ve = common.mm(params, "skin.viable_epidermis_um")
    oint = common.mm(params, "ointment.thickness_um")
    thickness = common.mm(params, "backing.thickness_um")
    label("ointment", "s1", 84, 100, (0.25, -0.01, surface(0.25) + oint / 2))
    label("sc", "s1", 84, 100, (0.85, -0.01, surface(0.85) - sc / 2))
    label("ve", "s1", 84, 100, (1.25, -0.01, surface(1.25) - sc - ve / 2))
    label("dermis", "s1", 84, 100, (1.65, -0.01, surface(1.65) - 0.3))
    label("backing", "s2", 70, 100, (-0.55, -0.01, patch_rest + thickness / 2))
    label("needle", "s2", 70, 100, (0.3, -0.01, patch_rest - 0.2))
    label("sc", "s2", 70, 100, (0.75, -0.01, surface(0.75) - sc / 2))
    for i, kind in enumerate(("solid", "coated", "dissolving", "hollow")):
        label(kind, "s3", max(0, 12 + i * 22), 34 + i * 22, (xs[i], -0.01, -0.12))
    label("edgeGap", "s4", 32, 50, (3.15, -0.01, (rigid_z - short) / 2), accent=True)
    label("flexBacking", "s4", 84, 100, (-1.0, -1.0, surface(1.414) + 0.04))
    w, d = build_skin.patch_extent(params)
    idea_anchors = (
        (-w / 2 + 0.4, -d / 2 + 0.4, patch_rest + thickness),
        (-0.3, -d / 2 + 0.5, patch_rest - 0.3 * length),
        (max(w, d) / 2 + 0.6, 0.0, patch_rest + thickness),
        (0.8, -1.4, patch_rest - length - 0.1),
    )
    for i, (obj, anchor) in enumerate(zip(idea_objects, idea_anchors, strict=True)):
        label(obj.name.replace("idea_", "idea-"), "s6", 30 + i * 15, 100, anchor)

    # Rest pose: what a still frame of the scene shows before any clip plays.
    for obj in STORY:
        loc, visible = home[obj.name]
        obj.location = loc
        obj.scale = (1.0, 1.0, 1.0) if visible else (0.0, 0.0, 0.0)
    # Section 1's dive below the cut face; no clip keys it, the site fades it in by camera distance.
    micro = build_micro.build(params)
    return STORY + [*tpl, *tpl_short, *LABELS, *micro]


if __name__ == "__main__":
    common.clear_scene()
    build(common.load_params())
