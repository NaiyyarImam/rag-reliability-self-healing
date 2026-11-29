'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ChevronDown, FileSearch, GitBranch, ShieldCheck } from 'lucide-react';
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
import { useWorkspace } from '../../components/workspace-provider';
import { percent } from '../../lib/format';

export default function VerificationPage() {
  const { lastRun, settings } = useWorkspace();
  const [showAll, setShowAll] = useState(false);
  const claims = lastRun?.claims ?? [];
  const visibleClaims = showAll ? claims : claims.slice(0, 6);

  return (
    <>
      <PageHeader
        eyebrow="Claim-level checks"
        title="Claim verification"
        description="Each sentence in the generated answer is checked against the retrieved passages, and the strongest matching passage is shown as evidence."
        actions={
          lastRun ? (
            <Badge tone={lastRun.validated ? 'success' : 'warn'} dot>
              {lastRun.validated ? 'All claims supported' : 'Not fully validated'}
            </Badge>
          ) : null
        }
      />

      <div className="split">
        <Card
          className="rise"
          title="Answer claims"
          description={lastRun ? lastRun.question : 'Run a question to inspect its claims.'}
          actions={
            lastRun ? (
              <Link href="/workspace" className="btn btn-ghost btn-sm">
                Ask another
              </Link>
            ) : null
          }
        >
          {claims.length ? (
            <>
              {visibleClaims.map((claim, index) => (
                <article className="claim" key={`${claim.claim}-${index}`}>
                  <div className="claim-head">
                    <span className="mono">#{index + 1}</span>
                    <StatusBadge status={claim.label.toUpperCase()} />
                    <span className="right mono">overlap {claim.support_ratio.toFixed(3)}</span>
                  </div>
                  <p className="claim-text">{claim.claim}</p>
                  {claim.evidence ? (
                    <div className="evidence">
                      <b>
                        {claim.evidence.document_name}
                        {claim.evidence.page ? ` · page ${claim.evidence.page}` : ' · page not available'}
                      </b>
                      <div style={{ marginTop: 4 }}>{claim.evidence.text}</div>
                    </div>
                  ) : (
                    <div className="evidence">
                      <b>No supporting passage found</b>
                      <div style={{ marginTop: 4 }}>
                        No retrieved chunk shared meaningful terms with this claim.
                      </div>
                    </div>
                  )}
                </article>
              ))}
              {claims.length > 6 ? (
                <div style={{ display: 'flex', justifyContent: 'center', marginTop: 12 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setShowAll((value) => !value)}
                    aria-expanded={showAll}
                  >
                    <ChevronDown size={13} aria-hidden />
                    {showAll ? 'Show fewer' : `Show all ${claims.length} claims`}
                  </button>
                </div>
              ) : null}
              {lastRun?.provider === 'deterministic_demo' ? (
                <p className="note" style={{ marginTop: 12 }}>
                  Demo mode returns source excerpts, so each excerpt sentence becomes a claim unit.
                  Claim segmentation for generated answers is refined in a later checkpoint.
                </p>
              ) : null}
            </>
          ) : lastRun ? (
            <EmptyState
              icon={ShieldCheck}
              title="No claims were verified"
              description="This run ended in an abstention or conflict decision, so no answer claims were generated. That is the intended behaviour when evidence is insufficient."
            >
              <Link href="/recovery" className="btn btn-secondary btn-sm">
                Inspect the decision
              </Link>
            </EmptyState>
          ) : (
            <EmptyState
              icon={FileSearch}
              title="No run in this session"
              description="Claim labels and their evidence passages appear here after you ask a question."
            >
              <Link href="/workspace" className="btn btn-secondary btn-sm">
                Ask a question
              </Link>
            </EmptyState>
          )}
        </Card>

        <div className="stack">
          {lastRun ? (
            <Card className="rise rise-1" title="Reliability scorecard" description="This run only.">
              <ReliabilityScorecard run={lastRun} bound={settings?.max_recovery_attempts} />
            </Card>
          ) : null}

          <Card
            className="rise rise-2"
            title="Verification method"
            description="What this check does and does not establish."
          >
            <div className="stack" style={{ gap: 12 }}>
              <Notice>
                <b>Lexical heuristic.</b> Claims are split on sentence boundaries and scored by shared
                terms with retrieved chunks. Paraphrase, negation and semantic contradiction can be
                missed; a Supported label is not proof of correctness.
              </Notice>
              <div className="list">
                <div className="list-row">
                  <span className="grow row-title">One best evidence chunk per claim</span>
                  <Badge tone="neutral">current</Badge>
                </div>
                <div className="list-row">
                  <span className="grow row-title">Multi-passage evidence sets</span>
                  <Badge tone="warn">planned</Badge>
                </div>
                <div className="list-row">
                  <span className="grow row-title">Model-assisted verification</span>
                  <Badge tone="warn">planned</Badge>
                </div>
                <div className="list-row">
                  <span className="grow row-title">Claim persistence across restarts</span>
                  <Badge tone="warn">planned</Badge>
                </div>
              </div>
              {lastRun ? (
                <p className="note">
                  Context term coverage for this run: {percent(lastRun.context_validation.query_term_coverage)}.
                </p>
              ) : null}
            </div>
          </Card>
        </div>
      </div>

      <Card
        className="rise rise-1"
        title="Evidence intelligence graph"
        description="Question → answer → claim → passage → source document. Built only from the API response for this run."
        actions={
          <Badge tone="neutral">
            <GitBranch size={11} aria-hidden /> Claim attribution
          </Badge>
        }
        bodyClassName="section-gap"
      >
        <div style={{ marginTop: 4 }}>
          {lastRun ? (
            <EvidenceGraph run={lastRun} model={settings?.ollama_model} />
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
        </div>
      </Card>
    </>
  );
}
