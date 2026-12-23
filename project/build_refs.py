"""Procedural Blender 4.2.9 LTS builder & renderer for 5 reference frames (9:16).

Project: How a Microwave Actually Heats Food (Step 3: reference frames only)
Spec:    plan/refs-spec.md

Usage:
    blender -b --python project/build_refs.py -- --mode preview
    blender -b --python project/build_refs.py -- --mode final
    blender -b --python project/build_refs.py -- --mode preview --shots 1,4
"""

import argparse
import math
import os
import random
import sys
import time

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

# ---------------------------------------------------------------------------
# Paths
# ---------------------------------------------------------------------------
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
BLEND_PATH = os.path.join(SCRIPT_DIR, "microwave_refs.blend")
REFS_DIR = os.path.join(PROJECT_ROOT, "refs")
PREVIEW_DIR = os.path.join(REFS_DIR, "preview")

SHOT_FILENAMES = {
    1: "ref-1-hook.png",
    2: "ref-2-cutaway-tour.png",
    3: "ref-3-wave-path.png",
    4: "ref-4-heating.png",
    5: "ref-5-warning.png",
}

# ---------------------------------------------------------------------------
# Shared physical constants & layout coordinates (meters, Z-up, +X right, -Y front)
# ---------------------------------------------------------------------------
LAMBDA_MW = 0.122
HALF_LAMBDA = 0.061

CAVITY_X = (-0.240, 0.110)
CAVITY_Y = (-0.175, 0.165)
CAVITY_Z = (0.045, 0.275)
CAVITY_CENTER = Vector((-0.065, -0.005, 0.160))
CAVITY_WALL = 0.0025

CHASSIS_X = (-0.260, 0.260)
CHASSIS_Y = (-0.200, 0.200)
CHASSIS_Z = (0.015, 0.325)
CHASSIS_WALL = 0.004

PORT_Y = (-0.018, 0.068)
PORT_Z = (0.197, 0.240)
WG_X = (0.110, 0.232)
WG_Y = (-0.020, 0.070)
WG_Z = (0.195, 0.242)
WG_WALL = 0.002

ANTENNA_XY = (0.182, 0.025)

FOOD_CENTER_XY = (-0.065, -0.005)
FOOD_Z_BOT = 0.075
FOOD_Z_SIDE_TOP = 0.126
FOOD_Z_APEX = 0.138
FOOD_RADIUS = 0.081

BOWL_Z_BOT = 0.069
BOWL_Z_TOP = 0.119
BOWL_R_OUT = 0.088
BOWL_WALL = 0.006

DOOR_HINGE = Vector((-0.260, -0.200, 0.0))
DOOR_X = (-0.260, 0.120)
DOOR_Y = (-0.228, -0.200)
DOOR_Z = (0.025, 0.315)
DOOR_WIN_X = (-0.215, 0.085)
DOOR_WIN_Z = (0.068, 0.262)

# Fork anchor points (Shot 5)
FORK_HANDLE_PT = Vector((-0.128, 0.005, 0.082))
FORK_TIP_CENTER = Vector((0.008, -0.014, 0.172))

# ---------------------------------------------------------------------------
# Utilities
# ---------------------------------------------------------------------------

def hex_to_linear(hex_str):
    h = hex_str.lstrip("#")
    srgb = [int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]

    def to_lin(c):
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (to_lin(srgb[0]), to_lin(srgb[1]), to_lin(srgb[2]), 1.0)


def parse_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1:]
    else:
        argv = []
    p = argparse.ArgumentParser()
    p.add_argument("--mode", choices=["preview", "final", "build"], default="preview")
    p.add_argument("--shots", default="1,2,3,4,5")
    p.add_argument("--samples-override", type=int, default=0)
    args = p.parse_args(argv)
    args.shot_list = [int(s.strip()) for s in args.shots.split(",") if s.strip()]
    return args


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_or_create_collection(name, parent=None):
    if name in bpy.data.collections:
        return bpy.data.collections[name]
    col = bpy.data.collections.new(name)
    if parent is None:
        bpy.context.scene.collection.children.link(col)
    else:
        parent.children.link(col)
    return col


def link_to_col(obj, col):
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)


def set_smooth(obj, smooth=True):
    if obj.type != "MESH":
        return
    mesh = obj.data
    vals = [smooth] * len(mesh.polygons)
    if vals:
        mesh.polygons.foreach_set("use_smooth", vals)
    mesh.update()


def finalize_bmesh(bm, name, col, mat=None, smooth=True, bevel_width=0.0, bevel_segs=2):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    link_to_col(obj, col)
    if mat is not None:
        if len(obj.data.materials) == 0:
            obj.data.materials.append(mat)
        else:
            obj.data.materials[0] = mat
    if bevel_width > 0.0:
        mod = obj.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel_width
        mod.segments = bevel_segs
        mod.limit_method = "ANGLE"
        mod.angle_limit = math.radians(32.0)
        mod.harden_normals = False
    set_smooth(obj, smooth)
    return obj


def add_box(name, x_range, y_range, z_range, col, mat, bevel=0.0, segs=2, smooth=False):
    bm = bmesh.new()
    cx = 0.5 * (x_range[0] + x_range[1])
    cy = 0.5 * (y_range[0] + y_range[1])
    cz = 0.5 * (z_range[0] + z_range[1])
    sx = x_range[1] - x_range[0]
    sy = y_range[1] - y_range[0]
    sz = z_range[1] - z_range[0]
    mat_t = Matrix.Translation((cx, cy, cz)) @ Matrix.Diagonal((sx, sy, sz, 1.0))
    bmesh.ops.create_cube(bm, size=1.0, matrix=mat_t)
    return finalize_bmesh(bm, name, col, mat, smooth=smooth, bevel_width=bevel, bevel_segs=segs)


def add_cylinder(name, center, radius, height, col, mat, segs=40, axis="Z", bevel=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=radius,
        radius2=radius,
        depth=height,
    )
    if axis == "X":
        bmesh.ops.rotate(bm, verts=bm.verts, matrix=Matrix.Rotation(math.pi / 2, 3, "Y"))
    elif axis == "Y":
        bmesh.ops.rotate(bm, verts=bm.verts, matrix=Matrix.Rotation(math.pi / 2, 3, "X"))
    bmesh.ops.translate(bm, verts=bm.verts, vec=center)
    return finalize_bmesh(bm, name, col, mat, smooth=True, bevel_width=bevel, bevel_segs=2)


