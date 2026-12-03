"""Renders storyboard frames in Blender with the site's camera, for checking a shot before export.

    python blender/scripts/preview_story.py OUT_DIR s1,s4 [0,50,100]

Cycles at low resolution and few samples: enough to judge framing and timing, not the look,
which the site renders with its own lights and materials.
"""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bpy  # noqa: E402

import build_story  # noqa: E402
import common  # noqa: E402
import render_stills  # noqa: E402
import shots  # noqa: E402


def stand_in_needles(scene):
    """Copies of the needle templates at each listed position, as the site instances them."""
    for name in ("patch_full", "patch_cut", "patch_rigid", "patch_flex"):
        patch = bpy.data.objects[name]
        for i, (template, x, y, _accent) in enumerate(json.loads(patch["needles"])):
            copy = bpy.data.objects.new(f"{name}_i{i}", bpy.data.objects[template].data)
            scene.collection.objects.link(copy)
            copy.parent = patch
            copy.location = (x, y, 0.0)
    for obj in bpy.data.objects:
        if obj.name.startswith("tpl"):
            obj.hide_render = True


def main():
    args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv[1:]
    out, clips = Path(args[0]), args[1].split(",")
    frames = [int(f) for f in args[2].split(",")] if len(args) > 2 else [0, 30, 60, 80, 100]
    common.clear_scene()
    build_story.build(common.load_params())
    render_stills.setup_render()
    scene = bpy.context.scene
    scene.render.resolution_x = scene.render.resolution_y = 480
    scene.cycles.samples = 12
    scene.render.image_settings.file_format = "PNG"
    render_stills.lights((0, 0, 0))
    camera = bpy.data.objects.new("preview_camera", bpy.data.cameras.new("preview_camera"))
    scene.collection.objects.link(camera)
    scene.camera = camera
    stand_in_needles(scene)
    file = shots.load()
    for clip in clips:
        for owner in [*bpy.data.objects, *bpy.data.shape_keys]:
            if owner.animation_data:
                for track in owner.animation_data.nla_tracks:
                    track.mute = track.name != clip
        for frame in frames:
            scene.frame_set(frame)
            shots.place_camera(camera, clip, frame, file)
            scene.render.filepath = str(out / f"{clip}_{frame:03d}.png")
            bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
