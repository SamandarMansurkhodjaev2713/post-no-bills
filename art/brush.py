# Клеевая щётка расклейщика. blender -b -P art/brush.py -- out.png [samples] [size]
import math
import random
import sys

import bpy

ARGS = sys.argv[sys.argv.index('--') + 1:]
OUT, SAMPLES, SIZE = (ARGS + ['48', '640'][len(ARGS) - 1:])[:3]
bpy.ops.wm.read_factory_settings(use_empty=True)
S = bpy.context.scene
S.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'METAL'
prefs.get_devices()
for d in prefs.devices:
    d.use = d.type == 'METAL'
S.cycles.device = 'GPU'
S.cycles.samples = int(SAMPLES)
S.cycles.use_denoising = True
S.render.film_transparent = True
S.render.resolution_x = int(SIZE)
S.render.resolution_y = int(int(SIZE) * 0.86)
S.view_settings.view_transform = 'Standard'
random.seed(7)


def mat(name, base, rough, metal=0, grain=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    b = n['Principled BSDF']
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    b.inputs['Base Color'].default_value = (*base, 1)
    if grain:
        scale, stretch, dark = grain
        tc, mp = n.new('ShaderNodeTexCoord'), n.new('ShaderNodeMapping')
        t, r, bu = n.new('ShaderNodeTexNoise'), n.new('ShaderNodeValToRGB'), n.new('ShaderNodeBump')
        t.inputs['Scale'].default_value, t.inputs['Detail'].default_value = scale, 8
        mp.inputs['Scale'].default_value = stretch
        r.color_ramp.elements[0].color, r.color_ramp.elements[1].color = (*dark, 1), (*base, 1)
        r.color_ramp.elements[0].position, r.color_ramp.elements[1].position = 0.35, 0.65
        bu.inputs['Strength'].default_value = 0.25
        l.new(tc.outputs['Object'], mp.inputs[0])
        l.new(mp.outputs[0], t.inputs['Vector'])
        l.new(t.outputs[0], r.inputs[0])
        l.new(r.outputs[0], b.inputs['Base Color'])
        l.new(t.outputs[0], bu.inputs['Height'])
        l.new(bu.outputs[0], b.inputs['Normal'])
    return m


wood = mat('wood', (0.42, 0.21, 0.08), 0.42, 0, (9, (1, 9, 9), (0.2, 0.085, 0.03)))
dry = mat('bristle', (0.36, 0.27, 0.16), 0.62)
wet = mat('wet', (0.5, 0.47, 0.38), 0.16)
steel = mat('screw', (0.6, 0.58, 0.55), 0.35, 1)
glue = mat('glue', (0.74, 0.71, 0.6), 0.12)


def finish(o, m, bevel=0.0):
    if bevel:
        b = o.modifiers.new('bevel', 'BEVEL')
        b.width, b.segments = bevel, 4
    o.data.materials.append(m)
    bpy.ops.object.shade_smooth()


# Колодка 30 см и ручка к зрителю.
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 0.115))
block = bpy.context.object
block.scale = (0.30, 0.05, 0.05)
bpy.ops.object.transform_apply(scale=True)
finish(block, wood, 0.012)
bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.017, depth=0.17, location=(0, -0.06, 0.18), rotation=(math.radians(52), 0, 0))
finish(bpy.context.object, wood, 0.007)
for x in (-0.11, 0.11):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.007, location=(x, -0.026, 0.118))
    bpy.context.object.scale.y = 0.4
    finish(bpy.context.object, steel)

# Щетина: отдельные волоски, у кончиков слиплись от клея.
curves = {}
for name, depth in (('hair', 0.0011), ('tips', 0.0015)):
    c = bpy.data.curves.new(name, 'CURVE')
    c.dimensions, c.bevel_depth, c.bevel_resolution = '3D', depth, 1
    curves[name] = c
for _ in range(5200):
    x, y = random.uniform(-0.146, 0.146), random.uniform(-0.02, 0.02)
    clump = round(x * 46) / 46
    length = random.uniform(0.145, 0.172) - 0.02 * abs(x / 0.146) ** 3
    sx = (clump - x) * 0.55 + x * 0.10 + random.gauss(0, 0.0022)
    sy = random.gauss(0, 0.004) - y * 0.4
    for name, t0, t1 in (('hair', 0, 0.72), ('tips', 0.7, 1.0)):
        s = curves[name].splines.new('POLY')
        s.points.add(3)
        for k in range(4):
            t = t0 + (t1 - t0) * k / 3
            s.points[k].co = (x + sx * t * t, y + sy * t * t, 0.092 - length * t, 1)
            s.points[k].radius = 1.15 - t * 0.5
for name, m in (('hair', dry), ('tips', wet)):
    curves[name].materials.append(m)
    S.collection.objects.link(bpy.data.objects.new(name, curves[name]))
for _ in range(46):
    z = random.choice([random.uniform(0.095, 0.13), random.uniform(-0.08, -0.03)])
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, radius=random.uniform(0.0016, 0.0052), location=(random.uniform(-0.145, 0.145), -0.024, z))
    bpy.context.object.scale = (1, 0.5, random.uniform(1, 2.2))
    finish(bpy.context.object, glue)

world = bpy.data.worlds.new('sky')
S.world = world
world.use_nodes = True
sky = world.node_tree.nodes['Background']
sky.inputs[0].default_value, sky.inputs[1].default_value = (0.75, 0.85, 1, 1), 0.55
bpy.ops.object.light_add(type='AREA', location=(0.7, -0.8, 1.0), rotation=(math.radians(50), 0, math.radians(42)))
sun = bpy.context.object.data
sun.energy, sun.size, sun.color = 26, 0.35, (1, 0.92, 0.8)
bpy.ops.object.camera_add(location=(0, -1.6, 0.088), rotation=(math.radians(90), 0, 0))
cam = bpy.context.object
cam.data.type, cam.data.ortho_scale = 'ORTHO', 0.41
S.camera = cam
S.render.filepath = OUT
S.render.image_settings.file_format, S.render.image_settings.color_mode = 'PNG', 'RGBA'
bpy.ops.render.render(write_still=True)
# В файл сцены не должен попасть путь с этой машины.
S.render.filepath = '//brush.png'
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=OUT.replace('.png', '.blend'), relative_remap=True)
