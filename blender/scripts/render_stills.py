"""Renders the L0 stills, one per section, to site/public/stills/s1.webp ... s6.webp.

    blender -b -P blender/scripts/render_stills.py -- s1 s4   # only some shots
    python blender/scripts/render_stills.py                    # all shots, with the bpy module
    STILLS_PREVIEW=1 python blender/scripts/render_stills.py   # quick low-resolution check

Shots read their dimensions from shared/params.json. Where a shot needs a value other than
the default to make its point, it picks one inside the parameter's min/max range and says so.
"""

import math
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

import build_needles  # noqa: E402
import build_skin  # noqa: E402
import common  # noqa: E402
import finish  # noqa: E402

WIDTH, HEIGHT = 1280, 720
SAMPLES = 96
BACKGROUND = (0.013, 0.0152, 0.0185)
ACCENT = (0.91, 0.45, 0.23)


def setup_render():
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = SAMPLES
    scene.cycles.max_bounces = 8
    scene.cycles.transmission_bounces = 8
    try:
        scene.cycles.use_denoising = True
        scene.cycles.denoiser = "OPENIMAGEDENOISE"
    except (AttributeError, TypeError):
        pass
    scene.render.resolution_x, scene.render.resolution_y = WIDTH, HEIGHT
    scene.render.resolution_percentage = 100
    if os.environ.get("STILLS_PREVIEW"):
        scene.render.resolution_percentage = 40
        scene.cycles.samples = 16
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.quality = 82
    try:
        scene.view_settings.view_transform = "AgX"
    except TypeError:
        pass

    world = bpy.data.worlds.new("world")
    scene.world = world
    background = world.node_tree.nodes["Background"]
    background.inputs["Color"].default_value = (*BACKGROUND, 1.0)
    background.inputs["Strength"].default_value = 1.0


def area_light(name, location, target, energy, size):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = energy
    data.size = size
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    aim(obj, target)
    return obj


def lights(target=(0, 0, 0), scale=1.0):
    area_light("key", Vector((-6, -8, 9)) * scale, target, 900 * scale**2, 5 * scale)
    area_light("fill", Vector((9, -6, 4)) * scale, target, 250 * scale**2, 6 * scale)
    area_light("rim", Vector((2, 9, 6)) * scale, target, 500 * scale**2, 4 * scale)


