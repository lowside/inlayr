"""Finds the largest outside round wall of each downloaded part, for round-walls.mjs.

Shares no code or method with the picker: pairs of neighbouring facets vote for
an axis, then for a circle seen along it, and facets near that cylinder that
face out from it are taken. The cylinder is then refitted to what was taken.

    uv run --with numpy --with scipy scripts/round-walls.py <folder> known|fresh|unseen

Downloads that set of round-walls.json into the folder, and writes walls.json
there. Each set needs about 1.5 GB.
"""
import json, os, re, sys, urllib.request
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor

import numpy as np
from scipy.optimize import least_squares
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

SOURCE = 'https://huggingface.co/datasets/Thingi10K/Thingi10K/resolve/main/raw_meshes/%s.stl'
FACET = np.dtype([('n', '<f4', 3), ('v', '<f4', (3, 3)), ('a', '<u2')])


def fetch(path):
    """Downloads one part. Text files are rewritten as binary, which the app reads."""
    if os.path.exists(path): return
    data = urllib.request.urlopen(SOURCE % os.path.basename(path)[:-4], timeout=300).read()
    if data[:5] == b'solid' and b'facet' in data[:600]:
        corners = np.array(re.findall(rb'vertex\s+(\S+)\s+(\S+)\s+(\S+)', data), dtype=float).reshape(-1, 3, 3)
        facets = np.zeros(len(corners), dtype=FACET)
        facets['v'] = corners
        data = b'\0' * 80 + np.uint32(len(facets)).tobytes() + facets.tobytes()
    with open(path + '.part', 'wb') as out: out.write(data)
    os.rename(path + '.part', path)


def load(path):
    with open(path, 'rb') as file: data = file.read()
    corners = np.frombuffer(data, dtype=FACET, count=int.from_bytes(data[80:84], 'little'), offset=84)['v'].astype(float)
    vertices, index = np.unique((np.round(corners.reshape(-1, 3) * 1e6) / 1e6).astype(np.float32), axis=0, return_inverse=True)
    return vertices.astype(float), index.reshape(-1, 3)


def frame(axis):
    x = np.cross(axis, [1, 0, 0] if abs(axis[0]) < .9 else [0, 1, 0])
    x /= np.linalg.norm(x)
    return x, np.cross(axis, x)


def largest_piece(on, a, b, areas):
    """The largest connected group of the facets in `on`."""
    both = on[a] & on[b]
    _, group = connected_components(coo_matrix((np.ones(both.sum()), (a[both], b[both])), shape=(len(on), len(on))), directed=False)
    sizes = np.bincount(group[on], areas[on])
    return np.where(on & (group == sizes.argmax()))[0], float(sizes.max())


def arc_of(x, y):
    turn = np.sort(np.arctan2(y, x).ravel())
    return float(360 - np.degrees(np.max(np.append(np.diff(turn), turn[0] + 2 * np.pi - turn[-1]))))


