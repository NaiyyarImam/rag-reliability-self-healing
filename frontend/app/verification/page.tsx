'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import {
  ChevronDown,
  ExternalLink,
  FileSearch,
  FileText,
  GitBranch,
  Scale,
  ShieldCheck,
} from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  Notice,
  PageHeader,
  StatusBadge,
} from '../../components/ui';
import { EvidenceGraph } from '../../components/evidence-graph';
import { ReliabilityScorecard } from '../../components/reliability-scorecard';
import { DocumentExplorer } from '../../components/document-explorer';
import { useWorkspace } from '../../components/workspace-provider';
import { percent } from '../../lib/format';
import type { ClaimEvidenceLink, ClaimRecord, ClaimStatus } from '../../lib/types';

const TABS: { id: 'ALL' | ClaimStatus; label: string }[] = [
  { id: 'ALL', label: 'All' },
  { id: 'SUPPORTED', label: 'Supported' },
  { id: 'CONTRADICTED', label: 'Contradicted' },
  { id: 'INSUFFICIENT', label: 'Insufficient' },
];

const PAGE_SIZE = 10;

function strengthTone(value: number): 'success' | 'warn' | 'danger' {
  if (value >= 0.75) return 'success';
  if (value >= 0.45) return 'warn';
  return 'danger';
}

function bestEvidence(claim: ClaimRecord): ClaimEvidenceLink | null {
  return claim.supporting_evidence[0] ?? claim.contradicting_evidence[0] ?? null;
}

function EvidenceRow({
  link,
  onOpen,
  selected,
  onSelect,
}: {
  link: ClaimEvidenceLink;
  onOpen: (documentId: string, chunkId: string) => void;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <div className={`claim-evidence-item ${selected ? 'selected' : ''}`}>
      <button type="button" className="claim-evidence-main" onClick={onSelect} aria-pressed={selected}>
        <span className="claim-evidence-doc">
          <FileText size={11} aria-hidden />
          {link.document_name}
          {link.page ? ` · page ${link.page}` : ' · page not recorded'}
        </span>
        <span className="row-wrap" style={{ gap: 5 }}>
          <span className="chip">
            Method <b>{link.retrieval_method ?? 'not recorded'}</b>
          </span>
          <span className="chip">
            Rank <b>{link.rank ?? '—'}</b>
          </span>
          <span className="chip">
            Score <b>{link.score.toFixed(3)}</b>
          </span>
          {typeof link.coverage === 'number' ? (
            <span className="chip">
              Coverage <b>{percent(link.coverage)}</b>
            </span>
          ) : null}
          {link.version ? (
            <span className="chip">
              Version <b>{link.version.label}</b>
            </span>
          ) : null}
        </span>
        <span className="claim-evidence-text">{link.text}</span>
        {link.reason ? <span className="claim-evidence-reason">{link.reason}</span> : null}
      </button>
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => onOpen(link.document_id, link.chunk_id)}
      >
        Open source
        <ExternalLink size={11} aria-hidden />
      </button>
    </div>
  );
}

