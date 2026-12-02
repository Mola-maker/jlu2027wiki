"""Shared helpers for the Blender scripts.

Run the entry scripts either with Blender, `blender -b -P blender/scripts/export.py`,
or with the `bpy` Python module, `python blender/scripts/export.py`.
One Blender unit is one millimetre; shared/params.json stores micrometres.
"""

import hashlib
import json
import math
from pathlib import Path

import bmesh
import bpy

REPO_ROOT = Path(__file__).resolve().parents[2]
PARAMS_PATH = REPO_ROOT / "shared" / "params.json"
MODELS_DIR = REPO_ROOT / "site" / "public" / "models"
STILLS_DIR = REPO_ROOT / "site" / "public" / "stills"


def load_params():
    return json.loads(PARAMS_PATH.read_text(encoding="utf-8"))


def params_hash():
    """SHA-256 of the raw params file; the site build compares it with the hash inside each GLB."""
    return hashlib.sha256(PARAMS_PATH.read_bytes()).hexdigest()


def value(params, path, key="value"):
    node = params
    for part in path.split("."):
        node = node[part]
    return node[key]


def mm(params, path, key="value"):
    """Reads a micrometre parameter and returns millimetres."""
    return value(params, path, key) / 1000.0


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def material(name, color, metallic=0.0, roughness=0.5, transmission=0.0, alpha=1.0, emission=None, ior=1.45):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    if hasattr(mat, "use_nodes") and not mat.use_nodes:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1.0)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Transmission Weight"].default_value = transmission
    bsdf.inputs["IOR"].default_value = ior
    bsdf.inputs["Alpha"].default_value = alpha
    if emission is not None:
        bsdf.inputs["Emission Color"].default_value = (*emission[0], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission[1]
    if alpha < 1.0 and hasattr(mat, "surface_render_method"):
        mat.surface_render_method = "BLENDED"
    mat.diffuse_color = (*color, alpha)
    return mat


def new_object(name, mesh, mat=None, collection=None):
    obj = bpy.data.objects.new(name, mesh)
    (collection or bpy.context.scene.collection).objects.link(obj)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def _ring(radius, z, segments, start, sweep):
    if radius <= 0.0:
        return [(0.0, 0.0, z)]
    count = segments if sweep >= 2 * math.pi - 1e-9 else segments + 1
    step = sweep / segments
    return [(radius * math.cos(start + i * step), radius * math.sin(start + i * step), z) for i in range(count)]


def revolve_coords(profile, segments, sweep=2 * math.pi, start=0.0):
    """Vertex positions for a profile of (radius, z) points revolved around the z axis."""
    coords = []
    for r, z in profile:
        coords.extend(_ring(r, z, segments, start, sweep))
    return coords


def revolve(name, profile, segments=32, sweep=2 * math.pi, start=0.0, closed=False):
    """Builds a mesh by revolving a (radius, z) profile around z.

    A point with radius 0 becomes a single pole vertex. A partial sweep is capped at both
    ends when the profile is closed, so cut-away views look solid. The topology depends only
    on the number of profile points and which of them sit on the axis, so profiles built from
    different parameters can serve as shape keys of each other.
    """
    full = sweep >= 2 * math.pi - 1e-9
    rings = []
    verts = []
    for r, z in profile:
        ring = _ring(r, z, segments, start, sweep)
        rings.append(list(range(len(verts), len(verts) + len(ring))))
        verts.extend(ring)

    faces = []
    pairs = list(zip(rings, rings[1:]))
    if closed:
        pairs.append((rings[-1], rings[0]))
    for a, b in pairs:
        if len(a) == 1 and len(b) == 1:
            continue
        if len(a) == 1 or len(b) == 1:
            pole, ring = (a[0], b) if len(a) == 1 else (b[0], a)
            n = len(ring) if full else len(ring) - 1
            for i in range(n):
                faces.append((pole, ring[i], ring[(i + 1) % len(ring)]))
            continue
        n = len(a) if full else len(a) - 1
        for i in range(n):
            j = (i + 1) % len(a)
            faces.append((a[i], a[j], b[j], b[i]))

    if not full and closed:
        first = [ring[0] for ring in rings]
        last = [ring[-1] for ring in rings]
        faces.append(tuple(dict.fromkeys(first)))
        faces.append(tuple(dict.fromkeys(reversed(last))))

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    _fix_normals(mesh)
    return mesh


def solid_between(name, top, bottom, x_range, y_range, resolution):
    """A closed solid between two height functions over a rectangle, sampled on a grid."""
    (x0, x1), (y0, y1) = x_range, y_range
    nx, ny = resolution
    xs = [x0 + (x1 - x0) * i / nx for i in range(nx + 1)]
    ys = [y0 + (y1 - y0) * j / ny for j in range(ny + 1)]

    verts = []
    for surface in (top, bottom):
        for y in ys:
            for x in xs:
                verts.append((x, y, surface(x, y)))

    def idx(layer, i, j):
        return layer * (nx + 1) * (ny + 1) + j * (nx + 1) + i

    faces = []
    for j in range(ny):
        for i in range(nx):
            faces.append((idx(0, i, j), idx(0, i + 1, j), idx(0, i + 1, j + 1), idx(0, i, j + 1)))
            faces.append((idx(1, i, j), idx(1, i, j + 1), idx(1, i + 1, j + 1), idx(1, i + 1, j)))
    for i in range(nx):
        faces.append((idx(0, i, 0), idx(1, i, 0), idx(1, i + 1, 0), idx(0, i + 1, 0)))
        faces.append((idx(0, i + 1, ny), idx(1, i + 1, ny), idx(1, i, ny), idx(0, i, ny)))
    for j in range(ny):
        faces.append((idx(0, 0, j + 1), idx(1, 0, j + 1), idx(1, 0, j), idx(0, 0, j)))
        faces.append((idx(0, nx, j), idx(1, nx, j), idx(1, nx, j + 1), idx(0, nx, j + 1)))

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    _fix_normals(mesh)
    return mesh


def _fix_normals(mesh):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()


def shade_smooth(obj, angle_deg=40.0):
    for poly in obj.data.polygons:
        poly.use_smooth = True
    if hasattr(obj.data, "set_sharp_from_angle"):
        obj.data.set_sharp_from_angle(angle=math.radians(angle_deg))


def smoothstep(edge0, edge1, x):
    t = min(max((x - edge0) / (edge1 - edge0), 0.0), 1.0)
    return t * t * (3.0 - 2.0 * t)
