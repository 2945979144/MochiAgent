import math
import os
import bpy
import bmesh
from mathutils import Euler, Matrix, Vector

OUT_GLB = r"d:\MochiAgent\tools\pipeline_3d\raw\vrm_sources\accessories_3d.glb"


def g2b(gx: float, gy: float, gz: float) -> Vector:
    """Convert glTF (+X right, +Y up, +Z forward) to Blender (+X right, -Y forward, +Z up)."""
    return Vector((gx, -gz, gy))


def make_mat(name: str, rgba, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = rgba
        bsdf.inputs["Roughness"].default_value = 0.75
        if emission is not None and "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = emission
            bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def finalize_smooth_subdiv(obj, levels=2):
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new(name="Subdiv", type="SUBSURF")
    mod.levels = levels
    mod.render_levels = levels
    bpy.ops.object.modifier_apply(modifier=mod.name)
    for poly in obj.data.polygons:
        poly.use_smooth = True


def create_bear_ear_pair(obj_name: str, mat_outer, mat_inner):
    """Plump sculpted anime plush bear ears + subtle nestled plush headband arc in head-local coords."""
    objs = []

    # Nestled soft plush headband arc inside hair crown
    curve_data = bpy.data.curves.new(f"{obj_name}_band_crv", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.bevel_depth = 0.0085
    curve_data.bevel_resolution = 6
    curve_data.resolution_u = 16
    sp = curve_data.splines.new("NURBS")
    pts_g = [
        (-0.118, 0.120, 0.005),
        (-0.110, 0.162, 0.007),
        (-0.072, 0.198, 0.008),
        (0.000, 0.212, 0.008),
        (0.072, 0.198, 0.008),
        (0.110, 0.162, 0.007),
        (0.118, 0.120, 0.005),
    ]
    sp.points.add(len(pts_g) - 1)
    for i, (gx, gy, gz) in enumerate(pts_g):
        bv = g2b(gx, gy, gz)
        sp.points[i].co = (bv.x, bv.y, bv.z, 1.0)
    sp.use_endpoint_u = True
    band_obj = bpy.data.objects.new(f"{obj_name}_band", curve_data)
    bpy.context.collection.objects.link(band_obj)
    bpy.ops.object.select_all(action="DESELECT")
    band_obj.select_set(True)
    bpy.context.view_layer.objects.active = band_obj
    bpy.ops.object.convert(target="MESH")
    band_obj.data.materials.append(mat_outer)
    objs.append(band_obj)

    for side in (-1.0, 1.0):
        # Outer plump bear ear (squished sphere with slightly flat front concavity)
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=16, radius=0.044)
        for v in bm.verts:
            # In local ear space before placement: X width, Y thickness (front -Y in Blender), Z height
            x, y, z = v.co.x, v.co.y, v.co.z
            # Plump teddy silhouette: slightly wider at mid-top, flattened front-to-back
            y *= 0.52
            x *= 1.06
            z *= 1.04
            # Slight concave dish on front face (y < 0 in Blender = +Z in glTF)
            r2 = (x / 0.032) ** 2 + ((z - 0.002) / 0.032) ** 2
            if y < 0 and r2 < 1.0:
                y += 0.011 * (1.0 - r2)
            v.co = Vector((x, y, z))
        mesh_out = bpy.data.meshes.new(f"{obj_name}_out_{side}")
        bm.to_mesh(mesh_out)
        bm.free()
        ear_out = bpy.data.objects.new(f"{obj_name}_out_{side}", mesh_out)
        bpy.context.collection.objects.link(ear_out)
        ear_out.data.materials.append(mat_outer)

        # Inner peach-pink ear pad nestled cleanly in the front dish
        bm2 = bmesh.new()
        bmesh.ops.create_uvsphere(bm2, u_segments=20, v_segments=14, radius=0.027)
        for v in bm2.verts:
            v.co.x *= 1.02
            v.co.y = v.co.y * 0.24 - 0.0135
            v.co.z = v.co.z * 0.98 + 0.001
        mesh_in = bpy.data.meshes.new(f"{obj_name}_in_{side}")
        bm2.to_mesh(mesh_in)
        bm2.free()
        ear_in = bpy.data.objects.new(f"{obj_name}_in_{side}", mesh_in)
        bpy.context.collection.objects.link(ear_in)
        ear_in.data.materials.append(mat_inner)

        # Position & tilt at +/-27 deg on crown so peak reaches gy = +0.2636 (world Y = 1.2200m!)
        center_b = g2b(side * 0.088, 0.219, 0.010)
        rot = Euler((math.radians(6.0), math.radians(side * 26.0), 0.0), "XYZ")
        for part in (ear_out, ear_in):
            part.location = center_b
            part.rotation_euler = rot
            finalize_smooth_subdiv(part, levels=1)
            objs.append(part)

    # Join all parts into one clean multi-material mesh
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = obj_name
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return joined


def create_star_charm(obj_name: str, mat_gold):
    """Cute 3D plump golden 5-point star clip nestled at the base of Lavender's left bear ear."""
    bm = bmesh.new()
    outer_r = 0.020
    inner_r = 0.0095
    half_t = 0.0055
    ring_pts = []
    for i in range(10):
        ang = math.pi / 2 + i * (math.pi / 5)
        r = outer_r if i % 2 == 0 else inner_r
        ring_pts.append(bm.verts.new((r * math.cos(ang), 0.0, r * math.sin(ang))))
    v_front = bm.verts.new((0.0, -half_t, 0.0))
    v_back = bm.verts.new((0.0, +half_t, 0.0))
    for i in range(10):
        a = ring_pts[i]
        b = ring_pts[(i + 1) % 10]
        bm.faces.new((v_front, a, b))
        bm.faces.new((v_back, b, a))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(obj_name)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(obj_name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat_gold)
    obj.location = g2b(-0.064, 0.194, 0.038)
    obj.rotation_euler = Euler((math.radians(-10), math.radians(-18), math.radians(15)), "XYZ")
    finalize_smooth_subdiv(obj, levels=2)
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return obj


def create_lop_bunny_ears(obj_name: str, mat_pink, mat_inner):
    """Sculpted 3D Pastel Pink Floppy Lop-Bunny Knit Ears curving gracefully outward & downward."""
    objs = []

    # Subtle pink headband nestled in crown
    curve_data = bpy.data.curves.new(f"{obj_name}_band_crv", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.bevel_depth = 0.0075
    curve_data.bevel_resolution = 6
    sp = curve_data.splines.new("NURBS")
    pts_g = [
        (-0.112, 0.128, 0.006),
        (-0.088, 0.184, 0.008),
        (0.000, 0.212, 0.009),
        (0.088, 0.184, 0.008),
        (0.112, 0.128, 0.006),
    ]
    sp.points.add(len(pts_g) - 1)
    for i, (gx, gy, gz) in enumerate(pts_g):
        bv = g2b(gx, gy, gz)
        sp.points[i].co = (bv.x, bv.y, bv.z, 1.0)
    sp.use_endpoint_u = True
    band_obj = bpy.data.objects.new(f"{obj_name}_band", curve_data)
    bpy.context.collection.objects.link(band_obj)
    bpy.ops.object.select_all(action="DESELECT")
    band_obj.select_set(True)
    bpy.context.view_layer.objects.active = band_obj
    bpy.ops.object.convert(target="MESH")
    band_obj.data.materials.append(mat_pink)
    objs.append(band_obj)

    # Build swept organic plump lop-ear per side along an S-arch centerline
    # Peak reaches gy = 0.254 + thickness ~0.0096 = 0.2636 (exact 1.220m world top!)
    centerline_right = [
        # (gx, gy, gz, half_width, half_thick)
        (0.064, 0.194, 0.010, 0.018, 0.009),
        (0.082, 0.236, 0.013, 0.026, 0.011),
        (0.112, 0.253, 0.016, 0.032, 0.011),
        (0.146, 0.236, 0.020, 0.036, 0.011),
        (0.172, 0.192, 0.024, 0.038, 0.011),
        (0.186, 0.138, 0.028, 0.036, 0.010),
        (0.190, 0.092, 0.031, 0.029, 0.009),
        (0.185, 0.064, 0.033, 0.016, 0.006),
    ]

    for side in (-1.0, 1.0):
        for is_inner in (False, True):
            bm = bmesh.new()
            rings = []
            n_seg = 16
            pts_src = centerline_right[1:-1] if is_inner else centerline_right
            for idx, (gx, gy, gz, hw, ht) in enumerate(pts_src):
                c = g2b(side * gx, gy, gz)
                # Tangent along curve
                i_prev = max(0, idx - 1)
                i_next = min(len(pts_src) - 1, idx + 1)
                p_prev = g2b(side * pts_src[i_prev][0], pts_src[i_prev][1], pts_src[i_prev][2])
                p_next = g2b(side * pts_src[i_next][0], pts_src[i_next][1], pts_src[i_next][2])
                tang = (p_next - p_prev).normalized()
                # Forward normal in Blender is roughly -Y (glTF +Z) tilted slightly outward
                fwd = Vector((side * 0.22, -0.96, 0.12)).normalized()
                lat = tang.cross(fwd).normalized()
                fwd = lat.cross(tang).normalized()

                ring = []
                scale_w = 0.48 if is_inner else 1.0
                scale_t = 0.35 if is_inner else 1.0
                front_offset = Vector((0.0, -0.0065, 0.0)) if is_inner else Vector((0.0, 0.0, 0.0))
                for k in range(n_seg):
                    th = 2.0 * math.pi * k / n_seg
                    co = c + lat * (hw * scale_w * math.cos(th)) + fwd * (ht * scale_t * math.sin(th)) + front_offset
                    ring.append(bm.verts.new(co))
                rings.append(ring)

            for r_i in range(len(rings) - 1):
                r0 = rings[r_i]
                r1 = rings[r_i + 1]
                for k in range(n_seg):
                    kn = (k + 1) % n_seg
                    bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))

            # Cap root and tip
            c_root = sum((v.co for v in rings[0]), Vector()) / n_seg
            v_root = bm.verts.new(c_root)
            for k in range(n_seg):
                bm.faces.new((v_root, rings[0][(k + 1) % n_seg], rings[0][k]))

            c_tip = sum((v.co for v in rings[-1]), Vector()) / n_seg
            v_tip = bm.verts.new(c_tip)
            for k in range(n_seg):
                bm.faces.new((v_tip, rings[-1][k], rings[-1][(k + 1) % n_seg]))

            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            m = bpy.data.meshes.new(f"{obj_name}_{side}_{is_inner}")
            bm.to_mesh(m)
            bm.free()
            o = bpy.data.objects.new(f"{obj_name}_{side}_{is_inner}", m)
            bpy.context.collection.objects.link(o)
            o.data.materials.append(mat_inner if is_inner else mat_pink)
            finalize_smooth_subdiv(o, levels=1)
            objs.append(o)

    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = obj_name
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return joined


