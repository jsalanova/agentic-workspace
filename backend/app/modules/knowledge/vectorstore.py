"""Qdrant access. One collection; every point carries project_id (0 = global) and a source_key for cleanup."""
import threading
import uuid
from typing import List, Optional

from qdrant_client import QdrantClient, models

from app.core.config import settings

COLLECTION = "knowledge"
DENSE = "dense"
SPARSE = "sparse"
_lock = threading.Lock()
_client: Optional[QdrantClient] = None


def client() -> QdrantClient:
    global _client
    with _lock:
        if _client is None:
            _client = QdrantClient(location=settings.qdrant_url) if settings.qdrant_url == ":memory:" \
                else QdrantClient(url=settings.qdrant_url, timeout=15)
        return _client


def reset_for_tests() -> None:
    global _client
    with _lock:
        _client = None


def ensure_collection(dim: int, recreate: bool = False) -> None:
    c = client()
    exists = c.collection_exists(COLLECTION)
    if exists and not recreate:
        params = c.get_collection(COLLECTION).config.params
        dense = params.vectors.get(DENSE) if isinstance(params.vectors, dict) else None
        if dense is not None and dense.size == dim and params.sparse_vectors and SPARSE in params.sparse_vectors:
            return
        recreate = True
    if exists:
        c.delete_collection(COLLECTION)
    c.create_collection(
        COLLECTION,
        vectors_config={DENSE: models.VectorParams(size=dim, distance=models.Distance.COSINE)},
        sparse_vectors_config={SPARSE: models.SparseVectorParams(modifier=models.Modifier.IDF)})
    c.create_payload_index(COLLECTION, "source_key", models.PayloadSchemaType.KEYWORD)
    c.create_payload_index(COLLECTION, "project_id", models.PayloadSchemaType.INTEGER)
    c.create_payload_index(COLLECTION, "task_id", models.PayloadSchemaType.INTEGER)
    c.create_payload_index(COLLECTION, "repo_id", models.PayloadSchemaType.INTEGER)


def _match(key: str, value) -> models.FieldCondition:
    return models.FieldCondition(key=key, match=models.MatchValue(value=value))


def delete_where(**fields) -> None:
    c = client()
    if not c.collection_exists(COLLECTION):
        return
    c.delete(COLLECTION, points_selector=models.FilterSelector(
        filter=models.Filter(must=[_match(k, v) for k, v in fields.items()])), wait=True)


def replace_source(source_key: str, payloads: List[dict], vectors: List[List[float]], sparse: List[tuple]) -> None:
    delete_where(source_key=source_key)
    if not payloads:
        return
    points = [models.PointStruct(id=str(uuid.uuid5(uuid.NAMESPACE_URL, "{}#{}".format(source_key, i))), 
                                 vector={DENSE: v, SPARSE: models.SparseVector(indices=s[0], values=s[1])},
                                 payload={**p, "source_key": source_key})
              for i, (p, v, s) in enumerate(zip(payloads, vectors, sparse))]
    client().upsert(COLLECTION, points=points, wait=True)


def search(vector: List[float], sparse: Optional[tuple], project_id: Optional[int], limit: int):
    """Dense search, or hybrid (dense + sparse BM25 fused with RRF) when a sparse query vector is given."""
    c = client()
    if not c.collection_exists(COLLECTION):
        return []
    scopes = [0] if project_id is None else [0, project_id]
    flt = models.Filter(must=[models.FieldCondition(key="project_id", match=models.MatchAny(any=scopes))])
    if sparse is None:
        return c.query_points(COLLECTION, query=vector, using=DENSE, query_filter=flt, limit=limit,
                              with_payload=True).points
    wide = max(limit * 4, 20)
    dense = c.query_points(COLLECTION, query=vector, using=DENSE, query_filter=flt, limit=wide,
                           with_payload=True).points
    lexical = c.query_points(COLLECTION, query=models.SparseVector(indices=sparse[0], values=sparse[1]), using=SPARSE,
                             query_filter=flt, limit=wide, with_payload=True).points
    return _weighted_rrf(dense, lexical, settings.dense_weight)[:limit]


def _weighted_rrf(dense, lexical, w: float, k: int = 60):
    """Reciprocal rank fusion with a weight on the dense list; score is normalised so 1.0 = top in both lists."""
    scored, points = {}, {}
    for weight, hits in ((w, dense), (1 - w, lexical)):
        for rank, p in enumerate(hits):
            scored[p.id] = scored.get(p.id, 0.0) + weight / (k + rank)
            points[p.id] = p
    top = max(scored.values(), default=1.0) or 1.0
    out = []
    for pid, s in sorted(scored.items(), key=lambda kv: -kv[1]):
        points[pid].score = round(s / top, 4)
        out.append(points[pid])
    return out


def count() -> int:
    c = client()
    return c.count(COLLECTION, exact=True).count if c.collection_exists(COLLECTION) else 0
