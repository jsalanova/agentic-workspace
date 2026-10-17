"""Embedding backends. `fastembed` runs locally (no data leaves the machine); `hash` is a dependency-free
bag-of-words fallback used by tests and offline development."""
import hashlib
import re
import threading
from typing import List, Tuple

from app.core.config import settings

_lock = threading.Lock()
_embedder = None


Sparse = Tuple[List[int], List[float]]


def _hash_sparse(text: str) -> Sparse:
    counts = {}
    for w in re.findall(r"\w+", text.lower()):
        i = int(hashlib.md5(w.encode()).hexdigest(), 16) % (2 ** 31)
        counts[i] = counts.get(i, 0.0) + 1.0
    return list(counts.keys()), list(counts.values())


class HashEmbedder:
    dim = 384

    def embed_sparse(self, texts: List[str]) -> List[Sparse]:
        return [_hash_sparse(t) for t in texts]

    def embed_sparse_query(self, text: str) -> Sparse:
        return _hash_sparse(text)

    def embed_query(self, text: str) -> List[float]:
        return self.embed([text])[0]

    def embed(self, texts: List[str]) -> List[List[float]]:
        out = []
        for t in texts:
            v = [0.0] * self.dim
            for w in re.findall(r"\w+", t.lower()):
                h = int(hashlib.md5(w.encode()).hexdigest(), 16)
                v[h % self.dim] += 1.0 if (h >> 64) % 2 else -1.0
            norm = sum(x * x for x in v) ** 0.5 or 1.0
            out.append([x / norm for x in v])
        return out


class FastEmbedder:
    def __init__(self, model: str):
        from fastembed import TextEmbedding  # heavy import, only when actually used

        self.model = TextEmbedding(model_name=model)
        self.dim = len(next(iter(self.model.embed(["dim probe"]))))
        self.sparse = None  # BM25 loaded lazily: keyword matching complements the dense model

    def _bm25(self):
        if self.sparse is None:
            from fastembed import SparseTextEmbedding

            self.sparse = SparseTextEmbedding(settings.sparse_model)
        return self.sparse

    @staticmethod
    def _pair(v) -> Sparse:
        return [int(i) for i in v.indices], [float(x) for x in v.values]

    def embed_sparse(self, texts: List[str]) -> List[Sparse]:
        return [self._pair(v) for v in self._bm25().passage_embed(texts)]

    def embed_sparse_query(self, text: str) -> Sparse:
        return self._pair(next(iter(self._bm25().query_embed(text))))

    def embed(self, texts: List[str]) -> List[List[float]]:
        return [list(map(float, v)) for v in self.model.passage_embed(texts)]

    def embed_query(self, text: str) -> List[float]:
        # Retrieval models expect queries to be encoded differently from passages.
        if settings.query_instruction:
            text = "Instruct: {}\nQuery:{}".format(settings.query_instruction, text)
            return list(map(float, next(iter(self.model.embed([text])))))
        return list(map(float, next(iter(self.model.query_embed(text)))))


def get_embedder():
    global _embedder
    with _lock:
        if _embedder is None:
            _embedder = HashEmbedder() if settings.embedder == "hash" else FastEmbedder(settings.embedding_model)
        return _embedder