def aim(obj, target):
    direction = Vector(target) - obj.location
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def camera(location, target, lens=50.0, ortho_scale=None):
    data = bpy.data.cameras.new("camera")
    data.clip_start, data.clip_end = 0.01, 200.0
    if ortho_scale:
        data.type = "ORTHO"
        data.ortho_scale = ortho_scale
    else:
        data.lens = lens
    obj = bpy.data.objects.new("camera", data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    aim(obj, target)
    bpy.context.scene.camera = obj
    return obj


def instance(source, name, location, rotation=(0.0, 0.0, 0.0), mat=None):
    """A copy that shares mesh data with `source`; `mat` overrides the material on this copy only."""
    obj = bpy.data.objects.new(name, source.data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = location
    obj.rotation_euler = rotation
    if mat is not None:
        obj.material_slots[0].link = "OBJECT"
        obj.material_slots[0].material = mat
    return obj


def hide(*objects):
    for obj in objects:
        obj.hide_render = True
        obj.hide_viewport = True


def grid_positions(params, rows=None, cols=None, pitch=None):
    rows = rows or common.value(params, "array.rows")
    cols = cols or common.value(params, "array.cols")
    pitch = pitch or common.mm(params, "array.pitch_um")
    for r in range(rows):
        for c in range(cols):
            yield (c - (cols - 1) / 2) * pitch, (r - (rows - 1) / 2) * pitch


def flat_patch(params, needle, z_base, rows=None, cols=None, pitch=None, needle_length=None, surface=None, mat=None):
    """A rigid patch with needles pointing down from z_base; returns the needles that miss the surface."""
    backing = build_skin.build_backing(params, rows, cols, pitch, resolution=4, name="patch_backing")
    backing.location.z = z_base
    length = needle_length or common.mm(params, "needle.length_um")
    lifted = []
    for i, (x, y) in enumerate(grid_positions(params, rows, cols, pitch)):
        misses = surface is not None and z_base - length > surface(x, y)
        obj = instance(needle, f"patch_needle_{i}", (x, y, 0.0), (math.pi, 0.0, 0.0), mat if misses else None)
        obj.parent = backing
        if misses:
            lifted.append(obj)
    return backing, lifted


def set_needle_length(obj, params, length):
    lo, hi = common.mm(params, "needle.length_um", "min"), common.mm(params, "needle.length_um", "max")
    obj.data.shape_keys.key_blocks["length"].value = (length - lo) / (hi - lo)


def section_material():
    """Cut faces of steel read as black against the dark world, so a cut-away's face is satin."""
    return finish.needle_material("steel_section", "steel", (0.72, 0.73, 0.75), metallic=1.0, cut_metallic=0.35)


def cut_row(needles_full, needles_half, name, positions, length, surface, accent, section):
    """Needles of one patch: those at y = 0 are half-needles showing the cut, the rest are whole.

    Each position is (x, y, z, rotation) with the rotation about y only. A needle whose tip stays
    above the surface takes the accent material.
    """
    for i, (x, y, z, rot) in enumerate(positions):
        tip_x, tip_z = x + length * math.sin(rot[1]), z + length * math.cos(rot[1])
        lifted = tip_z > surface(tip_x, y)
        if abs(y) < 1e-9:
            instance(needles_half[name], f"cut_{name}_{i}", (x, -0.001, z), rot, accent if lifted else section)
        else:
            instance(needles_full[name], f"{name}_{i}", (x, y, z), rot, accent if lifted else None)


def half_plate(name, top, bottom, x_range, y_max, resolution=(48, 2)):
    mesh = common.solid_between(name, top, bottom, x_range, (0.0, y_max), resolution)
    return common.new_object(name, mesh, build_skin.skin_materials()["backing"])


def shot_s1(params):
    """Cross-section through the plaque centre with ointment on top."""
    build_skin.build_skin(params, width=9.0, depth=9.0, half=True, resolution=200, textured=True)
    build_skin.build_ointment(params, half=True)
    radius = common.mm(params, "plaque.radius_um")
    focus = (radius * 0.45, 0.0, -0.35)
    camera((radius * 0.45, -12.0, 0.9), focus, ortho_scale=4.6)
    lights((radius * 0.45, 0, 0))


def shot_s2(params):
    """A patch hovering above flat skin."""
    build_skin.build_skin(params, width=16.0, depth=16.0, plaque=False, resolution=8, textured=True)
    needles = build_needles.build_needles(params, textured=True)
    hide(*needles.values())
    backing, _ = flat_patch(params, needles["needle_solid"], z_base=1.5)
    backing.rotation_euler = (math.radians(6), math.radians(-4), math.radians(8))
    camera((-6.5, -11.0, 4.2), (0.0, 0.0, 0.7), lens=50)
    lights((0, 0, 0.6))


def shot_s3(params):
    """Cut-away views of the four types, inserted into a skin cross-section."""
    build_skin.build_skin(params, width=4.6, depth=3.0, half=True, plaque=False, resolution=80, textured=True)
    needles = build_needles.build_needles(params, sweep=math.pi, start=0.0, textured=True)
    hide(*needles.values())
    section = section_material()
    length = common.mm(params, "needle.length_um")
    base = length * 0.03
    pitch = 1.05
    fluid = common.material("hollow_fluid", (0.3, 0.55, 0.85), roughness=0.05, transmission=0.4, alpha=0.9)
    coating = finish.needle_material("coating_section", "coating", (0.25, 0.48, 0.78))
    for i, kind in enumerate(("solid", "coated", "dissolving", "hollow")):
        x = (i - 1.5) * pitch
        # The half-needles span y >= 0; turning about y points them down and keeps the cut at y = 0.
        # Their cut faces sit just in front of the skin's cut face, the needle's in front of the coating's.
        rotation = (0.0, math.pi, 0.0)
        mat = None if kind == "dissolving" else section
        instance(needles[f"needle_{kind}"], f"s3_{kind}", (x, -0.001, base), rotation, mat)
        if kind == "coated":
            instance(needles["needle_coated_coating"], "s3_coating", (x, -0.0005, base), rotation, coating)
        if kind == "hollow":
            lumen = common.mm(params, "needle.lumen_radius_um") * 0.92
            profile = [(0.0, 0.0), (lumen, 0.0), (lumen, length), (0.0, length)]
            mesh = common.revolve("s3_fluid", profile, 24, sweep=math.pi, closed=True)
            fluid_obj = common.new_object("s3_fluid", mesh, fluid)
            fluid_obj.location = (x, -0.0005, base)
            fluid_obj.rotation_euler = rotation
        thickness = common.mm(params, "backing.thickness_um")
        half_plate(f"s3_chip_{i}", lambda x, y: base + thickness, lambda x, y: base, (x - 0.3, x + 0.3), 0.4, (2, 2))
    camera((0.0, -12.0, 1.2), (0.0, 0.0, -0.25), ortho_scale=4.8)
    lights((0, 0, 0))


def shot_s4(params):
    """A rigid patch on the plaque, cut through the middle; needles that miss the skin take the accent.

    Uses the shortest needle and a 0.9 mm pitch, both inside their ranges in params.json, so the
    patch is wider than the plaque's crown and its outer needles hang over the falling edge.
    """
    build_skin.build_skin(params, width=10.0, depth=8.0, half=True, resolution=200, textured=True)
    full = build_needles.build_needles(params, textured=True)
    half = build_needles.build_needles(params, sweep=math.pi, textured=True)
    hide(*full.values(), *half.values())
    length = common.mm(params, "needle.length_um", "min")
    for obj in (full["needle_solid"], half["needle_solid"]):
        set_needle_length(obj, params, length)
    pitch, cols, rows = 0.9, 8, 4
    z_base = common.mm(params, "plaque.height_um") + 0.02
    thickness = common.mm(params, "backing.thickness_um")
    margin = common.mm(params, "backing.margin_um")
    w = (cols - 1) / 2 * pitch + margin
    half_plate("s4_backing", lambda x, y: z_base + thickness, lambda x, y: z_base, (-w, w), (rows - 1) * pitch + margin)
    surface = lambda x, y: build_skin.plaque_height(params, math.hypot(x, y))  # noqa: E731
    positions = [
        ((c - (cols - 1) / 2) * pitch, r * pitch, z_base, (0.0, math.pi, 0.0)) for r in range(rows) for c in range(cols)
    ]
    accent = common.material("accent", ACCENT, roughness=0.35)
    cut_row(full, half, "needle_solid", positions, length, surface, accent, section_material())
    camera((0.0, -14.0, 2.4), (0.0, 0.0, -0.05), ortho_scale=8.4)
    lights((0, 0, 0.2))


def shot_s5(params):
    """The same curved surface, cut through the middle, under a rigid backing (left) and a flexible one (right)."""
    curvature = 3.0
    offset = 3.0
    pitch = common.mm(params, "array.pitch_um")
    length = common.mm(params, "needle.length_um")
    thickness = common.mm(params, "backing.thickness_um")
    margin = common.mm(params, "backing.margin_um")
    accent = common.material("accent", ACCENT, roughness=0.35)
    section = section_material()
    full = build_needles.build_needles(params, textured=True)
    half = build_needles.build_needles(params, sweep=math.pi, textured=True)
    hide(*full.values(), *half.values())
    cols, rows = 8, 3
    xs = [(c - (cols - 1) / 2) * pitch for c in range(cols)]
    w = xs[-1] + margin
    y_max = (rows - 1) * pitch + margin

    def arc(x, radius=curvature):
        return math.sqrt(max(radius**2 - x**2, 0.0)) - curvature

    for side, cx in (("rigid", -offset), ("flexible", offset)):
        skin = build_skin.build_skin(
            params, width=5.0, depth=6.0, half=True, surface=lambda x, y: arc(x), floor=-3.0, resolution=120, prefix=f"skin_{side}", textured=True
        )
        for obj in skin.values():
            obj.location.x = cx
        surface = lambda x, y, cx=cx: arc(x - cx)  # noqa: E731
        if side == "rigid":
            z_base = 0.02
            half_plate("rigid_backing", lambda x, y: z_base + thickness, lambda x, y: z_base, (cx - w, cx + w), y_max)
            positions = [(cx + x, r * pitch, z_base, (0.0, math.pi, 0.0)) for r in range(rows) for x in xs]
        else:
            r_in = curvature + 0.02
            half_plate(
                "flex_backing",
                lambda x, y: arc(x - cx, r_in + thickness),
                lambda x, y: arc(x - cx, r_in),
                (cx - w, cx + w),
                y_max,
            )
            positions = []
            for r in range(rows):
                for x in xs:
                    angle = x / r_in
                    positions.append((cx + r_in * math.sin(angle), r * pitch, r_in * math.cos(angle) - curvature, (0.0, math.pi + angle, 0.0)))
        cut_row(full, half, "needle_solid", positions, length, surface, accent, section)
    camera((0.0, -16.0, 1.6), (0.0, 0.0, -1.0), ortho_scale=12.4)
    lights((0, 0, -0.5))


def shot_s6(params):
    """The patch drawn as glowing wireframe, the visual language for ideas."""
    needles = build_needles.build_needles(params)
    hide(*needles.values())
    wire = common.material("wire", (0.6, 0.72, 0.85), emission=((0.6, 0.75, 0.95), 2.5))
    backing, _ = flat_patch(params, needles["needle_solid"], z_base=0.0)
    for obj in [o for o in bpy.data.objects if o.type == "MESH" and not o.hide_render]:
        obj.material_slots[0].link = "OBJECT"
        obj.material_slots[0].material = wire
        modifier = obj.modifiers.new("wire", "WIREFRAME")
        modifier.thickness = 0.006
        modifier.use_replace = True
    backing.rotation_euler = (math.radians(-12), math.radians(8), 0.0)
    camera((-4.0, -7.5, 3.4), (0.0, 0.0, -0.2), lens=60)
    lights((0, 0, 0))


SHOTS = {"s1": shot_s1, "s2": shot_s2, "s3": shot_s3, "s4": shot_s4, "s5": shot_s5, "s6": shot_s6}


def requested_shots():
    args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv[1:]
    names = [a for a in args if a in SHOTS]
    return names or list(SHOTS)


def main():
    params = common.load_params()
    common.STILLS_DIR.mkdir(parents=True, exist_ok=True)
    for name in requested_shots():
        common.clear_scene()
        setup_render()
        SHOTS[name](params)
        path = common.STILLS_DIR / f"{name}.webp"
        bpy.context.scene.render.filepath = str(path)
        bpy.ops.render.render(write_still=True)
        print(f"wrote {path}")


if __name__ == "__main__":
    main()
