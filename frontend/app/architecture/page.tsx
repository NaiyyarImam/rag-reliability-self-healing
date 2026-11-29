'use client';

import { useState } from 'react';
import Link from 'next/link';
import {
  Boxes,
  Database,
  FileText,
  Layers,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Badge, Card, Notice, PageHeader } from '../../components/ui';
import { useWorkspace } from '../../components/workspace-provider';

type Stage = {
  name: string;
  summary: string;
  description: string;
  file: string;
  detail: string;
  limitation: string;
  icon: LucideIcon;
};

const STAGES: Stage[] = [
  {
    name: 'Ingestion',
    summary: 'Local text extraction',
    description: 'Uploaded PDF, TXT and DOCX files are parsed inside the backend.',
    file: 'backend/app/services/processing.py',
    detail:
      'PDF pages are read with pypdf and keep their page number; DOCX paragraphs and plain text are read without page metadata.',
    limitation: 'No OCR: scanned PDFs without a text layer produce no usable text.',
    icon: FileText,
  },
  {
    name: 'Chunking',
    summary: '900 characters, 120 overlap',
    description: 'Extracted text is split into overlapping passages that become retrieval units.',
    file: 'backend/app/services/processing.py',
    detail:
      'chunk_pages() walks each page and emits windows of 900 characters with 120 characters of overlap, preserving the source page when one exists.',
    limitation: 'Fixed-size windows can split a sentence or table across chunks.',
    icon: Layers,
  },
  {
    name: 'Lexical representation',
    summary: 'Term-frequency vectors',
    description: 'Each chunk is represented by a term-frequency dictionary stored in SQLite.',
    file: 'backend/app/services/retrieval.py',
    detail:
      'embed() removes stop words and counts terms; similarity() computes cosine similarity between those sparse vectors.',
    limitation: 'No IDF weighting or BM25 yet, and no semantic embeddings; synonyms are not matched.',
    icon: Boxes,
  },
  {
    name: 'Retrieval',
    summary: 'Top-K with session filtering',
    description: 'The question is scored against every chunk, then filtered and ranked.',
    file: 'backend/app/services/retrieval.py',
    detail:
      'When the question names an academic session and documents contain matching ranges, chunks from other sessions are excluded. Remaining chunks must clear the similarity threshold.',
    limitation: 'Scores every chunk in Python; this is a prototype-scale index.',
    icon: Search,
  },
  {
    name: 'Context validation',
    summary: 'Sufficiency and conflict screening',
    description: 'Retrieved chunks are screened before any answer is generated.',
    file: 'backend/app/services/validation.py',
    detail:
      'Measures query-term coverage, detects a requested year that the evidence does not cover, counts duplicate chunks, and flags numeric disagreement between documents for the same period.',
    limitation: 'Coverage thresholds (0.12 relevant, 0.22 sufficient) are heuristics, not calibrated probabilities.',
    icon: ShieldCheck,
  },
  {
    name: 'Bounded recovery',
    summary: 'Reformulate, re-retrieve, stop',
    description: 'Insufficient or conflicting evidence triggers a limited recovery loop.',
    file: 'backend/app/services/pipeline.py',
    detail:
      'The query is expanded with policy terms and re-run; new unique chunks are merged. The loop is bounded by max_recovery_attempts and re-validates after each attempt.',
    limitation: 'The expansion terms are fixed, not learned from the question.',
    icon: RefreshCw,
  },
  {
    name: 'Generation',
    summary: 'Demo excerpts or local model',
    description: 'Only validated context reaches generation.',
    file: 'backend/app/services/generation.py',
    detail:
      'Deterministic demo mode returns the actual matched excerpts and labels itself. Live mode calls the configured Ollama model with a 90-second timeout and surfaces connection errors.',
    limitation: 'No streaming and no token-level citation enforcement in live mode.',
    icon: Sparkles,
  },
  {
    name: 'Claim verification',
    summary: 'Sentence-level support checks',
    description: 'Answer sentences are checked against the retrieved chunks.',
    file: 'backend/app/services/validation.py',
    detail:
      'Claims are split on sentence boundaries and scored by term overlap with each chunk. Labels use 0.60 and 0.30 coverage thresholds and expose the best supporting passage.',
    limitation: 'One evidence chunk per claim; negation and semantic contradiction are not modelled.',
    icon: ShieldCheck,
  },
  {
    name: 'Decision and persistence',
    summary: 'Return, recover, or abstain',
    description: 'The run ends with an explicit status and a stored record.',
    file: 'backend/app/main.py',
    detail:
      'Status is HIGH, MODERATE, LOW or INSUFFICIENT EVIDENCE. Conflicting evidence withholds the answer. QueryRun rows store the question, answer, status, recovery count and validation flag.',
    limitation: 'Chunks, claims and recovery traces are not persisted per run yet; they live in the response.',
    icon: Database,
  },
];

