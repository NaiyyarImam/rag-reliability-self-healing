'use client';

import { useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ChevronDown,
  ExternalLink,
  FileText,
  MessageSquare,
  ShieldAlert,
} from 'lucide-react';
import type { AskResult } from '../lib/types';
import { Badge, StatusBadge } from './ui';
import { DocumentExplorer } from './document-explorer';

const VISIBLE_CLAIMS = 6;

function modeLabel(provider: string, model?: string | null): string {
  if (provider === 'ollama') return `Live LLM · ${model ?? 'configured model'}`;
  if (provider === 'deterministic_demo') return 'Deterministic demo · no inference';
  return 'No generation';
}

/**
 * Claim → evidence → source graph built only from the API response.
 *
 * Document and page nodes are real chunk metadata. Score chips show whatever the
 * configured retrieval method actually recorded for that chunk — nothing is
 * filled in for signals the run did not produce.
 */
export function EvidenceGraph({ run, model }: { run: AskResult; model?: string | null }) {
  const [selected, setSelected] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [explorer, setExplorer] = useState<{ documentId: string; chunkId: string } | null>(null);

  const claims = run.claims;
  const shown = expanded ? claims : claims.slice(0, VISIBLE_CLAIMS);
  const active = claims[selected] ?? null;
  const evidence = active?.evidence ?? null;

  return (
    <>
      <div className="graph">
        <div className="graph-node graph-node-q">
          <MessageSquare size={13} aria-hidden />
          <b>Question</b>
          <span className="grow">{run.question}</span>
        </div>

        <div className="graph-arrow" aria-hidden>
          <ArrowDown size={14} />
        </div>

        <div className="graph-node">
          <div className="graph-answer">
            <div>
              <div className="row-meta" style={{ marginBottom: 3 }}>
                Answer · {modeLabel(run.provider, model)}
              </div>
              <p className="graph-answer-text">
                {run.answer.replace(/\s+/g, ' ').slice(0, 220)}
                {run.answer.length > 220 ? '…' : ''}
              </p>
            </div>
            <StatusBadge status={run.reliability.status} />
          </div>
        </div>

        {claims.length ? (
          <div className="graph-trunk">
            <div className="row-wrap" style={{ gap: 6 }}>
              <Badge tone="accent" dot>
                {claims.length} claims
              </Badge>
              <span className="note">
                Each claim is linked to the single strongest matching passage returned for this run.
              </span>
            </div>

            {shown.map((claim, index) => {
              const chunk = claim.evidence;
              return (
                <div className="graph-branch" key={`${claim.claim.slice(0, 24)}-${index}`}>
                  <button
                    type="button"
                    className={`graph-claim ${index === selected ? 'selected' : ''}`}
                    onClick={() => setSelected(index)}
                    aria-pressed={index === selected}
                  >
                    <span className="graph-claim-meta">
                      <span className="mono">#{index + 1}</span>
                      <StatusBadge status={claim.label.toUpperCase()} />
                      <span className="right mono">{claim.support_ratio.toFixed(2)}</span>
                    </span>
                    <span className="graph-claim-text">{claim.claim}</span>
                  </button>

                  <span className="graph-link" aria-hidden>
                    <span>
                      <ArrowRight size={11} />
                    </span>
                  </span>

                  <div className="graph-evidence">
                    <div className="graph-evidence-head">
                      <FileText size={11} aria-hidden />
                      {chunk ? chunk.document_name : 'No supporting passage'}
                      {chunk?.page ? ` · p.${chunk.page}` : ''}
                    </div>
                    <p>
                      {chunk
                        ? chunk.text
                        : 'No retrieved chunk shared meaningful terms with this claim.'}
                    </p>
                    {chunk ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ justifySelf: 'start', paddingLeft: 0 }}
                        onClick={() =>
                          setExplorer({ documentId: chunk.document_id, chunkId: chunk.chunk_id })
                        }
                      >
                        Inspect source
                        <ExternalLink size={11} aria-hidden />
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}

            {claims.length > VISIBLE_CLAIMS ? (
              <div style={{ paddingLeft: 4 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setExpanded((value) => !value)}
                  aria-expanded={expanded}
                >
                  <ChevronDown size={13} aria-hidden />
                  {expanded ? 'Show fewer claims' : `Show all ${claims.length} claims`}
                </button>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="notice" style={{ marginTop: 14 }}>
            <ShieldAlert size={14} aria-hidden />
            <div>
              <b>No claim graph for this run.</b> The pipeline returned an abstention or conflict
              decision, so no answer claims exist to attribute. The decision is recorded with the
              retrieved evidence above.
            </div>
          </div>
        )}

        {active ? (
          <div className="graph-inspector">
            <div className="claim-head">
              <span className="mono">Claim #{selected + 1}</span>
              <StatusBadge status={active.label.toUpperCase()} />
              <span className="right mono">overlap {active.support_ratio.toFixed(3)}</span>
            </div>
            <p className="claim-text">{active.claim}</p>
            {evidence ? (
              <>
                <div className="evidence" style={{ marginTop: 0 }}>
                  <b>
                    {evidence.document_name}
                    {evidence.page ? ` · page ${evidence.page}` : ' · page not available'}
                  </b>
                  <div style={{ marginTop: 4 }}>{evidence.text}</div>
                </div>
                <div className="row-wrap" style={{ marginTop: 10 }}>
                  <span className="chip">
                    Method <b>{evidence.retrieval_method ?? 'lexical'}</b>
                  </span>
                  <span className="chip">
                    Rank <b>#{evidence.rank ?? '—'}</b>
                  </span>
                  <span className="chip">
                    Retrieval score <b>{evidence.score.toFixed(3)}</b>
                  </span>
                  {typeof evidence.lexical_score === 'number' ? (
                    <span className="chip">
                      Lexical <b>{evidence.lexical_score.toFixed(3)}</b>
                    </span>
                  ) : null}
                  {typeof evidence.bm25_score === 'number' ? (
                    <span className="chip">
                      BM25 <b>{evidence.bm25_score.toFixed(2)}</b>
                    </span>
                  ) : null}
                  {typeof evidence.semantic_score === 'number' ? (
                    <span className="chip">
                      Semantic <b>{evidence.semantic_score.toFixed(3)}</b>
                    </span>
                  ) : null}
                  {typeof evidence.hybrid_score === 'number' ? (
                    <span className="chip">
                      Hybrid RRF <b>{evidence.hybrid_score.toFixed(4)}</b>
                    </span>
                  ) : null}
                  {typeof evidence.rerank_score === 'number' ? (
                    <span className="chip">
                      Rerank logit <b>{evidence.rerank_score.toFixed(2)}</b>
                    </span>
                  ) : null}
                  {evidence.component_ranks ? (
                    <span className="chip">
                      Component ranks{' '}
                      <b>
                        L {evidence.component_ranks.lexical ?? '—'} · B{' '}
                        {evidence.component_ranks.bm25 ?? '—'} · S{' '}
                        {evidence.component_ranks.semantic ?? '—'}
                      </b>
                    </span>
                  ) : null}
                </div>
              </>
            ) : (
              <div className="graph-inspector-evidence">
                No retrieved passage supports this claim. It is reported as unsupported rather than
                silently accepted.
              </div>
            )}
          </div>
        ) : null}
      </div>

      {explorer ? (
        <DocumentExplorer
          documentId={explorer.documentId}
          highlightChunkId={explorer.chunkId}
          onClose={() => setExplorer(null)}
        />
      ) : null}
    </>
  );
}
