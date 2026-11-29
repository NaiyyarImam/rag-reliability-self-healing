'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  Database,
  FileText,
  Gauge,
  Layers,
  ListOrdered,
  RefreshCw,
  Scale,
  Sparkles,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Notice,
  PageHeader,
} from '../../components/ui';
import { api } from '../../lib/api';
import { errorMessage } from '../../lib/format';
import type {
  EmbeddingStatus,
  RetrievalComparison,
  RetrievalHit,
  RetrievalMethodId,
  RetrievalMethodResult,
  RetrievalStatus,
} from '../../lib/types';

const METHOD_ORDER: RetrievalMethodId[] = [
  'lexical',
  'bm25',
  'semantic',
  'hybrid',
  'hybrid_rerank',
];

const METHOD_LABELS: Record<RetrievalMethodId, string> = {
  lexical: 'Lexical cosine',
  bm25: 'BM25',
  semantic: 'Semantic (ONNX)',
  hybrid: 'Hybrid RRF',
  hybrid_rerank: 'Hybrid + rerank',
};

const METHOD_NOTES: Record<RetrievalMethodId, string> = {
  lexical: 'Original TF cosine baseline',
  bm25: 'IDF + length normalisation',
  semantic: 'bge-small-en-v1.5 embeddings',
  hybrid: 'Weighted rank fusion (RRF)',
  hybrid_rerank: 'Cross-encoder rescoring',
};

function formatScore(value: number | null): string {
  if (value === null) return '—';
  return Math.abs(value) >= 10 ? value.toFixed(2) : value.toFixed(4);
}

function methodLabel(id: string): string {
  return METHOD_LABELS[id as RetrievalMethodId] ?? id;
}

function Passage({
  hit,
  expanded,
  onToggle,
}: {
  hit: RetrievalHit;
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <li className="lab-result">
      <div className="lab-result-head">
        <span className="lab-rank">#{hit.rank}</span>
        <span className="lab-doc" title={`${hit.document_name} · ${hit.document_id}`}>
          {hit.document_name}
          <span className="lab-ref">{hit.document_id.slice(0, 6)}</span>
        </span>
      </div>
      <div className="lab-result-meta">
        <Badge tone="neutral">{hit.page ? `p.${hit.page}` : 'no page'}</Badge>
        <span className="mono lab-score" title={`${hit.score} ${hit.retrieval_method}`}>
          {formatScore(hit.score)}
        </span>
      </div>
      <p className={`lab-snippet ${expanded ? 'open' : ''}`}>{hit.text}</p>
      <div className="lab-result-foot">
        <span className="mono">{hit.retrieval_method}</span>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={onToggle}
          aria-expanded={expanded}
        >
          <ChevronDown size={12} aria-hidden />
          {expanded ? 'Collapse passage' : 'Full passage'}
        </button>
      </div>
    </li>
  );
}

function MethodPanel({
  method,
  expanded,
  onToggle,
}: {
  method: RetrievalMethodResult;
  expanded: Set<string>;
  onToggle: (id: string) => void;
}) {
  return (
    <section className={`card lab-method ${method.available ? '' : 'unavailable'}`}>
      <header className="lab-method-head">
        <div>
          <h3 className="card-title">{method.short}</h3>
          <div className="row-meta mono">{method.id}</div>
        </div>
        <Badge tone={method.available ? 'accent' : 'warn'}>
          {method.available ? method.score_label : 'unavailable'}
        </Badge>
      </header>
      <div className="lab-method-meta">
        <span>{method.duration_ms} ms</span>
        <span>{method.result_count} results</span>
        <span className="mono">{method.score_scale}</span>
      </div>
      {method.available ? (
        method.results.length ? (
          <ol className="lab-results">
            {method.results.map((hit) => (
              <Passage
                key={`${method.id}-${hit.chunk_id}-${hit.rank}`}
                hit={hit}
                expanded={expanded.has(`${method.id}-${hit.chunk_id}`)}
                onToggle={() => onToggle(`${method.id}-${hit.chunk_id}`)}
              />
            ))}
          </ol>
        ) : (
          <p className="note">No chunks scored above zero for this query.</p>
        )
      ) : (
        <div className="lab-unavailable">
          <p>{method.unavailable_reason}</p>
        </div>
      )}
    </section>
  );
}