export default function ArchitecturePage() {
  const { settings } = useWorkspace();
  const [selected, setSelected] = useState(0);
  const stage = STAGES[selected];
  const Icon = stage.icon;

  return (
    <>
      <PageHeader
        eyebrow="System map"
        title="Architecture"
        description="The pipeline as implemented in this repository. Select a stage to inspect its behaviour, file and current limitation."
        actions={
          <Link href="/workspace" className="btn btn-secondary">
            <Workflow size={14} aria-hidden />
            Run the pipeline
          </Link>
        }
      />

      <div className="row-wrap" style={{ marginBottom: 16 }}>
        <span className="chip">
          Top K <b>{settings?.top_k ?? '—'}</b>
        </span>
        <span className="chip">
          Threshold <b>{settings ? settings.similarity_threshold.toFixed(2) : '—'}</b>
        </span>
        <span className="chip">
          Recovery bound <b>{settings?.max_recovery_attempts ?? '—'}</b>
        </span>
        <span className="chip">
          Embeddings <b>{settings?.embedding_model ?? '—'}</b>
        </span>
        <span className="chip">
          Backend <b>FastAPI + SQLite</b>
        </span>
      </div>

      <Card title="Pipeline stages" description="Click a stage to inspect it.">
        <div className="stage-grid">
          {STAGES.map((item, index) => {
            const ItemIcon = item.icon;
            return (
              <button
                type="button"
                key={item.name}
                className={`stage-card ${index === selected ? 'selected' : ''}`}
                onClick={() => setSelected(index)}
                aria-pressed={index === selected}
              >
                <span className="stage-num">{`0${index + 1}`}</span>
                <span className="stage-name">
                  <ItemIcon size={13} style={{ marginRight: 6, verticalAlign: -2 }} aria-hidden />
                  {item.name}
                </span>
                <span className="stage-sub">{item.summary}</span>
              </button>
            );
          })}
        </div>
      </Card>

      <div className="split" style={{ marginTop: 16 }}>
        <Card
          title={stage.name}
          description={stage.description}
          actions={<Badge tone="success" dot>Implemented</Badge>}
        >
          <div className="stack" style={{ gap: 14 }}>
            <div className="row-wrap">
              <span className="doc-icon" aria-hidden>
                <Icon size={15} />
              </span>
              <span className="mono">{stage.file}</span>
            </div>
            <p style={{ fontSize: 12.5, color: 'var(--text-2)', lineHeight: 1.65 }}>{stage.detail}</p>
            <Notice>
              <b>Current limitation.</b> {stage.limitation}
            </Notice>
          </div>
        </Card>

        <div className="stack">
          <Card title="Request path" description="Every question follows this order.">
            <div className="pipeline">
              {['Question', 'Retrieval', 'Context screen', 'Bounded recovery', 'Generation', 'Claim checks', 'Decision'].map(
                (label, index) => (
                  <div className="pipeline-step" key={label}>
                    <span className="pipeline-index">{index + 1}</span>
                    <div className="row-title">{label}</div>
                    <span className="note">{index === 3 ? 'only if needed' : ''}</span>
                  </div>
                ),
              )}
            </div>
          </Card>

          <Card title="Planned, not implemented" description="Listed for honesty; not part of this checkpoint.">
            <div className="list">
              <div className="list-row">
                <span className="grow row-title">Hybrid BM25 + FastEmbed ONNX retrieval</span>
                <Badge tone="warn">planned</Badge>
              </div>
              <div className="list-row">
                <span className="grow row-title">Streaming stage events over SSE</span>
                <Badge tone="warn">planned</Badge>
              </div>
              <div className="list-row">
                <span className="grow row-title">Persisted claim evidence and recovery events</span>
                <Badge tone="warn">planned</Badge>
              </div>
              <div className="list-row">
                <span className="grow row-title">Controlled baseline comparison harness</span>
                <Badge tone="warn">planned</Badge>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
