"""Real CAD exports for the cylinder picking tests (docs/specs/0046-cylinder-picking.md).

Run from the repository root with FreeCAD's own command line (made with 1.1.3):

    freecadcmd test/cylinder-fixtures/make.py

Writes every STL and truth.json next to this file. `truth.json` lists the CAD
faces of each part in file order: the first `count` triangles of the STL belong
to the first face, and so on.
"""
import json
import math
import os

import MeshPart
import Part
from FreeCAD import Vector as V

HERE = os.path.join(os.getcwd(), 'test', 'cylinder-fixtures')
cyl = Part.makeCylinder
box = Part.makeBox
truth = {}


def save(name, shape, deviation=0.05, angle=0.35):
    mesh = MeshPart.meshFromShape(Shape=shape, LinearDeflection=deviation, AngularDeflection=angle, Relative=False, Segments=True)
    faces, at = [], 0
    for i, face in enumerate(shape.Faces):
        segment = list(mesh.getSegment(i))
        assert segment == list(range(at, at + len(segment))), name
        at += len(segment)
        surface = face.Surface
        entry = {'type': type(surface).__name__, 'count': len(segment)}
        if isinstance(surface, Part.Cylinder):
            entry.update(point=list(surface.Center), axis=list(surface.Axis), radius=surface.Radius)
        faces.append(entry)
    assert at == mesh.CountFacets and mesh.isSolid(), name
    mesh.write(os.path.join(HERE, name + '.stl'))
    truth[name] = faces


def tilt(shape):
    """Off every axis and away from the origin."""
    out = shape.copy()
    out.rotate(V(0, 0, 0), V(1, 2, 0.5), 37)
    out.translate(V(80, -35, 12))
    return out


def rim(shape, radius, z):
    return [e for e in shape.Edges if hasattr(e.Curve, 'Radius') and abs(e.Curve.Radius - radius) < 1e-6
            and abs(e.BoundBox.ZMax - z) < 1e-6 and abs(e.BoundBox.ZMin - z) < 1e-6]


def on(cx, cy, r, degrees):
    return V(cx + r * math.cos(math.radians(degrees)), cy + r * math.sin(math.radians(degrees)), 0)


def prism(edges, height=20):
    return Part.Face(Part.Wire(edges)).extrude(V(0, 0, height))


def oval(big, small, half):
    """Four arcs, each tangent to the next."""
    cx, cy = on(0, 0, big - small, half)[:2]
    arcs = [(0, 0, big, -half, half), (cx, cy, small, half, 180 - half),
            (2 * cx, 0, big, 180 - half, 180 + half), (cx, -cy, small, 180 + half, 360 - half)]
    return prism([Part.Arc(on(x, y, r, a), on(x, y, r, (a + b) / 2), on(x, y, r, b)).toShape() for x, y, r, a, b in arcs])


# Parts with walls to find.
save('cylinder', cyl(20, 50))
cup = cyl(20, 50).cut(cyl(17, 47, V(0, 0, 3))).cut(cyl(4, 30, V(0, 0, 25), V(1, 0, 0)))
cup = cup.makeFillet(1.2, rim(cup, 20, 50))
save('cup', cup)
save('cup-tilted', tilt(cup))
save('cup-coarse', tilt(cup), 0.1, 0.5)
slab = box(60, 40, 16)
save('rounded-slab', slab.makeFillet(7.9, [e for e in slab.Edges if e.BoundBox.XMin > 59.9 and e.BoundBox.YLength > 39]))
save('rounded-corners', tilt(slab.makeFillet(5, [e for e in slab.Edges if e.BoundBox.ZLength > 15])))
plate = box(80, 80, 6, V(-40, -40, -6))
boss = plate.fuse(cyl(15, 30)).cut(cyl(5, 60, V(-30, 0, 16), V(1, 0, 0))).removeSplitter()
boss = boss.makeFillet(3, rim(boss, 15, 0))
save('boss', tilt(boss.makeFillet(2, rim(boss, 15, 30))))
post = plate.fuse(cyl(15, 40)).cut(cyl(5, 30, V(0, 0, 20), V(1, 0, 0))).removeSplitter()
mouth = [e for e in post.Edges if 10 < e.BoundBox.XMin and e.BoundBox.XMax < 15.1 and e.BoundBox.YLength < 10.1
         and 14 < e.BoundBox.ZMin and e.BoundBox.ZMax < 26]
save('hole-fillet', tilt(post.makeFillet(1, mouth)))
shaft = cyl(10, 40).fuse(cyl(6, 70)).cut(box(20, 20, 12, V(4.5, -10, 55))).cut(box(4, 3, 20, V(8, -1.5, 10)))
save('d-shaft', tilt(shaft.removeSplitter()))
save('oblique', tilt(cyl(12, 60).cut(box(60, 60, 60, V(-30, -30, 0), V(0.6, 0, 1)).translate(V(0, 0, 30)))))
save('steep-cut', tilt(cyl(12, 60).cut(box(60, 60, 90).translate(V(11.9, -30, -5)).rotate(V(12, 0, 0), V(0, 1, 0), -6))))
save('oval', tilt(oval(20, 8, 60)))


def capsule(height):
    return cyl(10, height).fuse(Part.makeSphere(10)).fuse(Part.makeSphere(10, V(0, 0, height))).removeSplitter()


save('capsule', tilt(capsule(40)))