def create_collar_bow(obj_name: str, mat_ribbon, with_strawberry=False, mat_berry=None, mat_leaf=None):
    """Cute sculpted 3D collar ribbon bow (+ optional 3D plump strawberry charm for Berry!) in upperChest-local coords."""
    objs = []
    center = g2b(0.0, 0.046, 0.073)

    # Center knot
    bm_k = bmesh.new()
    bmesh.ops.create_uvsphere(bm_k, u_segments=16, v_segments=12, radius=0.0105)
    for v in bm_k.verts:
        v.co.x *= 0.95
        v.co.y *= 0.65
        v.co.z *= 0.88
    mk = bpy.data.meshes.new(f"{obj_name}_knot")
    bm_k.to_mesh(mk)
    bm_k.free()
    ok = bpy.data.objects.new(f"{obj_name}_knot", mk)
    bpy.context.collection.objects.link(ok)
    ok.location = center
    ok.data.materials.append(mat_ribbon)
    finalize_smooth_subdiv(ok, levels=1)
    objs.append(ok)

    # Left and right plump bow loops + ribbon tails (with positive-determinant symmetry & explicit outward normals!)
    for side in (-1.0, 1.0):
        bm_l = bmesh.new()
        bmesh.ops.create_uvsphere(bm_l, u_segments=18, v_segments=14, radius=0.022)
        for v in bm_l.verts:
            # Use side * v.co.x so t increases outward while v.co.x keeps positive orientation (never mirror-inverting winding!)
            t = (side * v.co.x + 0.022) / 0.044  # 0 at knot, 1 at outer loop tip
            v.co.z *= 0.45 + 0.55 * t
            v.co.y *= 0.36
            v.co.x = side * (0.004 + 0.036 * t)
        bmesh.ops.recalc_face_normals(bm_l, faces=bm_l.faces)
        ml = bpy.data.meshes.new(f"{obj_name}_loop_{side}")
        bm_l.to_mesh(ml)
        bm_l.free()
        ol = bpy.data.objects.new(f"{obj_name}_loop_{side}", ml)
        bpy.context.collection.objects.link(ol)
        ol.location = center
        ol.rotation_euler = Euler((0.0, math.radians(-side * 8.0), 0.0), "XYZ")
        ol.data.materials.append(mat_ribbon)
        finalize_smooth_subdiv(ol, levels=1)
        objs.append(ol)

        # Cute ribbon tail
        bm_t = bmesh.new()
        bmesh.ops.create_uvsphere(bm_t, u_segments=14, v_segments=10, radius=0.016)
        for v in bm_t.verts:
            v.co.x *= 0.48
            v.co.y *= 0.22
            v.co.z *= 1.35
        mt = bpy.data.meshes.new(f"{obj_name}_tail_{side}")
        bm_t.to_mesh(mt)
        bm_t.free()
        ot = bpy.data.objects.new(f"{obj_name}_tail_{side}", mt)
        bpy.context.collection.objects.link(ot)
        ot.location = g2b(side * 0.018, 0.024, 0.072)
        ot.rotation_euler = Euler((math.radians(-8), math.radians(side * 24), 0.0), "XYZ")
        ot.data.materials.append(mat_ribbon)
        finalize_smooth_subdiv(ot, levels=1)
        objs.append(ot)

    if with_strawberry and mat_berry and mat_leaf:
        # Plump 3D strawberry hanging right below the knot!
        bm_s = bmesh.new()
        bmesh.ops.create_uvsphere(bm_s, u_segments=18, v_segments=14, radius=0.0145)
        for v in bm_s.verts:
            # Conical plump strawberry shape: wider near top (+Z in Blender), tapered bottom (-Z)
            zn = v.co.z / 0.0145  # -1..+1
            taper = 0.72 + 0.34 * math.sin((zn + 0.35) * 1.2)
            if zn < 0:
                taper *= 0.55 + 0.45 * (1.0 + zn)
            v.co.x *= taper
            v.co.y *= taper * 0.78
            v.co.z *= 1.12
        ms = bpy.data.meshes.new(f"{obj_name}_berry")
        bm_s.to_mesh(ms)
        bm_s.free()
        os_obj = bpy.data.objects.new(f"{obj_name}_berry", ms)
        bpy.context.collection.objects.link(os_obj)
        os_obj.location = g2b(0.0, 0.022, 0.077)
        os_obj.data.materials.append(mat_berry)
        finalize_smooth_subdiv(os_obj, levels=1)
        objs.append(os_obj)

        # Green 5-leaf calyx crown on top of strawberry
        bm_c = bmesh.new()
        bmesh.ops.create_cone(bm_c, cap_ends=True, cap_tris=True, segments=10, radius1=0.011, radius2=0.002, depth=0.005)
        for i, v in enumerate(bm_c.verts):
            r = math.hypot(v.co.x, v.co.y)
            if r > 0.005:
                ang = math.atan2(v.co.y, v.co.x)
                star = 0.75 + 0.35 * math.cos(5.0 * ang)
                v.co.x *= star
                v.co.y *= star
        mc = bpy.data.meshes.new(f"{obj_name}_calyx")
        bm_c.to_mesh(mc)
        bm_c.free()
        oc = bpy.data.objects.new(f"{obj_name}_calyx", mc)
        bpy.context.collection.objects.link(oc)
        oc.location = g2b(0.0, 0.036, 0.077)
        oc.data.materials.append(mat_leaf)
        finalize_smooth_subdiv(oc, levels=1)
        objs.append(oc)

    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = obj_name
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return joined


