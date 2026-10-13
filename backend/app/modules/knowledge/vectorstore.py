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
    c.create_payload_index(COLLECTION, "epic_id", models.PayloadSchemaType.INTEGER)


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
    prefetch = [
        models.Prefetch(query=vector, using=DENSE, filter=flt, limit=wide),
        models.Prefetch(query=models.SparseVector(indices=sparse[0], values=sparse[1]), using=SPARSE, filter=flt,
                        limit=wide),
    ]
    return c.query_points(COLLECTION, prefetch=prefetch, query=models.FusionQuery(fusion=models.Fusion.RRF),
                          limit=limit, with_payload=True).points


def count() -> int:
    c = client()
    return c.count(COLLECTION, exact=True).count if c.collection_exists(COLLECTION) else 0