def create_curve_tube(name, points, radius, col, mat, resolution=6, closed=False, radii=None):
    curve_data = bpy.data.curves.new(name + "_Curve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.bevel_depth = radius
    curve_data.bevel_resolution = resolution
    curve_data.use_fill_caps = True
    spline = curve_data.splines.new("POLY")
    spline.points.add(len(points) - 1)
    for i, pt in enumerate(points):
        spline.points[i].co = (pt[0], pt[1], pt[2], 1.0)
        if radii is not None:
            spline.points[i].radius = radii[i]
    spline.use_cyclic_u = closed
    obj = bpy.data.objects.new(name, curve_data)
    link_to_col(obj, col)
    if mat is not None:
        obj.data.materials.append(mat)
    return obj


def point_camera_at(cam_obj, target_vec):
    direction = Vector(target_vec) - cam_obj.location
    rot_quat = direction.to_track_quat("-Z", "Y")
    cam_obj.rotation_euler = rot_quat.to_euler()


# ---------------------------------------------------------------------------
# Procedural hex-perforated door mesh texture (compact seamless tile, packed)
# ---------------------------------------------------------------------------

def build_door_mesh_alpha_image():
    """Create a seamless hexagonal circle-hole alpha mask matching d=0.0018m, pitch=0.003m."""
    w = 128
    h = int(round(w * math.sqrt(3.0)))  # 222 px -> exact hex cell ratio 1 : sqrt(3)
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    u = xs / float(w)
    v = (ys / float(h)) * math.sqrt(3.0)

    # Hole radius in pitch units: (0.0018 / 2) / 0.003 = 0.30
    r_hole = 0.30
    feather = 0.022

    # Two lattice sites per rectangular cell + periodic wraps
    centers = [
        (0.0, 0.0), (1.0, 0.0), (0.0, math.sqrt(3.0)), (1.0, math.sqrt(3.0)),
        (0.5, 0.5 * math.sqrt(3.0)),
    ]
    min_d = np.full((h, w), 10.0, dtype=np.float32)
    for cx, cy in centers:
        d = np.sqrt((u - cx) ** 2 + (v - cy) ** 2)
        min_d = np.minimum(min_d, d)

    # alpha = 1 where metal exists, 0 inside circular hole
    alpha = np.clip((min_d - (r_hole - feather)) / (2.0 * feather), 0.0, 1.0)
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[:, :, 0] = alpha
    rgba[:, :, 1] = alpha
    rgba[:, :, 2] = alpha
    rgba[:, :, 3] = 1.0

    img = bpy.data.images.new("DoorMeshHexAlpha", width=w, height=h, alpha=False)
    img.colorspace_settings.name = "Non-Color"
    img.pixels.foreach_set(rgba.ravel())
    img.pack()
    return img


# ---------------------------------------------------------------------------
# Materials (shared across all 5 shots; controlled by Value nodes)
# ---------------------------------------------------------------------------

def build_materials():
    mats = {}
    ctrl_nodes = {}

    def new_mat(name):
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        nt = m.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        out.location = (650, 0)
        return m, nt, out

    # 1. Mat_Shell_Glass — Fresnel thin glass (NO Transmission=1 solid glass)
    m, nt, out = new_mat("Mat_Shell_Glass")
    transp = nt.nodes.new("ShaderNodeBsdfTransparent")
    transp.inputs["Color"].default_value = (0.86, 0.93, 1.0, 1.0)
    glossy = nt.nodes.new("ShaderNodeBsdfGlossy")
    glossy.inputs["Color"].default_value = hex_to_linear("#8ab4e8")
    glossy.inputs["Roughness"].default_value = 0.08
    emis = nt.nodes.new("ShaderNodeEmission")
    emis.inputs["Color"].default_value = hex_to_linear("#468ce0")
    emis.inputs["Strength"].default_value = 0.42
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.28
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.07, 0.07, 0.07, 1.0)
    ramp.color_ramp.elements[1].position = 0.85
    ramp.color_ramp.elements[1].color = (0.38, 0.38, 0.38, 1.0)
    nt.links.new(lw.outputs["Facing"], ramp.inputs["Fac"])

    mix_sg = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(ramp.outputs["Color"], mix_sg.inputs["Fac"])
    nt.links.new(transp.outputs["BSDF"], mix_sg.inputs[1])
    nt.links.new(glossy.outputs["BSDF"], mix_sg.inputs[2])

    edge_ramp = nt.nodes.new("ShaderNodeValToRGB")
    edge_ramp.color_ramp.elements[0].position = 0.54
    edge_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    edge_ramp.color_ramp.elements[1].position = 0.96
    edge_ramp.color_ramp.elements[1].color = (0.44, 0.44, 0.44, 1.0)
    nt.links.new(lw.outputs["Facing"], edge_ramp.inputs["Fac"])

    val_shell = nt.nodes.new("ShaderNodeValue")
    val_shell.name = "Shell_Opacity"
    val_shell.outputs[0].default_value = 1.0
    ctrl_nodes["Shell_Opacity"] = val_shell

    mul_emis = nt.nodes.new("ShaderNodeMath")
    mul_emis.operation = "MULTIPLY"
    nt.links.new(edge_ramp.outputs["Color"], mul_emis.inputs[0])
    nt.links.new(val_shell.outputs[0], mul_emis.inputs[1])

    mix_edge = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(mul_emis.outputs["Value"], mix_edge.inputs["Fac"])
    nt.links.new(mix_sg.outputs["Shader"], mix_edge.inputs[1])
    nt.links.new(emis.outputs["Emission"], mix_edge.inputs[2])

    mix_ghost = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(val_shell.outputs[0], mix_ghost.inputs["Fac"])
    nt.links.new(transp.outputs["BSDF"], mix_ghost.inputs[1])
    nt.links.new(mix_edge.outputs["Shader"], mix_ghost.inputs[2])
    nt.links.new(mix_ghost.outputs["Shader"], out.inputs["Surface"])
    mats["shell_glass"] = m

    # 1b. Mat_Shell_Frame — slightly crisper beveled edge/trim strip for transparent chassis readability
    m, nt, out = new_mat("Mat_Shell_Frame")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#26354a")
    bsdf.inputs["Metallic"].default_value = 0.85
    bsdf.inputs["Roughness"].default_value = 0.25
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["shell_frame"] = m

    # 2. Mat_Cavity_Steel — brushed cold stainless interior
    def make_brushed_metal(name, hex_col, metallic, base_rough, scale_y=180.0):
        mm, nnt, oout = new_mat(name)
        tex = nnt.nodes.new("ShaderNodeTexCoord")
        mapping = nnt.nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (14.0, scale_y, 14.0)
        noise = nnt.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 2.0
        noise.inputs["Detail"].default_value = 5.0
        noise.inputs["Roughness"].default_value = 0.55
        mr = nnt.nodes.new("ShaderNodeMapRange")
        mr.inputs["To Min"].default_value = max(0.08, base_rough - 0.06)
        mr.inputs["To Max"].default_value = min(0.55, base_rough + 0.06)
        bump = nnt.nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.045
        bump.inputs["Distance"].default_value = 0.0005
        b = nnt.nodes.new("ShaderNodeBsdfPrincipled")
        b.inputs["Base Color"].default_value = hex_to_linear(hex_col)
        b.inputs["Metallic"].default_value = metallic
        nnt.links.new(tex.outputs["Object"], mapping.inputs["Vector"])
        nnt.links.new(mapping.outputs["Vector"], noise.inputs["Vector"])
        nnt.links.new(noise.outputs["Fac"], mr.inputs["Value"])
        nnt.links.new(mr.outputs["Result"], b.inputs["Roughness"])
        nnt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
        nnt.links.new(bump.outputs["Normal"], b.inputs["Normal"])
        nnt.links.new(b.outputs["BSDF"], oout.inputs["Surface"])
        return mm

    mats["cavity_steel"] = make_brushed_metal("Mat_Cavity_Steel", "#8e98a6", 0.92, 0.24, 160.0)
    mats["waveguide_steel"] = make_brushed_metal("Mat_Waveguide_Steel", "#8b97a8", 0.94, 0.20, 120.0)
    mats["magnetron_alu"] = make_brushed_metal("Mat_Magnetron_Alu", "#6b7687", 0.90, 0.26, 90.0)

    # 3. Mat_Magnetron_Copper — high-detail RF antenna & coils
    m, nt, out = new_mat("Mat_Magnetron_Copper")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#e08d52")
    bsdf.inputs["Metallic"].default_value = 1.0
    bsdf.inputs["Roughness"].default_value = 0.20
    val_ant = nt.nodes.new("ShaderNodeValue")
    val_ant.name = "Antenna_Glow"
    val_ant.outputs[0].default_value = 0.0
    ctrl_nodes["Antenna_Glow"] = val_ant
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.35
    mul_a = nt.nodes.new("ShaderNodeMath")
    mul_a.operation = "MULTIPLY"
    nt.links.new(lw.outputs["Facing"], mul_a.inputs[0])
    nt.links.new(val_ant.outputs[0], mul_a.inputs[1])
    bsdf.inputs["Emission Color"].default_value = hex_to_linear("#42b3ff")
    nt.links.new(mul_a.outputs["Value"], bsdf.inputs["Emission Strength"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["magnetron_copper"] = m

    # 4. Mat_Ceramic_Iso
    m, nt, out = new_mat("Mat_Ceramic_Iso")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#d5dbe3")
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.28
    bsdf.inputs["IOR"].default_value = 1.54
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["ceramic_iso"] = m

    # 5. Mat_Mica_Sheet — waveguide port window
    m, nt, out = new_mat("Mat_Mica_Sheet")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#9eb6cc")
    bsdf.inputs["Roughness"].default_value = 0.35
    bsdf.inputs["Alpha"].default_value = 0.14
    bsdf.inputs["Emission Color"].default_value = hex_to_linear("#3580c2")
    bsdf.inputs["Emission Strength"].default_value = 0.10
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["mica_sheet"] = m

    # 6. Mat_Door_Mesh — procedural hex-packed circular holes via compact packed tile
    door_img = build_door_mesh_alpha_image()
    m, nt, out = new_mat("Mat_Door_Mesh")
    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    img_node = nt.nodes.new("ShaderNodeTexImage")
    img_node.image = door_img
    img_node.interpolation = "Linear"
    img_node.extension = "REPEAT"
    nt.links.new(tex_coord.outputs["UV"], img_node.inputs["Vector"])

    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#536073")
    bsdf.inputs["Metallic"].default_value = 0.85
    bsdf.inputs["Roughness"].default_value = 0.30
    transp = nt.nodes.new("ShaderNodeBsdfTransparent")
    transp.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)

    val_dm = nt.nodes.new("ShaderNodeValue")
    val_dm.name = "Door_Mesh_Opacity"
    val_dm.outputs[0].default_value = 1.0
    ctrl_nodes["Door_Mesh_Opacity"] = val_dm

    mul_dm = nt.nodes.new("ShaderNodeMath")
    mul_dm.operation = "MULTIPLY"
    nt.links.new(img_node.outputs["Color"], mul_dm.inputs[0])
    nt.links.new(val_dm.outputs[0], mul_dm.inputs[1])

    mix_dm = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(mul_dm.outputs["Value"], mix_dm.inputs["Fac"])
    nt.links.new(transp.outputs["BSDF"], mix_dm.inputs[1])
    nt.links.new(bsdf.outputs["BSDF"], mix_dm.inputs[2])
    nt.links.new(mix_dm.outputs["Shader"], out.inputs["Surface"])
    mats["door_mesh"] = m

    # 7. Mat_Door_Glass — thin Fresnel glass
    m, nt, out = new_mat("Mat_Door_Glass")
    transp = nt.nodes.new("ShaderNodeBsdfTransparent")
    transp.inputs["Color"].default_value = (0.90, 0.95, 1.0, 1.0)
    glossy = nt.nodes.new("ShaderNodeBsdfGlossy")
    glossy.inputs["Color"].default_value = hex_to_linear("#b8d4f2")
    glossy.inputs["Roughness"].default_value = 0.05
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.25
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.06, 0.06, 0.06, 1.0)
    ramp.color_ramp.elements[1].position = 0.9
    ramp.color_ramp.elements[1].color = (0.28, 0.28, 0.28, 1.0)
    nt.links.new(lw.outputs["Facing"], ramp.inputs["Fac"])

    val_dg = nt.nodes.new("ShaderNodeValue")
    val_dg.name = "Door_Glass_Opacity"
    val_dg.outputs[0].default_value = 1.0
    ctrl_nodes["Door_Glass_Opacity"] = val_dg

    mul_dg = nt.nodes.new("ShaderNodeMath")
    mul_dg.operation = "MULTIPLY"
    nt.links.new(ramp.outputs["Color"], mul_dg.inputs[0])
    nt.links.new(val_dg.outputs[0], mul_dg.inputs[1])

    mix_dg = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(mul_dg.outputs["Value"], mix_dg.inputs["Fac"])
    nt.links.new(transp.outputs["BSDF"], mix_dg.inputs[1])
    nt.links.new(glossy.outputs["BSDF"], mix_dg.inputs[2])
    nt.links.new(mix_dg.outputs["Shader"], out.inputs["Surface"])
    mats["door_glass"] = m

    # 8. Mat_Turntable_Glass — crisp tempered Fresnel plate (fast CPU, zero caustic noise)
    m, nt, out = new_mat("Mat_Turntable_Glass")
    transp = nt.nodes.new("ShaderNodeBsdfTransparent")
    transp.inputs["Color"].default_value = hex_to_linear("#9ad0e6")
    glossy = nt.nodes.new("ShaderNodeBsdfGlossy")
    glossy.inputs["Color"].default_value = hex_to_linear("#c8ecff")
    glossy.inputs["Roughness"].default_value = 0.04
    emis = nt.nodes.new("ShaderNodeEmission")
    emis.inputs["Color"].default_value = hex_to_linear("#3db2ff")
    emis.inputs["Strength"].default_value = 0.45
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.30
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (0.24, 0.24, 0.24, 1.0)
    ramp.color_ramp.elements[1].position = 0.9
    ramp.color_ramp.elements[1].color = (0.72, 0.72, 0.72, 1.0)
    nt.links.new(lw.outputs["Facing"], ramp.inputs["Fac"])
    mix1 = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(ramp.outputs["Color"], mix1.inputs["Fac"])
    nt.links.new(transp.outputs["BSDF"], mix1.inputs[1])
    nt.links.new(glossy.outputs["BSDF"], mix1.inputs[2])
    edge_r = nt.nodes.new("ShaderNodeValToRGB")
    edge_r.color_ramp.elements[0].position = 0.60
    edge_r.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    edge_r.color_ramp.elements[1].position = 0.98
    edge_r.color_ramp.elements[1].color = (0.45, 0.45, 0.45, 1.0)
    nt.links.new(lw.outputs["Facing"], edge_r.inputs["Fac"])
    mix2 = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(edge_r.outputs["Color"], mix2.inputs["Fac"])
    nt.links.new(mix1.outputs["Shader"], mix2.inputs[1])
    nt.links.new(emis.outputs["Emission"], mix2.inputs[2])
    nt.links.new(mix2.outputs["Shader"], out.inputs["Surface"])
    mats["turntable_glass"] = m

    # 8b. Mat_Turntable_Rim — delicate glowing glass-edge catch ring
    m, nt, out = new_mat("Mat_Turntable_Rim")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#9ad0e6")
    bsdf.inputs["Roughness"].default_value = 0.06
    bsdf.inputs["Emission Color"].default_value = hex_to_linear("#3db2ff")
    bsdf.inputs["Emission Strength"].default_value = 0.35
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["turntable_rim"] = m

    # 9. Mat_Bowl_Ceramic — matte dark charcoal ceramic bowl (visible silhouette cradling food)
    m, nt, out = new_mat("Mat_Bowl_Ceramic")
    tex = nt.nodes.new("ShaderNodeTexCoord")
    noise = nt.nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 95.0
    noise.inputs["Detail"].default_value = 4.0
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.03
    bump.inputs["Distance"].default_value = 0.0005
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#2a313e")
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.38
    bsdf.inputs["IOR"].default_value = 1.50
    nt.links.new(tex.outputs["Object"], noise.inputs["Vector"])
    nt.links.new(noise.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["bowl_ceramic"] = m

    # 10. Mat_Food_Thermal — distance-field thermal shell driven by vertex attribute 'outer_dist'
    m, nt, out = new_mat("Mat_Food_Thermal")
    attr = nt.nodes.new("ShaderNodeAttribute")
    attr.attribute_name = "outer_dist"
    tex = nt.nodes.new("ShaderNodeTexCoord")

    # Organic distortion to outer_dist so boundary isn't a sterile CAD ring
    noise_d = nt.nodes.new("ShaderNodeTexNoise")
    noise_d.inputs["Scale"].default_value = 30.0
    noise_d.inputs["Detail"].default_value = 3.5
    noise_d.inputs["Roughness"].default_value = 0.58
    nt.links.new(tex.outputs["Object"], noise_d.inputs["Vector"])

    # Shift noise to [-0.0045, +0.0045] m
    mr_n = nt.nodes.new("ShaderNodeMapRange")
    mr_n.inputs["From Min"].default_value = 0.0
    mr_n.inputs["From Max"].default_value = 1.0
    mr_n.inputs["To Min"].default_value = -0.0045
    mr_n.inputs["To Max"].default_value = 0.0045
    nt.links.new(noise_d.outputs["Fac"], mr_n.inputs["Value"])

    # Conduction shift (Shot 5 pushes thermal shell gently inward without erasing cold core)
    val_shift = nt.nodes.new("ShaderNodeValue")
    val_shift.name = "Heat_Shift"
    val_shift.outputs[0].default_value = 0.0
    ctrl_nodes["Heat_Shift"] = val_shift

    add_dist = nt.nodes.new("ShaderNodeMath")
    add_dist.operation = "ADD"
    nt.links.new(attr.outputs["Fac"], add_dist.inputs[0])
    nt.links.new(mr_n.outputs["Result"], add_dist.inputs[1])

    sub_shift = nt.nodes.new("ShaderNodeMath")
    sub_shift.operation = "SUBTRACT"
    nt.links.new(add_dist.outputs["Value"], sub_shift.inputs[0])
    nt.links.new(val_shift.outputs[0], sub_shift.inputs[1])

    # Map distance [0.000, 0.040] m -> [0, 1] for ColorRamp
    mr_t = nt.nodes.new("ShaderNodeMapRange")
    mr_t.clamp = True
    mr_t.inputs["From Min"].default_value = 0.0
    mr_t.inputs["From Max"].default_value = 0.040
    mr_t.inputs["To Min"].default_value = 0.0
    mr_t.inputs["To Max"].default_value = 1.0
    nt.links.new(sub_shift.outputs["Value"], mr_t.inputs["Value"])

    # Rich saturated thermal ramp (avoids peach-white clip under AgX!)
    ramp_c = nt.nodes.new("ShaderNodeValToRGB")
    cr = ramp_c.color_ramp
    cr.interpolation = "LINEAR"
    while len(cr.elements) > 2:
        cr.elements.remove(cr.elements[1])
    cr.elements[0].position = 0.0
    cr.elements[0].color = hex_to_linear("#ff4f08")
    cr.elements[1].position = 1.0
    cr.elements[1].color = hex_to_linear("#1b78ff")
    for pos, col_hex in [
        (0.26, "#eb2904"),
        (0.45, "#a81805"),
        (0.58, "#231230"),
        (0.72, "#0a3488"),
        (0.86, "#1055c4"),
    ]:
        el = cr.elements.new(pos)
        el.color = hex_to_linear(col_hex)
    nt.links.new(mr_t.outputs["Result"], ramp_c.inputs["Fac"])

    # Strength profile: vibrant hot rim (~2.1), darker dip across conduction wall (~0.35), clear icy core (~1.1)
    ramp_s = nt.nodes.new("ShaderNodeValToRGB")
    sr = ramp_s.color_ramp
    sr.interpolation = "LINEAR"
    while len(sr.elements) > 2:
        sr.elements.remove(sr.elements[1])
    sr.elements[0].position = 0.0
    sr.elements[0].color = (0.98, 0.98, 0.98, 1.0)
    sr.elements[1].position = 1.0
    sr.elements[1].color = (0.50, 0.50, 0.50, 1.0)
    for pos, v in [(0.34, 0.86), (0.48, 0.55), (0.59, 0.16), (0.74, 0.30), (0.90, 0.44)]:
        el = sr.elements.new(pos)
        el.color = (v, v, v, 1.0)
    nt.links.new(mr_t.outputs["Result"], ramp_s.inputs["Fac"])

    # Food surface bump & base color
    noise_tex = nt.nodes.new("ShaderNodeTexNoise")
    noise_tex.inputs["Scale"].default_value = 145.0
    noise_tex.inputs["Detail"].default_value = 6.0
    noise_tex.inputs["Roughness"].default_value = 0.65
    nt.links.new(tex.outputs["Object"], noise_tex.inputs["Vector"])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.28
    bump.inputs["Distance"].default_value = 0.0014
    nt.links.new(noise_tex.outputs["Fac"], bump.inputs["Height"])

    # Porous food grain modulation in emission (looks like real baked food, not flat neon!)
    mr_grain = nt.nodes.new("ShaderNodeMapRange")
    mr_grain.inputs["To Min"].default_value = 0.68
    mr_grain.inputs["To Max"].default_value = 1.28
    nt.links.new(noise_tex.outputs["Fac"], mr_grain.inputs["Value"])

    # Base color mixes between neutral unheated food and thermal tint
    val_heat = nt.nodes.new("ShaderNodeValue")
    val_heat.name = "Heat_Mix"
    val_heat.outputs[0].default_value = 1.0
    ctrl_nodes["Heat_Mix"] = val_heat

    mul_s1 = nt.nodes.new("ShaderNodeMath")
    mul_s1.operation = "MULTIPLY"
    nt.links.new(ramp_s.outputs["Color"], mul_s1.inputs[0])
    nt.links.new(mr_grain.outputs["Result"], mul_s1.inputs[1])

    mul_s2 = nt.nodes.new("ShaderNodeMath")
    mul_s2.operation = "MULTIPLY"
    mul_s2.inputs[1].default_value = 1.65  # Deep molten orange-red under AgX (zero salmon wash-out)
    nt.links.new(mul_s1.outputs["Value"], mul_s2.inputs[0])

    mul_heat = nt.nodes.new("ShaderNodeMath")
    mul_heat.operation = "MULTIPLY"
    nt.links.new(mul_s2.outputs["Value"], mul_heat.inputs[0])
    nt.links.new(val_heat.outputs[0], mul_heat.inputs[1])

    mix_base = nt.nodes.new("ShaderNodeMix")
    mix_base.data_type = "RGBA"
    mix_base.inputs["A"].default_value = hex_to_linear("#2a292e")  # neutral cool-dark unheated food
    nt.links.new(val_heat.outputs[0], mix_base.inputs["Factor"])
    nt.links.new(ramp_c.outputs["Color"], mix_base.inputs["B"])
    # Clamp factor for base mix
    mr_bclamp = nt.nodes.new("ShaderNodeMapRange")
    mr_bclamp.clamp = True
    mr_bclamp.inputs["To Min"].default_value = 0.0
    mr_bclamp.inputs["To Max"].default_value = 0.65
    nt.links.new(val_heat.outputs[0], mr_bclamp.inputs["Value"])
    nt.links.new(mr_bclamp.outputs["Result"], mix_base.inputs["Factor"])

    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.62
    nt.links.new(mix_base.outputs["Result"], bsdf.inputs["Base Color"])
    nt.links.new(ramp_c.outputs["Color"], bsdf.inputs["Emission Color"])
    nt.links.new(mul_heat.outputs["Value"], bsdf.inputs["Emission Strength"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["food_thermal"] = m

    # 11. Mat_Fork_Steel — mirror-brushed stainless steel (NO emission except tiny tip caps)
    mats["fork_steel"] = make_brushed_metal("Mat_Fork_Steel", "#d8e0e8", 1.0, 0.14, 200.0)

    m, nt, out = new_mat("Mat_Fork_Tip_Hot")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#e8f8ff")
    bsdf.inputs["Metallic"].default_value = 1.0
    bsdf.inputs["Roughness"].default_value = 0.10
    bsdf.inputs["Emission Color"].default_value = hex_to_linear("#dff6ff")
    bsdf.inputs["Emission Strength"].default_value = 14.0
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["fork_tip_hot"] = m

    # 12. Mat_Electronics_Dark
    m, nt, out = new_mat("Mat_Electronics_Dark")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#141820")
    bsdf.inputs["Metallic"].default_value = 0.45
    bsdf.inputs["Roughness"].default_value = 0.46
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["electronics_dark"] = m

    # Control panel smoked glass (translucent ghost control so Shot 1 shows magnetron silhouette)
    m, nt, out = new_mat("Mat_Control_Glass")
    tr_cp = nt.nodes.new("ShaderNodeBsdfTransparent")
    tr_cp.inputs["Color"].default_value = (0.78, 0.85, 0.94, 1.0)
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#0e131c")
    bsdf.inputs["Metallic"].default_value = 0.25
    bsdf.inputs["Roughness"].default_value = 0.14
    val_cp = nt.nodes.new("ShaderNodeValue")
    val_cp.name = "Control_Opacity"
    val_cp.outputs[0].default_value = 0.35
    ctrl_nodes["Control_Opacity"] = val_cp
    mix_cp = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(val_cp.outputs[0], mix_cp.inputs["Fac"])
    nt.links.new(tr_cp.outputs["BSDF"], mix_cp.inputs[1])
    nt.links.new(bsdf.outputs["BSDF"], mix_cp.inputs[2])
    nt.links.new(mix_cp.outputs["Shader"], out.inputs["Surface"])
    mats["control_glass"] = m

    # 13. Mat_MW_Energy helpers (transparent + emission additive-like glow)
    def make_glow_mat(name, hex_col, strength, soft_power=1.6, base_alpha=0.85, invert_facing=True):
        mm, nnt, oout = new_mat(name)
        tr = nnt.nodes.new("ShaderNodeBsdfTransparent")
        tr.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
        em = nnt.nodes.new("ShaderNodeEmission")
        em.inputs["Color"].default_value = hex_to_linear(hex_col)
        em.inputs["Strength"].default_value = strength
        add = nnt.nodes.new("ShaderNodeMixShader")
        lw_n = nnt.nodes.new("ShaderNodeLayerWeight")
        lw_n.inputs["Blend"].default_value = 0.5
        if invert_facing:
            sub = nnt.nodes.new("ShaderNodeMath")
            sub.operation = "SUBTRACT"
            sub.inputs[0].default_value = 1.0
            nnt.links.new(lw_n.outputs["Facing"], sub.inputs[1])
            src_sock = sub.outputs["Value"]
        else:
            src_sock = lw_n.outputs["Facing"]
        pw = nnt.nodes.new("ShaderNodeMath")
        pw.operation = "POWER"
        pw.inputs[1].default_value = soft_power
        nnt.links.new(src_sock, pw.inputs[0])
        ml = nnt.nodes.new("ShaderNodeMath")
        ml.operation = "MULTIPLY"
        ml.inputs[1].default_value = base_alpha
        nnt.links.new(pw.outputs["Value"], ml.inputs[0])
        nnt.links.new(ml.outputs["Value"], add.inputs["Fac"])
        nnt.links.new(tr.outputs["BSDF"], add.inputs[1])
        nnt.links.new(em.outputs["Emission"], add.inputs[2])
        nnt.links.new(add.outputs["Shader"], oout.inputs["Surface"])
        return mm

    mats["mw_wave_main"] = make_glow_mat("Mat_MW_Energy", "#38c6ff", 6.2, soft_power=0.55, base_alpha=0.95)
    mats["mw_wave_bounce"] = make_glow_mat("Mat_MW_Bounce", "#1f9dff", 4.6, soft_power=0.65, base_alpha=0.78)
    mats["mw_glint"] = make_glow_mat("Mat_MW_Glint", "#a8e8ff", 12.0, soft_power=1.6, base_alpha=0.95)
    mats["mw_standby"] = make_glow_mat("Mat_MW_Standby", "#29b6ff", 2.0, soft_power=1.1, base_alpha=0.58)
    mats["turntable_arc"] = make_glow_mat("Mat_Turntable_Arc", "#29b6ff", 2.8, soft_power=0.5, base_alpha=0.72)
    mats["mw_field_arc"] = make_glow_mat("Mat_MW_Field_Arc", "#33bfff", 2.6, soft_power=0.65, base_alpha=0.42)
    mats["mw_antinode_orb"] = make_glow_mat("Mat_MW_Antinode_Orb", "#38c2ff", 3.4, soft_power=3.2, base_alpha=0.62)
    mats["mw_bg_pillar"] = make_glow_mat("Mat_MW_BG_Pillar", "#1d9bff", 1.5, soft_power=2.2, base_alpha=0.13)

    # 14. Standing-wave 3D slice material (procedural |sin(kx*x)*sin(ky*y)*sin(kz*z)|)
    # Using mode (nx=6, ny=5, nz=3): λx/2 = 0.0583m, λy/2 = 0.068m, λz/2 = 0.0767m (close to λ/2=0.061m!)
    m, nt, out = new_mat("Mat_Standing_Slice")
    geom = nt.nodes.new("ShaderNodeNewGeometry")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(geom.outputs["Position"], sep.inputs["Vector"])

    def sin_axis_nodes(val_sock, offset, freq, y_base):
        sub = nt.nodes.new("ShaderNodeMath")
        sub.operation = "SUBTRACT"
        sub.inputs[1].default_value = offset
        sub.location = (-600, y_base)
        mul = nt.nodes.new("ShaderNodeMath")
        mul.operation = "MULTIPLY"
        mul.inputs[1].default_value = freq
        mul.location = (-420, y_base)
        sn = nt.nodes.new("ShaderNodeMath")
        sn.operation = "SINE"
        sn.location = (-240, y_base)
        ab = nt.nodes.new("ShaderNodeMath")
        ab.operation = "ABSOLUTE"
        ab.location = (-60, y_base)
        nt.links.new(val_sock, sub.inputs[0])
        nt.links.new(sub.outputs["Value"], mul.inputs[0])
        nt.links.new(mul.outputs["Value"], sn.inputs[0])
        nt.links.new(sn.outputs["Value"], ab.inputs[0])
        return ab.outputs["Value"]

    kx = 6.0 * math.pi / (CAVITY_X[1] - CAVITY_X[0])
    ky = 5.0 * math.pi / (CAVITY_Y[1] - CAVITY_Y[0])
    kz = 3.0 * math.pi / (CAVITY_Z[1] - CAVITY_Z[0])
    sx = sin_axis_nodes(sep.outputs["X"], CAVITY_X[0], kx, 260)
    sy = sin_axis_nodes(sep.outputs["Y"], CAVITY_Y[0], ky, 60)
    sz = sin_axis_nodes(sep.outputs["Z"], CAVITY_Z[0], kz, -140)

    mxy = nt.nodes.new("ShaderNodeMath")
    mxy.operation = "MULTIPLY"
    nt.links.new(sx, mxy.inputs[0])
    nt.links.new(sy, mxy.inputs[1])
    mxyz = nt.nodes.new("ShaderNodeMath")
    mxyz.operation = "MULTIPLY"
    nt.links.new(mxy.outputs["Value"], mxyz.inputs[0])
    nt.links.new(sz, mxyz.inputs[1])

    # Power sharpens antinodes and keeps nodes totally dark/transparent
    pw = nt.nodes.new("ShaderNodeMath")
    pw.operation = "POWER"
    pw.inputs[1].default_value = 3.4
    nt.links.new(mxyz.outputs["Value"], pw.inputs[0])

    # Soft mask near front/back/side cavity edges not needed because sine is zero on all 6 walls!
    mul_op = nt.nodes.new("ShaderNodeMath")
    mul_op.operation = "MULTIPLY"
    mul_op.inputs[1].default_value = 0.44
    nt.links.new(pw.outputs["Value"], mul_op.inputs[0])

    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    tr.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = hex_to_linear("#38c2ff")
    em.inputs["Strength"].default_value = 3.2
    mix_sw = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(mul_op.outputs["Value"], mix_sw.inputs["Fac"])
    nt.links.new(tr.outputs["BSDF"], mix_sw.inputs[1])
    nt.links.new(em.outputs["Emission"], mix_sw.inputs[2])
    nt.links.new(mix_sw.outputs["Shader"], out.inputs["Surface"])
    mats["standing_slice"] = m

    # 15. Mat_Turntable_Arc with smooth UV tail fade (head bright, tail transparent)
    m, nt, out = new_mat("Mat_Turntable_Arc_Fade")
    tc = nt.nodes.new("ShaderNodeTexCoord")
    sep_uv = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tc.outputs["Generated"], sep_uv.inputs["Vector"])
    # Better: use spline parameter via object X/Y angle? Use ColorRamp on curve X or simple vertex-based mesh arc with UV!
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = hex_to_linear("#2ec8ff")
    em.inputs["Strength"].default_value = 3.2
    ramp_arc = nt.nodes.new("ShaderNodeValToRGB")
    ramp_arc.color_ramp.elements[0].position = 0.0
    ramp_arc.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    e1 = ramp_arc.color_ramp.elements.new(0.75)
    e1.color = (0.85, 0.85, 0.85, 1.0)
    e2 = ramp_arc.color_ramp.elements.new(0.95)
    e2.color = (0.95, 0.95, 0.95, 1.0)
    ramp_arc.color_ramp.elements[-1].position = 1.0
    ramp_arc.color_ramp.elements[-1].color = (0.0, 0.0, 0.0, 1.0)
    nt.links.new(tc.outputs["UV"], sep_uv.inputs["Vector"])
    nt.links.new(sep_uv.outputs["X"], ramp_arc.inputs["Fac"])
    mix_arc = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(ramp_arc.outputs["Color"], mix_arc.inputs["Fac"])
    nt.links.new(tr.outputs["BSDF"], mix_arc.inputs[1])
    nt.links.new(em.outputs["Emission"], mix_arc.inputs[2])
    nt.links.new(mix_arc.outputs["Shader"], out.inputs["Surface"])
    mats["turntable_arc_fade"] = m

    # 16. Water molecules — STRICTLY NO PURE RED on Oxygen!
    m, nt, out = new_mat("Mat_Water_O")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#d8e8ff")
    bsdf.inputs["Metallic"].default_value = 0.08
    bsdf.inputs["Roughness"].default_value = 0.16
    bsdf.inputs["IOR"].default_value = 1.40
    bsdf.inputs["Alpha"].default_value = 0.94
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.45
    mr_o = nt.nodes.new("ShaderNodeMapRange")
    mr_o.inputs["To Min"].default_value = 0.12
    mr_o.inputs["To Max"].default_value = 0.48
    nt.links.new(lw.outputs["Facing"], mr_o.inputs["Value"])
    bsdf.inputs["Emission Color"].default_value = hex_to_linear("#78beff")
    nt.links.new(mr_o.outputs["Result"], bsdf.inputs["Emission Strength"])
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["water_o"] = m

    m, nt, out = new_mat("Mat_Water_H")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#1d4ed8")
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.20
    bsdf.inputs["IOR"].default_value = 1.40
    bsdf.inputs["Alpha"].default_value = 0.95
    bsdf.inputs["Emission Color"].default_value = hex_to_linear("#1d70ff")
    bsdf.inputs["Emission Strength"].default_value = 1.05
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["water_h"] = m

    m, nt, out = new_mat("Mat_Water_Bond")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#a8cdf5")
    bsdf.inputs["Roughness"].default_value = 0.22
    bsdf.inputs["Alpha"].default_value = 0.78
    bsdf.inputs["Emission Color"].default_value = hex_to_linear("#4a9bff")
    bsdf.inputs["Emission Strength"].default_value = 0.22
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["water_bond"] = m

    # Feather-edged Fresnel optical magnification sphere (NO hard 2D PiP border)
    m, nt, out = new_mat("Mat_Micro_Lens")
    tr = nt.nodes.new("ShaderNodeBsdfTransparent")
    tr.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = hex_to_linear("#6ac4ff")
    em.inputs["Strength"].default_value = 0.50
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = 0.35
    ramp_ml = nt.nodes.new("ShaderNodeValToRGB")
    ramp_ml.color_ramp.elements[0].position = 0.0
    ramp_ml.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
    e_mid = ramp_ml.color_ramp.elements.new(0.55)
    e_mid.color = (0.03, 0.03, 0.03, 1.0)
    e_pk = ramp_ml.color_ramp.elements.new(0.84)
    e_pk.color = (0.11, 0.11, 0.11, 1.0)
    ramp_ml.color_ramp.elements[-1].position = 1.0
    ramp_ml.color_ramp.elements[-1].color = (0.0, 0.0, 0.0, 1.0)
    nt.links.new(lw.outputs["Facing"], ramp_ml.inputs["Fac"])
    mix_ml = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(ramp_ml.outputs["Color"], mix_ml.inputs["Fac"])
    nt.links.new(tr.outputs["BSDF"], mix_ml.inputs[1])
    nt.links.new(em.outputs["Emission"], mix_ml.inputs[2])
    nt.links.new(mix_ml.outputs["Shader"], out.inputs["Surface"])
    mats["micro_lens"] = m

    # 17. Mat_Heat_Glow — delicate airy orange-red molecular collision friction glow (no flame/blob)
    mats["heat_glow"] = make_glow_mat("Mat_Heat_Glow", "#ff5e18", 3.0, soft_power=4.2, base_alpha=0.40)

    # 18. Mat_Spark_Arc — white-blue plasma breakdown core + electric blue halo (NO orange!)
    mats["spark_core"] = make_glow_mat("Mat_Spark_Core", "#f0fbff", 26.0, soft_power=0.35, base_alpha=1.0)
    mats["spark_halo"] = make_glow_mat("Mat_Spark_Halo", "#2d9aff", 6.5, soft_power=2.2, base_alpha=0.72)

    # 19. Mat_Studio_Floor — dark #04060a plane with soft mirror reflection
    m, nt, out = new_mat("Mat_Studio_Floor")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = hex_to_linear("#04060a")
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Roughness"].default_value = 0.30
    bsdf.inputs["IOR"].default_value = 1.48
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    mats["studio_floor"] = m

    # Speed optimization for 4-core CPU: disable Cycles Light Tree emission sampling on all decorative/FX materials
    # Analytical accent point lights supply clean noise-free indirect glow on walls & metal!
    for k in mats:
        try:
            mats[k].cycles.emission_sampling = "NONE"
        except Exception:
            pass

    return mats, ctrl_nodes


# ---------------------------------------------------------------------------
# Geometry Builders
# ---------------------------------------------------------------------------

def build_studio_and_chassis(cols, mats):
    # Studio floor [-6, +6]
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=4, y_segments=4, size=6.0)
    finalize_bmesh(bm, "Studio_Floor", cols["chassis"], mats["studio_floor"], smooth=False)

    # 4 rubber feet at (+-0.215, +-0.155, [0.000, 0.015]), r=0.018
    for sx in (-1, 1):
        for sy in (-1, 1):
            add_cylinder(
                f"Chassis_Foot_{sx}_{sy}",
                (sx * 0.215, sy * 0.155, 0.0075),
                0.018, 0.015, cols["chassis"], mats["electronics_dark"], segs=24, bevel=0.002,
            )

    # Transparent shell panels separated for clean non-boolean cutaways
    x0, x1 = CHASSIS_X
    y0, y1 = CHASSIS_Y
    z0, z1 = CHASSIS_Z
    w = CHASSIS_WALL

    # Bottom plate (always visible)
    add_box("Chassis_Bottom", (x0, x1), (y0, y1), (z0, z0 + w), cols["chassis"], mats["shell_glass"], bevel=0.002)
    # Back plate
    add_box("Chassis_Back", (x0, x1), (y1 - w, y1), (z0 + w, z1 - w), cols["chassis"], mats["shell_glass"], bevel=0.002)
    # Left plate
    add_box("Chassis_Left", (x0, x0 + w), (y0, y1), (z0 + w, z1 - w), cols["chassis"], mats["shell_glass"], bevel=0.002)
    # Cutaway-toggle panels
    add_box("Chassis_Top", (x0, x1), (y0, y1), (z1 - w, z1), cols["chassis_top"], mats["shell_glass"], bevel=0.006, segs=3)
    add_box("Chassis_Right", (x1 - w, x1), (y0, y1), (z0 + w, z1 - w), cols["chassis_right"], mats["shell_glass"], bevel=0.004, segs=2)
    # Front outer rim (only around right electronics bay edge if needed; keep front open behind door/control panel)
    add_box("Chassis_Front_Rim", (x0, x1), (y0, y0 + w), (z1 - 0.012, z1), cols["chassis_front"], mats["shell_frame"], bevel=0.002)

    # Subtle structural corner rails so transparent shell silhouette always reads clearly against #04060a
    rail_r = 0.0032
    edges = [
        # Bottom X
        ((x0, y0, z0 + rail_r), (x1, y0, z0 + rail_r)),
        ((x0, y1, z0 + rail_r), (x1, y1, z0 + rail_r)),
        # Top X (part of chassis_top)
        # Left/Right Y bottom
        ((x0 + rail_r, y0, z0 + rail_r), (x0 + rail_r, y1, z0 + rail_r)),
        ((x1 - rail_r, y0, z0 + rail_r), (x1 - rail_r, y1, z0 + rail_r)),
        # Back verticals
        ((x0 + rail_r, y1 - rail_r, z0), (x0 + rail_r, y1 - rail_r, z1)),
        ((x1 - rail_r, y1 - rail_r, z0), (x1 - rail_r, y1 - rail_r, z1)),
        # Front left vertical
        ((x0 + rail_r, y0 + rail_r, z0), (x0 + rail_r, y0 + rail_r, z1)),
    ]
    for idx, (p0, p1) in enumerate(edges):
        create_curve_tube(f"Chassis_Rail_{idx}", [p0, p1], rail_r, cols["chassis"], mats["shell_frame"], resolution=4)

    # Right-front and top rails in cutaway collections so Shots 2/3 expose the interior cleanly
    top_edges = [
        ((x0, y0 + rail_r, z1 - rail_r), (x1, y0 + rail_r, z1 - rail_r)),
        ((x0, y1 - rail_r, z1 - rail_r), (x1, y1 - rail_r, z1 - rail_r)),
        ((x0 + rail_r, y0, z1 - rail_r), (x0 + rail_r, y1, z1 - rail_r)),
        ((x1 - rail_r, y0, z1 - rail_r), (x1 - rail_r, y1, z1 - rail_r)),
    ]
    for idx, (p0, p1) in enumerate(top_edges):
        create_curve_tube(f"Chassis_TopRail_{idx}", [p0, p1], rail_r, cols["chassis_top"], mats["shell_frame"], resolution=4)
    create_curve_tube(
        "Chassis_RightFrontRail",
        [(x1 - rail_r, y0 + rail_r, z0), (x1 - rail_r, y0 + rail_r, z1)],
        rail_r, cols["chassis_right"], mats["shell_frame"], resolution=4,
    )


def build_cavity(cols, mats):
    """Metal inner cavity with real rectangular cutout on right wall for Waveguide_Port."""
    x0, x1 = CAVITY_X
    y0, y1 = CAVITY_Y
    z0, z1 = CAVITY_Z
    w = CAVITY_WALL

    # Bottom, Top, Left, Back (front -Y is open toward the door)
    add_box("Cavity_Bottom", (x0 - w, x1 + w), (y0, y1 + w), (z0 - w, z0), cols["cavity"], mats["cavity_steel"], bevel=0.001)
    add_box("Cavity_Top", (x0 - w, x1 + w), (y0, y1 + w), (z1, z1 + w), cols["cavity"], mats["cavity_steel"], bevel=0.001)
    add_box("Cavity_Left", (x0 - w, x0), (y0, y1 + w), (z0, z1), cols["cavity"], mats["cavity_steel"], bevel=0.001)
    add_box("Cavity_Back", (x0, x1), (y1, y1 + w), (z0, z1), cols["cavity"], mats["cavity_steel"], bevel=0.001)

    # Right wall built from 4 panels around Waveguide_Port (Y: [-0.018, 0.068], Z: [0.197, 0.240])
    py0, py1 = PORT_Y
    pz0, pz1 = PORT_Z
    add_box("Cavity_Right_Bot", (x1, x1 + w), (y0, y1 + w), (z0, pz0), cols["cavity"], mats["cavity_steel"])
    add_box("Cavity_Right_Top", (x1, x1 + w), (y0, y1 + w), (pz1, z1), cols["cavity"], mats["cavity_steel"])
    add_box("Cavity_Right_Front", (x1, x1 + w), (y0, py0), (pz0, pz1), cols["cavity"], mats["cavity_steel"])
    add_box("Cavity_Right_Back", (x1, x1 + w), (py1, y1 + w), (pz0, pz1), cols["cavity"], mats["cavity_steel"])

    # Clean front flange collar around cavity opening (-Y)
    fw = 0.010
    add_box("Cavity_Flange_Top", (x0 - fw, x1 + fw), (y0 - 0.004, y0), (z1, z1 + fw), cols["cavity"], mats["cavity_steel"], bevel=0.001)
    add_box("Cavity_Flange_Bot", (x0 - fw, x1 + fw), (y0 - 0.004, y0), (z0 - fw, z0), cols["cavity"], mats["cavity_steel"], bevel=0.001)
    add_box("Cavity_Flange_Left", (x0 - fw, x0), (y0 - 0.004, y0), (z0, z1), cols["cavity"], mats["cavity_steel"], bevel=0.001)
    add_box("Cavity_Flange_Right", (x1, x1 + fw), (y0 - 0.004, y0), (z0, z1), cols["cavity"], mats["cavity_steel"], bevel=0.001)


def build_waveguide_and_electronics(cols, mats):
    """Magnetron fixed on +X right side, antenna protruding straight up into WR-340 waveguide."""
    x0, x1 = WG_X
    y0, y1 = WG_Y
    z0, z1 = WG_Z
    w = WG_WALL

    # Waveguide walls: Top, Bottom, Back, Right end-cap; FrontCap is separate object for cutaway
    add_box("Waveguide_Top", (x0, x1), (y0, y1), (z1 - w, z1), cols["electronics"], mats["waveguide_steel"], bevel=0.0008)
    add_box("Waveguide_Bot", (x0, x1), (y0, y1), (z0, z0 + w), cols["electronics"], mats["waveguide_steel"], bevel=0.0008)
    add_box("Waveguide_Back", (x0, x1), (y1 - w, y1), (z0 + w, z1 - w), cols["electronics"], mats["waveguide_steel"], bevel=0.0008)
    add_box("Waveguide_EndCap", (x1 - w, x1), (y0, y1), (z0, z1), cols["electronics"], mats["waveguide_steel"], bevel=0.0008)
    add_box("Waveguide_FrontCap", (x0, x1), (y0, y0 + w), (z0 + w, z1 - w), cols["wg_front_cap"], mats["waveguide_steel"], bevel=0.0008)

    # Port trim frame & thin mica cover inside right cavity wall opening X = +0.110
    py0, py1 = PORT_Y
    pz0, pz1 = PORT_Z
    add_box("Waveguide_Mica", (x0 + 0.0008, x0 + 0.0018), (py0, py1), (pz0, pz1), cols["electronics"], mats["mica_sheet"])
    frame_t = 0.0022
    add_box("Port_Frame_Top", (x0 - 0.001, x0 + 0.004), (py0 - frame_t, py1 + frame_t), (pz1, pz1 + frame_t), cols["electronics"], mats["cavity_steel"])
    add_box("Port_Frame_Bot", (x0 - 0.001, x0 + 0.004), (py0 - frame_t, py1 + frame_t), (pz0 - frame_t, pz0), cols["electronics"], mats["cavity_steel"])
    add_box("Port_Frame_Front", (x0 - 0.001, x0 + 0.004), (py0 - frame_t, py0), (pz0, pz1), cols["electronics"], mats["cavity_steel"])
    add_box("Port_Frame_Back", (x0 - 0.001, x0 + 0.004), (py1, py1 + frame_t), (pz0, pz1), cols["electronics"], mats["cavity_steel"])

    # Magnetron_Core: X:[0.142, 0.222], Y:[-0.015, 0.065], Z:[0.108, 0.188]
    ax, ay = ANTENNA_XY
    # Outer steel yoke frame
    add_box("Magnetron_Yoke_Bot", (0.142, 0.222), (-0.015, 0.065), (0.108, 0.114), cols["electronics"], mats["magnetron_alu"], bevel=0.0015)
    add_box("Magnetron_Yoke_Top", (0.142, 0.222), (-0.015, 0.065), (0.182, 0.188), cols["electronics"], mats["magnetron_alu"], bevel=0.0015)
    add_box("Magnetron_Yoke_Left", (0.142, 0.148), (-0.015, 0.065), (0.114, 0.182), cols["electronics"], mats["magnetron_alu"], bevel=0.001)
    add_box("Magnetron_Yoke_Right", (0.216, 0.222), (-0.015, 0.065), (0.114, 0.182), cols["electronics"], mats["magnetron_alu"], bevel=0.001)

    # 6 cooling aluminum fins (thickness 0.002, spacing 0.010)
    for i in range(6):
        fz = 0.121 + i * 0.010
        add_box(
            f"Magnetron_Fin_{i}",
            (0.148, 0.216), (-0.013, 0.063), (fz, fz + 0.002),
            cols["electronics"], mats["magnetron_alu"], bevel=0.0005,
        )

    # Central copper resonant anode cylinder & top/bottom ferrite magnet rings
    add_cylinder("Magnetron_Anode_Core", (ax, ay, 0.148), 0.019, 0.056, cols["electronics"], mats["magnetron_copper"], segs=32)
    add_cylinder("Magnetron_Mag_Top", (ax, ay, 0.178), 0.029, 0.008, cols["electronics"], mats["electronics_dark"], segs=36, bevel=0.001)
    add_cylinder("Magnetron_Mag_Bot", (ax, ay, 0.118), 0.029, 0.008, cols["electronics"], mats["electronics_dark"], segs=36, bevel=0.001)

    # Mounting collar bridging magnetron top (Z=0.188) cleanly into waveguide bottom (Z=0.195)
    add_cylinder("Magnetron_Flange", (ax, ay, 0.1915), 0.020, 0.007, cols["electronics"], mats["waveguide_steel"], segs=32, bevel=0.001)

    # Magnetron_Antenna: ceramic insulator + copper RF antenna cap protruding UP inside waveguide
    add_cylinder("Magnetron_Ceramic_Iso", (ax, ay, 0.200), 0.0095, 0.024, cols["electronics"], mats["ceramic_iso"], segs=28, bevel=0.001)
    add_cylinder("Magnetron_Antenna_Stem", (ax, ay, 0.212), 0.0052, 0.010, cols["electronics"], mats["magnetron_copper"], segs=24)
    add_cylinder("Magnetron_Antenna_Cap", (ax, ay, 0.220), 0.0082, 0.012, cols["electronics"], mats["magnetron_copper"], segs=32, bevel=0.0025)

    # HV_Transformer: X:[0.135, 0.235], Y:[-0.145, -0.055], Z:[0.022, 0.100]
    add_box("HV_Transformer_Core", (0.135, 0.235), (-0.145, -0.055), (0.022, 0.100), cols["electronics"], mats["electronics_dark"], bevel=0.003)
    add_box("HV_Transformer_Coil1", (0.150, 0.220), (-0.148, -0.052), (0.036, 0.058), cols["electronics"], mats["electronics_dark"], bevel=0.002)
    add_box("HV_Transformer_Coil2", (0.150, 0.220), (-0.148, -0.052), (0.064, 0.086), cols["electronics"], mats["electronics_dark"], bevel=0.002)

    # HV_Capacitor: X:[0.145, 0.195], Y:[0.085, 0.135], Z:[0.022, 0.100]
    add_cylinder("HV_Capacitor", (0.170, 0.110, 0.061), 0.024, 0.078, cols["electronics"], mats["electronics_dark"], segs=28, bevel=0.003)
    add_cylinder("HV_Cap_Term1", (0.163, 0.110, 0.104), 0.003, 0.008, cols["electronics"], mats["ceramic_iso"], segs=16)
    add_cylinder("HV_Cap_Term2", (0.177, 0.110, 0.104), 0.003, 0.008, cols["electronics"], mats["ceramic_iso"], segs=16)

    # Cooling_Fan: center (+0.185, +0.159, 0.145), r=0.050, 5 blades
    fx, fy, fz = 0.185, 0.159, 0.145
    add_cylinder("Cooling_Fan_Hub", (fx, fy, fz), 0.014, 0.020, cols["electronics"], mats["electronics_dark"], segs=24, axis="Y", bevel=0.002)
    # Fan shroud ring
    bm_sh = bmesh.new()
    segs = 36
    r_in, r_out, hy = 0.047, 0.052, 0.012
    for i in range(segs):
        a0 = 2.0 * math.pi * i / segs
        a1 = 2.0 * math.pi * (i + 1) / segs
        for rad_a, rad_b in [(r_in, r_out)]:
            v0 = bm_sh.verts.new((fx + rad_a * math.cos(a0), fy - hy, fz + rad_a * math.sin(a0)))
            v1 = bm_sh.verts.new((fx + rad_b * math.cos(a0), fy - hy, fz + rad_b * math.sin(a0)))
            v2 = bm_sh.verts.new((fx + rad_b * math.cos(a1), fy - hy, fz + rad_b * math.sin(a1)))
            v3 = bm_sh.verts.new((fx + rad_a * math.cos(a1), fy - hy, fz + rad_a * math.sin(a1)))
            v4 = bm_sh.verts.new((fx + rad_a * math.cos(a0), fy + hy, fz + rad_a * math.sin(a0)))
            v5 = bm_sh.verts.new((fx + rad_b * math.cos(a0), fy + hy, fz + rad_b * math.sin(a0)))
            v6 = bm_sh.verts.new((fx + rad_b * math.cos(a1), fy + hy, fz + rad_b * math.sin(a1)))
            v7 = bm_sh.verts.new((fx + rad_a * math.cos(a1), fy + hy, fz + rad_a * math.sin(a1)))
            bm_sh.faces.new((v0, v1, v2, v3))
            bm_sh.faces.new((v7, v6, v5, v4))
            bm_sh.faces.new((v1, v5, v6, v2))
            bm_sh.faces.new((v4, v0, v3, v7))
    bmesh.ops.remove_doubles(bm_sh, verts=bm_sh.verts, dist=1e-5)
    finalize_bmesh(bm_sh, "Cooling_Fan_Shroud", cols["electronics"], mats["electronics_dark"], smooth=True)

    for i in range(5):
        ang = 2.0 * math.pi * i / 5.0
        bm_bl = bmesh.new()
        bmesh.ops.create_cube(bm_bl, size=1.0, matrix=Matrix.Diagonal((0.032, 0.0025, 0.017, 1.0)))
        bmesh.ops.translate(bm_bl, verts=bm_bl.verts, vec=(0.028, 0.0, 0.0))
        bmesh.ops.rotate(bm_bl, verts=bm_bl.verts, matrix=Matrix.Rotation(math.radians(28.0), 3, "X"))
        bmesh.ops.rotate(bm_bl, verts=bm_bl.verts, matrix=Matrix.Rotation(ang, 3, "Y"))
        bmesh.ops.translate(bm_bl, verts=bm_bl.verts, vec=(fx, fy, fz))
        finalize_bmesh(bm_bl, f"Cooling_Fan_Blade_{i}", cols["electronics"], mats["electronics_dark"], smooth=True)


def build_door_and_control(cols, mats):
    """Door pivoted on left hinge (-0.260, -0.200, 0) + minimalist text-free control panel."""
    pivot = bpy.data.objects.new("Door_Pivot", None)
    pivot.location = DOOR_HINGE
    link_to_col(pivot, cols["door"])

    # Convert world door bounds into pivot-local coords
    lx0 = DOOR_X[0] - DOOR_HINGE.x  # 0.000
    lx1 = DOOR_X[1] - DOOR_HINGE.x  # 0.380
    ly0 = DOOR_Y[0] - DOOR_HINGE.y  # -0.028
    ly1 = DOOR_Y[1] - DOOR_HINGE.y  # 0.000
    lz0, lz1 = DOOR_Z

    wx0 = DOOR_WIN_X[0] - DOOR_HINGE.x
    wx1 = DOOR_WIN_X[1] - DOOR_HINGE.x
    wz0, wz1 = DOOR_WIN_Z

    def parent_pivot(obj):
        obj.parent = pivot
        return obj

    # Door frame (4 bars around window cutout)
    parent_pivot(add_box("Door_Frame_Top", (lx0, lx1), (ly0, ly1), (wz1, lz1), cols["door"], mats["electronics_dark"], bevel=0.003))
    parent_pivot(add_box("Door_Frame_Bot", (lx0, lx1), (ly0, ly1), (lz0, wz0), cols["door"], mats["electronics_dark"], bevel=0.003))
    parent_pivot(add_box("Door_Frame_Left", (lx0, wx0), (ly0, ly1), (wz0, wz1), cols["door"], mats["electronics_dark"], bevel=0.003))
    parent_pivot(add_box("Door_Frame_Right", (wx1, lx1), (ly0, ly1), (wz0, wz1), cols["door"], mats["electronics_dark"], bevel=0.003))

    # Minimalist vertical handle bar on right side of door
    parent_pivot(add_box("Door_Handle", (lx1 - 0.022, lx1 - 0.008), (ly0 - 0.018, ly0 - 0.008), (0.085, 0.255), cols["door"], mats["shell_frame"], bevel=0.003))
    parent_pivot(add_box("Door_Handle_Mount_T", (lx1 - 0.022, lx1 - 0.008), (ly0 - 0.009, ly0 + 0.002), (0.240, 0.252), cols["door"], mats["shell_frame"]))
    parent_pivot(add_box("Door_Handle_Mount_B", (lx1 - 0.022, lx1 - 0.008), (ly0 - 0.009, ly0 + 0.002), (0.088, 0.100), cols["door"], mats["shell_frame"]))

    # Door metal choke rim around window inner face (subtle cold metal outline readable in Shot 2)
    parent_pivot(add_box("Door_Choke_Top", (wx0 - 0.006, wx1 + 0.006), (ly1 - 0.006, ly1 + 0.001), (wz1, wz1 + 0.006), cols["door"], mats["cavity_steel"]))
    parent_pivot(add_box("Door_Choke_Bot", (wx0 - 0.006, wx1 + 0.006), (ly1 - 0.006, ly1 + 0.001), (wz0 - 0.006, wz0), cols["door"], mats["cavity_steel"]))
    parent_pivot(add_box("Door_Choke_L", (wx0 - 0.006, wx0), (ly1 - 0.006, ly1 + 0.001), (wz0, wz1), cols["door"], mats["cavity_steel"]))
    parent_pivot(add_box("Door_Choke_R", (wx1, wx1 + 0.006), (ly1 - 0.006, ly1 + 0.001), (wz0, wz1), cols["door"], mats["cavity_steel"]))

    # Door_Mesh plane at Y = -0.214 (local y = -0.014) with physical-scale hex UV
    bm = bmesh.new()
    pitch = 0.003
    tile_h = pitch * math.sqrt(3.0)
    v0 = bm.verts.new((wx0, -0.014, wz0))
    v1 = bm.verts.new((wx1, -0.014, wz0))
    v2 = bm.verts.new((wx1, -0.014, wz1))
    v3 = bm.verts.new((wx0, -0.014, wz1))
    face = bm.faces.new((v0, v1, v2, v3))
    uv_layer = bm.loops.layers.uv.new("UVMap")
    uvs = [
        (0.0, 0.0),
        ((wx1 - wx0) / pitch, 0.0),
        ((wx1 - wx0) / pitch, (wz1 - wz0) / tile_h),
        (0.0, (wz1 - wz0) / tile_h),
    ]
    for loop, uv in zip(face.loops, uvs):
        loop[uv_layer].uv = uv
    door_mesh = finalize_bmesh(bm, "Door_Mesh", cols["door"], mats["door_mesh"], smooth=False)
    parent_pivot(door_mesh)

    # Door_Glass thin sheet at outer face
    parent_pivot(add_box("Door_Glass", (wx0, wx1), (ly0 + 0.001, ly0 + 0.003), (wz0, wz1), cols["door"], mats["door_glass"]))

    # Control Panel (smoked glass, text/number/logo FREE)
    add_box("Control_Panel", (0.122, 0.255), (-0.220, -0.200), (0.025, 0.315), cols["control"], mats["control_glass"], bevel=0.003)
    # Minimalist blank dial ring + 3 blank pill button recesses
    add_cylinder("Control_Dial_Ring", (0.188, -0.224, 0.145), 0.025, 0.010, cols["control"], mats["shell_frame"], segs=40, axis="Y", bevel=0.002)
    add_cylinder("Control_Dial_Cap", (0.188, -0.226, 0.145), 0.020, 0.012, cols["control"], mats["electronics_dark"], segs=40, axis="Y", bevel=0.002)
    for bz in (0.072, 0.095, 0.205):
        add_box(f"Control_Btn_{bz:.3f}", (0.160, 0.216), (-0.223, -0.219), (bz - 0.006, bz + 0.006), cols["control"], mats["shell_frame"], bevel=0.002)

    return pivot


def build_turntable(cols, mats):
    cx, cy = FOOD_CENTER_XY
    # Drive shaft + roller support ring
    add_cylinder("Turntable_Hub", (cx, cy, 0.054), 0.014, 0.018, cols["turntable"], mats["electronics_dark"], segs=28, bevel=0.002)
    # Roller ring torus
    bm_r = bmesh.new()
    segs = 48
    r_maj, r_min = 0.095, 0.0035
    for i in range(segs):
        a0 = 2.0 * math.pi * i / segs
        a1 = 2.0 * math.pi * (i + 1) / segs
        for j in range(10):
            b0 = 2.0 * math.pi * j / 10
            b1 = 2.0 * math.pi * (j + 1) / 10
            pts = []
            for a, b in [(a0, b0), (a1, b0), (a1, b1), (a0, b1)]:
                rr = r_maj + r_min * math.cos(b)
                pts.append(bm_r.verts.new((cx + rr * math.cos(a), cy + rr * math.sin(a), 0.053 + r_min * math.sin(b))))
            bm_r.faces.new(pts)
    bmesh.ops.remove_doubles(bm_r, verts=bm_r.verts, dist=1e-5)
    finalize_bmesh(bm_r, "Turntable_Roller_Ring", cols["turntable"], mats["electronics_dark"], smooth=True)
    # 3 small support wheels
    for k in range(3):
        ang = 2.0 * math.pi * k / 3.0 + 0.4
        wx = cx + 0.095 * math.cos(ang)
        wy = cy + 0.095 * math.sin(ang)
        add_cylinder(f"Turntable_Wheel_{k}", (wx, wy, 0.053), 0.0075, 0.005, cols["turntable"], mats["ceramic_iso"], segs=20, axis="X")

    # Tempered glass disc (r=0.135, Z:[0.061, 0.069]) + subtle rim ring
    add_cylinder("Turntable_Glass", (cx, cy, 0.065), 0.135, 0.008, cols["turntable"], mats["turntable_glass"], segs=72, bevel=0.0025)
    bm_e = bmesh.new()
    segs = 72
    r_maj, r_min = 0.1345, 0.0028
    for i in range(segs):
        a0 = 2.0 * math.pi * i / segs
        a1 = 2.0 * math.pi * (i + 1) / segs
        for j in range(12):
            b0 = 2.0 * math.pi * j / 12
            b1 = 2.0 * math.pi * (j + 1) / 12
            pts = []
            for a, b in [(a0, b0), (a1, b0), (a1, b1), (a0, b1)]:
                rr = r_maj + r_min * math.cos(b)
                pts.append(bm_e.verts.new((cx + rr * math.cos(a), cy + rr * math.sin(a), 0.065 + r_min * math.sin(b))))
            bm_e.faces.new(pts)
    bmesh.ops.remove_doubles(bm_e, verts=bm_e.verts, dist=1e-5)
    finalize_bmesh(bm_e, "Turntable_Glass_Rim", cols["turntable"], mats["turntable_rim"], smooth=True)


def build_bowl_and_food(cols, mats):
    """Build FULL and CUT (removed -Y front half) versions of ceramic bowl and dense food."""
    cx, cy = FOOD_CENTER_XY

    # Helper: lathe profile around Z, optionally half-circle (angle 0 -> pi, i.e. +Y back half only)
    def build_lathe(name, profile_rz, col, mat, cut_half=False, n_ang=64, cap_cut=True):
        bm = bmesh.new()
        a_start = 0.0
        a_end = math.pi if cut_half else 2.0 * math.pi
        steps = (n_ang // 2) if cut_half else n_ang
        rings = []
        for i in range(steps + (1 if cut_half else 0)):
            ang = a_start + (a_end - a_start) * (i / float(steps))
            ring = []
            for r, z in profile_rz:
                v = bm.verts.new((cx + r * math.cos(ang), cy + r * math.sin(ang), z))
                ring.append(v)
            rings.append(ring)

        n_r = len(rings)
        n_p = len(profile_rz)
        for i in range(n_r - (1 if cut_half else 0)):
            r0 = rings[i]
            r1 = rings[(i + 1) % n_r]
            for j in range(n_p - 1):
                bm.faces.new((r0[j], r1[j], r1[j + 1], r0[j + 1]))

        if cut_half and cap_cut:
            # Cap the two exposed vertical profile faces at ang=0 (+X) and ang=pi (-X)
            for ring in (rings[0], rings[-1]):
                uniq = ring[:-1] if (profile_rz[0] == profile_rz[-1] and len(ring) > 3) else ring
                if len(uniq) >= 3:
                    bm.faces.new(uniq)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
        return finalize_bmesh(bm, name, col, mat, smooth=True)

    # Ceramic bowl profile (closed cross-section loop: outer bottom -> outer rim -> inner rim -> inner bottom)
    r_out = BOWL_R_OUT
    r_in = r_out - BOWL_WALL
    z_b = BOWL_Z_BOT
    z_t = BOWL_Z_TOP
    bowl_prof = [
        (0.0, z_b),
        (r_out * 0.72, z_b),
        (r_out * 0.90, z_b + 0.012),
        (r_out * 0.98, z_b + 0.030),
        (r_out, z_t - 0.004),
        (r_out - 0.002, z_t),
        (r_in + 0.001, z_t),
        (r_in, z_t - 0.004),
        (r_in - 0.001, z_b + 0.028),
        (r_in * 0.88, z_b + 0.014),
        (r_in * 0.70, z_b + 0.006),
        (0.0, z_b + 0.006),
        (0.0, z_b),
    ]
    build_lathe("Bowl_Ceramic_Full", bowl_prof, cols["food_full"], mats["bowl_ceramic"], cut_half=False, n_ang=72)

    # Cut bowl: build manually so the flat cut face is crisp (non-smoothed across 90-deg edge via slight split)
    bowl_cut = build_lathe("Bowl_Ceramic_Cut", bowl_prof, cols["food_cut"], mats["bowl_ceramic"], cut_half=True, n_ang=72, cap_cut=True)
    # Give crisp edge normals via bevel
    bmod = bowl_cut.modifiers.new("Bevel", "BEVEL")
    bmod.width = 0.0008
    bmod.segments = 2
    bmod.limit_method = "ANGLE"
    bmod.angle_limit = math.radians(40.0)

    # Analytical outer dome height of Food_Body at radius r
    def food_top_z(r):
        u = min(1.0, max(0.0, r / FOOD_RADIUS))
        # Rounded hearty loaf dome from Z_SIDE_TOP (0.126) up to Z_APEX (0.138)
        return FOOD_Z_SIDE_TOP + (FOOD_Z_APEX - FOOD_Z_SIDE_TOP) * (1.0 - u ** 2.15)

    # Pre-sample uncut outer boundary curve for exact 3D distance-to-exterior calculation
    # Note: bottom heats slightly slower than top/sides (~1.55x distance scaling -> thinner bottom hot zone)
    sample_pts = []
    # Top dome samples
    for i in range(60):
        rr = FOOD_RADIUS * i / 59.0
        sample_pts.append((rr, food_top_z(rr), 1.0))
    # Side wall samples
    for i in range(40):
        zz = FOOD_Z_BOT + (FOOD_Z_SIDE_TOP - FOOD_Z_BOT) * i / 39.0
        # Slight inward curvature below Z=0.095 following bowl interior
        rr = FOOD_RADIUS
        if zz < BOWL_Z_BOT + 0.026:
            t = max(0.0, (zz - FOOD_Z_BOT) / (BOWL_Z_BOT + 0.026 - FOOD_Z_BOT))
            rr = FOOD_RADIUS * (0.76 + 0.24 * math.sqrt(t))
        sample_pts.append((rr, zz, 1.08))
    # Bottom surface samples (attenuated heating from below bowl ceramic)
    for i in range(40):
        rr = FOOD_RADIUS * 0.76 * i / 39.0
        sample_pts.append((rr, FOOD_Z_BOT, 1.75))

    def outer_dist_rz(r, z):
        best = 999.0
        for sr, sz, scale in sample_pts:
            d = math.hypot(r - sr, z - sz) * scale
            if d < best:
                best = d
        return best

    def food_side_r(z):
        if z < BOWL_Z_BOT + 0.026:
            t = max(0.0, (z - FOOD_Z_BOT) / (BOWL_Z_BOT + 0.026 - FOOD_Z_BOT))
            return FOOD_RADIUS * (0.76 + 0.24 * math.sqrt(t))
        return FOOD_RADIUS

    def assign_outer_dist_attr(obj):
        mesh = obj.data
        attr = mesh.attributes.new(name="outer_dist", type="FLOAT", domain="POINT")
        vals = []
        for v in mesh.vertices:
            r = math.hypot(v.co.x - cx, v.co.y - cy)
            vals.append(outer_dist_rz(r, v.co.z))
        attr.data.foreach_set("value", vals)
        mesh.update()

    # 1. Food_Body_Full (uncut mound for Shot 2)
    bm_ff = bmesh.new()
    n_ang = 64
    n_z = 12
    n_r = 12
    rings = []
    # Side rings from bottom to side_top
    for iz in range(n_z):
        z = FOOD_Z_BOT + (FOOD_Z_SIDE_TOP - FOOD_Z_BOT) * (iz / float(n_z - 1))
        rr = food_side_r(z)
        rings.append([bm_ff.verts.new((cx + rr * math.cos(2 * math.pi * k / n_ang),
                                       cy + rr * math.sin(2 * math.pi * k / n_ang), z)) for k in range(n_ang)])
    # Dome rings toward center
    for ir in range(1, n_r):
        rr = FOOD_RADIUS * (1.0 - ir / float(n_r))
        z = food_top_z(rr)
        rings.append([bm_ff.verts.new((cx + rr * math.cos(2 * math.pi * k / n_ang),
                                       cy + rr * math.sin(2 * math.pi * k / n_ang), z)) for k in range(n_ang)])
    for j in range(len(rings) - 1):
        for k in range(n_ang):
            kn = (k + 1) % n_ang
            bm_ff.faces.new((rings[j][k], rings[j][kn], rings[j + 1][kn], rings[j + 1][k]))
    apex_v = bm_ff.verts.new((cx, cy, FOOD_Z_APEX))
    for k in range(n_ang):
        kn = (k + 1) % n_ang
        bm_ff.faces.new((rings[-1][k], rings[-1][kn], apex_v))
    bot_v = bm_ff.verts.new((cx, cy, FOOD_Z_BOT))
    for k in range(n_ang):
        kn = (k + 1) % n_ang
        bm_ff.faces.new((rings[0][kn], rings[0][k], bot_v))
    food_full = finalize_bmesh(bm_ff, "Food_Body_Full", cols["food_full"], mats["food_thermal"], smooth=True)
    assign_outer_dist_attr(food_full)

    # 2. Food_Body_Cut (crisp vertical cut plane at Y = cy = -0.005, densely subdivided for razor-sharp thermal shell!)
    bm_fc = bmesh.new()
    n_ang_c = 72
    n_z_c = 22
    n_r_c = 18
    rings_c = []
    for iz in range(n_z_c):
        z = FOOD_Z_BOT + (FOOD_Z_SIDE_TOP - FOOD_Z_BOT) * (iz / float(n_z_c - 1))
        rr = food_side_r(z)
        rings_c.append([bm_fc.verts.new((cx + rr * math.cos(math.pi * k / n_ang_c),
                                         cy + rr * math.sin(math.pi * k / n_ang_c), z)) for k in range(n_ang_c + 1)])
    for ir in range(1, n_r_c):
        rr = FOOD_RADIUS * (1.0 - ir / float(n_r_c))
        z = food_top_z(rr)
        rings_c.append([bm_fc.verts.new((cx + rr * math.cos(math.pi * k / n_ang_c),
                                         cy + rr * math.sin(math.pi * k / n_ang_c), z)) for k in range(n_ang_c + 1)])
    for j in range(len(rings_c) - 1):
        for k in range(n_ang_c):
            bm_fc.faces.new((rings_c[j][k], rings_c[j][k + 1], rings_c[j + 1][k + 1], rings_c[j + 1][k]))
    apex_vc = bm_fc.verts.new((cx, cy, FOOD_Z_APEX))
    for k in range(n_ang_c):
        bm_fc.faces.new((rings_c[-1][k], rings_c[-1][k + 1], apex_vc))
    bot_vc = bm_fc.verts.new((cx, cy, FOOD_Z_BOT))
    for k in range(n_ang_c):
        bm_fc.faces.new((rings_c[0][k + 1], rings_c[0][k], bot_vc))

    # Separate densely-gridded flat cut face mesh at Y = cy (zero shading bleed from dome normals!)
    bm_cut = bmesh.new()
    nx_g, nz_g = 56, 36
    grid = []
    for iz in range(nz_g):
        v_frac = iz / float(nz_g - 1)
        row = []
        for ix in range(nx_g):
            u_frac = -1.0 + 2.0 * ix / float(nx_g - 1)
            x_est = cx + u_frac * FOOD_RADIUS
            r_abs = abs(x_est - cx)
            z_top = food_top_z(r_abs)
            z = FOOD_Z_BOT + v_frac * (z_top - FOOD_Z_BOT)
            r_max = food_side_r(z)
            x = cx + u_frac * r_max
            # Slight organic surface micro-relief (0.4 mm) only inside cut face
            row.append(bm_cut.verts.new((x, cy, z)))
        grid.append(row)
    for iz in range(nz_g - 1):
        for ix in range(nx_g - 1):
            bm_cut.faces.new((grid[iz][ix], grid[iz][ix + 1], grid[iz + 1][ix + 1], grid[iz + 1][ix]))

    # Subtle outer rim wobble for natural baked mound (skip cut edge verts)
    rng = random.Random(42)
    for v in bm_fc.verts:
        if abs(v.co.y - cy) > 0.003 and v.co.z > FOOD_Z_SIDE_TOP - 0.003:
            v.co.z += (math.sin(v.co.x * 115.0) * math.cos(v.co.y * 105.0)) * 0.0005
            v.co.z += (rng.random() - 0.5) * 0.00025

    food_shell = finalize_bmesh(bm_fc, "Food_Body_Cut_Shell", cols["food_cut"], mats["food_thermal"], smooth=True)
    assign_outer_dist_attr(food_shell)
    food_face = finalize_bmesh(bm_cut, "Food_Body_Cut_Face", cols["food_cut"], mats["food_thermal"], smooth=True)
    assign_outer_dist_attr(food_face)


# ---------------------------------------------------------------------------
# FX Builders
# ---------------------------------------------------------------------------

def build_turntable_arc(name, col, mat, radius=0.141, z=0.065, deg_start=-155.0, deg_end=-25.0, width=0.0042):
    """Tapered flat ribbon arc hugging outside the turntable edge with UV X fade (NO arrowheads)."""
    cx, cy = FOOD_CENTER_XY
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new("UVMap")
    steps = 48
    prev_pair = None
    for i in range(steps + 1):
        t = i / float(steps)
        ang = math.radians(deg_start + (deg_end - deg_start) * t)
        w = width * (0.35 + 0.65 * math.sin(math.pi * t))
        v_in = bm.verts.new((cx + (radius - w * 0.5) * math.cos(ang), cy + (radius - w * 0.5) * math.sin(ang), z))
        v_out = bm.verts.new((cx + (radius + w * 0.5) * math.cos(ang), cy + (radius + w * 0.5) * math.sin(ang), z))
        if prev_pair is not None:
            f = bm.faces.new((prev_pair[0], v_in, v_out, prev_pair[1]))
            t0 = (i - 1) / float(steps)
            for loop, uv in zip(f.loops, [(t0, 0.0), (t, 0.0), (t, 1.0), (t0, 1.0)]):
                loop[uv_layer].uv = uv
        prev_pair = (v_in, v_out)
    return finalize_bmesh(bm, name, col, mat, smooth=True)


def build_wave_fx_shot2(cols, mats):
    """Standby faint cyan hint at antenna & waveguide + turntable arc (ZERO orange-red)."""
    ax, ay = ANTENNA_XY
    # Faint glow aura around antenna tip & inside waveguide opening
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=14, radius=0.015)
    bmesh.ops.translate(bm, verts=bm.verts, vec=(ax, ay, 0.220))
    finalize_bmesh(bm, "Shot2_Antenna_GlowOrb", cols["fx_2"], mats["mw_standby"], smooth=True)

    # Very subtle standby guide wave inside waveguide
    pts = []
    for i in range(36):
        t = i / 35.0
        x = ax - t * (ax - 0.112)
        z = 0.218 + 0.008 * math.sin(2.0 * math.pi * (ax - x) / LAMBDA_MW)
        pts.append((x, ay, z))
    create_curve_tube("Shot2_WG_StandbyWave", pts, 0.0018, cols["fx_2"], mats["mw_standby"], resolution=5)

    # Glass turntable rotation arc (no arrows!)
    build_turntable_arc("Shot2_Turntable_Arc", cols["fx_2"], mats["turntable_arc_fade"], radius=0.142, z=0.066, deg_start=-145.0, deg_end=-15.0, width=0.0046)


def build_wave_fx_shot3(cols, mats):
    """Standing-wave field slices + antinode spheres + waveguide launch wave + wall/door-mesh reflections."""
    x0, x1 = CAVITY_X
    y0, y1 = CAVITY_Y
    z0, z1 = CAVITY_Z
    ax, ay = ANTENNA_XY

    # 1. Waveguide launch sine curve (from antenna straight left into cavity, λ=0.122m)
    wg_pts = []
    n_wg = 90
    x_end = -0.185  # Travels out into cavity then reflects
    for i in range(n_wg):
        t = i / float(n_wg - 1)
        x = ax - t * (ax - x_end)
        amp = 0.011 if x >= 0.110 else 0.014
        z = 0.218 + amp * math.sin(2.0 * math.pi * (ax - x) / LAMBDA_MW)
        y = ay + (0.0 if x >= 0.110 else 0.016 * math.sin(math.pi * (0.110 - x) / 0.30))
        wg_pts.append((x, y, z))
    create_curve_tube("Shot3_Wave_Launch", wg_pts, 0.0032, cols["fx_3"], mats["mw_wave_main"], resolution=6)

    # 2. Specular wall bounce rays strictly INSIDE cavity + hitting door mesh inner plane (never exiting!)
    def make_sine_ray(name, waypoints, mat, radius=0.0019, amp=0.006, waves_per_m=1.0 / LAMBDA_MW):
        pts = []
        glint_pts = []
        for s_idx in range(len(waypoints) - 1):
            p0 = Vector(waypoints[s_idx])
            p1 = Vector(waypoints[s_idx + 1])
            seg_vec = p1 - p0
            seg_len = seg_vec.length
            d_dir = seg_vec.normalized()
            up_ref = Vector((0, 0, 1)) if abs(d_dir.z) < 0.9 else Vector((0, 1, 0))
            perp = d_dir.cross(up_ref).normalized()
            steps = max(16, int(seg_len * 220))
            for k in range(steps):
                u = k / float(steps)
                env = math.sin(math.pi * min(1.0, u * 1.0))  # dampen cleanly to hit points
                p = p0.lerp(p1, u) + perp * (amp * env * math.sin(2.0 * math.pi * u * seg_len * waves_per_m * 2.0))
                pts.append((p.x, p.y, p.z))
            if s_idx > 0:
                glint_pts.append(p0)
        pts.append(waypoints[-1])
        create_curve_tube(name, pts, radius, cols["fx_3"], mat, resolution=5)
        for gi, gp in enumerate(glint_pts):
            bm = bmesh.new()
            bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=0.0055)
            bmesh.ops.translate(bm, verts=bm.verts, vec=gp)
            finalize_bmesh(bm, f"{name}_Glint_{gi}", cols["fx_3"], mats["mw_glint"], smooth=True)

    # Ray A: waveguide port -> top metal wall -> left metal wall -> floor
    make_sine_ray(
        "Shot3_Bounce_A",
        [(0.110, 0.025, 0.218), (-0.015, -0.020, z1 - 0.003), (x0 + 0.003, -0.055, 0.165), (-0.115, -0.025, z0 + 0.004)],
        mats["mw_wave_bounce"], radius=0.0022, amp=0.006,
    )
    # Ray B: waveguide port -> door mesh INNER surface (Y = -0.173, strictly behind Door_Mesh!) -> right cavity wall
    make_sine_ray(
        "Shot3_Bounce_B",
        [(0.110, 0.025, 0.218), (-0.070, y0 + 0.003, 0.145), (0.045, 0.080, 0.088), (-0.160, y1 - 0.004, 0.200)],
        mats["mw_wave_bounce"], radius=0.0022, amp=0.0055,
    )
    # Ray C: port -> back wall -> left wall -> door mesh inner plane (bounce back into cavity!)
    make_sine_ray(
        "Shot3_Bounce_C",
        [(0.110, 0.025, 0.218), (-0.030, y1 - 0.004, 0.195), (x0 + 0.003, 0.040, 0.115), (-0.120, y0 + 0.003, 0.220)],
        mats["mw_wave_bounce"], radius=0.0019, amp=0.005,
    )

    # 3. 3 crisp parallel translucent standing-wave slices (along Y) inside cavity (ZERO fog/volume!)
    for idx, y_val in enumerate([-0.078, 0.000, 0.078]):
        bm = bmesh.new()
        v0 = bm.verts.new((x0 + 0.002, y_val, z0 + 0.002))
        v1 = bm.verts.new((x1 - 0.002, y_val, z0 + 0.002))
        v2 = bm.verts.new((x1 - 0.002, y_val, z1 - 0.002))
        v3 = bm.verts.new((x0 + 0.002, y_val, z1 - 0.002))
        bm.faces.new((v0, v1, v2, v3))
        finalize_bmesh(bm, f"Shot3_SW_Slice_{idx}", cols["fx_3"], mats["standing_slice"], smooth=False)

    # 4. Crisp discrete emissive antinode orbs right at exact (nx=6, ny=5, nz=3) field maxima!
    bm_orbs = bmesh.new()
    for ix in range(6):
        xx = x0 + (x1 - x0) * (ix + 0.5) / 6.0
        for iy in (1, 3):
            yy = y0 + (y1 - y0) * (iy + 0.5) / 5.0
            for iz in range(3):
                zz = z0 + (z1 - z0) * (iz + 0.5) / 3.0
                m_t = Matrix.Translation((xx, yy, zz))
                bmesh.ops.create_uvsphere(bm_orbs, u_segments=12, v_segments=8, radius=0.0085, matrix=m_t)
    finalize_bmesh(bm_orbs, "Shot3_Antinode_Orbs", cols["fx_3"], mats["mw_antinode_orb"], smooth=True)


