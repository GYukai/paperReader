from __future__ import annotations

import math
import random


def _vec_add(a: list[float], b: list[float]) -> list[float]:
    return [x + y for x, y in zip(a, b)]


def _vec_sub(a: list[float], b: list[float]) -> list[float]:
    return [x - y for x, y in zip(a, b)]


def _vec_scale(a: list[float], s: float) -> list[float]:
    return [x * s for x in a]


def _vec_dot(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


def _vec_norm(a: list[float]) -> float:
    return math.sqrt(sum(x * x for x in a))


def _vec_mean(vectors: list[list[float]]) -> list[float]:
    n = len(vectors)
    if n == 0:
        return []
    dim = len(vectors[0])
    result = [0.0] * dim
    for v in vectors:
        for i in range(dim):
            result[i] += v[i]
    return _vec_scale(result, 1.0 / n)


def _euclidean_dist_sq(a: list[float], b: list[float]) -> float:
    return sum((x - y) ** 2 for x, y in zip(a, b))


def kmeans(vectors: list[list[float]], k: int, max_iter: int = 50) -> list[int]:
    """Simple K-Means clustering. Returns list of cluster labels (0..k-1)."""
    n = len(vectors)
    if n == 0:
        return []
    if k <= 1:
        return [0] * n
    if k >= n:
        return list(range(n))

    rng = random.Random(42)
    centroids = rng.sample(vectors, k)

    labels = [0] * n
    for _ in range(max_iter):
        changed = False
        for i, v in enumerate(vectors):
            best_label = min(range(k), key=lambda c: _euclidean_dist_sq(v, centroids[c]))
            if best_label != labels[i]:
                labels[i] = best_label
                changed = True
        if not changed:
            break
        for c in range(k):
            members = [vectors[i] for i in range(n) if labels[i] == c]
            if members:
                centroids[c] = _vec_mean(members)

    return labels


def pca_reduce(vectors: list[list[float]], n_components: int = 2) -> list[list[float]]:
    """Cheap 2D projection for visualization.

    This intentionally avoids constructing a full covariance matrix, which is too
    slow in pure Python for high-dimensional embeddings. We project onto the
    dimensions with the highest variance after centering.
    """
    if not vectors:
        return []
    if n_components <= 0:
        return [[] for _ in vectors]

    dim = len(vectors[0])
    mean = _vec_mean(vectors)
    centered = [_vec_sub(v, mean) for v in vectors]

    variances: list[tuple[float, int]] = []
    for idx in range(dim):
        variance = sum(row[idx] * row[idx] for row in centered)
        variances.append((variance, idx))

    variances.sort(reverse=True)
    component_indices = [idx for _, idx in variances[:n_components]]
    while len(component_indices) < n_components:
        component_indices.append(component_indices[-1] if component_indices else 0)

    return [[row[idx] for idx in component_indices] for row in centered]


def auto_k(n: int) -> int:
    """Choose a reasonable default k using a rough heuristic."""
    if n <= 3:
        return max(1, n)
    if n <= 10:
        return 2
    if n <= 30:
        return 3
    if n <= 80:
        return 4
    if n <= 200:
        return 5
    return 6
