'use client';

import Link from 'next/link';
import { ArrowLeftRight, ArrowRight, ClipboardCheck, Scale, XCircle } from 'lucide-react';
import { Badge, Card, Notice, PageHeader } from '../../components/ui';

const METHOD = [
  'Both systems read the identical chunk set from this knowledge base.',
  'The same fixed question set is issued to both, with the same top-K and model.',
  'Baseline RAG is a single retrieval pass and generation call — it is not weakened.',
  'RAGFlow additionally validates context, retries within the configured bound, and verifies claims.',
  'Results are reported per question (status, claims, evidence), with no aggregate superiority claim.',
];

const BASELINE_CHAIN = ['Retrieve', 'Generate'];
const RAGFLOW_CHAIN = ['Retrieve', 'Validate', 'Generate', 'Verify', 'Recover / abstain'];

function Chain({ steps, accent = false }: { steps: string[]; accent?: boolean }) {
  return (
    <div className="chain">
      {steps.map((step, index) => (
        <span key={step} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span className={`chain-node ${accent ? 'accent' : ''}`}>{step}</span>
          {index < steps.length - 1 ? <ArrowRight size={11} color="#67748a" aria-hidden /> : null}
        </span>
      ))}
    </div>
  );
}

export default function ComparisonPage() {
  return (
    <>
      <PageHeader
        eyebrow="Controlled evaluation"
        title="RAG comparison arena"
        description="A like-for-like harness for baseline retrieval-augmented generation and the RAGFlow pipeline. Execution is not available yet, so no results are displayed."
        actions={<Badge tone="warn" dot>Harness not implemented</Badge>}
      />

      <Card
        className="rise"
        title="Comparison arena"
        description="Baseline RAG and RAGFlow side by side, under identical corpus and model settings."
        actions={<Badge tone="neutral">Unavailable in this checkpoint</Badge>}
      >
        <div className="row-wrap" style={{ marginBottom: 14 }}>
          <div className="field grow" style={{ minWidth: 240 }}>
            <label className="label" htmlFor="arena-query">
              Shared question
            </label>
            <input
              id="arena-query"
              className="input"
              placeholder="Comparison execution is not implemented yet"
              disabled
              aria-disabled="true"
              aria-describedby="arena-unavailable"
            />
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled
            title="The comparison harness is not implemented in this checkpoint"
          >
            <ArrowLeftRight size={14} aria-hidden />
            Run comparison
          </button>
        </div>

        <div id="arena-unavailable">
          <Notice>
            <b>No comparison results exist.</b> The evaluation harness requires a second pipeline entry
            point and a fixed question set. Until both exist, this page stays an honest shell: no
            answers, scores, timings or improvement figures are shown.
          </Notice>
        </div>

        <div className="arena" style={{ marginTop: 16 }}>
          <section className="card arena-panel">
            <div className="arena-badge">
              <div>
                <h3 className="card-title">Baseline RAG</h3>
                <p className="card-desc">Reference configuration</p>
              </div>
              <Badge tone="neutral">Not measured</Badge>
            </div>
            <Chain steps={BASELINE_CHAIN} />
            <div className="arena-result">
              <Scale size={17} aria-hidden />
              <span>No answer recorded. Baseline results appear only after a controlled run.</span>
            </div>
            <div className="list">
              <div className="list-row">
                <span className="grow row-title">Claim checking</span>
                <Badge tone="neutral">none</Badge>
              </div>
              <div className="list-row">
                <span className="grow row-title">Abstention</span>
                <Badge tone="neutral">none</Badge>
              </div>
              <div className="list-row">
                <span className="grow row-title">Processing duration</span>
                <span className="note">not measured</span>
              </div>
            </div>
          </section>

          <section className="card arena-panel ragflow">
            <div className="arena-badge">
              <div>
                <h3 className="card-title">RAGFlow pipeline</h3>
                <p className="card-desc">This repository&apos;s configuration</p>
              </div>
              <Badge tone="accent">Implemented, not comparatively measured</Badge>
            </div>
            <Chain steps={RAGFLOW_CHAIN} accent />
            <div className="arena-result">
              <ClipboardCheck size={17} aria-hidden />
              <span>No answer recorded. The pipeline works in the workspace; the harness does not.</span>
            </div>
            <div className="list">
              <div className="list-row">
                <span className="grow row-title">Claim checking</span>
                <Badge tone="success">lexical</Badge>
              </div>
              <div className="list-row">
                <span className="grow row-title">Abstention</span>
                <Badge tone="success">on insufficient evidence</Badge>
              </div>
              <div className="list-row">
                <span className="grow row-title">Processing duration</span>
                <span className="note">not measured</span>
              </div>
            </div>
          </section>
        </div>
      </Card>

      <div className="split" style={{ marginTop: 16 }}>
        <Card title="Planned methodology" description="What the harness must guarantee before numbers are shown.">
          <div className="list">
            {METHOD.map((item, index) => (
              <div className="list-row" key={item}>
                <span className="pipeline-index">{index + 1}</span>
                <span className="grow" style={{ fontSize: 12, color: 'var(--text-2)' }}>
                  {item}
                </span>
              </div>
            ))}
          </div>
        </Card>

        <div className="stack">
          <Card title="Results policy">
            <Notice>
              <b>No fabricated superiority.</b> Until the harness runs under identical conditions, this
              page will not display scores, percentages, or “improvement” figures of any kind.
            </Notice>
            <p className="note" style={{ marginTop: 10 }}>
              In the meantime, run a single question in the{' '}
              <Link href="/workspace" style={{ color: 'var(--accent-2)' }}>
                AI workspace
              </Link>{' '}
              to see the real RAGFlow output and its claim checks.
            </p>
          </Card>
          <Card title="What will be reported">
            <div className="list">
              <div className="list-row">
                <Scale size={14} color="#8492a9" aria-hidden />
                <span className="grow row-title">Per-question outcomes and evidence</span>
              </div>
              <div className="list-row">
                <ClipboardCheck size={14} color="#8492a9" aria-hidden />
                <span className="grow row-title">Identical settings and corpus</span>
              </div>
              <div className="list-row">
                <XCircle size={14} color="#8492a9" aria-hidden />
                <span className="grow row-title">Failures and abstentions, not only wins</span>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
