"""Bakes the procedural textures of tissue.py (skin) and finish.py (needles) to images for the site.

    python blender/scripts/bake_textures.py              # everything, full size, a few minutes on a CPU
    TEXTURES_PREVIEW=1 python blender/scripts/bake_textures.py   # 256-pixel check into /tmp
    TEXTURES_ONLY=steel,coating python blender/scripts/bake_textures.py   # some sets only

Writes two WebP images per set to site/public/textures/. For the skin (surface, plaque, section):

- <name>-color.webp: sRGB colour; alpha is roughness.
- <name>-normal.webp: tangent-space normal (OpenGL convention, +v up); alpha is the plaque
  scale's coverage, 1 elsewhere.

and shared/tissue_textures.json with each tile's size in millimetres, which the site reads to
project the tiles, tissue.LOOK, which says how to lay them on the skin, and the params hash: the
section bands depend on the layer thicknesses. For the needles (steel, steel-cut, polymer,
polymer-cut, coating):

- needle-<name>-detail.webp: grey is half the tone, the multiplier on the material's colour,
  stored linearly; alpha is roughness.
- needle-<name>-normal.webp: tangent-space normal.

and shared/needle_textures.json with the tile sizes. With TEXTURES_ONLY, a manifest keeps the
entries of the sets it did not bake.

Each graph is baked twice with Cycles onto a plane whose UVs span the tile, once for colour or
tone and once for (roughness, height, coverage); normals come from the height by central
differences, wrapping across the seams that tile.
"""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bpy  # noqa: E402
import numpy as np  # noqa: E402

import common  # noqa: E402
import finish  # noqa: E402
import tissue  # noqa: E402

TEXTURES_DIR = common.REPO_ROOT / "site" / "public" / "textures"
MANIFESTS = {
    "tissue": (
        common.REPO_ROOT / "shared" / "tissue_textures.json",
        "The baked skin textures: tile sizes in millimetres, and how to lay them on the skin (tissue.LOOK). Written by blender/scripts/bake_textures.py.",
    ),
    "needle": (
        common.REPO_ROOT / "shared" / "needle_textures.json",
        "The baked needle finishes: tile sizes in millimetres (see blender/scripts/finish.py). Written by blender/scripts/bake_textures.py.",
    ),
}
# TEXTURES_PREVIEW=1 bakes 256 pixels across into /tmp/tissue-preview; a number sets the width.
PREVIEW = os.environ.get("TEXTURES_PREVIEW", "")
ONLY = [name for name in os.environ.get("TEXTURES_ONLY", "").split(",") if name]
SAMPLES = 4
HEIGHT_OFFSET = 0.1
QUALITY = {"color": 90, "normal": 92}


def section(g, u, v, params):
    depth = g.mul(g.invert(v), tissue.SECTION_DEPTH)
    sc = common.mm(params, "skin.stratum_corneum_um")
    ve = common.mm(params, "skin.viable_epidermis_um")
    return tissue.section(g, u, depth, sc, ve)


def plain(graph):
    return lambda g, u, v, params: graph(g, u, v)


# name: (manifest, graph, pixels across, pixels down, tile across in mm, tile down in mm, wraps across, wraps down)
SETS = {
    "surface": ("tissue", plain(tissue.surface), 2048, 2048, tissue.SURFACE_TILE, tissue.SURFACE_TILE, True, True),
    "plaque": ("tissue", plain(tissue.plaque), 1024, 1024, tissue.PLAQUE_TILE, tissue.PLAQUE_TILE, True, True),
    "section": ("tissue", section, 2048, 1024, tissue.SECTION_TILE, tissue.SECTION_DEPTH, True, False),
    "steel": ("needle", plain(finish.steel), 1024, 1024, finish.AROUND, finish.ALONG, True, False),
    "steel-cut": ("needle", plain(finish.steel_cut), 1024, 1024, finish.CUT_TILE, finish.CUT_TILE, False, False),
    "polymer": ("needle", plain(finish.polymer), 1024, 1024, finish.AROUND, finish.ALONG, True, False),
    "polymer-cut": ("needle", plain(finish.polymer_cut), 1024, 1024, finish.CUT_TILE, finish.CUT_TILE, False, False),
    "coating": ("needle", plain(finish.coating), 1024, 1024, finish.AROUND, finish.ALONG, True, False),
}


def setup():
    common.clear_scene()
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = SAMPLES
    scene.render.bake.margin = 0
    scene.render.bake.use_clear = True


def bake_plane(name):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([(0, 0, 0), (1, 0, 0), (1, 1, 0), (0, 1, 0)], [], [(0, 1, 2, 3)])
    uv = mesh.uv_layers.new(name="UVMap")
    for loop, coords in zip(uv.data, ((0, 0), (1, 0), (1, 1), (0, 1))):
        loop.uv = coords
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def build(name, graph, params):
    """A material whose emission can be switched between the graph's outputs."""
    mat = bpy.data.materials.new(f"bake_{name}")
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    g = tissue.Graph(tree)
    coords = g.node("ShaderNodeTexCoord")
    u, v, _ = g.split(coords.outputs["UV"])
    outputs = graph(g, u, v, params)
    if "tone" in outputs:
        half = g.mul(outputs["tone"], 0.5)
        color = g.vec(half, half, half)
    else:
        color = outputs["color"]
    data = g.vec(outputs["roughness"], g.add(outputs["height"], HEIGHT_OFFSET), outputs.get("coverage", 1.0))
    emission = g.node("ShaderNodeEmission")
    out = g.node("ShaderNodeOutputMaterial")
    tree.links.new(emission.outputs[0], out.inputs["Surface"])
    return mat, emission, {"color": color, "data": data}


