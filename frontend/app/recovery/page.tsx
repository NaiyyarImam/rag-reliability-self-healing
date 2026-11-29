'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Database,
  FileText,
  History,
  RefreshCw,
  Search,
  ShieldCheck,
  Target,
  Timer,
  XCircle,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingLines,
  Notice,
  PageHeader,
  StatCard,
  StatusBadge,
} from '../../components/ui';
import { useWorkspace } from '../../components/workspace-provider';
import { api } from '../../lib/api';
import { errorMessage, formatDateTime } from '../../lib/format';
import type {
  ClaimEvidenceLink,
  ClaimRecord,
  RecoveryAttemptRecord,
  RecoveryRunSummary,
  RecoveryView,
} from '../../lib/types';

const DECISION_TONES: Record<string, 'success' | 'warn' | 'danger' | 'neutral'> = {
  RETURN: 'success',
  RECOVER: 'warn',
  ABSTAIN: 'danger',
};

function decisionTone(decision?: string | null) {
  return DECISION_TONES[decision ?? ''] ?? 'neutral';
}

function cleanText(value: string | undefined | null) {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

function evidenceLabel(evidence: ClaimEvidenceLink) {
  const page = evidence.page == null ? 'page unknown' : `page ${evidence.page}`;
  return `${evidence.document_name || 'Unknown document'} · ${page}`;
}

function evidenceVersion(evidence: ClaimEvidenceLink) {
  const version = evidence.version;
  if (!version) return null;
  return [version.label, version.effective ? `effective ${version.effective}` : '']
    .filter(Boolean)
    .join(' · ');
}

function EvidenceRow({
  evidence,
  tone,
  open,
  onToggle,
}: {
  evidence: ClaimEvidenceLink;
  tone: 'support' | 'conflict' | 'new' | 'old' | 'neutral';
  open: boolean;
  onToggle: () => void;
}) {
  const toneClass = tone === 'support' ? 'evidence-support' : tone === 'conflict' ? 'evidence-conflict' : 'evidence-neutral';
  return (
    <div className={`recovery-evidence ${toneClass}`}>
      <div className="recovery-evidence-head">
        <FileText size={13} aria-hidden />
        <button type="button" className="recovery-evidence-link" onClick={onToggle} aria-expanded={open}>
          {evidenceLabel(evidence)}
        </button>
        {evidence.score != null ? <Badge tone="neutral">{Number(evidence.score).toFixed(2)}</Badge> : null}
        <ChevronDown size={13} className={open ? 'rotate-180' : ''} aria-hidden />
      </div>
      {evidenceVersion(evidence) ? <div className="row-meta">{evidenceVersion(evidence)}</div> : null}
      {open ? <p className="recovery-quote">{cleanText(evidence.text)}</p> : null}
    </div>
  );
}

function AttemptCard({
  attempt,
  expanded,
  onToggle,
  openEvidence,
  onEvidence,
}: {
  attempt: RecoveryAttemptRecord;
  expanded: boolean;
  onToggle: () => void;
  openEvidence: string | null;
  onEvidence: (key: string) => void;
}) {
  const before = attempt.before as Partial<ClaimRecord>;
  const after = attempt.after as Partial<ClaimRecord>;
  const added = attempt.retrieved.filter((row) => row.added);
  const duplicates = attempt.retrieved.filter((row) => row.duplicate);
  const reinspection = [
    ...(after.supporting_evidence ?? []).map((row) => ({ row, tone: 'support' as const })),
    ...(after.contradicting_evidence ?? []).map((row) => ({ row, tone: 'conflict' as const })),
  ];

  return (
    <div className={`recovery-attempt ${attempt.recovered ? 'is-recovered' : 'is-failed'}`}>
      <button type="button" className="recovery-attempt-head" onClick={onToggle} aria-expanded={expanded}>
        <span className={`recovery-node ${attempt.recovered ? 'ok' : 'warn'}`}>{attempt.attempt_number}</span>
        <span className="grow recovery-attempt-title">
          <span className="row-title">
            Claim {before.index ?? '—'}: {cleanText(attempt.claim_text)}
          </span>
          <span className="row-meta">
            {attempt.trigger_status} → {attempt.after_status} · {attempt.retrieval_mode} · {Math.round(attempt.duration_ms)} ms
          </span>
        </span>
        <Badge tone={attempt.recovered ? 'success' : 'danger'} dot>
          {attempt.decision}
        </Badge>
        {expanded ? <ChevronDown size={15} aria-hidden /> : <ChevronRight size={15} aria-hidden />}
      </button>

      {expanded ? (
        <div className="recovery-attempt-body">
          <div className="recovery-metrics">
            <div>
              <span className="stat-label">Before</span>
              <strong>{before.status ?? attempt.before_status}</strong>
              <span className="row-meta">strength {Number(attempt.before_strength).toFixed(3)}</span>
            </div>
            <ArrowRight size={16} aria-hidden />
            <div>
              <span className="stat-label">After</span>
              <strong>{after.status ?? attempt.after_status}</strong>
              <span className="row-meta">strength {Number(attempt.after_strength).toFixed(3)}</span>
            </div>
            <div>
              <span className="stat-label">Added / excluded</span>
              <strong>
                {added.length} new · {duplicates.length} duplicate
              </strong>
              <span className="row-meta">{attempt.failure_reason ?? 'claim became return-eligible'}</span>
            </div>
          </div>

          <div className="recovery-query">
            <div className="recovery-section-label">
              <Search size={13} aria-hidden /> Reformulated query
              <Badge tone="neutral">{attempt.query_strategy.replaceAll('_', ' ')}</Badge>
            </div>
            <p className="mono">{attempt.query}</p>
            <div className="row-meta">
              Budget at this attempt: {attempt.budget.attempts_used}/{attempt.budget.max_attempts} attempts ·{' '}
              {attempt.budget.chunks_added}/{attempt.budget.max_chunks} chunks · {attempt.budget.max_seconds}s limit
            </div>
          </div>

          <div className="recovery-section-label">
            <Database size={13} aria-hidden /> Retrieved evidence
          </div>
          {attempt.retrieved.length ? (
            <div className="recovery-evidence-list">
              {attempt.retrieved.map((row, index) => {
                const key = `${attempt.id}-retrieved-${row.chunk_id}-${index}`;
                return (
                  <EvidenceRow
                    key={key}
                    evidence={row}
                    tone={row.added ? 'new' : row.duplicate ? 'old' : 'neutral'}
                    open={openEvidence === key}
                    onToggle={() => onEvidence(key)}
                  />
                );
              })}
            </div>
          ) : (
            <p className="note">The retrieval call returned no passages.</p>
          )}

          <div className="recovery-section-label">
            <ShieldCheck size={13} aria-hidden /> Re-verified against original + new evidence
          </div>
          {reinspection.length ? (
            <div className="recovery-evidence-list">
              {reinspection.map(({ row, tone }, index) => {
                const key = `${attempt.id}-after-${row.chunk_id}-${index}`;
                return (
                  <EvidenceRow
                    key={key}
                    evidence={row}
                    tone={tone}
                    open={openEvidence === key}
                    onToggle={() => onEvidence(key)}
                  />
                );
              })}
            </div>
          ) : (
            <p className="note">No passage was attached to the claim after recovery; the claim remains unsupported.</p>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ContradictionPanel({ claims, hardConflicts }: { claims: ClaimRecord[]; hardConflicts: NonNullable<RecoveryView['decision']>['hard_conflicts'] }) {
  const contradicted = claims.filter((claim) => claim.status === 'CONTRADICTED');
  const hasConflict = contradicted.length > 0 || (hardConflicts?.length ?? 0) > 0;
  if (!hasConflict) {
    return (
      <EmptyState
        icon={ShieldCheck}
        title="No contradiction recorded"
        description="Every stored claim was either supported or insufficient. No conflicting sides were silently merged."
      />
    );
  }

  return (
    <div className="stack" style={{ gap: 14 }}>
      {contradicted.map((claim) => (
        <div className="contradiction-card" key={claim.id}>
          <div className="row-wrap" style={{ marginBottom: 8 }}>
            <Badge tone="danger" dot>
              Claim {claim.index} contradicted
            </Badge>
            <Badge tone="neutral">strength {Number(claim.evidence_strength).toFixed(3)}</Badge>
          </div>
          <p className="recovery-claim-text">{claim.text}</p>
          <p className="note">{claim.explanation}</p>
          <div className="contradiction-sides">
            <div>
              <div className="recovery-section-label">
                <Check size={13} aria-hidden /> Supporting side
              </div>
              {claim.supporting_evidence.length ? (
                claim.supporting_evidence.map((row) => (
                  <div className="recovery-mini-evidence" key={`support-${row.chunk_id}`}>
                    <div className="row-title">{evidenceLabel(row)}</div>
                    {evidenceVersion(row) ? <div className="row-meta">{evidenceVersion(row)}</div> : null}
                    <p className="recovery-quote">{cleanText(row.text)}</p>
                  </div>
                ))
              ) : (
                <p className="note">No supporting passage.</p>
              )}
            </div>
            <div>
              <div className="recovery-section-label">
                <XCircle size={13} aria-hidden /> Conflicting side
              </div>
              {claim.contradicting_evidence.length ? (
                claim.contradicting_evidence.map((row) => (
                  <div className="recovery-mini-evidence" key={`conflict-${row.chunk_id}`}>
                    <div className="row-title">{evidenceLabel(row)}</div>
                    {evidenceVersion(row) ? <div className="row-meta">{evidenceVersion(row)}</div> : null}
                    <p className="recovery-quote">{cleanText(row.text)}</p>
                  </div>
                ))
              ) : (
                <p className="note">No conflicting passage.</p>
              )}
            </div>
          </div>
          {claim.version_differences?.length ? (
            <p className="note" style={{ marginTop: 10 }}>
              Version note: {claim.version_differences.join(' ')} A different effective version is not, by itself, a
              contradiction.
            </p>
          ) : null}
        </div>
      ))}

      {(hardConflicts ?? []).map((conflict, index) => (
        <div className="contradiction-card" key={`hard-${index}`}>
          <Badge tone="danger" dot>
            Evidence conflict
          </Badge>
          <p className="note" style={{ marginTop: 8 }}>{conflict.reason}</p>
          <div className="contradiction-sides" style={{ marginTop: 8 }}>
            <div className="recovery-mini-evidence">
              <div className="row-title">{conflict.left.document_name}</div>
              <div className="row-meta">
                page {conflict.left.page ?? 'unknown'} · {conflict.left_value ?? 'value unknown'}
              </div>
            </div>
            <div className="recovery-mini-evidence">
              <div className="row-title">{conflict.right.document_name}</div>
              <div className="row-meta">
                page {conflict.right.page ?? 'unknown'} · {conflict.right_value ?? 'value unknown'}
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export default function RecoveryPage() {
  const { settings } = useWorkspace();
  const [view, setView] = useState<RecoveryView | null>(null);
  const [runs, setRuns] = useState<RecoveryRunSummary[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attemptFilter, setAttemptFilter] = useState('all');
  const [claimFilter, setClaimFilter] = useState('unresolved');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [openEvidence, setOpenEvidence] = useState<string | null>(null);

  async function loadInitial() {
    setLoading(true);
    setError(null);
    try {
      const [latest, recent] = await Promise.all([api.recoveryLatest(), api.recoveryRuns()]);
      setView(latest.run ? latest : null);
      setRuns(recent);
      setSelectedId(latest.run?.id ?? recent[0]?.id ?? '');
      setExpanded(latest.attempts[0]?.id ?? null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadInitial();
  }, []);

  async function loadRun(id: string) {
    if (!id) return;
    setRefreshing(true);
    setError(null);
    try {
      const next = await api.runRecovery(id);
      setView(next);
      setSelectedId(id);
      setExpanded(next.attempts[0]?.id ?? null);
      setOpenEvidence(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRefreshing(false);
    }
  }

  async function refresh() {
    if (selectedId) {
      await loadRun(selectedId);
      return;
    }
    await loadInitial();
  }

  const attempts = view?.attempts ?? [];
  const filteredAttempts = attempts.filter((attempt) => {
    if (attemptFilter === 'all') return true;
    if (attemptFilter === 'recovered') return attempt.recovered;
    if (attemptFilter === 'failed') return !attempt.recovered;
    return attempt.trigger_status === attemptFilter;
  });
  const claims = view?.claims ?? [];
  const unresolvedClaims = claims.filter((claim) => claim.status !== 'SUPPORTED');
  const filteredClaims = unresolvedClaims.filter((claim) => {
    if (claimFilter === 'unresolved') return true;
    return claim.status === claimFilter;
  });
  const decision = view?.decision;
  const budget = decision?.budget ?? attempts[attempts.length - 1]?.budget;
  const successful = attempts.filter((attempt) => attempt.recovered).length;
  const failed = attempts.length - successful;
  const bound = settings?.max_recovery_attempts ?? budget?.max_attempts ?? 0;
  const selectedRun = runs.find((run) => run.id === selectedId);

  const claimOptions = useMemo(
    () => Array.from(new Set(unresolvedClaims.map((claim) => claim.status))),
    [unresolvedClaims],
  );

  if (loading) {
    return (
      <>
        <PageHeader
          eyebrow="Reliability · CP3-D"
          title="Recovery monitor"
          description="Loading persisted recovery attempts and final decisions from the backend."
        />
        <div className="card">
          <LoadingLines lines={7} />
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        eyebrow="Reliability · CP3-D"
        title="Recovery monitor"
        description="Claim-specific retrieval, before/after verification and the final decision — read directly from stored run records. Nothing on this page is simulated."
        actions={
          <>
            <Badge tone={decisionTone(decision?.decision)} dot>
              {decision?.decision ?? 'No decision stored'}
            </Badge>
            <Button variant="secondary" icon={RefreshCw} loading={refreshing} onClick={() => void refresh()}>
              Refresh records
            </Button>
          </>
        }
      />

      {error ? <div style={{ marginBottom: 16 }}><ErrorState message={error} onRetry={() => void refresh()} /></div> : null}

      <div className="stat-grid">
        <StatCard
          label="Attempts"
          value={attempts.length}
          icon={Target}
          note={`${filteredAttempts.length} shown · shared bound ${bound}`}
        />
        <StatCard
          label="Recovered claims"
          value={successful}
          icon={ShieldCheck}
          note={`${failed} failed attempt${failed === 1 ? '' : 's'}`}
        />
        <StatCard
          label="Budget remaining"
          value={budget ? `${budget.remaining_attempts} / ${budget.remaining_chunks}` : '—'}
          icon={Timer}
          note={budget ? 'attempts / unique chunks' : 'No recovery record'}
        />
        <StatCard
          label="Final decision"
          value={decision?.decision ?? '—'}
          icon={decision?.decision === 'RETURN' ? Check : decision?.decision === 'ABSTAIN' ? XCircle : History}
          note={decision ? `${decision.claim_outcomes.length} claim outcome${decision.claim_outcomes.length === 1 ? '' : 's'}` : 'This run predates CP3-D'}
        />
      </div>

      <div className="split" style={{ marginTop: 16 }}>
        <div className="stack">
          <Card
            title="Recovery timeline"
            description="One row per persisted attempt. Expand an attempt to inspect the reformulated query, new passages and the before/after verification."
            actions={
              <select
                id="recovery-run"
                className="select"
                aria-label="Choose a stored run"
                value={selectedId}
                onChange={(event) => void loadRun(event.target.value)}
              >
                {runs.map((run) => (
                  <option value={run.id} key={run.id}>
                    {run.decision ?? 'legacy'} · {run.question.slice(0, 52)}
                  </option>
                ))}
              </select>
            }
          >
            {view?.run ? (
              <>
                <div className="recovery-run-head">
                  <div className="grow">
                    <div className="row-title">{view.run.question}</div>
                    <div className="row-meta">
                      {formatDateTime(view.run.created_at)} · {view.run.id.slice(0, 8)} · status {view.run.status}
                    </div>
                  </div>
                  <StatusBadge status={view.run.status} />
                </div>
                <div className="form-grid" style={{ marginBottom: 12 }}>
                  <div className="field">
                    <label className="label" htmlFor="attempt-filter">Attempt filter</label>
                    <select
                      id="attempt-filter"
                      className="select"
                      value={attemptFilter}
                      onChange={(event) => setAttemptFilter(event.target.value)}
                    >
                      <option value="all">All attempts</option>
                      <option value="recovered">Recovered</option>
                      <option value="failed">Not recovered</option>
                      <option value="INSUFFICIENT">Triggered by insufficient</option>
                      <option value="CONTRADICTED">Triggered by contradiction</option>
                      <option value="SUPPORTED">Supported below threshold</option>
                    </select>
                  </div>
                  <div className="field">
                    <label className="label" htmlFor="claim-filter">Claim filter</label>
                    <select
                      id="claim-filter"
                      className="select"
                      value={claimFilter}
                      onChange={(event) => setClaimFilter(event.target.value)}
                    >
                      <option value="unresolved">All unresolved</option>
                      {claimOptions.map((status) => (
                        <option value={status} key={status}>{status}</option>
                      ))}
                    </select>
                  </div>
                </div>

                {filteredAttempts.length ? (
                  <div className="recovery-timeline">
                    {filteredAttempts.map((attempt) => (
                      <AttemptCard
                        key={attempt.id}
                        attempt={attempt}
                        expanded={expanded === attempt.id}
                        onToggle={() => setExpanded((current) => (current === attempt.id ? null : attempt.id))}
                        openEvidence={openEvidence}
                        onEvidence={(key) => setOpenEvidence((current) => (current === key ? null : key))}
                      />
                    ))}
                  </div>
                ) : (
                  <EmptyState
                    icon={RefreshCw}
                    title={attempts.length ? 'No attempts match this filter' : 'No claim recovery was needed'}
                    description={
                      attempts.length
                        ? 'Choose another attempt filter to see stored records.'
                        : 'The final decision was reached without a persisted claim-recovery attempt. That is a real outcome, not a hidden retry.'
                    }
                  >
                    {attempts.length ? (
                      <Button variant="secondary" size="sm" onClick={() => setAttemptFilter('all')}>
                        Clear attempt filter
                      </Button>
                    ) : null}
                  </EmptyState>
                )}
              </>
            ) : (
              <EmptyState
                icon={RefreshCw}
                title="No persisted run yet"
                description="Ask a question in the workspace. Only actual backend records appear here."
              >
                <Link href="/workspace" className="btn btn-secondary btn-sm">Ask a question</Link>
              </EmptyState>
            )}
          </Card>

          <Card
            title="Claim outcomes"
            description="Unsupported or contradicted claims retained after the final decision. Supported claims are omitted by this filter."
          >
            {view?.run ? (
              filteredClaims.length ? (
                <div className="stack" style={{ gap: 10 }}>
                  {filteredClaims.map((claim) => (
                    <div className="recovery-claim-row" key={claim.id}>
                      <div className="row-wrap">
                        <StatusBadge status={claim.status} />
                        <Badge tone="neutral">claim {claim.index}</Badge>
                        <Badge tone="neutral">strength {Number(claim.evidence_strength).toFixed(3)}</Badge>
                      </div>
                      <p className="recovery-claim-text">{claim.text}</p>
                      <p className="note">{claim.explanation}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={Check}
                  title="No unresolved claims"
                  description="Every stored claim met the configured evidence threshold for this run."
                />
              )
            ) : (
              <p className="note">Choose a stored run to inspect its claim outcomes.</p>
            )}
          </Card>

          <Card
            title="Contradiction handling"
            description="Supporting and conflicting passages are shown side by side. The engine never picks one side for you."
          >
            <ContradictionPanel claims={claims} hardConflicts={decision?.hard_conflicts} />
          </Card>
        </div>

        <div className="stack">
          <Card title="Final decision" description="The stored reason and claim-level evidence trail for this run.">
            {decision ? (
              <div className="stack" style={{ gap: 14 }}>
                <div className="row-wrap">
                  <Badge tone={decisionTone(decision.decision)} dot>
                    {decision.decision}
                  </Badge>
                  {decision.created_at ? <Badge tone="neutral">{formatDateTime(decision.created_at)}</Badge> : null}
                </div>
                <p className="recovery-decision-reason">{decision.reason}</p>
                <div className="recovery-section-label">
                  <History size={13} aria-hidden /> Claim outcomes
                </div>
                {decision.claim_outcomes.length ? (
                  <div className="list">
                    {decision.claim_outcomes.map((outcome) => (
                      <div className="list-row" key={`${outcome.claim_id}-${outcome.index}`}>
                        <StatusBadge status={outcome.status} />
                        <div className="grow">
                          <div className="row-title">Claim {outcome.index}</div>
                          <div className="row-meta">{cleanText(outcome.text)}</div>
                        </div>
                        <span className="mono">{Number(outcome.strength).toFixed(3)}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="note">No separately verifiable factual claim was produced.</p>
                )}
                <div className="row-wrap">
                  <Badge tone="neutral">
                    <Timer size={11} aria-hidden /> {budget ? `${budget.elapsed_ms.toFixed(0)} ms elapsed` : 'timing unavailable'}
                  </Badge>
                  {budget ? (
                    <Badge tone="neutral">
                      <Database size={11} aria-hidden /> {budget.chunks_added} added chunks
                    </Badge>
                  ) : null}
                </div>
              </div>
            ) : (
              <Notice>
                This stored run predates the CP3-D decision engine. Its claims and evidence remain available; no
                decision has been fabricated for display.
              </Notice>
            )}
          </Card>

          <Card title="Bounds in force" description="Read from the persisted runtime settings at recording time.">
            <div className="list">
              <div className="list-row">
                <span className="grow row-title">Maximum attempts</span>
                <span className="mono">{bound}</span>
              </div>
              <div className="list-row">
                <span className="grow row-title">Maximum added chunks</span>
                <span className="mono">{settings?.max_recovery_additional_chunks ?? budget?.max_chunks ?? '—'}</span>
              </div>
              <div className="list-row">
                <span className="grow row-title">Time limit</span>
                <span className="mono">{settings?.max_recovery_seconds ?? budget?.max_seconds ?? '—'}s</span>
              </div>
              <div className="list-row">
                <span className="grow row-title">Minimum evidence</span>
                <span className="mono">
                  {settings?.min_evidence_threshold != null ? settings.min_evidence_threshold.toFixed(2) : budget?.min_evidence ?? '—'}
                </span>
              </div>
              <div className="list-row">
                <span className="grow row-title">Recovery retrieval</span>
                <Badge tone="accent">{settings?.recovery_retrieval_mode ?? 'hybrid_rerank'}</Badge>
              </div>
            </div>
            <p className="note" style={{ marginTop: 12 }}>
              The attempt, chunk and wall-clock checks are evaluated before every retrieval. Recovery cannot spin
              indefinitely, and duplicate passages do not consume the chunk budget.
            </p>
          </Card>

          <Card title="Recent runs" description="Select any stored run to inspect its own records.">
            {runs.length ? (
              <div className="list">
                {runs.slice(0, 8).map((run) => (
                  <button
                    type="button"
                    className={`list-row recovery-run-row ${run.id === selectedId ? 'is-active' : ''}`}
                    key={run.id}
                    onClick={() => void loadRun(run.id)}
                  >
                    <div className="grow">
                      <div className="row-title">{run.question}</div>
                      <div className="row-meta">
                        {formatDateTime(run.created_at)} · {run.attempts} attempts
                      </div>
                    </div>
                    <Badge tone={decisionTone(run.decision)}>{run.decision ?? 'legacy'}</Badge>
                  </button>
                ))}
              </div>
            ) : (
              <p className="note">No runs stored yet.</p>
            )}
          </Card>

          <Notice>
            <strong>How to read this page.</strong> A high heuristic strength is not proof of factual correctness.
            RETURN means every claim met the configured evidence gate; RECOVER is used only while budget remains
            for an attempt; ABSTAIN means the evidence stayed insufficient or unresolved. Different policy versions
            are reported as version differences, not as automatic contradictions.
          </Notice>

          {selectedRun ? (
            <Card title="Selected run metadata" description="Trace identifiers for this record.">
              <div className="list">
                <div className="list-row">
                  <span className="grow row-title">Run ID</span>
                  <span className="mono">{selectedRun.id}</span>
                </div>
                <div className="list-row">
                  <span className="grow row-title">Created</span>
                  <span className="mono">{formatDateTime(selectedRun.created_at)}</span>
                </div>
                <div className="list-row">
                  <span className="grow row-title">Stored status</span>
                  <span className="mono">{selectedRun.status}</span>
                </div>
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </>
  );
}
