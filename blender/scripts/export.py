"""Exports the site's models to site/public/models and stamps them with the params hash.

    blender -b -P blender/scripts/export.py
    python blender/scripts/export.py        # with the bpy module installed

Writes needles.glb (four needle types, broken variants, the coating shell), skin.glb
(skin layers with the plaque, ointment, backing) and story.glb (the scroll storyboard, one
animation per section). The site build refuses GLBs whose hash does not match
shared/params.json.
"""

import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bpy  # noqa: E402

import build_needles  # noqa: E402
import build_skin  # noqa: E402
import build_story  # noqa: E402
import common  # noqa: E402

GLB_MAGIC = 0x46546C67
CHUNK_JSON = 0x4E4F534A


def stamp_glb(path, extras):
    """Merges `extras` into the GLB's asset.extras, rewriting the JSON chunk with valid padding."""
    data = path.read_bytes()
    magic, version, _ = struct.unpack_from("<III", data, 0)
    if magic != GLB_MAGIC:
        raise ValueError(f"{path} is not a GLB file")
    json_len, json_type = struct.unpack_from("<II", data, 12)
    if json_type != CHUNK_JSON:
        raise ValueError(f"{path}: first chunk is not JSON")
    doc = json.loads(data[20 : 20 + json_len])
    rest = data[20 + json_len :]
    doc.setdefault("asset", {}).setdefault("extras", {}).update(extras)
    chunk = json.dumps(doc, separators=(",", ":")).encode("utf-8")
    chunk += b" " * (-len(chunk) % 4)
    header = struct.pack("<III", magic, version, 12 + 8 + len(chunk) + len(rest))
    path.write_bytes(header + struct.pack("<II", len(chunk), CHUNK_JSON) + chunk + rest)


def export_glb(path, objects, animations=False):
    """With `animations`, also writes NLA tracks as clips and custom properties as extras."""
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_morph=True,
        export_morph_normal=True,
        export_extras=animations,
        export_materials="EXPORT",
        export_cameras=False,
        export_animations=animations,
        export_animation_mode="NLA_TRACKS",
        export_optimize_animation_keep_anim_object=True,
    )


def main():
    params = common.load_params()
    stamp = {"paramsHash": common.params_hash(), "units": "millimetre"}
    common.MODELS_DIR.mkdir(parents=True, exist_ok=True)

    common.clear_scene()
    needles = build_needles.build_needles(params)
    path = common.MODELS_DIR / "needles.glb"
    export_glb(path, list(needles.values()))
    stamp_glb(path, stamp)
    print(f"wrote {path} ({path.stat().st_size} bytes)")

    common.clear_scene()
    skin = list(build_skin.build_skin(params).values())
    skin.append(build_skin.build_ointment(params))
    skin.append(build_skin.build_backing(params))
    path = common.MODELS_DIR / "skin.glb"
    export_glb(path, skin)
    stamp_glb(path, stamp)
    print(f"wrote {path} ({path.stat().st_size} bytes)")

    common.clear_scene()
    story = build_story.build(params)
    path = common.MODELS_DIR / "story.glb"
    export_glb(path, story, animations=True)
    stamp_glb(
        path,
        {
            **stamp,
            "frames": build_story.FRAMES,
            "drapeFrames": list(build_story.DRAPE_FRAMES),
            "fps": bpy.context.scene.render.fps,
        },
    )
    print(f"wrote {path} ({path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