# Ordinary printed parts, exported the way FreeCAD does unless told otherwise.
mug = cyl(40, 95).cut(cyl(36, 95, V(0, 0, 4)))
mug = mug.fuse(Part.makeTorus(26.6, 5, V(40, 0, 47.5), V(0, 1, 0)).cut(cyl(39.5, 190, V(0, 0, -47.5)))).removeSplitter()
save('mug', tilt(mug.makeFillet(1.5, rim(mug, 40, 95) + rim(mug, 40, 0))), 0.1, 0.5)
holder = cyl(35, 90).cut(cyl(32.5, 90, V(0, 0, 2.5)))
for k in range(6):
    window = box(70, 15, 50, V(0, -7.5, 20))
    window = window.makeFillet(3, [e for e in window.Edges if e.BoundBox.XLength > 35])
    holder = holder.cut(window.rotate(V(0, 0, 0), V(0, 0, 1), 60 * k + 11))
save('pen-holder', tilt(holder), 0.1, 0.5)
save('keyed-shaft', tilt(cyl(10, 60).cut(box(4.5, 6, 25, V(6.5, -3, 20)))), 0.1, 0.5)


def tapered(radius, height, distance, degrees):
    """A flat along the shaft, `distance` from the axis half way up and leaning out."""
    flat = box(4 * radius, 8 * radius, 4 * height, V(0, -4 * radius, -2 * height))
    flat.rotate(V(0, 0, 0), V(0, 1, 0), degrees)
    flat.translate(V(distance, 0, height / 2))
    return cyl(radius, height).cut(flat)


# The flat covers one facet of the wall at one end and several at the other.
save('taper-r5', tilt(tapered(5, 10, 4.875, 0.25)), 0.1, 0.5)
save('taper-r5-steeper', tilt(tapered(5, 10, 4.9, 0.5)), 0.1, 0.5)
save('taper-r10', tilt(tapered(10, 30, 9.8, 0.25)), 0.3, 0.5)
save('taper-r20', tilt(tapered(20, 30, 19.5, 0.25)), 0.3, 0.5)

# Low, nearly the same radius as the next one, or with a flat hardly wider than a facet.
save('capsule-low', tilt(capsule(3)))
save('oval-close', tilt(oval(22, 20, 50)))
save('narrow-flat', tilt(cyl(20, 30).cut(box(5, 40, 40, V(20 * math.cos(math.radians(4.5)), -20, -1)))))



def bar(radius, count, distance, height):
    """Turned from a bar with flat sides, or round with flats milled on it."""
    shape = cyl(radius, height)
    for k in range(count):
        shape = shape.cut(box(radius, 4 * radius, height, V(distance, -2 * radius, 0)).rotate(V(0, 0, 0), V(0, 0, 1), 360 * k / count + 7))
    return shape


# The flats cover more of these than the wall does, or leave it only slightly.
save('hex-bar', tilt(bar(5.5, 6, 5, 20)))
save('six-flats', tilt(bar(20, 6, 18.5, 30)))
save('twelve-flats', tilt(bar(20, 12, 19.5, 30)))
# The next arc bends more sharply, but its first facet is still close to the wall.
save('oval-small', tilt(oval(3, 0.9, 60)), 0.1, 0.5)
save('oval-coarse', tilt(oval(20, 8, 60)), 0.3, 0.5)

# Nothing here is a cylinder, though much of it nearly is.
save('cone', Part.makeCone(20, 28, 60))
save('draft', tilt(Part.makeCone(20, 20.05, 30)))
save('sphere', Part.makeSphere(15))
save('sphere-belt', tilt(Part.makeSphere(15).common(box(40, 40, 2.4, V(-20, -20, -1.2)))))
save('ellipse', tilt(prism([Part.Ellipse(V(0, 0, 0), 25, 20).toShape()])))
save('ellipse-near-round', tilt(prism([Part.Ellipse(V(0, 0, 0), 20.05, 20).toShape()])))
curve = Part.BSplineCurve()
curve.interpolate([V(20, 0, 0), V(14, 16, 0), V(0, 19, 0), V(-18, 12, 0), V(-19, -9, 0), V(2, -22, 0)], PeriodicFlag=True)
save('spline', tilt(prism([curve.toShape()])), 0.02, 0.3)
save('hexagon', tilt(prism([Part.makePolygon([on(0, 0, 15, 60 * k) for k in range(7)])])))
save('box', tilt(box(20, 20, 20)))


def barrel(radius, bulge, height):
    """Round, and bulging along its length."""
    side = Part.Arc(V(radius, 0, 0), V(radius + bulge, 0, height / 2), V(radius, 0, height)).toShape()
    ends = [Part.makeLine(V(radius, 0, height), V(0, 0, height)), Part.makeLine(V(0, 0, height), V(0, 0, 0)), Part.makeLine(V(0, 0, 0), V(radius, 0, 0))]
    return Part.Face(Part.Wire([side] + ends)).revolve(V(0, 0, 0), V(0, 0, 1), 360)


save('barrel', barrel(8, 3, 40))
save('barrel-slight', tilt(barrel(15, 0.4, 40)))

with open(os.path.join(HERE, 'truth.json'), 'w') as f:
    f.write('{\n' + ',\n'.join('  %s: [\n%s\n  ]' % (json.dumps(n), ',\n'.join('    ' + json.dumps(e) for e in faces)) for n, faces in truth.items()) + '\n}\n')
