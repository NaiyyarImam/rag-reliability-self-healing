"""Genuine Okapi BM25 over the stored chunk corpus.

IDF is computed from document frequency across the eligible chunks, and the
length normalisation term uses each chunk's token count against the corpus
average. No external index is kept: the corpus is small enough to score on
demand, and computing from the live rows means the scores can never drift from
the documents the user actually has.
"""

import math
from collections import Counter

from .retrieval import scoped_chunks, terms

K1 = 1.5
B = 0.75


class BM25Index:
    def __init__(self, rows):
        self.rows = rows
        self.tokens = [terms(row.text) for row in rows]
        self.lengths = [len(tokens) for tokens in self.tokens]
        self.average_length = sum(self.lengths) / max(1, len(self.rows))
        self.term_frequencies = [Counter(tokens) for tokens in self.tokens]
        self.document_frequency: Counter[str] = Counter()
        for tokens in self.tokens:
            self.document_frequency.update(set(tokens))
        self.size = len(self.rows)

    def idf(self, term: str) -> float:
        frequency = self.document_frequency.get(term, 0)
        return math.log(1 + (self.size - frequency + 0.5) / (frequency + 0.5))

    def score(self, query_tokens: list[str], index: int) -> float:
        if not query_tokens:
            return 0.0
        frequencies = self.term_frequencies[index]
        length = self.lengths[index]
        total = 0.0
        for term, query_frequency in Counter(query_tokens).items():
            frequency = frequencies.get(term, 0)
            if not frequency:
                continue
            denominator = frequency + K1 * (1 - B + B * length / max(1e-9, self.average_length))
            total += query_frequency * self.idf(term) * frequency * (K1 + 1) / denominator
        return total


def search(db, query: str, top_k: int, rows=None):
    chunks = rows if rows is not None else scoped_chunks(db, query)
    if not chunks:
        return []
    index = BM25Index(chunks)
    query_tokens = terms(query)
    scored = []
    for position, chunk in enumerate(chunks):
        value = index.score(query_tokens, position)
        if value > 0:
            scored.append((value, chunk))
    scored.sort(key=lambda item: item[0], reverse=True)
    hits = []
    for value, chunk in scored[:top_k]:
        hits.append(
            {
                "chunk_id": chunk.id,
                "document_id": chunk.document_id,
                "document_name": chunk.document.name,
                "page": chunk.page,
                "text": chunk.text,
                "score": round(value, 4),
                "bm25_score": round(value, 4),
                "retrieval_method": "bm25",
            }
        )
    for position, hit in enumerate(hits):
        hit["rank"] = position + 1
    return hits