def build_fixed_bg_standing_pillars(col, mats, prefix="BG_SW"):
    """Fixed-position vertical antinode glow pillars behind bowl (Shots 4 & 5) — turntable does NOT erase them!"""
    x0, x1 = CAVITY_X
    # Match exact X antinode coordinates of Shot 3's (nx=6) mode!
    for ix in range(6):
        xx = x0 + (x1 - x0) * (ix + 0.5) / 6.0
        yy = 0.118 if ix % 2 == 0 else 0.088
        add_cylinder(f"{prefix}_Pillar_{ix}", (xx, yy, 0.165), 0.013, 0.215, col, mats["mw_bg_pillar"], segs=18)


def create_water_molecule(name, center, rot_euler, scale, col, mats):
    """Exact 104.5° H-O-H bond angle water molecule (icy white O, ice blue H, NO red!)."""
    parent = bpy.data.objects.new(name, None)
    parent.location = center
    parent.rotation_euler = rot_euler
    parent.scale = (scale, scale, scale)
    link_to_col(parent, col)

    # Oxygen (center)
    bm_o = bmesh.new()
    bmesh.ops.create_uvsphere(bm_o, u_segments=20, v_segments=14, radius=0.0046)
    obj_o = finalize_bmesh(bm_o, f"{name}_O", col, mats["water_o"], smooth=True)
    obj_o.parent = parent

    # Hydrogens at exact +/- 52.25° (total angle = 104.5°)
    half_ang = math.radians(52.25)
    bond_len = 0.0068
    h_positions = [
        Vector((bond_len * math.sin(half_ang), 0.0, bond_len * math.cos(half_ang))),
        Vector((-bond_len * math.sin(half_ang), 0.0, bond_len * math.cos(half_ang))),
    ]
    for hi, hpos in enumerate(h_positions):
        bm_h = bmesh.new()
        bmesh.ops.create_uvsphere(bm_h, u_segments=16, v_segments=12, radius=0.0029)
        bmesh.ops.translate(bm_h, verts=bm_h.verts, vec=hpos)
        obj_h = finalize_bmesh(bm_h, f"{name}_H{hi}", col, mats["water_h"], smooth=True)
        obj_h.parent = parent

        # Bond bridge cylinder from O to H
        mid = hpos * 0.5
        bm_b = bmesh.new()
        bmesh.ops.create_cone(bm_b, cap_ends=True, cap_tris=False, segments=10, radius1=0.0010, radius2=0.0010, depth=bond_len)
        rot_q = hpos.normalized().to_track_quat("Z", "Y").to_matrix().to_4x4()
        bmesh.ops.transform(bm_b, verts=bm_b.verts, matrix=Matrix.Translation(mid) @ rot_q)
        obj_b = finalize_bmesh(bm_b, f"{name}_Bond{hi}", col, mats["water_bond"], smooth=True)
        obj_b.parent = parent
    return parent