export default function VerificationPage() {
  const { lastRun, settings } = useWorkspace();
  const [tab, setTab] = useState<'ALL' | ClaimStatus>('ALL');
  const [selectedClaimId, setSelectedClaimId] = useState<string | null>(null);
  const [selectedEvidenceId, setSelectedEvidenceId] = useState<string | null>(null);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [explorer, setExplorer] = useState<{ documentId: string; chunkId: string } | null>(null);

  const claims = lastRun?.claims ?? [];
  const counts = useMemo(
    () => ({
      ALL: claims.length,
      SUPPORTED: claims.filter((claim) => claim.status === 'SUPPORTED').length,
      CONTRADICTED: claims.filter((claim) => claim.status === 'CONTRADICTED').length,
      INSUFFICIENT: claims.filter((claim) => claim.status === 'INSUFFICIENT').length,
    }),
    [claims],
  );
  const filtered = tab === 'ALL' ? claims : claims.filter((claim) => claim.status === tab);
  const shown = filtered.slice(0, visible);
  const selected =
    claims.find((claim) => claim.id === selectedClaimId) ?? filtered[0] ?? claims[0] ?? null;
  const evidenceRows = selected
    ? [...selected.supporting_evidence, ...selected.contradicting_evidence]
    : [];
  const activeEvidence = evidenceRows.find((row) => row.chunk_id === selectedEvidenceId) ?? evidenceRows[0] ?? null;
  const conflicts = lastRun?.evidence_conflicts ?? [];
  const contradictions = conflicts.filter((conflict) => conflict.is_contradiction);
  const versions = conflicts.filter((conflict) => !conflict.is_contradiction);
  const summary = lastRun?.claim_summary;
  const openSource = (documentId: string, chunkId: string) => setExplorer({ documentId, chunkId });

  const chooseClaim = (claim: ClaimRecord) => {
    setSelectedClaimId(claim.id);
    setSelectedEvidenceId(null);
  };

  return (
    <>
      <PageHeader
        eyebrow="Claim-level reliability"
        title="Claim verification"
        description="The answer is decomposed into atomic claims. Each claim is checked independently against retrieved passages and reported as supported, contradicted or insufficient — with its evidence, page and verification method."
        actions={
          lastRun ? (
            <div className="row-wrap">
              <StatusBadge status={lastRun.reliability.status} />
              <Badge tone={lastRun.restored ? 'neutral' : 'accent'}>
                {lastRun.restored ? 'Restored from database' : 'Latest run'}
              </Badge>
            </div>
          ) : null
        }
      />

      {!lastRun ? (
        <Card>
          <EmptyState
            icon={ShieldCheck}
            title="No verification results yet"
            description="Ask a question first. Claims, evidence links and their verification results are stored in the database and appear here."
          >
            <Link href="/workspace" className="btn btn-secondary btn-sm">
              Ask a question
            </Link>
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="split">
            <Card
              className="rise"
              title="Answer claims"
              description={lastRun.question}
              actions={
                <Link href="/workspace" className="btn btn-ghost btn-sm">
                  Ask another
                </Link>
              }
              bodyClassName="section-gap"
            >
              <div className="claim-tabs" role="tablist" aria-label="Filter claims by status">
                {TABS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={tab === item.id}
                    className={`claim-tab ${tab === item.id ? 'selected' : ''}`}
                    onClick={() => {
                      setTab(item.id);
                      setVisible(PAGE_SIZE);
                    }}
                  >
                    {item.label}
                    <span className="mono">{counts[item.id]}</span>
                  </button>
                ))}
              </div>

              {claims.length ? (
                shown.length ? (
                  <>
                    <div className="claim-list">
                      {shown.map((claim) => {
                        const evidence = bestEvidence(claim);
                        const active = selected?.id === claim.id;
                        return (
                          <button
                            type="button"
                            key={claim.id}
                            className={`claim-card ${active ? 'selected' : ''} status-${claim.status.toLowerCase()}`}
                            onClick={() => chooseClaim(claim)}
                            aria-pressed={active}
                          >
                            <span className="claim-card-head">
                              <span className="mono">#{claim.index}</span>
                              <StatusBadge status={claim.status} />
                              <Badge tone={strengthTone(claim.evidence_strength)}>
                                evidence strength {percent(claim.evidence_strength)}
                              </Badge>
                              <span className="right mono claim-card-method">{claim.method}</span>
                            </span>
                            <span className="claim-card-text">{claim.text}</span>
                            <span className="claim-card-foot">
                              {evidence ? (
                                <>
                                  <FileText size={11} aria-hidden />
                                  {evidence.document_name}
                                  {evidence.page ? ` · page ${evidence.page}` : ' · page not recorded'}
                                  <span className="mono">
                                    rank {evidence.rank ?? '—'} · {evidence.retrieval_method ?? 'method n/a'}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <FileSearch size={11} aria-hidden />
                                  No retrieved passage met the evidence threshold for this claim.
                                </>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {filtered.length > visible ? (
                      <div className="row-center" style={{ marginTop: 10 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => setVisible((value) => value + PAGE_SIZE)}
                        >
                          <ChevronDown size={13} aria-hidden />
                          Show {Math.min(PAGE_SIZE, filtered.length - visible)} more of {filtered.length}
                        </button>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <EmptyState
                    icon={FileSearch}
                    title={`No ${tab.toLowerCase()} claims`}
                    description="This run has no claims in the selected status. Switch tabs to inspect the stored results."
                  />
                )
              ) : (
                <EmptyState
                  icon={ShieldCheck}
                  title="No answer claims"
                  description="The run ended in an abstention or conflict decision, so no answer claims were generated. That is the intended behaviour when evidence is insufficient."
                >
                  <Link href="/recovery" className="btn btn-secondary btn-sm">
                    Inspect the decision
                  </Link>
                </EmptyState>
              )}
              {lastRun.restored ? (
                <p className="note" style={{ marginTop: 12 }}>
                  Restored from persisted claim rows. Retrieval-time context checks are not stored,
                  so they are hidden rather than reconstructed.
                </p>
              ) : null}
            </Card>

            <div className="stack">
              {lastRun ? (
                <Card
                  className="rise rise-1"
                  title="Reliability scorecard"
                  description="Computed from this run's stored claim results."
                >
                  <ReliabilityScorecard run={lastRun} bound={settings?.max_recovery_attempts} />
                </Card>
              ) : null}

              <Card
                className="rise rise-2"
                title="Evidence inspector"
                description={selected ? `Claim #${selected.index}` : 'Select a claim to inspect its evidence.'}
              >
                {selected ? (
                  <div className="stack" style={{ gap: 12 }}>
                    <div className="claim-head">
                      <StatusBadge status={selected.status} />
                      <Badge tone={strengthTone(selected.evidence_strength)}>
                        strength {percent(selected.evidence_strength)}
                      </Badge>
                      <span className="right mono">{selected.method}</span>
                    </div>
                    <p className="claim-text">{selected.text}</p>
                    <p className="note">Source sentence: {selected.source_sentence}</p>
                    <p className="note">{selected.explanation}</p>

                    <div>
                      <div className="inspector-label">
                        Supporting evidence · {selected.supporting_evidence.length}
                      </div>
                      {selected.supporting_evidence.length ? (
                        selected.supporting_evidence.map((link) => (
                          <EvidenceRow
                            key={`s-${link.chunk_id}`}
                            link={link}
                            onOpen={openSource}
                            selected={activeEvidence?.chunk_id === link.chunk_id}
                            onSelect={() => setSelectedEvidenceId(link.chunk_id)}
                          />
                        ))
                      ) : (
                        <p className="note">No passage was strong enough to support this claim.</p>
                      )}
                    </div>

                    <div>
                      <div className="inspector-label">
                        Contradicting evidence · {selected.contradicting_evidence.length}
                      </div>
                      {selected.contradicting_evidence.length ? (
                        selected.contradicting_evidence.map((link) => (
                          <EvidenceRow
                            key={`c-${link.chunk_id}`}
                            link={link}
                            onOpen={openSource}
                            selected={activeEvidence?.chunk_id === link.chunk_id}
                            onSelect={() => setSelectedEvidenceId(link.chunk_id)}
                          />
                        ))
                      ) : (
                        <p className="note">No retrieved passage directly conflicts with this claim.</p>
                      )}
                    </div>

                    {selected.version_differences?.length ? (
                      <div>
                        <div className="inspector-label">Version differences</div>
                        {selected.version_differences.map((item) => (
                          <div className="conflict-version" key={item}>
                            {item}
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <p className="note">Choose a claim card to inspect its supporting and contradicting passages.</p>
                )}
              </Card>
            </div>
          </div>

          <Card
            className="rise rise-1"
            title="Evidence intelligence graph"
            description="Question → answer → claim → supporting/contradicting evidence → document → page. Every edge comes from the stored run."
            actions={
              <Badge tone="neutral">
                <GitBranch size={11} aria-hidden /> Claim attribution
              </Badge>
            }
            bodyClassName="section-gap"
          >
            {lastRun ? (
              <EvidenceGraph
                run={lastRun}
                model={settings?.ollama_model}
                selectedClaimId={selected?.id ?? null}
                onSelectClaim={(claim) => chooseClaim(claim)}
                onOpenSource={openSource}
              />
            ) : (
              <EmptyState
                icon={GitBranch}
                title="No evidence to map"
                description="After a question completes, its claims and the passages that support them are drawn here. Nothing is inferred without backend data."
              >
                <Link href="/workspace" className="btn btn-secondary btn-sm">
                  Run a question
                </Link>
              </EmptyState>
            )}
          </Card>

          <Card
            className="rise rise-2"
            title="Contradiction screen"
            description="Passage-to-passage comparisons. Different policy versions are reported as versions, not contradictions."
            actions={
              <Badge tone={contradictions.length ? 'danger' : 'neutral'}>
                {contradictions.length} contradiction{contradictions.length === 1 ? '' : 's'} ·{' '}
                {versions.length} version{versions.length === 1 ? '' : 's'}
              </Badge>
            }
            bodyClassName="section-gap"
          >
            {conflicts.length ? (
              <div className="conflict-list">
                {conflicts.map((conflict, index) => (
                  <div
                    className={`conflict-card ${conflict.is_contradiction ? 'is-contradiction' : 'is-version'}`}
                    key={`${conflict.left.chunk_id}-${conflict.right.chunk_id}-${index}`}
                  >
                    <div className="conflict-head">
                      <Badge tone={conflict.is_contradiction ? 'danger' : 'warn'} dot>
                        {conflict.is_contradiction ? 'Contradiction' : 'Version difference'}
                      </Badge>
                      <span className="mono">{conflict.kind}</span>
                      <span className="right mono">topic overlap {percent(conflict.topic_overlap)}</span>
                    </div>
                    <div className="conflict-grid">
                      {[conflict.left, conflict.right].map((side, sideIndex) => (
                        <div className="conflict-side" key={`${side.chunk_id}-${sideIndex}`}>
                          <div className="conflict-doc">
                            <FileText size={11} aria-hidden />
                            {side.document_name}
                            {side.page ? ` · page ${side.page}` : ''}
                          </div>
                          <div className="conflict-version">
                            {side.version.label} · effective {side.version.effective}
                            {side.version.session ? ` · session ${side.version.session}` : ''}
                          </div>
                          <div className="conflict-value mono">
                            {(sideIndex === 0 ? conflict.left_value : conflict.right_value) ?? 'no numeric value'}
                          </div>
                          <div className="row-wrap" style={{ gap: 5 }}>
                            <span className="chip">
                              Method <b>{side.retrieval_method ?? 'not recorded'}</b>
                            </span>
                            <span className="chip">
                              Rank <b>{side.rank ?? '—'}</b>
                            </span>
                          </div>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            style={{ justifySelf: 'start', paddingLeft: 0 }}
                            onClick={() => openSource(side.document_id, side.chunk_id)}
                          >
                            Open source
                            <ExternalLink size={11} aria-hidden />
                          </button>
                        </div>
                      ))}
                    </div>
                    <p className="note">
                      <Scale size={11} aria-hidden /> {conflict.reason}
                    </p>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                icon={Scale}
                title="No passage conflicts"
                description="The retrieved passages did not contain competing numbers, dates or policy versions for this run."
              />
            )}
          </Card>

          <Card
            className="rise rise-3"
            title="Verification method"
            description="What produced these results, and what they do not establish."
            bodyClassName="section-gap"
          >
            <div className="stack" style={{ gap: 12 }}>
              <div className="row-wrap">
                <span className="chip">
                  Method <b>{summary?.method ?? selected?.method ?? 'not recorded'}</b>
                </span>
                <span className="chip">
                  Decomposition <b>rule_based_atomic_v1</b>
                </span>
                <span className="chip">
                  Model-assisted claims <b>{summary?.assisted_claims ?? 0}</b>
                </span>
                <span className="chip">
                  Invalid citation ids{' '}
                  <b>{lastRun.restored ? 'not stored' : (summary?.invalid_citation_ids?.length ?? 0)}</b>
                </span>
              </div>
              <Notice>
                <b>Evidence-bound heuristic, not a correctness guarantee.</b> A claim is supported
                only when one retrieved passage covers at least 60% of its content terms and contains
                all of its numbers and years. Numeric disagreement with an on-topic passage for the
                same session is reported as contradicted. Keyword overlap alone is never treated as
                proof, and model confidence is never treated as factual correctness.
              </Notice>
              {summary?.model_error ? (
                <p className="note">
                  Model assist was unavailable for this run and the deterministic result was kept:{' '}
                  <span className="mono">{summary.model_error}</span>
                </p>
              ) : null}
              {summary?.invalid_citation_ids?.length ? (
                <p className="note">
                  The model cited ids that were not in the retrieved set; those citations were
                  discarded and are listed here as <span className="mono">{summary.invalid_citation_ids.join(', ')}</span>.
                </p>
              ) : null}
              {!lastRun.restored && lastRun.context_validation ? (
                <p className="note">
                  Context term coverage for this run:{' '}
                  {percent(lastRun.context_validation.query_term_coverage)} — a retrieval screen, not
                  a confidence score.
                </p>
              ) : null}
              <p className="note">
                Atomic claims are produced by deterministic clause rules. Enumerations and list
                fragments can remain grouped, and paraphrase, negation or implicit meaning can still
                be misread by the lexical verifier.
              </p>
            </div>
          </Card>
        </>
      )}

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
