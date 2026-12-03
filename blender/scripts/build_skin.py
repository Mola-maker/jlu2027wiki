"""Builds the skin block, the plaque, the ointment layer and the backing from shared/params.json."""

import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import common  # noqa: E402
import tissue  # noqa: E402

LAYER_GAP = 0.0002


def skin_materials():
    return {
        "stratum_corneum": common.material("skin_stratum_corneum", (0.9, 0.83, 0.74), roughness=0.55),
        "viable_epidermis": common.material("skin_viable_epidermis", (0.8, 0.56, 0.5), roughness=0.6),
        "dermis": common.material("skin_dermis", (0.6, 0.38, 0.38), roughness=0.65),
        "ointment": common.material(
            "ointment", (0.95, 0.82, 0.5), roughness=0.12, transmission=0.4, alpha=0.9, ior=1.4
        ),
        "backing": common.material("backing", (0.86, 0.87, 0.88), roughness=0.45),
    }


def plaque_height(params, rho, height=None, radius=None):
    """A dome whose slope is zero at the rim, so the plaque blends into the surrounding skin."""
    height = common.mm(params, "plaque.height_um") if height is None else height
    radius = common.mm(params, "plaque.radius_um") if radius is None else radius
    if rho >= radius:
        return 0.0
    return height * (1.0 - (rho / radius) ** 2) ** 1.5


def build_skin(
    params,
    width=12.0,
    depth=12.0,
    half=False,
    plaque=True,
    surface=None,
    floor=None,
    resolution=96,
    prefix="skin",
    textured=False,
):
    """Three stacked layers that follow the surface; the dermis has a flat bottom.

    With `half`, only y >= 0 is built so the face at y = 0 is a cut through the plaque centre.
    `surface(x, y)` overrides the plaque, for the curved test surfaces; give such a surface a
    `floor` below its lowest point. With `textured`, the layers take the tissue materials of
    tissue.py instead of plain colours, for renders. Every layer carries a `skin_depth` point
    attribute, its depth below the local surface, which those materials read.
    """
    sc = common.mm(params, "skin.stratum_corneum_um")
    ve = common.mm(params, "skin.viable_epidermis_um")
    dermis = common.mm(params, "skin.dermis_um")
    spot = (0.0, 0.0, common.mm(params, "plaque.radius_um")) if plaque and surface is None else None
    if surface is None:
        surface = (lambda x, y: plaque_height(params, math.hypot(x, y))) if plaque else (lambda x, y: 0.0)
    floor = -(sc + ve + dermis) if floor is None else floor
    mats = skin_materials()
    if textured:
        cut = tissue.skin_material(f"{prefix}_tissue_cut", "cut", sc, ve)
        mats.update(
            stratum_corneum=tissue.skin_material(f"{prefix}_tissue_top", "top", sc, ve, spot),
            viable_epidermis=cut,
            dermis=cut,
        )
    x_range = (-width / 2, width / 2)
    y_range = (0.0, depth / 2) if half else (-depth / 2, depth / 2)
    res = (resolution, resolution // 2 if half else resolution)

    layers = (
        ("stratum_corneum", lambda x, y: surface(x, y), lambda x, y: surface(x, y) - sc + LAYER_GAP),
        ("viable_epidermis", lambda x, y: surface(x, y) - sc, lambda x, y: surface(x, y) - sc - ve + LAYER_GAP),
        ("dermis", lambda x, y: surface(x, y) - sc - ve, lambda x, y: floor),
    )
    objects = {}
    for name, top, bottom in layers:
        mesh = common.solid_between(f"{prefix}_{name}", top, bottom, x_range, y_range, res)
        below = mesh.attributes.new("skin_depth", "FLOAT", "POINT")
        below.data.foreach_set("value", [surface(v.co.x, v.co.y) - v.co.z for v in mesh.vertices])
        obj = common.new_object(f"{prefix}_{name}", mesh, mats[name])
        common.shade_smooth(obj, 30.0)
        objects[obj.name] = obj
    return objects


def build_ointment(params, half=False, rings=48, segments=96):
    """A film over the plaque, thickest in the middle and thinning to nothing at the rim."""
    thickness = common.mm(params, "ointment.thickness_um")
    radius = common.mm(params, "plaque.radius_um") * 1.05
    top, bottom = [], []
    for i in range(rings + 1):
        rho = radius * i / rings
        base = plaque_height(params, rho)
        film = thickness * (1.0 - common.smoothstep(0.7 * radius, radius, rho))
        top.append((rho, base + max(film, LAYER_GAP) + LAYER_GAP))
        bottom.append((rho, base + LAYER_GAP / 2))
    profile = [(0.0, top[0][1])] + top[1:] + list(reversed(bottom[1:])) + [(0.0, bottom[0][1])]
    sweep = math.pi if half else 2 * math.pi
    mesh = common.revolve("ointment", profile, segments, sweep=sweep, closed=True)
    obj = common.new_object("ointment", mesh, skin_materials()["ointment"])
    common.shade_smooth(obj, 30.0)
    return obj


def patch_extent(params, rows=None, cols=None, pitch=None):
    rows = rows or common.value(params, "array.rows")
    cols = cols or common.value(params, "array.cols")
    pitch = pitch or common.mm(params, "array.pitch_um")
    margin = common.mm(params, "backing.margin_um")
    return (cols - 1) * pitch + 2 * margin, (rows - 1) * pitch + 2 * margin


def build_backing(params, rows=None, cols=None, pitch=None, resolution=48, name="backing"):
    """A plate from z = 0 up to its thickness, finely gridded so a vertex shader can bend it."""
    thickness = common.mm(params, "backing.thickness_um")
    w, d = patch_extent(params, rows, cols, pitch)
    mesh = common.solid_between(
        name, lambda x, y: thickness, lambda x, y: 0.0, (-w / 2, w / 2), (-d / 2, d / 2), (resolution, resolution)
    )
    return common.new_object(name, mesh, skin_materials()["backing"])


if __name__ == "__main__":
    common.clear_scene()
    p = common.load_params()
    build_skin(p)
    build_ointment(p)
    build_backing(p)
