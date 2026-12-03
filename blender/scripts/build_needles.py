"""Builds the four needle types and their broken variants from shared/params.json.

Each intact needle carries two shape keys for the site's sliders: `length` goes from the
minimum to the maximum length, `tip` from the sharpest to the bluntest tip. The basis is the
minimum of both; each key's default weight puts the mesh at the value in params.json.
"""

import math
import random
import sys
import zlib
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import common  # noqa: E402
import finish  # noqa: E402

SEGMENTS = 32
SIDE_POINTS = 6
ARC_POINTS = 6
BREAK_JITTER = 0.08


def cone_profile(length, base_radius, tip_radius):
    """(radius, z) points of a cone whose rounded tip ends exactly at `length`.

    The tip is a sphere of `tip_radius` tangent to the cone wall. The virtual apex sits above
    `length` so the rounded tip still reaches it; a few fixed-point iterations settle the angle.
    """
    apex = length
    for _ in range(20):
        alpha = math.atan2(base_radius, apex)
        apex = length + tip_radius * (1.0 / math.sin(alpha) - 1.0)
    alpha = math.atan2(base_radius, apex)
    centre = apex - tip_radius / math.sin(alpha)
    tangent_r = tip_radius * math.cos(alpha)
    tangent_z = centre + tip_radius * math.sin(alpha)

    points = [(0.0, 0.0), (base_radius, 0.0)]
    for i in range(1, SIDE_POINTS + 1):
        t = i / SIDE_POINTS
        points.append((base_radius + (tangent_r - base_radius) * t, tangent_z * t))
    for i in range(1, ARC_POINTS):
        phi = alpha + (math.pi / 2 - alpha) * i / ARC_POINTS
        points.append((tip_radius * math.cos(phi), centre + tip_radius * math.sin(phi)))
    points.append((0.0, centre + tip_radius))
    return points


def hollow_profile(length, base_radius, tip_radius, lumen_radius):
    """A tube: up the bore, across the rim, down the outer wall to the base."""
    rim_outer = lumen_radius + max(tip_radius, 0.008)
    points = [(lumen_radius, 0.0), (lumen_radius, length), (rim_outer, length)]
    for i in range(1, SIDE_POINTS + 1):
        t = i / SIDE_POINTS
        points.append((rim_outer + (base_radius - rim_outer) * t, length * (1 - t)))
    return points


def broken_profile(length, base_radius, tip_radius, fraction):
    """The lower part of a cone, cut flat at `fraction` of its length."""
    full = cone_profile(length, base_radius, tip_radius)
    cut = length * fraction
    radius_at_cut = base_radius + (full[SIDE_POINTS + 1][0] - base_radius) * (cut / full[SIDE_POINTS + 1][1])
    points = [(0.0, 0.0), (base_radius, 0.0)]
    for i in range(1, SIDE_POINTS + 1):
        t = i / SIDE_POINTS
        points.append((base_radius + (radius_at_cut - base_radius) * t, cut * t))
    points.append((0.0, cut))
    return points


def _jagged_top(mesh, cut, scale, seed):
    """Roughens the break surface so it reads as fractured rather than machined."""
    rng = random.Random(seed)
    for v in mesh.vertices:
        if abs(v.co.z - cut) < 1e-9:
            v.co.z += rng.uniform(-1.0, 1.0) * scale
    mesh.update()


def _add_shape_keys(obj, make_profile, defaults, ranges, **revolve):
    """Basis at the minimum of every range; one key per range at its maximum."""
    basis_args = {key: lo for key, (lo, _) in ranges.items()}
    obj.shape_key_add(name="Basis", from_mix=False)
    for key, (lo, hi) in ranges.items():
        args = dict(basis_args)
        args[key] = hi
        coords = common.revolve_coords(make_profile(**args), SEGMENTS, **revolve)
        shape = obj.shape_key_add(name=key, from_mix=False)
        for point, co in zip(shape.data, coords):
            point.co = co
        shape.slider_min, shape.slider_max = 0.0, 1.0
        shape.value = (defaults[key] - lo) / (hi - lo)