def build_fx_shot4(cols, mats):
    """Shot 4: alternating electric field curves, feather-edged 3D H2O cluster over hot rim, friction glows, fixed SW pillars."""
    # Fixed standing-wave pillars behind food
    build_fixed_bg_standing_pillars(cols["fx_4"], mats, prefix="Shot4_BG")

    # Turntable arc around glass rim
    build_turntable_arc("Shot4_Turntable_Arc", cols["fx_4"], mats["turntable_arc_fade"], radius=0.141, z=0.066, deg_start=-165.0, deg_end=-20.0, width=0.0040)

    # Alternating electric field arcs flanking bowl left & right (subtle oscillating cyan ribbons, NO labels!)
    cx, cy = FOOD_CENTER_XY
    for side, s_idx in [(-1, "L"), (1, "R")]:
        for k in range(2):
            x_base = cx + side * (0.094 + k * 0.011)
            pts = []
            for i in range(28):
                t = i / 27.0
                z = 0.074 + t * 0.076
                x = x_base + side * 0.0055 * math.sin(math.pi * t * 1.5 + k * math.pi)
                y = cy - 0.016 + 0.005 * math.cos(math.pi * t)
                pts.append((x, y, z))
            create_curve_tube(f"Shot4_EField_{s_idx}_{k}", pts, 0.00105 - k * 0.00018, cols["fx_4"], mats["mw_field_arc"], resolution=5)

    # Feather-edged 3D optical magnification sphere above-right of food's hot outer shell
    cluster_center = Vector((-0.005, -0.048, 0.168))
    cluster_r = 0.042
    bm_lens = bmesh.new()
    bmesh.ops.create_uvsphere(bm_lens, u_segments=40, v_segments=28, radius=cluster_r)
    bmesh.ops.translate(bm_lens, verts=bm_lens.verts, vec=cluster_center)
    finalize_bmesh(bm_lens, "Shot4_Micro_Lens", cols["fx_4"], mats["micro_lens"], smooth=True)

    # Place 12 H2O molecules inside sphere with rejection sampling (no overlap!)
    rng = random.Random(1045)
    mol_centers = []
    # Seed 2 central hero molecules close enough to show bump/friction glow clearly
    hero_offsets = [Vector((-0.009, -0.008, 0.002)), Vector((0.009, -0.004, 0.006))]
    for off in hero_offsets:
        mol_centers.append(cluster_center + off)

    attempts = 0
    while len(mol_centers) < 12 and attempts < 400:
        attempts += 1
        off = Vector((rng.uniform(-0.029, 0.029), rng.uniform(-0.022, 0.022), rng.uniform(-0.028, 0.028)))
        if off.length > cluster_r * 0.72:
            continue
        cand = cluster_center + off
        if all((cand - p).length > 0.0175 for p in mol_centers):
            mol_centers.append(cand)

    for idx, mc in enumerate(mol_centers):
        # Varied dipole flipping orientations (predominantly twisting along horizontal ±X electric field)
        rx = rng.uniform(-0.85, 0.85)
        ry = rng.uniform(-2.6, 2.6)
        rz = rng.uniform(-0.55, 0.55)
        create_water_molecule(f"Shot4_H2O_{idx}", mc, Euler((rx, ry, rz), "XYZ"), 1.0, cols["fx_4"], mats)

    # Delicate airy orange-red friction heat glows between closest colliding pairs (no blobby overlap!)
    glow_idx = 0
    for i in range(len(mol_centers)):
        for j in range(i + 1, len(mol_centers)):
            dist = (mol_centers[i] - mol_centers[j]).length
            if dist < 0.0245 and glow_idx < 4:
                mid = (mol_centers[i] + mol_centers[j]) * 0.5
                bm_g = bmesh.new()
                bmesh.ops.create_uvsphere(bm_g, u_segments=14, v_segments=10, radius=0.0068)
                bmesh.ops.translate(bm_g, verts=bm_g.verts, vec=mid)
                finalize_bmesh(bm_g, f"Shot4_FrictionGlow_{glow_idx}", cols["fx_4"], mats["heat_glow"], smooth=True)
                glow_idx += 1


