"""Bakes the procedural skin textures of tissue.py to images for the site.

    python blender/scripts/bake_textures.py              # full size, about a few minutes on a CPU
    TEXTURES_PREVIEW=1 python blender/scripts/bake_textures.py   # 256-pixel check into /tmp

Writes, for each of surface, plaque and section, two WebP images to site/public/textures/:

- <name>-color.webp: sRGB colour; alpha is roughness.
- <name>-normal.webp: tangent-space normal (OpenGL convention, +v up); alpha is the plaque
  scale's coverage, 1 elsewhere.

and shared/tissue_textures.json with each tile's size in millimetres, which the site reads to
project the tiles, tissue.LOOK, which says how to lay them on the skin, and the params hash: the
section bands depend on the layer thicknesses. TEXTURES_ONLY=surface,plaque bakes some sets and
keeps the others' entries.

Each graph is baked twice with Cycles onto a plane whose UVs span the tile, once for colour and
once for (roughness, height, coverage); normals come from the height by central differences,
wrapping across the seams that tile.
"""

import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bpy  # noqa: E402
import numpy as np  # noqa: E402

import common  # noqa: E402
import tissue  # noqa: E402

TEXTURES_DIR = common.REPO_ROOT / "site" / "public" / "textures"
MANIFEST = common.REPO_ROOT / "shared" / "tissue_textures.json"
# TEXTURES_PREVIEW=1 bakes 256 pixels across into /tmp/tissue-preview; a number sets the width.
PREVIEW = os.environ.get("TEXTURES_PREVIEW", "")
ONLY = [name for name in os.environ.get("TEXTURES_ONLY", "").split(",") if name]
SAMPLES = 4
HEIGHT_OFFSET = 0.1
QUALITY = {"color": 90, "normal": 92}

# name: (pixels across, pixels down, tile across in mm, tile down in mm, whether it wraps down too)
SETS = {
    "surface": (2048, 2048, tissue.SURFACE_TILE, tissue.SURFACE_TILE, True),
    "plaque": (1024, 1024, tissue.PLAQUE_TILE, tissue.PLAQUE_TILE, True),
    "section": (2048, 1024, tissue.SECTION_TILE, tissue.SECTION_DEPTH, False),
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


def build(name, params):
    """A material whose emission can be switched between the graph's outputs."""
    mat = bpy.data.materials.new(f"bake_{name}")
    mat.use_nodes = True
    tree = mat.node_tree
    tree.nodes.clear()
    g = tissue.Graph(tree)
    coords = g.node("ShaderNodeTexCoord")
    u, v, _ = g.split(coords.outputs["UV"])
    if name == "surface":
        outputs = tissue.surface(g, u, v)
    elif name == "plaque":
        outputs = tissue.plaque(g, u, v)
    else:
        depth = g.mul(g.invert(v), tissue.SECTION_DEPTH)
        sc = common.mm(params, "skin.stratum_corneum_um")
        ve = common.mm(params, "skin.viable_epidermis_um")
        outputs = tissue.section(g, u, depth, sc, ve)
    data = g.vec(outputs["roughness"], g.add(outputs["height"], HEIGHT_OFFSET), outputs.get("coverage", 1.0))
    emission = g.node("ShaderNodeEmission")
    out = g.node("ShaderNodeOutputMaterial")
    tree.links.new(emission.outputs[0], out.inputs["Surface"])
    return mat, emission, {"color": outputs["color"], "data": data}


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


def normals(heights, du, dv, wrap_v):
    """Tangent-space normals from a height field in mm; du and dv are mm per pixel."""
    dh_du = (np.roll(heights, -1, axis=1) - np.roll(heights, 1, axis=1)) / (2 * du)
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
    previous = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() else {}
    manifest = {
        "about": "The baked skin textures: tile sizes in millimetres, and how to lay them on the skin (tissue.LOOK). Written by blender/scripts/bake_textures.py.",
        "paramsHash": common.params_hash() if not ONLY or "section" in ONLY else previous.get("paramsHash"),
        "look": tissue.LOOK,
        "tiles": previous.get("tiles", {}),
    }
    setup()
    for name, (width, height, tile_u, tile_v, wrap_v) in SETS.items():
        if ONLY and name not in ONLY:
            continue
        if PREVIEW:
            across = int(PREVIEW) if PREVIEW.isdigit() and int(PREVIEW) > 1 else 256
            width, height = across, max(64, across * height // width)
        obj = bake_plane(f"bake_{name}")
        mat, emission, sockets = build(name, params)
        obj.data.materials.append(mat)
        color = bake(obj, mat, emission, sockets["color"], width, height)
        data = bake(obj, mat, emission, sockets["data"], width, height)
        roughness, heights, coverage = data[..., 0], data[..., 1] - HEIGHT_OFFSET, data[..., 2]
        n = normals(heights, tile_u / width, tile_v / height, wrap_v)
        color_rgba = np.dstack([to_srgb(color[..., :3]), np.clip(roughness, 0.0, 1.0)])
        normal_rgba = np.dstack([n * 0.5 + 0.5, np.clip(coverage, 0.0, 1.0)])
        save(out_dir / f"{name}-color.webp", color_rgba, QUALITY["color"])
        save(out_dir / f"{name}-normal.webp", normal_rgba, QUALITY["normal"])
        manifest["tiles"][name] = {"width": tile_u, "height": tile_v, "pixels": [width, height]}
        relief = float(heights.max() - heights.min()) * 1000
        print(f"baked {name}: {width}x{height}, relief {relief:.1f} um, roughness {roughness.min():.2f}-{roughness.max():.2f}")
        bpy.data.objects.remove(obj)
    if not PREVIEW:
        manifest["tiles"] = {name: manifest["tiles"][name] for name in SETS if name in manifest["tiles"]}
        MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"wrote textures to {out_dir}")


if __name__ == "__main__":
    main()