def _needle(name, make_profile, defaults, ranges, mat, revolve):
    basis_args = {key: lo for key, (lo, _) in ranges.items()}
    mesh = common.revolve(name, make_profile(**basis_args), SEGMENTS, closed=True, **revolve)
    obj = common.new_object(name, mesh, mat)
    common.shade_smooth(obj)
    _add_shape_keys(obj, make_profile, defaults, ranges, **revolve)
    return obj


def needle_materials(textured=False):
    """With `textured`, the finishes of finish.py for renders; the site lays the baked ones on the plain materials."""
    if textured:
        return {
            "steel": finish.needle_material("needle_steel", "steel", (0.78, 0.79, 0.8), metallic=1.0),
            "coating": finish.needle_material("needle_coating", "coating", (0.33, 0.52, 0.72)),
            "polymer": finish.needle_material(
                "needle_polymer", "polymer", (0.78, 0.87, 0.95), transmission=0.85, alpha=0.9, ior=1.5
            ),
        }
    return {
        "steel": common.material("needle_steel", (0.78, 0.79, 0.8), metallic=1.0, roughness=0.22),
        "coating": common.material("needle_coating", (0.33, 0.52, 0.72), roughness=0.35),
        "polymer": common.material(
            "needle_polymer", (0.78, 0.87, 0.95), roughness=0.08, transmission=0.85, alpha=0.9, ior=1.5
        ),
    }


def build_needles(params, sweep=2 * math.pi, start=0.0, textured=False):
    """Creates every needle object in the current scene and returns them by name."""
    p = lambda path, key="value": common.mm(params, path, key)  # noqa: E731
    base = p("needle.base_radius_um")
    lumen = p("needle.lumen_radius_um")
    coat = p("needle.coating_thickness_um")
    fraction = common.value(params, "needle.broken_fraction")
    defaults = {"length": p("needle.length_um"), "tip": p("needle.tip_radius_um")}
    ranges = {
        "length": (p("needle.length_um", "min"), p("needle.length_um", "max")),
        "tip": (p("needle.tip_radius_um", "min"), p("needle.tip_radius_um", "max")),
    }
    mats = needle_materials(textured)
    revolve = {"sweep": sweep, "start": start}

    def cone(length, tip):
        return cone_profile(length, base, tip)

    def coating(length, tip):
        return cone_profile(length + coat, base + coat, tip + coat)

    def hollow(length, tip):
        return hollow_profile(length, base, tip, lumen)

    objects = {}
    for kind, profile, mat in (
        ("solid", cone, mats["steel"]),
        ("coated", cone, mats["steel"]),
        ("dissolving", cone, mats["polymer"]),
        ("hollow", hollow, mats["steel"]),
    ):
        name = f"needle_{kind}"
        objects[name] = _needle(name, profile, defaults, ranges, mat, revolve)

        broken_name = f"{name}_broken"
        length, tip = defaults["length"], defaults["tip"]
        if kind == "hollow":
            broken = hollow_profile(length * fraction, base, tip, lumen)
            cut = length * fraction
        else:
            broken = broken_profile(length, base, tip, fraction)
            cut = length * fraction
        mesh = common.revolve(broken_name, broken, SEGMENTS, closed=True, **revolve)
        _jagged_top(mesh, cut, BREAK_JITTER * base, seed=zlib.crc32(kind.encode()))
        obj = common.new_object(broken_name, mesh, mat)
        common.shade_smooth(obj)
        objects[broken_name] = obj

    coating_name = "needle_coated_coating"
    objects[coating_name] = _needle(coating_name, coating, defaults, ranges, mats["coating"], revolve)
    return objects


if __name__ == "__main__":
    common.clear_scene()
    build_needles(common.load_params())