def build_fork_and_fx_shot5(cols, mats):
    """Shot 5: 4-tine stainless steel fork plunging into food + tip-only plasma arcs + microwave reflection."""
    build_fixed_bg_standing_pillars(cols["fx_5"], mats, prefix="Shot5_BG")
    build_turntable_arc("Shot5_Turntable_Arc", cols["fx_5"], mats["turntable_arc_fade"], radius=0.141, z=0.066, deg_start=-165.0, deg_end=-20.0, width=0.0040)

    # Build fork in local frame (+X along handle->tines, Y across tines width, Z thickness), then orient
    axis = (FORK_TIP_CENTER - FORK_HANDLE_PT)
    fork_len = axis.length  # ~0.164 m
    x_dir = axis.normalized()
    # Aim the flat face of the 4 tines slightly toward camera (+0.18, -0.78, 0.28) so all 4 tines read individually!
    cam_hint = Vector((0.18, -0.78, 0.28)) - FORK_TIP_CENTER
    z_dir = (cam_hint - x_dir * cam_hint.dot(x_dir)).normalized()
    y_dir = z_dir.cross(x_dir).normalized()
    # Re-orthogonalize
    z_dir = x_dir.cross(y_dir).normalized()
    rot_mat = Matrix((
        (x_dir.x, y_dir.x, z_dir.x, 0.0),
        (x_dir.y, y_dir.y, z_dir.y, 0.0),
        (x_dir.z, y_dir.z, z_dir.z, 0.0),
        (0.0, 0.0, 0.0, 1.0),
    ))
    xf = Matrix.Translation(FORK_HANDLE_PT) @ rot_mat

    bm = bmesh.new()

    def add_extruded_strip(profile_x_hw_ht):
        # Slight elegant spoon curve along Z
        rings = []
        for x, hw, ht in profile_x_hw_ht:
            zc = 0.003 * math.sin(math.pi * x / fork_len)
            v0 = bm.verts.new((x, -hw, zc - ht))
            v1 = bm.verts.new((x, hw, zc - ht))
            v2 = bm.verts.new((x, hw, zc + ht))
            v3 = bm.verts.new((x, -hw, zc + ht))
            rings.append((v0, v1, v2, v3))
        for i in range(len(rings) - 1):
            a, b = rings[i], rings[i + 1]
            for k in range(4):
                kn = (k + 1) % 4
                bm.faces.new((a[k], b[k], b[kn], a[kn]))
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])

    # Handle + neck + shoulder bridge (from x=0.00 to x=0.114)
    body_prof = [
        (0.000, 0.0050, 0.0011),
        (0.015, 0.0062, 0.0012),
        (0.048, 0.0052, 0.0012),
        (0.082, 0.0029, 0.0013),
        (0.098, 0.0038, 0.0013),
        (0.106, 0.0095, 0.0012),
        (0.114, 0.0124, 0.0011),
    ]
    add_extruded_strip(body_prof)

    # 4 sharp pointed tines (x=0.112 -> x=fork_len=0.1642)
    tine_ys = [-0.0096, -0.0032, 0.0032, 0.0096]
    tine_tips_world = []
    for ty in tine_ys:
        rings = []
        tine_prof = [
            (0.111, 0.0018, 0.0011),
            (0.128, 0.0015, 0.0010),
            (0.146, 0.00105, 0.0008),
            (0.158, 0.00055, 0.0005),
            (fork_len, 0.00018, 0.00018),
        ]
        for x, hw, ht in tine_prof:
            zc = 0.003 * math.sin(math.pi * x / fork_len)
            v0 = bm.verts.new((x, ty - hw, zc - ht))
            v1 = bm.verts.new((x, ty + hw, zc - ht))
            v2 = bm.verts.new((x, ty + hw, zc + ht))
            v3 = bm.verts.new((x, ty - hw, zc + ht))
            rings.append((v0, v1, v2, v3))
        for i in range(len(rings) - 1):
            a, b = rings[i], rings[i + 1]
            for k in range(4):
                kn = (k + 1) % 4
                bm.faces.new((a[k], b[k], b[kn], a[kn]))
        bm.faces.new(rings[0][::-1])
        bm.faces.new(rings[-1])
        tine_tips_world.append(xf @ Vector((fork_len, ty, 0.0)))

    bmesh.ops.transform(bm, verts=bm.verts, matrix=xf)
    fork_obj = finalize_bmesh(bm, "Metal_Fork", cols["fx_5"], mats["fork_steel"], smooth=True, bevel_width=0.00025, bevel_segs=2)

    # Tip hot breakdown beads strictly on the 4 sharp tine tips (NO glow on handle/bowl!)
    for idx, tp in enumerate(tine_tips_world):
        bm_t = bmesh.new()
        bmesh.ops.create_uvsphere(bm_t, u_segments=12, v_segments=8, radius=0.0013)
        bmesh.ops.translate(bm_t, verts=bm_t.verts, vec=tp)
        finalize_bmesh(bm_t, f"Shot5_TipBead_{idx}", cols["fx_5"], mats["fork_tip_hot"], smooth=True)

    # Midpoint-displacement jagged plasma arc generator (core + outer blue halo)
    rng = random.Random(2026)

    def jagged_arc_points(p_start, p_end, depth=4, amp=0.0055):
        pts = [Vector(p_start), Vector(p_end)]
        cur_amp = amp
        for _ in range(depth):
            new_pts = [pts[0]]
            for i in range(len(pts) - 1):
                a, b = pts[i], pts[i + 1]
                mid = (a + b) * 0.5
                seg = (b - a).normalized()
                rand_v = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), rng.uniform(-1, 1)))
                perp = rand_v - seg * rand_v.dot(seg)
                if perp.length < 1e-5:
                    perp = Vector((0, 0, 1))
                perp.normalize()
                mid += perp * rng.uniform(-cur_amp, cur_amp)
                new_pts.append(mid)
                new_pts.append(b)
            pts = new_pts
            cur_amp *= 0.56
        return pts

    def add_arc(name, p_start, p_end, core_r=0.00058, halo_r=0.0022, amp=0.0055, depth=4):
        pts = jagged_arc_points(p_start, p_end, depth=depth, amp=amp)
        create_curve_tube(f"{name}_Core", [(p.x, p.y, p.z) for p in pts], core_r, cols["fx_5"], mats["spark_core"], resolution=4)
        create_curve_tube(f"{name}_Halo", [(p.x, p.y, p.z) for p in pts], halo_r, cols["fx_5"], mats["spark_halo"], resolution=4)
        return pts

    # 1. Main jumping arcs bridging adjacent sharp tine tips
    add_arc("Shot5_Arc_Jump01", tine_tips_world[0], tine_tips_world[1] + Vector((0.004, 0, 0.009)), core_r=0.00055, halo_r=0.0022, amp=0.0042)
    add_arc("Shot5_Arc_Jump12", tine_tips_world[1], tine_tips_world[2], core_r=0.00062, halo_r=0.0025, amp=0.0038)
    add_arc("Shot5_Arc_Jump23", tine_tips_world[2], tine_tips_world[3], core_r=0.00058, halo_r=0.0022, amp=0.0040)

    # 2. Outward plasma streamers originating strictly from the 4 tine tips (+ short secondary branches)
    streamer_targets = [
        (0, Vector((0.014, -0.004, 0.030))),
        (1, Vector((0.022, -0.008, 0.044))),
        (2, Vector((0.036, 0.002, 0.026))),
        (3, Vector((0.030, -0.006, 0.014))),
    ]
    for tip_i, delta in streamer_targets:
        start = tine_tips_world[tip_i]
        end = start + delta
        pts = add_arc(f"Shot5_Arc_Out_{tip_i}", start, end, core_r=0.00052, halo_r=0.0020, amp=0.0062, depth=4)
        # Add 1 crisp short fork branch off mid-streamer
        branch_start = pts[len(pts) // 2]
        branch_end = branch_start + Vector((rng.uniform(0.008, 0.020), rng.uniform(-0.008, 0.008), rng.uniform(0.008, 0.022)))
        add_arc(f"Shot5_Arc_Branch_{tip_i}", branch_start, branch_end, core_r=0.00032, halo_r=0.0013, amp=0.0032, depth=3)

    # 3. 2 incoming blue microwave rays hitting smooth metallic fork shoulder/neck & sharply bouncing off!
    hit_pt_a = xf @ Vector((0.095, 0.0, 0.0))  # Smooth neck (NOT tip!)
    hit_pt_b = xf @ Vector((0.112, 0.007, 0.0))  # Smooth shoulder edge
    def add_reflect_wave(name, p_in, p_hit, p_out):
        pts = []
        for s_p0, s_p1, seg_tag in [(p_in, p_hit, 0), (p_hit, p_out, 1)]:
            dv = s_p1 - s_p0
            sl = dv.length
            dd = dv.normalized()
            perp = dd.cross(Vector((0, 1, 0)))
            if perp.length < 1e-4:
                perp = dd.cross(Vector((0, 0, 1)))
            perp.normalize()
            steps = 28
            for k in range(steps):
                u = k / float(steps)
                env = math.sin(math.pi * u)
                p = s_p0.lerp(s_p1, u) + perp * (0.0032 * env * math.sin(2.0 * math.pi * u * sl / (LAMBDA_MW * 0.45)))
                pts.append((p.x, p.y, p.z))
        pts.append((p_out.x, p_out.y, p_out.z))
        create_curve_tube(name, pts, 0.0016, cols["fx_5"], mats["mw_wave_bounce"], resolution=5)
        bm_g = bmesh.new()
        bmesh.ops.create_uvsphere(bm_g, u_segments=12, v_segments=8, radius=0.0038)
        bmesh.ops.translate(bm_g, verts=bm_g.verts, vec=p_hit)
        finalize_bmesh(bm_g, f"{name}_Glint", cols["fx_5"], mats["mw_glint"], smooth=True)

    add_reflect_wave(
        "Shot5_Reflect_A",
        Vector((0.088, 0.005, 0.148)),
        hit_pt_a,
        Vector((0.020, -0.022, 0.236)),
    )
    add_reflect_wave(
        "Shot5_Reflect_B",
        Vector((0.095, -0.008, 0.195)),
        hit_pt_b,
        Vector((0.068, -0.018, 0.242)),
    )

    # 4. Subtle callback: 4 small softly-blurred water molecules near left side of food cut face
    recap_pos = [
        Vector((-0.118, -0.032, 0.156)),
        Vector((-0.130, -0.026, 0.142)),
        Vector((-0.106, -0.038, 0.144)),
        Vector((-0.124, -0.042, 0.128)),
    ]
    for ri, rp in enumerate(recap_pos):
        create_water_molecule(
            f"Shot5_H2O_Recap_{ri}", rp,
            Euler((rng.uniform(-0.8, 0.8), rng.uniform(-2.0, 2.0), rng.uniform(-0.6, 0.6)), "XYZ"),
            0.78, cols["fx_5"], mats,
        )

    return tine_tips_world


# ---------------------------------------------------------------------------
# Lights, World, Cameras & Compositor
# ---------------------------------------------------------------------------

def build_world_and_lights(cols, fork_tip_pts):
    world = bpy.data.worlds.new("StudioWorld")
    bpy.context.scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes.get("Background")
    bg.inputs["Color"].default_value = hex_to_linear("#04060a")
    bg.inputs["Strength"].default_value = 1.0

    def add_area_light(name, loc, target, size_x, size_y, color_hex, power):
        ld = bpy.data.lights.new(name, type="AREA")
        ld.shape = "RECTANGLE"
        ld.size = size_x
        ld.size_y = size_y
        ld.color = hex_to_linear(color_hex)[:3]
        ld.energy = power
        obj = bpy.data.objects.new(name, ld)
        obj.location = loc
        point_camera_at(obj, target)
        link_to_col(obj, cols["lights"])
        return obj

    # Fixed 4-point dark-studio rig (locked across all 5 shots)
    add_area_light("Light_Rim_Left", (-0.95, 0.35, 0.62), (-0.04, 0.00, 0.16), 0.15, 0.90, "#8ec5ff", 32.0)
    add_area_light("Light_Rim_Right", (0.98, 0.25, 0.58), (0.05, 0.00, 0.16), 0.15, 0.85, "#e6f0ff", 34.0)
    add_area_light("Light_Top_Strip", (0.00, -0.05, 1.15), (0.00, 0.00, 0.16), 0.70, 0.12, "#dce8f5", 26.0)
    add_area_light("Light_Fill_FrontLow", (-0.25, -1.25, 0.18), (-0.02, 0.00, 0.14), 0.50, 0.35, "#4d6b99", 6.0)

    def add_point_light(name, loc, color_hex, power, radius, col):
        ld = bpy.data.lights.new(name, type="POINT")
        ld.color = hex_to_linear(color_hex)[:3]
        ld.energy = power
        ld.shadow_soft_size = radius
        obj = bpy.data.objects.new(name, ld)
        obj.location = loc
        link_to_col(obj, col)
        return obj

    # Dynamic accent lights toggled per shot
    dyn = {}
    dyn["food_warm"] = add_point_light("Light_Accent_FoodWarm", (-0.065, -0.095, 0.138), "#ff5a1a", 1.8, 0.040, cols["lights_dyn"])
    dyn["wg_blue"] = add_point_light("Light_Accent_WGBlue", (0.145, 0.025, 0.218), "#3ba8ff", 1.6, 0.035, cols["lights_dyn"])
    dyn["elec_bay"] = add_point_light("Light_Accent_ElecBay", (0.195, -0.105, 0.205), "#a8d4ff", 1.8, 0.085, cols["lights_dyn"])
    dyn["door_rim"] = add_point_light("Light_Accent_DoorRim", (-0.180, -0.580, 0.360), "#8ec5ff", 1.8, 0.120, cols["lights_dyn"])
    dyn["cav_blue"] = add_point_light("Light_Accent_CavityBlue", (-0.040, -0.020, 0.210), "#1c7dff", 1.8, 0.060, cols["lights_dyn"])
    arc_center = sum(fork_tip_pts, Vector((0, 0, 0))) / len(fork_tip_pts) + Vector((0.006, -0.008, 0.012))
    dyn["spark"] = add_point_light("Light_Accent_Spark", arc_center, "#9cd8ff", 2.6, 0.003, cols["lights_dyn"])
    return dyn


def build_cameras(cols):
    specs = {
        1: dict(loc=(-0.48, -2.02, 0.60), tgt=(-0.045, -0.005, 0.145), lens=62.0, fstop=8.0, dof=False),
        2: dict(loc=(0.78, -2.36, 0.70), tgt=(-0.110, -0.075, 0.160), lens=44.0, fstop=8.0, dof=False),
        3: dict(loc=(0.48, -1.96, 0.46), tgt=(-0.015, -0.005, 0.168), lens=52.0, fstop=6.3, dof=False),
        4: dict(loc=(-0.26, -0.75, 0.255), tgt=(-0.048, -0.015, 0.126), lens=56.0, fstop=4.0, dof=True, focus=(-0.032, -0.025, 0.132)),
        5: dict(loc=(0.20, -0.84, 0.295), tgt=(-0.044, -0.010, 0.138), lens=56.0, fstop=4.5, dof=True, focus=(0.006, -0.014, 0.168)),
    }
    cams = {}
    for idx, sp in specs.items():
        cd = bpy.data.cameras.new(f"Cam_Shot{idx}")
        cd.sensor_fit = "VERTICAL"
        cd.sensor_height = 36.0
        cd.lens = sp["lens"]
        cd.clip_start = 0.01
        cd.clip_end = 50.0
        if sp["dof"]:
            cd.dof.use_dof = True
            cd.dof.aperture_fstop = sp["fstop"]
            focus_empty = bpy.data.objects.new(f"Focus_Shot{idx}", None)
            focus_empty.location = sp["focus"]
            link_to_col(focus_empty, cols["cameras"])
            cd.dof.focus_object = focus_empty
        obj = bpy.data.objects.new(f"Cam_Shot{idx}", cd)
        obj.location = sp["loc"]
        point_camera_at(obj, sp["tgt"])
        link_to_col(obj, cols["cameras"])
        cams[idx] = obj
    return cams


def configure_render_and_compositor(mode, samples_override=0):
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.threads_mode = "AUTO"
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = 0.04 if mode == "preview" else 0.03
    sc.cycles.adaptive_min_samples = 8 if mode == "preview" else 16
    sc.cycles.use_denoising = True
    sc.cycles.denoiser = "OPENIMAGEDENOISE"
    sc.cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    sc.cycles.denoising_prefilter = "FAST"
    sc.cycles.use_light_tree = False

    # Simplified fast ray depth limits for 4-core CPU (zero transmission glass, 3 SW slices)
    sc.cycles.max_bounces = 4
    sc.cycles.diffuse_bounces = 1
    sc.cycles.glossy_bounces = 2
    sc.cycles.transmission_bounces = 2
    sc.cycles.transparent_max_bounces = 6
    sc.cycles.volume_bounces = 0
    sc.cycles.sample_clamp_direct = 10.0
    sc.cycles.sample_clamp_indirect = 5.0
    sc.cycles.caustics_reflective = False
    sc.cycles.caustics_refractive = False

    if mode == "preview":
        sc.render.resolution_x = 540
        sc.render.resolution_y = 960
    else:
        sc.render.resolution_x = 1080
        sc.render.resolution_y = 1920
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGB"
    sc.render.image_settings.color_depth = "8"
    sc.render.image_settings.compression = 15

    # Color management (AgX)
    sc.view_settings.view_transform = "AgX"
    try:
        sc.view_settings.look = "AgX - Medium High Contrast"
    except Exception:
        sc.view_settings.look = "None"
    sc.view_settings.exposure = -0.15

    # Compositor Glare (Fog Glow)
    sc.use_nodes = True
    nt = sc.node_tree
    nt.nodes.clear()
    rl = nt.nodes.new("CompositorNodeRLayers")
    glare = nt.nodes.new("CompositorNodeGlare")
    glare.glare_type = "FOG_GLOW"
    glare.quality = "HIGH"
    glare.threshold = 1.2
    glare.size = 7
    glare.mix = -0.65
    comp = nt.nodes.new("CompositorNodeComposite")
    nt.links.new(rl.outputs["Image"], glare.inputs["Image"])
    nt.links.new(glare.outputs["Image"], comp.inputs["Image"])


def set_col_visible(col, visible):
    col.hide_render = not visible
    col.hide_viewport = not visible


def apply_shot_state(shot_idx, cols, ctrl, door_pivot, dyn_lights, cams):
    sc = bpy.context.scene
    sc.camera = cams[shot_idx]

    # Reset all toggleable collections off first
    for k in ("fx_2", "fx_3", "fx_4", "fx_5", "food_full", "food_cut"):
        set_col_visible(cols[k], False)
    for lobj in dyn_lights.values():
        lobj.hide_render = True
        lobj.hide_viewport = True

    # Default structural visibility
    set_col_visible(cols["chassis"], True)
    set_col_visible(cols["chassis_top"], True)
    set_col_visible(cols["chassis_right"], True)
    set_col_visible(cols["chassis_front"], True)
    set_col_visible(cols["cavity"], True)
    set_col_visible(cols["electronics"], True)
    set_col_visible(cols["wg_front_cap"], True)
    set_col_visible(cols["door"], True)
    set_col_visible(cols["control"], True)
    set_col_visible(cols["turntable"], True)

    door_pivot.rotation_euler = (0.0, 0.0, 0.0)
    ctrl["Shell_Opacity"].outputs[0].default_value = 1.0
    ctrl["Door_Mesh_Opacity"].outputs[0].default_value = 1.0
    ctrl["Door_Glass_Opacity"].outputs[0].default_value = 1.0
    ctrl["Control_Opacity"].outputs[0].default_value = 0.25
    ctrl["Antenna_Glow"].outputs[0].default_value = 0.0
    ctrl["Heat_Mix"].outputs[0].default_value = 0.0
    ctrl["Heat_Shift"].outputs[0].default_value = 0.0

    if shot_idx == 1:
        # Hook: closed translucent shell, ghost door & mesh so hot-outside/cold-inside food is hero focus
        set_col_visible(cols["food_cut"], True)
        ctrl["Shell_Opacity"].outputs[0].default_value = 0.90
        ctrl["Door_Mesh_Opacity"].outputs[0].default_value = 0.14
        ctrl["Door_Glass_Opacity"].outputs[0].default_value = 0.18
        ctrl["Control_Opacity"].outputs[0].default_value = 0.22
        ctrl["Heat_Mix"].outputs[0].default_value = 1.02
        dyn_lights["food_warm"].hide_render = False
        dyn_lights["food_warm"].data.energy = 1.6
        dyn_lights["elec_bay"].hide_render = False
        dyn_lights["elec_bay"].data.energy = 1.0

    elif shot_idx == 2:
        # Cutaway Tour: door opened -105 deg exposing inner metal mesh; top/right shell, control panel & waveguide front cap hidden; NO orange-red!
        set_col_visible(cols["food_full"], True)
        set_col_visible(cols["chassis_top"], False)
        set_col_visible(cols["chassis_right"], False)
        set_col_visible(cols["control"], False)
        set_col_visible(cols["wg_front_cap"], False)
        set_col_visible(cols["fx_2"], True)
        door_pivot.rotation_euler = (0.0, 0.0, math.radians(-105.0))
        ctrl["Door_Mesh_Opacity"].outputs[0].default_value = 0.96
        ctrl["Door_Glass_Opacity"].outputs[0].default_value = 0.55
        ctrl["Antenna_Glow"].outputs[0].default_value = 1.5
        ctrl["Heat_Mix"].outputs[0].default_value = 0.0
        dyn_lights["wg_blue"].hide_render = False
        dyn_lights["wg_blue"].data.energy = 1.5
        dyn_lights["elec_bay"].hide_render = False
        dyn_lights["elec_bay"].data.energy = 1.9
        dyn_lights["door_rim"].hide_render = False
        dyn_lights["door_rim"].data.energy = 1.8
        dyn_lights["cav_blue"].hide_render = False
        dyn_lights["cav_blue"].data.energy = 1.8

    elif shot_idx == 3:
        # Wave Path & Standing Waves: closed ghost door proving barrier, waveguide front cap & control panel hidden, crisp SW lattice, NO orange-red!
        set_col_visible(cols["food_full"], True)
        set_col_visible(cols["chassis_top"], False)
        set_col_visible(cols["chassis_front"], False)
        set_col_visible(cols["chassis_right"], False)
        set_col_visible(cols["control"], False)
        set_col_visible(cols["wg_front_cap"], False)
        set_col_visible(cols["fx_3"], True)
        ctrl["Door_Mesh_Opacity"].outputs[0].default_value = 0.16
        ctrl["Door_Glass_Opacity"].outputs[0].default_value = 0.12
        ctrl["Antenna_Glow"].outputs[0].default_value = 2.6
        ctrl["Heat_Mix"].outputs[0].default_value = 0.0
        dyn_lights["wg_blue"].hide_render = False
        dyn_lights["wg_blue"].data.energy = 2.2
        dyn_lights["elec_bay"].hide_render = False
        dyn_lights["elec_bay"].data.energy = 1.5
        dyn_lights["cav_blue"].hide_render = False
        dyn_lights["cav_blue"].data.energy = 1.6

    elif shot_idx == 4:
        # Heating close-up inside cavity (door & front shell hidden behind camera)
        set_col_visible(cols["chassis"], False)
        set_col_visible(cols["chassis_top"], False)
        set_col_visible(cols["chassis_right"], False)
        set_col_visible(cols["chassis_front"], False)
        set_col_visible(cols["door"], False)
        set_col_visible(cols["control"], False)
        set_col_visible(cols["food_cut"], True)
        set_col_visible(cols["fx_4"], True)
        ctrl["Heat_Mix"].outputs[0].default_value = 1.12
        ctrl["Heat_Shift"].outputs[0].default_value = 0.0
        dyn_lights["food_warm"].hide_render = False
        dyn_lights["food_warm"].data.energy = 1.5
        dyn_lights["cav_blue"].hide_render = False
        dyn_lights["cav_blue"].data.energy = 0.9

    elif shot_idx == 5:
        # Metal fork sparking close-up inside cavity
        set_col_visible(cols["chassis"], False)
        set_col_visible(cols["chassis_top"], False)
        set_col_visible(cols["chassis_right"], False)
        set_col_visible(cols["chassis_front"], False)
        set_col_visible(cols["door"], False)
        set_col_visible(cols["control"], False)
        set_col_visible(cols["food_cut"], True)
        set_col_visible(cols["fx_5"], True)
        ctrl["Heat_Mix"].outputs[0].default_value = 0.98
        ctrl["Heat_Shift"].outputs[0].default_value = 0.004  # slightly warmer mid-layer, core remains cool blue
        dyn_lights["food_warm"].hide_render = False
        dyn_lights["food_warm"].data.energy = 1.1
        dyn_lights["cav_blue"].hide_render = False
        dyn_lights["cav_blue"].data.energy = 0.85
        dyn_lights["spark"].hide_render = False
        dyn_lights["spark"].data.energy = 2.6


def build_scene():
    clear_scene()
    cols = {
        "chassis": get_or_create_collection("Col_Chassis"),
        "chassis_top": get_or_create_collection("Col_Chassis_Top"),
        "chassis_right": get_or_create_collection("Col_Chassis_Right"),
        "chassis_front": get_or_create_collection("Col_Chassis_Front"),
        "cavity": get_or_create_collection("Col_Cavity"),
        "electronics": get_or_create_collection("Col_Electronics"),
        "wg_front_cap": get_or_create_collection("Col_WG_FrontCap"),
        "door": get_or_create_collection("Col_Door"),
        "control": get_or_create_collection("Col_Control"),
        "turntable": get_or_create_collection("Col_Turntable"),
        "food_full": get_or_create_collection("Col_Food_Full"),
        "food_cut": get_or_create_collection("Col_Food_Cut"),
        "fx_2": get_or_create_collection("Col_FX_Shot2"),
        "fx_3": get_or_create_collection("Col_FX_Shot3"),
        "fx_4": get_or_create_collection("Col_FX_Shot4"),
        "fx_5": get_or_create_collection("Col_FX_Shot5"),
        "lights": get_or_create_collection("Col_Lights"),
        "lights_dyn": get_or_create_collection("Col_Lights_Dyn"),
        "cameras": get_or_create_collection("Col_Cameras"),
    }

    mats, ctrl = build_materials()
    build_studio_and_chassis(cols, mats)
    build_cavity(cols, mats)
    build_waveguide_and_electronics(cols, mats)
    door_pivot = build_door_and_control(cols, mats)
    build_turntable(cols, mats)
    build_bowl_and_food(cols, mats)

    build_wave_fx_shot2(cols, mats)
    build_wave_fx_shot3(cols, mats)
    build_fx_shot4(cols, mats)
    fork_tips = build_fork_and_fx_shot5(cols, mats)

    dyn_lights = build_world_and_lights(cols, fork_tips)
    cams = build_cameras(cols)
    return cols, ctrl, door_pivot, dyn_lights, cams


def main():
    args = parse_args()
    os.makedirs(SCRIPT_DIR, exist_ok=True)
    os.makedirs(REFS_DIR, exist_ok=True)
    os.makedirs(PREVIEW_DIR, exist_ok=True)

    cols, ctrl, door_pivot, dyn_lights, cams = build_scene()
    configure_render_and_compositor(args.mode, args.samples_override)

    # Save master .blend initialized to Shot 1 state
    apply_shot_state(1, cols, ctrl, door_pivot, dyn_lights, cams)
    bpy.ops.wm.save_as_mainfile(filepath=BLEND_PATH)
    print(f"[BUILD] Saved {BLEND_PATH}")

    if args.mode == "build":
        return

    out_dir = PREVIEW_DIR if args.mode == "preview" else REFS_DIR
    sc = bpy.context.scene
    timings = {}
    for s in args.shot_list:
        if args.samples_override > 0:
            sc.cycles.samples = args.samples_override
        elif args.mode == "preview":
            sc.cycles.samples = 20
        else:
            sc.cycles.samples = 48

        apply_shot_state(s, cols, ctrl, door_pivot, dyn_lights, cams)
        out_path = os.path.join(out_dir, SHOT_FILENAMES[s])
        sc.render.filepath = out_path
        t0 = time.time()
        print(f"[RENDER] Shot {s} ({args.mode}, {sc.render.resolution_x}x{sc.render.resolution_y}, {sc.cycles.samples} spp) -> {out_path}")
        bpy.ops.render.render(write_still=True)
        dt = time.time() - t0
        timings[s] = dt
        print(f"[DONE] Shot {s} finished in {dt:.2f}s")

    print("[SUMMARY] " + ", ".join(f"shot{s}={timings[s]:.2f}s" for s in args.shot_list))


if __name__ == "__main__":
    main()
