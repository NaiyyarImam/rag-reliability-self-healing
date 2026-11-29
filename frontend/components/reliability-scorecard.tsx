'use client';

import { ChevronDown, Info } from 'lucide-react';
import type { AskResult } from '../lib/types';
import { Badge, Meter, StatusBadge } from './ui';
import { percent } from '../lib/format';

function clamp(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function CoverageRing({ value }: { value: number }) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const ratio = clamp(value);
  const tone = ratio >= 0.8 ? '#3ddcae' : ratio >= 0.4 ? '#f0b34e' : '#ff7a7a';
  return (
    <div className="score-ring">
      <svg width="104" height="104" viewBox="0 0 104 104" aria-hidden>
        <circle cx="52" cy="52" r={radius} fill="none" stroke="rgba(150,168,198,0.14)" strokeWidth="7" />
        <circle
          cx="52"
          cy="52"
          r={radius}
          fill="none"
          stroke={tone}
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
        />
      </svg>
      <div className="score-ring-value">
        <b>{percent(ratio)}</b>
        <span>coverage</span>
      </div>
    </div>
  );
}

/**
 * Reliability panel for a single run.
 *
 * Every value is read from persisted claim results. Coverage is the share of
 * claims with at least one validated evidence link; it is explicitly not a
 * correctness probability, accuracy score or model confidence.
 */
export function ReliabilityScorecard({ run, bound }: { run: AskResult; bound?: number }) {
  const claims = run.claims;
  const summary = run.claim_summary;
  const supported = summary?.supported ?? claims.filter((c) => c.status === 'SUPPORTED').length;
  const contradicted =
    summary?.contradicted ?? claims.filter((c) => c.status === 'CONTRADICTED').length;
  const insufficient =
    summary?.insufficient ?? claims.filter((c) => c.status === 'INSUFFICIENT').length;
  const coverage = summary?.evidence_coverage ?? run.reliability.evidence_coverage;
  const conflicts = run.evidence_conflicts ?? [];
  const contradictions = conflicts.filter((item) => item.is_contradiction).length;
  const versions = conflicts.length - contradictions;
  const method = summary?.method ?? run.reliability.verification_status;
  const mode =
    run.provider === 'ollama'
      ? 'Live LLM output'
      : run.provider === 'deterministic_demo'
        ? 'Deterministic demo excerpts'
        : run.provider === 'stored'
          ? 'Persisted run'
          : 'Withheld / no generation';

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="score-top">
        <CoverageRing value={coverage} />
        <div className="score-meta">
          <StatusBadge status={run.reliability.status} />
          <div className="row-wrap">
            {run.validated ? (
              <Badge tone="success">All claims supported</Badge>
            ) : (
              <Badge tone="warn">Not fully validated</Badge>
            )}
            <Badge tone="neutral">{mode}</Badge>
          </div>
          <div className="note">Verification method: {method}</div>
        </div>
      </div>

      <div className="score-grid">
        <div className="score-cell">
          <b>{claims.length}</b>
          <span>Total claims</span>
        </div>
        <div className="score-cell">
          <b>{supported}</b>
          <span>Supported</span>
        </div>
        <div className="score-cell">
          <b>{contradicted}</b>
          <span>Contradicted</span>
        </div>
        <div className="score-cell">
          <b>{insufficient}</b>
          <span>Insufficient</span>
        </div>
        <div className="score-cell">
          <b>{run.chunks.length}</b>
          <span>Cited passages</span>
        </div>
        <div className="score-cell">
          <b>{contradictions}</b>
          <span>Passage conflicts</span>
        </div>
      </div>

      <div className="stack" style={{ gap: 10 }}>
        <Meter
          label="Evidence coverage (claims with a validated link)"
          value={coverage}
          detail={percent(coverage)}
          tone="green"
        />
        {!run.restored && bound ? (
          <Meter
            label="Recovery attempts used"
            value={run.recovery_attempts / bound}
            detail={`${run.recovery_attempts} / ${bound}`}
            tone="amber"
          />
        ) : null}
        {!run.restored ? (
          <Meter
            label="Context term coverage"
            value={run.context_validation.query_term_coverage}
            detail={percent(run.context_validation.query_term_coverage)}
          />
        ) : null}
      </div>

      {summary?.summary ? (
        <div className="score-summary">
          <Info size={12} aria-hidden />
          <span>{summary.summary}</span>
        </div>
      ) : null}

      <div className="row-wrap">
        <span className="chip">
          Versions compared <b>{versions}</b>
        </span>
        <span className="chip">
          Model-assisted <b>{summary?.assisted_claims ?? 0}</b>
        </span>
        <span className="chip">
          Invalid citations{' '}
          <b>{run.restored ? 'not stored' : (summary?.invalid_citation_ids?.length ?? 0)}</b>
        </span>
      </div>

      <details className="defs">
        <summary>
          <ChevronDown size={12} aria-hidden />
          How each value is calculated
        </summary>
        <ul>
          <li>
            <b>Total claims</b> = atomic claims persisted for this run after decomposition. One
            sentence can yield several claims; meta or non-factual text is excluded.
          </li>
          <li>
            <b>Supported</b> = claims whose numbers and years all occur in one retrieved passage and
            whose content-term coverage is ≥ 0.60.
          </li>
          <li>
            <b>Contradicted</b> = claims whose numeric value disagrees with an on-topic passage
            (coverage ≥ 0.45 for percentages/durations, ≥ 0.60 for bare integers) for the same
            academic session or version.
          </li>
          <li>
            <b>Insufficient</b> = claims with neither a qualifying supporting nor contradicting
            passage. Missing, off-topic or unknown-version evidence lands here rather than being
            presented as fact.
          </li>
          <li>
            <b>Evidence coverage</b> = claims with at least one validated evidence link ÷ total
            claims. It measures attribution, not truth.
          </li>
          <li>
            <b>Passage conflicts</b> = contradictions between two retrieved passages. Different
            document versions or academic sessions are counted separately as version differences,
            never automatically as contradictions.
          </li>
          <li>
            <b>Not a reliability score.</b> These are transparent heuristic counts. Model confidence
            is never treated as factual correctness, and no probabilistic accuracy is implied.
          </li>
        </ul>
      </details>
    </div>
  );
}
