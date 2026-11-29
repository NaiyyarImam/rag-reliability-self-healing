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
import type { AskResult, ClaimEvidenceLink, ClaimRecord } from '../lib/types';
import { Badge, StatusBadge } from './ui';

const VISIBLE_CLAIMS = 6;

function modeLabel(provider: string, model?: string | null): string {
  if (provider === 'ollama') return `Live LLM · ${model ?? 'configured model'}`;
  if (provider === 'deterministic_demo') return 'Deterministic demo · no inference';
  if (provider === 'stored') return 'Persisted run · reloaded from database';
  return 'No generation';
}

function EvidenceNode({
  link,
  role,
  onOpen,
}: {
  link: ClaimEvidenceLink;
  role: 'supporting' | 'contradicting';
  onOpen: (documentId: string, chunkId: string) => void;
}) {
  return (
    <div className={`graph-evidence ${role === 'contradicting' ? 'contradicting' : ''}`}>
      <div className="graph-evidence-head">
        <FileText size={11} aria-hidden />
        <span className="graph-edge-label">{role}</span>
        <span className="graph-node-pill">Document</span>
        {link.document_name}
      </div>
      <div className="graph-node-page">
        <span className="graph-node-pill">Page</span>
        {link.page ? `page ${link.page}` : 'page not recorded'}
        <span className="graph-node-pill" style={{ marginLeft: 6 }}>
          Chunk
        </span>
        <span className="mono">{link.chunk_id.slice(0, 10)}</span>
      </div>
      <p>{link.text}</p>
      <div className="row-wrap" style={{ gap: 5 }}>
        <span className="chip">
          Method <b>{link.retrieval_method ?? 'not recorded'}</b>
        </span>
        <span className="chip">
          Rank <b>{link.rank ?? '—'}</b>
        </span>
        <span className="chip">
          Score <b>{link.score.toFixed(3)}</b>
        </span>
      </div>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        style={{ justifySelf: 'start', paddingLeft: 0 }}
        onClick={() => onOpen(link.document_id, link.chunk_id)}
      >
        Open document & page
        <ExternalLink size={11} aria-hidden />
      </button>
    </div>
  );
}

/**
 * Claim → evidence → document → page graph built only from the API response.
 *
 * Document and page values are the stored chunk metadata; the method, rank and
 * score chips show what retrieval actually recorded. Nothing is synthesised for
 * signals the run did not produce.
 */
export function EvidenceGraph({
  run,
  model,
  selectedClaimId,
  onSelectClaim,
  onOpenSource,
}: {
  run: AskResult;
  model?: string | null;
  selectedClaimId?: string | null;
  onSelectClaim?: (claim: ClaimRecord) => void;
  onOpenSource?: (documentId: string, chunkId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  const claims = run.claims;
  const shown = expanded ? claims : claims.slice(0, VISIBLE_CLAIMS);
  const active = claims.find((claim) => claim.id === selectedClaimId) ?? claims[0] ?? null;

  if (!claims.length) {
    return (
      <div className="notice" style={{ marginTop: 4 }}>
        <ShieldAlert size={14} aria-hidden />
        <div>
          <b>No claim graph for this run.</b> The pipeline returned an abstention or conflict
          decision, so no answer claims exist to attribute. The decision is recorded with the
          retrieved evidence above.
        </div>
      </div>
    );
  }

  return (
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

      <div className="graph-trunk">
        <div className="row-wrap" style={{ gap: 6 }}>
          <Badge tone="accent" dot>
            {claims.length} claims
          </Badge>
          <span className="note">
            Each claim links to every retrieved passage that supports or contradicts it. Click a
            claim to open its inspector; click evidence to open the source page.
          </span>
        </div>

        {shown.map((claim) => {
          const isActive = active?.id === claim.id;
          const links = [
            ...claim.supporting_evidence.map((link) => ({ link, role: 'supporting' as const })),
            ...claim.contradicting_evidence.map((link) => ({ link, role: 'contradicting' as const })),
          ];
          return (
            <div className="graph-branch" key={claim.id}>
              <button
                type="button"
                className={`graph-claim ${isActive ? 'selected' : ''}`}
                onClick={() => onSelectClaim?.(claim)}
                aria-pressed={isActive}
              >
                <span className="graph-claim-meta">
                  <span className="mono">#{claim.index}</span>
                  <StatusBadge status={claim.status} />
                  <span className="right mono">{claim.evidence_strength.toFixed(3)}</span>
                </span>
                <span className="graph-claim-text">{claim.text}</span>
                <span className="graph-claim-meta">
                  <span className="mono">
                    {claim.supporting_evidence.length} supporting ·{' '}
                    {claim.contradicting_evidence.length} contradicting
                  </span>
                </span>
              </button>

              <span className="graph-link" aria-hidden>
                <span>
                  <ArrowRight size={11} />
                </span>
              </span>

              <div className="graph-evidence-stack">
                {links.length ? (
                  links.map(({ link, role }, index) =>
                    index < 2 ? (
                      <EvidenceNode
                        key={`${role}-${link.chunk_id}`}
                        link={link}
                        role={role}
                        onOpen={(documentId, chunkId) => onOpenSource?.(documentId, chunkId)}
                      />
                    ) : null,
                  )
                ) : (
                  <div className="graph-evidence empty">
                    <div className="graph-evidence-head">
                      <FileText size={11} aria-hidden />
                      No validated evidence
                    </div>
                    <p>
                      No retrieved passage met the support or contradiction threshold. The claim is
                      reported as insufficient rather than silently accepted.
                    </p>
                  </div>
                )}
                {links.length > 2 ? (
                  <span className="note">+{links.length - 2} more in the evidence inspector</span>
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
    </div>
  );
}
