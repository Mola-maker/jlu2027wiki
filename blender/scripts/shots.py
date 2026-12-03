"""The storyboard's camera moves, read from shared/story_shots.json.

Sampled exactly as site/src/scene/shots.ts samples them (monotone cubic per channel, distance on
a log scale), so a Blender preview frames what the site shows. Plain Python apart from
`place_camera`, so the sampler can be checked without Blender.
"""

import json
import math
from pathlib import Path

SHOTS_PATH = Path(__file__).resolve().parents[2] / "shared" / "story_shots.json"


def load():
    return json.loads(SHOTS_PATH.read_text(encoding="utf-8"))


def _channels(key):
    return [*key["target"], key["azimuth"], key["elevation"], math.log(key["distance"]), key["lens"]]


def _tangents(frames, values, holds):
    """Fritsch-Butland tangents: no overshoot between keys, zero at holds and at the ends."""
    m = [0.0] * len(values)
    for i in range(1, len(values) - 1):
        if holds[i]:
            continue
        h0, h1 = frames[i] - frames[i - 1], frames[i + 1] - frames[i]
        d0, d1 = (values[i] - values[i - 1]) / h0, (values[i + 1] - values[i]) / h1
        if d0 * d1 <= 0:
            continue
        m[i] = 3 * (h0 + h1) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1)
    return m


def _runs(keys):
    runs = []
    for key in keys:
        if not runs or key.get("cut"):
            runs.append([])
        runs[-1].append(key)
    return runs


def sample(keys, frame):
    """The camera pose (target, azimuth, elevation, distance, lens) at `frame` of a clip."""
    keys = sorted(keys, key=lambda k: k["frame"])
    run = _runs(keys)[0]
    for candidate in _runs(keys):
        if frame >= candidate[0]["frame"]:
            run = candidate
    if len(run) == 1 or frame <= run[0]["frame"]:
        values = _channels(run[0])
    elif frame >= run[-1]["frame"]:
        values = _channels(run[-1])
    else:
        i = 0
        while frame > run[i + 1]["frame"]:
            i += 1
        frames = [k["frame"] for k in run]
        holds = [bool(k.get("hold")) for k in run]
        h = frames[i + 1] - frames[i]
        u = (frame - frames[i]) / h
        h00, h10 = 2 * u**3 - 3 * u**2 + 1, u**3 - 2 * u**2 + u
        h01, h11 = -2 * u**3 + 3 * u**2, u**3 - u**2
        values = []
        for c in range(7):
            series = [_channels(k)[c] for k in run]
            m = _tangents(frames, series, holds)
            values.append(h00 * series[i] + h10 * h * m[i] + h01 * series[i + 1] + h11 * h * m[i + 1])
    x, y, z, azimuth, elevation, log_distance, lens = values
    return {"target": (x, y, z), "azimuth": azimuth, "elevation": elevation, "distance": math.exp(log_distance), "lens": lens}


def camera_location(pose):
    az, el = math.radians(pose["azimuth"]), math.radians(pose["elevation"])
    x, y, z = pose["target"]
    d = pose["distance"]
    return (x + d * math.sin(az) * math.cos(el), y - d * math.cos(az) * math.cos(el), z + d * math.sin(el))


def place_camera(cam, clip, frame, shots=None):
    """Puts the Blender camera `cam` where the site's camera is at `frame` of `clip`."""
    from mathutils import Vector

    shots = shots or load()
    pose = sample(shots["clips"][clip], frame)
    location = Vector(camera_location(pose))
    cam.location = location
    cam.rotation_mode = "QUATERNION"
    cam.rotation_quaternion = (Vector(pose["target"]) - location).to_track_quat("-Z", "Y")
    # The site measures the lens on a square frame and fits its height to the view.
    cam.data.sensor_fit = "VERTICAL"
    cam.data.sensor_height = shots["sensor"]
    cam.data.lens = pose["lens"]
