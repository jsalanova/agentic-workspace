"""Qdrant access. One collection; every point carries project_id (0 = global), kind, and source_key for cleanup."""
import threading
import uuid
from typing import Dict, List, Optional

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
            if settings.qdrant_url == ":memory:":
                _client = QdrantClient(location=":memory:")
            else:
                _client = QdrantClient(url=settings.qdrant_url, timeout=15, check_compatibility=False)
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
            # Ensure newer payload indexes exist idempotently.
            for field, schema in (("kind", models.PayloadSchemaType.KEYWORD),):
                try:
                    c.create_payload_index(COLLECTION, field, schema)
                except Exception:
                    pass
            return
        recreate = True
    if exists:
        c.delete_collection(COLLECTION)
    c.create_collection(
        COLLECTION,
        vectors_config={DENSE: models.VectorParams(size=dim, distance=models.Distance.COSINE)},
        sparse_vectors_config={SPARSE: models.SparseVectorParams(modifier=models.Modifier.IDF)})
    c.create_payload_index(COLLECTION, "source_key", models.PayloadSchemaType.KEYWORD)
    c.create_payload_index(COLLECTION, "kind", models.PayloadSchemaType.KEYWORD)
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


def _confidence_of(dense_sim: Optional[float], fallback_score: float) -> str:
    val = dense_sim if dense_sim is not None else fallback_score
    if val >= 0.58:
        return "high"
    if val >= 0.42:
        return "medium"
    return "low"


def search(
    vector: List[float],
    sparse: Optional[tuple],
    project_id: Optional[int],
    limit: int,
    kinds: Optional[List[str]] = None,
    project_only: bool = False,
    max_per_source: int = 1,
    min_dense_score: float = 0.0,
):
    """Dense search, or hybrid (dense + sparse BM25 fused with weighted RRF) with per-source diversity."""
    c = client()
    if not c.collection_exists(COLLECTION):
        return []
    if project_id is None:
        scopes = [0]
    elif project_only:
        scopes = [project_id]
    else:
        scopes = [0, project_id]
    must = [models.FieldCondition(key="project_id", match=models.MatchAny(any=scopes))]
    if kinds:
        must.append(models.FieldCondition(key="kind", match=models.MatchAny(any=kinds)))
    flt = models.Filter(must=must)

    wide = max(limit * 6, 36)
    dense_kw = {"score_threshold": min_dense_score} if min_dense_score > 0 else {}
    dense = c.query_points(COLLECTION, query=vector, using=DENSE, query_filter=flt, limit=wide,
                           with_payload=True, **dense_kw).points
    if sparse is None:
        return _diversify(dense, limit, max_per_source, dense_scores={p.id: float(p.score) for p in dense})

    lexical = c.query_points(COLLECTION, query=models.SparseVector(indices=sparse[0], values=sparse[1]), using=SPARSE,
                             query_filter=flt, limit=wide, with_payload=True).points
    return _weighted_rrf(dense, lexical, settings.dense_weight, limit=limit, max_per_source=max_per_source)


def _diversify(points, limit: int, max_per_source: int, dense_scores: Dict[str, float]):
    seen: Dict[str, int] = {}
    out = []
    for p in points:
        src = (p.payload or {}).get("source_key") or str(p.id)
        if max_per_source > 0 and seen.get(src, 0) >= max_per_source:
            continue
        seen[src] = seen.get(src, 0) + 1
        dsim = dense_scores.get(p.id)
        p.payload = {**(p.payload or {}), "_confidence": _confidence_of(dsim, float(p.score))}
        out.append(p)
        if len(out) >= limit:
            break
    return out


def _weighted_rrf(dense, lexical, w: float, k: int = 60, limit: int = 5, max_per_source: int = 1):
    """Reciprocal rank fusion with dense weighting, honest non-inflated score, and per-source diversity."""
    scored: Dict[str, float] = {}
    points = {}
    dense_scores: Dict[str, float] = {}
    for p in dense:
        dense_scores[p.id] = float(p.score)
    for weight, hits in ((w, dense), (1 - w, lexical)):
        for rank, p in enumerate(hits):
            scored[p.id] = scored.get(p.id, 0.0) + weight / (k + rank)
            points[p.id] = p

    # Theoretical max RRF score is 1/k (rank 0 in both dense & lexical). Multiply by k so scores stay in (0, 1]
    # without artificially inflating weak matches to 1.00.
    ordered = []
    for pid, s in sorted(scored.items(), key=lambda kv: -kv[1]):
        pt = points[pid]
        dsim = dense_scores.get(pid)
        honest = round(dsim, 4) if dsim is not None else round(min(1.0, s * k), 4)
        pt.score = honest
        ordered.append(pt)
    return _diversify(ordered, limit, max_per_source, dense_scores)


def count() -> int:
    c = client()
    return c.count(COLLECTION, exact=True).count if c.collection_exists(COLLECTION) else 0


def stats_by_kind() -> Dict[str, int]:
    c = client()
    if not c.collection_exists(COLLECTION):
        return {}
    counts: Dict[str, int] = {}
    offset = None
    while True:
        pts, offset = c.scroll(COLLECTION, limit=500, offset=offset, with_payload=["kind"], with_vectors=False)
        for p in pts:
            k = (p.payload or {}).get("kind") or "other"
            counts[k] = counts.get(k, 0) + 1
        if offset is None:
            break
    return counts


def repo_index_summary(project_id: int) -> Dict[int, dict]:
    """Summarize indexed repo_doc chunks per repo_id for one project directly from Qdrant payloads."""
    c = client()
    if not c.collection_exists(COLLECTION):
        return {}
    flt = models.Filter(must=[
        _match("project_id", project_id),
        _match("kind", "repo_doc"),
    ])
    by_repo: Dict[int, dict] = {}
    offset = None
    while True:
        pts, offset = c.scroll(
            COLLECTION,
            scroll_filter=flt,
            limit=500,
            offset=offset,
            with_payload=["repo_id", "repo_name", "file_path", "indexed_at", "indexed_sha"],
            with_vectors=False,
        )
        for p in pts:
            pl = p.payload or {}
            rid = pl.get("repo_id")
            if rid is None:
                continue
            entry = by_repo.setdefault(int(rid), {
                "repo_id": int(rid),
                "repo_name": pl.get("repo_name", ""),
                "files": set(),
                "chunks": 0,
                "indexed_at": None,
                "indexed_sha": None,
            })
            entry["chunks"] += 1
            if pl.get("file_path"):
                entry["files"].add(pl["file_path"])
            if pl.get("indexed_at") and (not entry["indexed_at"] or pl["indexed_at"] > entry["indexed_at"]):
                entry["indexed_at"] = pl["indexed_at"]
            if pl.get("indexed_sha"):
                entry["indexed_sha"] = pl["indexed_sha"]
        if offset is None:
            break
    return {
        rid: {
            "repo_id": e["repo_id"],
            "repo_name": e["repo_name"],
            "files": len(e["files"]),
            "file_paths": sorted(e["files"]),
            "chunks": e["chunks"],
            "indexed_at": e["indexed_at"],
            "indexed_sha": e["indexed_sha"],
        }
        for rid, e in by_repo.items()
    }