def bake(obj, mat, emission, socket, width, height):
    image = bpy.data.images.new(f"{obj.name}_bake", width, height, float_buffer=True, alpha=False)
    image.colorspace_settings.name = "Non-Color"
    tree = mat.node_tree
    target = tree.nodes.new("ShaderNodeTexImage")
    target.image = image
    tree.nodes.active = target
    tree.links.new(socket, emission.inputs["Color"])
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.bake(type="EMIT")
    pixels = np.empty(width * height * 4, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    tree.nodes.remove(target)
    bpy.data.images.remove(image)
    # Rows run bottom to top, as Blender stores them: row index grows with v.
    return pixels.reshape(height, width, 4)


def to_srgb(linear):
    linear = np.clip(linear, 0.0, 1.0)
    return np.where(linear <= 0.0031308, linear * 12.92, 1.055 * np.power(linear, 1 / 2.4) - 0.055)


def normals(heights, du, dv, wrap_u, wrap_v):
    """Tangent-space normals from a height field in mm; du and dv are mm per pixel."""
    if wrap_u:
        dh_du = (np.roll(heights, -1, axis=1) - np.roll(heights, 1, axis=1)) / (2 * du)
    else:
        dh_du = np.gradient(heights, du, axis=1)
    if wrap_v:
        dh_dv = (np.roll(heights, -1, axis=0) - np.roll(heights, 1, axis=0)) / (2 * dv)
    else:
        dh_dv = np.gradient(heights, dv, axis=0)
    n = np.stack([-dh_du, -dh_dv, np.ones_like(heights)], axis=-1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


def save(path, rgba, quality):
    height, width, _ = rgba.shape
    image = bpy.data.images.new(path.stem, width, height, alpha=True)
    image.colorspace_settings.name = "Non-Color"
    image.pixels.foreach_set(np.ascontiguousarray(rgba, dtype=np.float32).ravel())
    image.filepath_raw = str(path)
    image.file_format = "WEBP"
    image.save(filepath=str(path), quality=quality)
    bpy.data.images.remove(image)


def main():
    params = common.load_params()
    out_dir = Path("/tmp/tissue-preview") if PREVIEW else TEXTURES_DIR
    out_dir.mkdir(parents=True, exist_ok=True)
    manifests = {}
    for key, (path, about) in MANIFESTS.items():
        previous = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        manifests[key] = {"about": about}
        if key == "tissue":
            baked = not ONLY or "section" in ONLY
            manifests[key]["paramsHash"] = common.params_hash() if baked else previous.get("paramsHash")
            manifests[key]["look"] = tissue.LOOK
        manifests[key]["tiles"] = previous.get("tiles", {})
    setup()
    for name, (key, graph, width, height, tile_u, tile_v, wrap_u, wrap_v) in SETS.items():
        if ONLY and name not in ONLY:
            continue
        if PREVIEW:
            across = int(PREVIEW) if PREVIEW.isdigit() and int(PREVIEW) > 1 else 256
            width, height = across, max(64, across * height // width)
        obj = bake_plane(f"bake_{name}")
        mat, emission, sockets = build(name, graph, params)
        obj.data.materials.append(mat)
        color = bake(obj, mat, emission, sockets["color"], width, height)
        data = bake(obj, mat, emission, sockets["data"], width, height)
        roughness, heights, coverage = data[..., 0], data[..., 1] - HEIGHT_OFFSET, data[..., 2]
        n = normals(heights, tile_u / width, tile_v / height, wrap_u, wrap_v)
        roughness = np.clip(roughness, 0.0, 1.0)
        if key == "tissue":
            save(out_dir / f"{name}-color.webp", np.dstack([to_srgb(color[..., :3]), roughness]), QUALITY["color"])
            save(out_dir / f"{name}-normal.webp", np.dstack([n * 0.5 + 0.5, np.clip(coverage, 0.0, 1.0)]), QUALITY["normal"])
        else:
            tone = np.clip(color[..., :1], 0.0, 1.0)
            save(out_dir / f"needle-{name}-detail.webp", np.dstack([tone, tone, tone, roughness]), QUALITY["color"])
            save(out_dir / f"needle-{name}-normal.webp", np.dstack([n * 0.5 + 0.5, np.ones_like(roughness)]), QUALITY["normal"])
        manifests[key]["tiles"][name] = {"width": tile_u, "height": tile_v, "pixels": [width, height]}
        relief = float(heights.max() - heights.min()) * 1000
        print(f"baked {name}: {width}x{height}, relief {relief:.2f} um, roughness {roughness.min():.2f}-{roughness.max():.2f}")
        bpy.data.objects.remove(obj)
    if not PREVIEW:
        for key, (path, _) in MANIFESTS.items():
            manifest = manifests[key]
            manifest["tiles"] = {name: manifest["tiles"][name] for name in SETS if name in manifest["tiles"]}
            path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"wrote textures to {out_dir}")


if __name__ == "__main__":
    main()