def study(path):
    vertices, facets = load(path)
    corners = vertices[facets]
    normals = np.cross(corners[:, 1] - corners[:, 0], corners[:, 2] - corners[:, 0])
    doubled = np.linalg.norm(normals, axis=1)
    areas, normals = doubled / 2, normals / np.maximum(doubled, 1e-30)[:, None]
    total = areas.sum()

    edges = np.sort(np.concatenate([facets[:, [0, 1]], facets[:, [1, 2]], facets[:, [2, 0]]]), axis=1)
    key = edges[:, 0] * len(vertices) + edges[:, 1]
    order = np.argsort(key, kind='stable')
    same = key[order][1:] == key[order][:-1]
    owner = np.tile(np.arange(len(facets)), 3)[order]
    a, b = owner[:-1][same], owner[1:][same]

    turn = np.arccos(np.clip((normals[a] * normals[b]).sum(1), -1, 1))
    bend = (areas[a] > 1e-7 * total) & (areas[b] > 1e-7 * total) & (turn > .02) & (turn < np.radians(29))
    if bend.sum() < 4: return None
    first, second = a[bend], b[bend]
    axes = np.cross(normals[first], normals[second])
    axes /= np.linalg.norm(axes, axis=1)[:, None]
    axes[(axes[:, 2] < -1e-6) | ((abs(axes[:, 2]) <= 1e-6) & (axes[:, 1] < 0))] *= -1
    weight = np.minimum(areas[first], areas[second])
    _, vote = np.unique(np.round(axes * 100).astype(int), axis=0, return_inverse=True)
    vote = vote.ravel()

    best = None
    for winner in np.argsort(-np.bincount(vote, weight))[:12]:
        chosen = vote == winner
        axis = (axes[chosen] * weight[chosen][:, None]).sum(0)
        axis /= np.linalg.norm(axis)
        upright = (abs(normals @ axis) < .03) & (areas > 0)
        if upright.sum() < 8: continue
        x, y = frame(axis)
        flat = np.stack([vertices @ x, vertices @ y], 1)
        one, two = first[chosen], second[chosen]
        keep = upright[one] & upright[two]
        one, two = one[keep], two[keep]
        if not len(one): continue
        circles = []
        for s in np.random.default_rng(1).choice(len(one), min(400, len(one)), replace=False):
            points = np.unique(np.round(np.concatenate([flat[facets[one[s]]], flat[facets[two[s]]]]), 5), axis=0)
            if len(points) < 3: continue
            system = np.c_[points, np.ones(len(points))]
            sol, *_ = np.linalg.lstsq(system, (points ** 2).sum(1), rcond=None)
            squared = sol[2] + (sol[0] ** 2 + sol[1] ** 2) / 4
            if squared > 0 and np.linalg.matrix_rank(system, 1e-6) == 3: circles.append((sol[0] / 2, sol[1] / 2, squared ** .5))
        seen = set()
        for cx, cy, radius in circles:
            name = (round(cx, 1), round(cy, 1), round(radius, 1))
            if name in seen or radius > 500: continue
            seen.add(name)
            if len(seen) > 40: break
            off = np.hypot(flat[:, 0] - cx, flat[:, 1] - cy) - radius
            on = upright & (abs(off[facets]) < max(.01, 5e-4 * radius)).all(1)
            if on.sum() < 8: continue
            out = flat[facets].mean(1) - [cx, cy]
            out /= np.linalg.norm(out, axis=1)[:, None] + 1e-30
            on &= (normals @ x) * out[:, 0] + (normals @ y) * out[:, 1] > .9  # Outsides only: that is what can be wrapped.
            if on.sum() < 8: continue
            wall, area = largest_piece(on, a, b, areas)
            if best is not None and area <= best['area']: continue
            around, up = flat[facets[wall]] - [cx, cy], vertices[facets[wall]] @ axis
            best = dict(area=area, share=area / total, radius=float(radius), axis=axis, point=x * cx + y * cy, arc=arc_of(around[..., 0], around[..., 1]), height=float(np.ptp(up)), triangles=wall)
    return refit(best, vertices, facets, corners, normals, areas, a, b) if best else None


def refit(best, vertices, facets, corners, normals, areas, a, b):
    start, point, wall, fit = best['axis'], best['point'], best['triangles'], np.array([0, 0, 0, 0, best['radius']])
    x, y = frame(start)
    for _ in range(3):
        points = vertices[np.unique(facets[wall])]
        middle = points.mean(0) @ start
        sample = points if len(points) < 20000 else points[::len(points) // 20000 + 1]

        def cylinder(p):
            axis = start + p[2] * x + p[3] * y
            return axis / np.linalg.norm(axis), point + start * middle + p[0] * x + p[1] * y

        def off(p, of=sample):
            axis, origin = cylinder(p)
            d = of - origin
            return np.linalg.norm(d - (d @ axis)[:, None] * axis, axis=1) - p[4]

        fit = least_squares(off, fit, x_scale=[1, 1, .01, .01, 1]).x
        axis, origin = cylinder(fit)
        err = float(abs(off(fit)).max())
        out = corners.mean(1) - origin
        out -= (out @ axis)[:, None] * axis
        out /= np.linalg.norm(out, axis=1)[:, None] + 1e-30
        near = abs(off(fit, vertices)) < max(3 * err, 2e-4 * fit[4], 2e-3)
        on = near[facets].all(1) & (areas > 0) & (abs(normals @ axis) < .05) & ((normals * out).sum(1) > .9)
        wall_now, area = largest_piece(on, a, b, areas)
        if area < .9 * best['area']: break
        wall = wall_now
        around, up = vertices[facets[wall]] - origin, vertices[facets[wall]] @ axis
        best.update(axis=axis, point=origin, radius=float(fit[4]), area=area, share=area / float(areas.sum()), triangles=wall, err=err, arc=arc_of(around @ x, around @ y), height=float(np.ptp(up)))
    return best


if __name__ == '__main__':
    folder, chosen = sys.argv[1:]
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'round-walls.json')) as file: ids = json.load(file)[chosen]
    paths = [os.path.join(folder, f'{part}.stl') for part in ids]
    with ThreadPoolExecutor(8) as pool: list(pool.map(fetch, paths))
    with ProcessPoolExecutor(6) as pool: walls = dict(zip(ids, pool.map(study, paths)))
    with open(os.path.join(folder, 'walls.json'), 'w') as file: json.dump(walls, file, default=np.ndarray.tolist)
    print(len(paths), 'parts,', sum(1 for wall in walls.values() if wall), 'with an outside round wall')
