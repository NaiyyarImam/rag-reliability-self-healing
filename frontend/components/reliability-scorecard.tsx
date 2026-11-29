'use client';

import { ChevronDown } from 'lucide-react';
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
          style={{ transition: 'stroke-dashoffset 600ms ease' }}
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
 * Every value is read from the API response. "Coverage" is the share of answer
 * claims with at least partial lexical support — it is explicitly not a
 * correctness probability or an accuracy score.
 */
export function ReliabilityScorecard({ run, bound }: { run: AskResult; bound?: number }) {
  const claims = run.claims;
  const partial = claims.filter((claim) => claim.label === 'Partially Supported').length;
  const supported = run.reliability.supported_claim_count;
  const unsupported = run.reliability.unsupported_claim_count;
  const contradicted = run.reliability.contradicted_claim_count;
  const mode =
    run.provider === 'ollama'
      ? 'Live LLM output'
      : run.provider === 'deterministic_demo'
        ? 'Deterministic demo excerpts'
        : 'Withheld / no generation';
  const verification =
    run.reliability.verification_status === 'conflict_detected'
      ? 'Conflict screen'
      : run.reliability.verification_status === 'heuristic'
        ? 'Lexical heuristic'
        : 'Not applicable';

  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="score-top">
        <CoverageRing value={run.reliability.evidence_coverage} />
        <div className="score-meta">
          <StatusBadge status={run.reliability.status} />
          <div className="row-wrap">
            {run.validated ? (
              <Badge tone="success">All claims supported</Badge>
            ) : (
              <Badge tone="warn">Not fully validated</Badge>
            )}
            <Badge tone="neutral">{verification}</Badge>
          </div>
          <div className="note">{mode}</div>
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
          <b>{partial}</b>
          <span>Partial</span>
        </div>
        <div className="score-cell">
          <b>{unsupported}</b>
          <span>Unsupported</span>
        </div>
        <div className="score-cell">
          <b>{contradicted}</b>
          <span>Contradicted</span>
        </div>
        <div className="score-cell">
          <b>{run.chunks.length}</b>
          <span>Passages</span>
        </div>
      </div>

      <div className="stack" style={{ gap: 10 }}>
        <Meter
          label="Claims with at least partial support"
          value={run.reliability.evidence_coverage}
          detail={percent(run.reliability.evidence_coverage)}
          tone="green"
        />
        <Meter
          label="Recovery attempts used"
          value={bound ? run.recovery_attempts / bound : 0}
          detail={`${run.recovery_attempts} / ${bound ?? '—'}`}
          tone="amber"
        />
        <Meter
          label="Context term coverage"
          value={run.context_validation.query_term_coverage}
          detail={percent(run.context_validation.query_term_coverage)}
        />
      </div>

      <details className="defs">
        <summary>
          <ChevronDown size={12} aria-hidden />
          How each value is calculated
        </summary>
        <ul>
          <li>
            <b>Evidence coverage</b> = claims labelled Supported or Partially Supported ÷ total
            claims. One best-matching passage per claim.
          </li>
          <li>
            <b>Supported</b> requires term overlap ≥ 0.60 with the best passage; <b>Partial</b> is
            0.30–0.60; below that the claim is <b>Unsupported</b>.
          </li>
          <li>
            <b>Contradicted</b> counts numeric conflicts between documents covering the same year,
            plus claims labelled Contradicted.
          </li>
          <li>
            <b>Context term coverage</b> = question terms present anywhere in the retrieved set ÷
            question terms. It is a retrieval screen, not a confidence score.
          </li>
          <li>
            Labels come from a transparent lexical heuristic. They are not a model-assisted factual
            judgement and not a guarantee of correctness.
          </li>
        </ul>
      </details>
    </div>
  );
}