export default function RetrievalLabPage() {
  const [query, setQuery] = useState('');
  const [topK, setTopK] = useState(5);
  const [active, setActive] = useState<RetrievalMethodId[]>([...METHOD_ORDER]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RetrievalComparison | null>(null);
  const [status, setStatus] = useState<RetrievalStatus | null>(null);
  const [questions, setQuestions] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [backfilling, setBackfilling] = useState(false);
  const [backfillNote, setBackfillNote] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const next = await api.retrievalStatus();
      setStatus(next);
    } catch {
      /* the lab still works; the status panel reports its own absence */
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    api
      .retrievalQuestions()
      .then((rows) => setQuestions(rows.map((row) => row.question)))
      .catch(() => setQuestions([]));
  }, [loadStatus]);

  const toggleMethod = (id: RetrievalMethodId) => {
    setActive((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );
  };

  async function run() {
    const trimmed = query.trim();
    if (!trimmed || busy || active.length === 0) return;
    setBusy(true);
    setError(null);
    setBackfillNote(null);
    try {
      const data = await api.compareRetrieval({
        query: trimmed,
        top_k: topK,
        methods: METHOD_ORDER.filter((id) => active.includes(id)),
      });
      setResult(data);
      setExpanded(new Set());
      void loadStatus();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function backfill() {
    setBackfilling(true);
    setError(null);
    try {
      const stats = await api.backfillEmbeddings(64);
      setBackfillNote(
        stats.embedded_now > 0
          ? `Embedded ${stats.embedded_now} chunks in ${stats.batches} batches · ${stats.duration_ms} ms.`
          : 'All chunks already have vectors for the active model.',
      );
      await loadStatus();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBackfilling(false);
    }
  }

  const toggleExpanded = (key: string) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const embeddings: EmbeddingStatus | undefined = result?.embeddings.status ?? status?.embeddings;
  const availableMethods = useMemo(
    () => (result ? result.methods.filter((method) => method.available) : []),
    [result],
  );
  const totalDuration = result
    ? result.methods.reduce((sum, method) => sum + method.duration_ms, 0)
    : 0;

  return (
    <>
      <PageHeader
        eyebrow="Controlled retrieval comparison"
        title="Retrieval laboratory"
        description="Five retrieval methods execute the same question over the same stored chunks. Every passage, page, rank and score below is returned by the backend — there are no relevance labels, so this page observes differences rather than declaring a winner."
        actions={
          <Badge tone="accent" dot>
            {result
              ? `${availableMethods.length}/${result.methods.length} methods · identical corpus`
              : '5 methods · identical corpus'}
          </Badge>
        }
      />

      <Card
        title="Experiment setup"
        description="One query, one corpus, one top-K. Methods only differ in how they rank the same eligible chunks."
        className="rise"
        actions={<Badge tone="neutral">live execution</Badge>}
      >
        <div className="stack" style={{ gap: 14 }}>
          <div className="lab-setup">
            <div className="field grow" style={{ minWidth: 260 }}>
              <label className="label" htmlFor="lab-query">
                Comparison query
              </label>
              <input
                id="lab-query"
                className="input"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    void run();
                  }
                }}
                placeholder="Ask the same question of every method…"
                spellCheck={false}
              />
            </div>

            <div className="field" style={{ minWidth: 230 }}>
              <label className="label" htmlFor="lab-stored">
                Use a stored question
              </label>
              <select
                id="lab-stored"
                className="input select"
                value=""
                onChange={(event) => {
                  if (event.target.value) setQuery(event.target.value);
                }}
              >
                <option value="">Past questions from run history…</option>
                {questions.map((question) => (
                  <option value={question} key={question}>
                    {question.length > 72 ? `${question.slice(0, 72)}…` : question}
                  </option>
                ))}
              </select>
            </div>

            <div className="field" style={{ width: 96 }}>
              <label className="label" htmlFor="lab-topk">
                Top K
              </label>
              <input
                id="lab-topk"
                type="number"
                className="input"
                min={1}
                max={20}
                value={topK}
                onChange={(event) =>
                  setTopK(Math.max(1, Math.min(20, Number(event.target.value) || 1)))
                }
              />
            </div>
          </div>

          <div className="field">
            <span className="label">Methods</span>
            <div className="row-wrap" role="group" aria-label="Retrieval methods">
              {METHOD_ORDER.map((id) => {
                const on = active.includes(id);
                return (
                  <button
                    type="button"
                    key={id}
                    className={`chip chip-toggle ${on ? 'on' : ''}`}
                    aria-pressed={on}
                    onClick={() => toggleMethod(id)}
                    title={METHOD_NOTES[id]}
                  >
                    <span className={`dot ${on ? 'on' : ''}`} aria-hidden />
                    {METHOD_LABELS[id]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void run()}
              disabled={!query.trim() || busy || active.length === 0}
            >
              {busy ? <span className="spinner" aria-hidden /> : <ArrowLeftRight size={14} aria-hidden />}
              {busy ? 'Running five methods…' : 'Compare retrievals'}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                setResult(null);
                setQuery('');
                setError(null);
                setBackfillNote(null);
                setExpanded(new Set());
              }}
              disabled={busy || (!query && !result)}
            >
              Clear
            </button>
            <span className="note">
              {active.length === 0
                ? 'Select at least one method.'
                : query.trim()
                  ? `${active.length} method${active.length === 1 ? '' : 's'} · top ${topK} each`
                  : 'Type a question or pick a stored one to begin.'}
            </span>
          </div>
        </div>

        <div style={{ marginTop: 14 }}>
          <Notice>
            <b>Observation, not a verdict.</b> Scores use different scales per method (cosine,
            BM25, embedding cosine, RRF, cross-encoder logits) and this corpus has no relevance
            labels. Nothing here claims one method is more accurate than another.
          </Notice>
        </div>
      </Card>

      {error ? (
        <div style={{ marginTop: 16 }}>
          <ErrorState message={error} onRetry={() => void run()} />
        </div>
      ) : null}

      {!result ? (
        <div style={{ marginTop: 16 }}>
          <Card>
            <EmptyState
              icon={Sparkles}
              title="No comparison run yet"
              description="The laboratory executes lexical cosine, BM25, semantic embeddings, hybrid RRF and hybrid + cross-encoder reranking against the same chunks. Run a query to see the real rankings."
            />
          </Card>
        </div>
      ) : (
        <div className="stack" style={{ marginTop: 16 }}>
          <Card
            title="Run summary"
            description={`${result.query.length > 120 ? `${result.query.slice(0, 120)}…` : result.query}`}
            actions={
              <Badge tone="neutral">
                {new Date(result.generated_at).toLocaleTimeString()} · {Math.round(totalDuration)} ms
              </Badge>
            }
          >
            <div className="row-wrap">
              <span className="chip">
                Documents <b>{result.corpus.documents}</b>
              </span>
              <span className="chip">
                Eligible chunks <b>{result.corpus.scoped_chunks}</b>
                {result.corpus.period_filter_applied
                  ? ` of ${result.corpus.chunks} (session filter)`
                  : ` of ${result.corpus.chunks}`}
              </span>
              <span className="chip">
                Top K <b>{result.top_k}</b>
              </span>
              <span className="chip">
                RRF k <b>{result.config.rrf_k}</b>
              </span>
              <span className="chip">
                Weights{' '}
                <b>
                  L {result.config.weights.lexical} · B {result.config.weights.bm25} · S{' '}
                  {result.config.weights.semantic}
                </b>
              </span>
              <span className="chip">
                Rerank candidates <b>{result.config.rerank_candidates}</b>
              </span>
            </div>
            <p className="note" style={{ marginTop: 10 }}>
              {result.notes[0]} {result.notes[1]}
            </p>
          </Card>

          <div className="lab-methods">
            {result.methods.map((method) => (
              <MethodPanel
                key={method.id}
                method={method}
                expanded={expanded}
                onToggle={toggleExpanded}
              />
            ))}
          </div>

          <div className="split">
            <Card
              title="Rank-by-rank alignment"
              description="Which passage each method placed at each rank. The same chunk may appear under different documents."
            >
              <div className="table-wrap">
                <table className="table lab-align">
                  <thead>
                    <tr>
                      <th>Rank</th>
                      {availableMethods.map((method) => (
                        <th key={method.id}>{method.short}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: result.top_k }).map((_, index) => (
                      <tr key={index}>
                        <td className="mono">#{index + 1}</td>
                        {availableMethods.map((method) => {
                          const hit = method.results[index];
                          return (
                            <td key={method.id}>
                              {hit ? (
                                <>
                                  <div className="lab-align-doc">{hit.document_name}</div>
                                  <div className="row-meta mono">
                                    {hit.page ? `p.${hit.page}` : 'no page'} ·{' '}
                                    {formatScore(hit.score)}
                                  </div>
                                </>
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="stack">
              <Card
                title="Overlap at K"
                description="Shared chunks between method pairs, measured on the returned top-K only."
              >
                <div className="stack" style={{ gap: 10 }}>
                  {result.overlap.map((pair) => (
                    <div className="lab-overlap" key={`${pair.a}-${pair.b}`}>
                      <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
                        <span className="mono">
                          {methodLabel(pair.a)} ↔ {methodLabel(pair.b)}
                        </span>
                        <span className="mono">
                          {pair.shared_at_k}/{pair.k} · {Math.round(pair.jaccard * 100)}%
                        </span>
                      </div>
                      <div className="meter-track">
                        <div
                          className="meter-fill"
                          style={{ width: `${Math.max(2, pair.jaccard * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
                <p className="note" style={{ marginTop: 12 }}>
                  Overlap is not correctness: two methods can agree on the wrong passage, and
                  disagreement can be either a miss or a better find.
                </p>
              </Card>

              <Card
                title="Embedding index"
                description="Semantic and hybrid methods read these stored vectors."
                actions={
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={RefreshCw}
                    loading={backfilling}
                    onClick={() => void backfill()}
                  >
                    Build
                  </Button>
                }
              >
                {embeddings ? (
                  <div className="stack" style={{ gap: 10 }}>
                    <div className="row-wrap">
                      <Badge tone={embeddings.coverage === 1 ? 'success' : 'warn'} dot>
                        {embeddings.embedded_chunks}/{embeddings.total_chunks} chunks ·{' '}
                        {Math.round(embeddings.coverage * 100)}%
                      </Badge>
                      <span className="mono">{embeddings.name}</span>
                    </div>
                    <div className="meter">
                      <div className="meter-head">
                        <span>Vector coverage</span>
                        <b>{Math.round(embeddings.coverage * 100)}%</b>
                      </div>
                      <div className="meter-track">
                        <div
                          className="meter-fill green"
                          style={{ width: `${Math.max(1, embeddings.coverage * 100)}%` }}
                        />
                      </div>
                    </div>
                    <div className="row-meta">
                      {embeddings.dimension}-d vectors ·{' '}
                      {embeddings.last_embedded_at
                        ? `last built ${new Date(embeddings.last_embedded_at).toLocaleString()}`
                        : 'never built'}
                    </div>
                    {result.embeddings.build ? (
                      <div className="note">
                        This run embedded {result.embeddings.build.embedded_now} new chunks in{' '}
                        {result.embeddings.build.batches} batches (
                        {result.embeddings.build.duration_ms} ms), outside the per-method timings.
                      </div>
                    ) : null}
                    {backfillNote ? <div className="note">{backfillNote}</div> : null}
                    {!embeddings.loaded && embeddings.error ? (
                      <Notice>
                        <b>Embedding model unavailable.</b> {embeddings.error}
                      </Notice>
                    ) : null}
                  </div>
                ) : (
                  <p className="note">Embedding status is unavailable in this session.</p>
                )}
              </Card>
            </div>
          </div>

          <div className="split-even">
            <Card title="Method definitions" description="What each method actually computes.">
              <div className="list">
                {result.methods.map((method) => (
                  <div className="list-row" key={method.id}>
                    <Layers size={14} color="#8492a9" aria-hidden />
                    <div className="grow">
                      <div className="row-title">{method.label}</div>
                      <div className="row-meta">{method.description}</div>
                    </div>
                    <Badge tone="neutral">{method.score_label}</Badge>
                  </div>
                ))}
              </div>
            </Card>

            <Card
              title="Storage and corpus"
              description="The migration that stores vectors is additive; existing rows are untouched."
            >
              <div className="list">
                <div className="list-row">
                  <FileText size={14} color="#8492a9" aria-hidden />
                  <div className="grow">
                    <div className="row-title">Corpus</div>
                    <div className="row-meta">
                      {status?.corpus.documents ?? result.corpus.documents} documents ·{' '}
                      {status?.corpus.chunks ?? result.corpus.chunks} chunks · chunk text is the
                      original stored text
                    </div>
                  </div>
                </div>
                <div className="list-row">
                  <ListOrdered size={14} color="#8492a9" aria-hidden />
                  <div className="grow">
                    <div className="row-title">Vector table</div>
                    <div className="row-meta mono">
                      chunk_embeddings · {status?.database.schema_version ?? '?'} schema version
                    </div>
                  </div>
                  {status ? (
                    <Badge tone={status.database.integrity === 'ok' ? 'success' : 'danger'}>
                      {status.database.integrity === 'ok' ? 'integrity ok' : status.database.integrity}
                    </Badge>
                  ) : null}
                </div>
                <div className="list-row">
                  <Database size={14} color="#8492a9" aria-hidden />
                  <div className="grow">
                    <div className="row-title">Row counts</div>
                    <div className="row-meta mono">
                      {status
                        ? Object.entries(status.database.row_counts)
                            .map(([table, count]) => `${table} ${count}`)
                            .join(' · ')
                        : 'unavailable'}
                    </div>
                  </div>
                </div>
                <div className="list-row">
                  <Gauge size={14} color="#8492a9" aria-hidden />
                  <div className="grow">
                    <div className="row-title">Active pipeline method</div>
                    <div className="row-meta">
                      <span className="mono">{status?.config.retrieval_mode ?? 'lexical'}</span> — set
                      in Settings; the laboratory always runs all five independently.
                    </div>
                  </div>
                </div>
              </div>
              <p className="note" style={{ marginTop: 10 }}>
                <Scale size={12} aria-hidden /> Cross-encoder logits can be negative and are only
                comparable inside one query.
              </p>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