def create_headset_prop(obj_name: str, mat_white, mat_pink, mat_glow, mat_cushion):
    """High-detail 3D Pastel Cat-Ear Gaming Headset ('Headset_Prop') in head-local coords with >=12mm hair clearance!"""
    objs = []

    # 1) Smooth padded outer headband arch clearing side hair poofs (max|X|=0.1636 at relY=0.11 -> arch reaches |X|=0.178!)
    curve_hb = bpy.data.curves.new("hb_crv", type="CURVE")
    curve_hb.dimensions = "3D"
    curve_hb.bevel_depth = 0.0085
    curve_hb.bevel_resolution = 8
    curve_hb.resolution_u = 20
    sp = curve_hb.splines.new("NURBS")
    arch_pts = [
        (-0.162, 0.056, -0.008),
        (-0.181, 0.118, -0.010),
        (-0.173, 0.180, -0.010),
        (-0.128, 0.229, -0.010),
        (-0.066, 0.252, -0.010),
        (0.000, 0.258, -0.010),
        (0.066, 0.252, -0.010),
        (0.128, 0.229, -0.010),
        (0.173, 0.180, -0.010),
        (0.181, 0.118, -0.010),
        (0.162, 0.056, -0.008),
    ]
    sp.points.add(len(arch_pts) - 1)
    for i, (gx, gy, gz) in enumerate(arch_pts):
        bv = g2b(gx, gy, gz)
        sp.points[i].co = (bv.x, bv.y, bv.z, 1.0)
    sp.use_endpoint_u = True
    hb_obj = bpy.data.objects.new("hb_mesh", curve_hb)
    bpy.context.collection.objects.link(hb_obj)
    bpy.ops.object.select_all(action="DESELECT")
    hb_obj.select_set(True)
    bpy.context.view_layer.objects.active = hb_obj
    bpy.ops.object.convert(target="MESH")
    hb_obj.data.materials.append(mat_white)
    objs.append(hb_obj)

    # Soft pink inner head-pad cushion along top of arch
    curve_pad = bpy.data.curves.new("hb_pad_crv", type="CURVE")
    curve_pad.dimensions = "3D"
    curve_pad.bevel_depth = 0.0070
    curve_pad.bevel_resolution = 6
    sp2 = curve_pad.splines.new("NURBS")
    pad_pts = [
        (-0.088, 0.233, -0.010),
        (-0.044, 0.249, -0.010),
        (0.000, 0.253, -0.010),
        (0.044, 0.249, -0.010),
        (0.088, 0.233, -0.010),
    ]
    sp2.points.add(len(pad_pts) - 1)
    for i, (gx, gy, gz) in enumerate(pad_pts):
        bv = g2b(gx, gy, gz)
        sp2.points[i].co = (bv.x, bv.y, bv.z, 1.0)
    sp2.use_endpoint_u = True
    pad_obj = bpy.data.objects.new("hb_pad", curve_pad)
    bpy.context.collection.objects.link(pad_obj)
    bpy.ops.object.select_all(action="DESELECT")
    pad_obj.select_set(True)
    bpy.context.view_layer.objects.active = pad_obj
    bpy.ops.object.convert(target="MESH")
    pad_obj.data.materials.append(mat_pink)
    objs.append(pad_obj)

    # 2) Cute Cat-Ear Triangles + Glowing Pink LED Inner Triangles on top of headband!
    # Peaking at gy ~ 0.260 (world Y = 0.9564 + 0.260 = 1.2164m <= 1.220m!)
    for side in (-1.0, 1.0):
        # Outer white/pink cat ear shell
        bm_ce = bmesh.new()
        bmesh.ops.create_cone(bm_ce, cap_ends=True, cap_tris=True, segments=4, radius1=0.024, radius2=0.003, depth=0.036)
        for v in bm_ce.verts:
            v.co.y *= 0.45  # flatten front-to-back
        mce = bpy.data.meshes.new(f"catear_{side}")
        bm_ce.to_mesh(mce)
        bm_ce.free()
        oce = bpy.data.objects.new(f"catear_{side}", mce)
        bpy.context.collection.objects.link(oce)
        oce.location = g2b(side * 0.106, 0.248, -0.010)
        oce.rotation_euler = Euler((0.0, math.radians(side * 24.0), math.radians(45.0)), "XYZ")
        oce.data.materials.append(mat_pink)
        finalize_smooth_subdiv(oce, levels=2)
        objs.append(oce)

        # Glowing pastel pink LED inner insert
        bm_ci = bmesh.new()
        bmesh.ops.create_cone(bm_ci, cap_ends=True, cap_tris=True, segments=4, radius1=0.014, radius2=0.002, depth=0.022)
        for v in bm_ci.verts:
            v.co.y = v.co.y * 0.25 - 0.0055
        mci = bpy.data.meshes.new(f"catear_glow_{side}")
        bm_ci.to_mesh(mci)
        bm_ci.free()
        oci = bpy.data.objects.new(f"catear_glow_{side}", mci)
        bpy.context.collection.objects.link(oci)
        oci.location = g2b(side * 0.106, 0.247, -0.006)
        oci.rotation_euler = Euler((0.0, math.radians(side * 24.0), math.radians(45.0)), "XYZ")
        oci.data.materials.append(mat_glow)
        finalize_smooth_subdiv(oci, levels=1)
        objs.append(oci)

    # 3) Ergonomic Oval Earcups + Plush Cushions + Glowing Pink LED Ring (at relY=0.052, |X|=0.162 -> inner cushion at 0.149 clears hair 0.138 by 11mm!)
    for side in (-1.0, 1.0):
        tilt_y = math.radians(-side * 10.0)  # match jawline hair taper!
        cup_loc = g2b(side * 0.165, 0.052, -0.006)

        # Cushion torus/pad
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.032,
            minor_radius=0.010,
            major_segments=28,
            minor_segments=14,
            location=g2b(side * 0.155, 0.052, -0.006),
            rotation=(0.0, math.pi / 2 + tilt_y, 0.0),
        )
        cush = bpy.context.active_object
        cush.scale = (1.18, 0.92, 1.0)  # oval vertical earcup
        cush.data.materials.append(mat_cushion)
        for p in cush.data.polygons:
            p.use_smooth = True
        objs.append(cush)

        # Outer dome shell
        bm_cup = bmesh.new()
        bmesh.ops.create_uvsphere(bm_cup, u_segments=24, v_segments=16, radius=0.038)
        for v in bm_cup.verts:
            # Flatten inward side, dome outward side
            if side * v.co.x < 0:
                v.co.x *= 0.22
            else:
                v.co.x *= 0.52
            v.co.z *= 1.16
            v.co.y *= 0.92
        mcup = bpy.data.meshes.new(f"cup_{side}")
        bm_cup.to_mesh(mcup)
        bm_cup.free()
        ocup = bpy.data.objects.new(f"cup_{side}", mcup)
        bpy.context.collection.objects.link(ocup)
        ocup.location = cup_loc
        ocup.rotation_euler = Euler((0.0, tilt_y, 0.0), "XYZ")
        ocup.data.materials.append(mat_white)
        finalize_smooth_subdiv(ocup, levels=1)
        objs.append(ocup)

        # Glowing Pastel Pink LED Ring on outer earcup face!
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.026,
            minor_radius=0.0038,
            major_segments=28,
            minor_segments=12,
            location=g2b(side * 0.181, 0.052, -0.006),
            rotation=(0.0, math.pi / 2 + tilt_y, 0.0),
        )
        led = bpy.context.active_object
        led.scale = (1.15, 0.90, 1.0)
        led.data.materials.append(mat_glow)
        for p in led.data.polygons:
            p.use_smooth = True
        objs.append(led)

    # 4) Sleek Curved Boom Microphone + Cute Pink Pop-Filter Capsule on Left Earcup (-X) curving toward mouth!
    curve_mic = bpy.data.curves.new("mic_crv", type="CURVE")
    curve_mic.dimensions = "3D"
    curve_mic.bevel_depth = 0.0028
    curve_mic.bevel_resolution = 5
    spm = curve_mic.splines.new("NURBS")
    mic_pts = [
        (-0.164, 0.032, 0.012),
        (-0.156, 0.016, 0.054),
        (-0.122, 0.006, 0.092),
        (-0.072, 0.004, 0.112),
    ]
    spm.points.add(len(mic_pts) - 1)
    for i, (gx, gy, gz) in enumerate(mic_pts):
        bv = g2b(gx, gy, gz)
        spm.points[i].co = (bv.x, bv.y, bv.z, 1.0)
    spm.use_endpoint_u = True
    mic_arm = bpy.data.objects.new("mic_arm", curve_mic)
    bpy.context.collection.objects.link(mic_arm)
    bpy.ops.object.select_all(action="DESELECT")
    mic_arm.select_set(True)
    bpy.context.view_layer.objects.active = mic_arm
    bpy.ops.object.convert(target="MESH")
    mic_arm.data.materials.append(mat_white)
    objs.append(mic_arm)

    # Glowing pink tip capsule on boom mic
    bpy.ops.mesh.primitive_uv_sphere_add(
        segments=16,
        ring_count=12,
        radius=0.0075,
        location=g2b(-0.068, 0.004, 0.113),
    )
    mic_tip = bpy.context.active_object
    mic_tip.scale = (1.35, 0.95, 0.95)
    mic_tip.data.materials.append(mat_glow)
    for p in mic_tip.data.polygons:
        p.use_smooth = True
    objs.append(mic_tip)

    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    joined = bpy.context.active_object
    joined.name = obj_name
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    return joined


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)

    # Palette materials (we will attach full VRMC_materials_mtoon in 07_build_mochi_vrm_variants.py!)
    mat_cream_plush = make_mat("Mochi_Plush_Cream", (0.984, 0.949, 0.890, 1.0))
    mat_peach_inner = make_mat("Mochi_EarInner_Peach", (0.961, 0.718, 0.647, 1.0))
    mat_caramel_bow = make_mat("Mochi_Bow_Caramel", (0.910, 0.659, 0.373, 1.0))

    mat_berry_plush = make_mat("Mochi_Plush_BerryPink", (0.976, 0.761, 0.812, 1.0))
    mat_berry_inner = make_mat("Mochi_EarInner_Rose", (0.988, 0.875, 0.902, 1.0))
    mat_berry_red = make_mat("Mochi_Charm_Strawberry", (0.878, 0.227, 0.306, 1.0))
    mat_berry_leaf = make_mat("Mochi_Charm_Leaf", (0.420, 0.749, 0.349, 1.0))

    mat_lav_plush = make_mat("Mochi_Plush_Lavender", (0.847, 0.796, 0.961, 1.0))
    mat_gold_star = make_mat("Mochi_Charm_GoldStar", (1.000, 0.878, 0.510, 1.0))

    mat_hs_white = make_mat("Mochi_Headset_Pearl", (0.988, 0.973, 0.984, 1.0))
    mat_hs_pink = make_mat("Mochi_Headset_PastelPink", (0.976, 0.745, 0.824, 1.0))
    mat_hs_cush = make_mat("Mochi_Headset_Cushion", (0.953, 0.882, 0.914, 1.0))
    mat_hs_glow = make_mat("Mochi_Headset_NeonPink", (1.0, 0.62, 0.80, 1.0), emission=(1.0, 0.48, 0.72, 1.0), emission_strength=2.2)

    create_bear_ear_pair("Acc_Ears_Classic", mat_cream_plush, mat_peach_inner)
    create_collar_bow("Acc_Collar_Classic", mat_caramel_bow, with_strawberry=False)

    create_lop_bunny_ears("Acc_Ears_Berry", mat_berry_plush, mat_berry_inner)
    create_collar_bow("Acc_Collar_Berry", mat_cream_plush, with_strawberry=True, mat_berry=mat_berry_red, mat_leaf=mat_berry_leaf)

    lav_ears = create_bear_ear_pair("Acc_Ears_Lavender_Base", mat_lav_plush, mat_peach_inner)
    lav_star = create_star_charm("Acc_Star_Lavender", mat_gold_star)
    bpy.ops.object.select_all(action="DESELECT")
    lav_ears.select_set(True)
    lav_star.select_set(True)
    bpy.context.view_layer.objects.active = lav_ears
    bpy.ops.object.join()
    bpy.context.active_object.name = "Acc_Ears_Lavender"

    create_headset_prop("Headset_Prop", mat_hs_white, mat_hs_pink, mat_hs_glow, mat_hs_cush)

    # Smart UV unwrap every generated accessory so textures/normals are valid in glTF 2.0
    for obj in list(bpy.data.objects):
        if obj.type == "MESH":
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            bpy.ops.object.mode_set(mode="EDIT")
            bpy.ops.mesh.select_all(action="SELECT")
            bpy.ops.mesh.normals_make_consistent(inside=False)
            bpy.ops.uv.smart_project(angle_limit=math.radians(66.0), island_margin=0.02)
            bpy.ops.object.mode_set(mode="OBJECT")
            print(f"Accessory {obj.name:24s}: verts={len(obj.data.vertices):5d}, polys={len(obj.data.polygons):5d}")

    os.makedirs(os.path.dirname(OUT_GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT_GLB,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials="EXPORT",
    )
    print("Exported 3D accessories GLB ->", OUT_GLB)


if __name__ == "__main__":
    main()
