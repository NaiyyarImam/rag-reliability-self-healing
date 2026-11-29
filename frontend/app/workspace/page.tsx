'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Cpu,
  Layers,
  Send,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  Field,
  LoadingLines,
  Notice,
  PageHeader,
  StatusBadge,
  Switch,
} from '../../components/ui';
import { ReliabilityScorecard } from '../../components/reliability-scorecard';
import { useWorkspace } from '../../components/workspace-provider';
import { errorMessage, percent } from '../../lib/format';

const SUGGESTIONS = [
  'What attendance requirement applies for the 2025–2026 academic session?',
  'What attendance requirement applied in 2024–2025?',
  'Which academic sessions do the available policies cover?',
];

export default function WorkspacePage() {
  const { settings, documents, stats, lastRun, lastRunAt, runQuestion, refresh, loading } = useWorkspace();
  const [question, setQuestion] = useState('');
  const [demoMode, setDemoMode] = useState(true);
  const [topK, setTopK] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const effectiveTopK = topK ?? settings?.top_k ?? 5;

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setLocalError(null);
    try {
      await runQuestion({ question: trimmed, demoMode, topK: effectiveTopK });
      setQuestion('');
    } catch (cause) {
      setLocalError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  const providerLabel = lastRun
    ? lastRun.provider === 'ollama'
      ? `Live LLM · ${settings?.ollama_model ?? 'configured model'}`
      : lastRun.provider === 'deterministic_demo'
        ? 'Deterministic demo · no inference'
        : 'No generation'
    : null;

  return (
    <>
      <PageHeader
        eyebrow="Ask your sources"
        title="AI workspace"
        description="Answers are generated only from retrieved evidence, then checked claim by claim. Insufficient evidence produces an abstention, not a guess."
        actions={
          <Badge tone={demoMode ? 'warn' : 'accent'} dot>
            {demoMode ? 'Deterministic demo mode' : 'Live LLM mode'}
          </Badge>
        }
      />

      {localError ? (
        <div style={{ marginBottom: 16 }}>
          <ErrorState
            message={localError}
            onRetry={
              demoMode
                ? undefined
                : () => {
                    setDemoMode(true);
                    setLocalError(null);
                  }
            }
            retryLabel="Use demo mode"
          />
        </div>
      ) : null}

      <div className="workspace-grid">
        <div className="stack">
          <Card
            title="Question"
            description={`${documents.length} documents · ${stats?.chunks ?? 0} indexed chunks available as evidence.`}
          >
            <form onSubmit={submit}>
              <textarea
                className="input"
                rows={3}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    void submit();
                  }
                }}
                placeholder="Ask a question that your uploaded documents should answer…"
                aria-label="Question"
              />
              <div className="composer">
                <div className="row-wrap grow">
                  <label className="note" htmlFor="topk-inline">
                    Top K
                  </label>
                  <input
                    id="topk-inline"
                    type="number"
                    min={1}
                    max={15}
                    value={effectiveTopK}
                    onChange={(event) => setTopK(Number(event.target.value))}
                    className="input"
                    style={{ width: 76 }}
                  />
                  <span className="note">chunks retrieved</span>
                </div>
                <button type="submit" className="btn btn-primary" disabled={busy || !question.trim()}>
                  {busy ? <span className="spinner" aria-hidden /> : <Send size={14} aria-hidden />}
                  {busy ? 'Running checks…' : 'Ask'}
                </button>
              </div>
            </form>

            <div className="suggestions">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  type="button"
                  key={suggestion}
                  className="suggestion"
                  onClick={() => setQuestion(suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>

            <p className="note" style={{ marginTop: 12 }}>
              {demoMode
                ? 'Demo mode returns the actual highest-scoring source excerpts. It does not call a language model.'
                : 'Live mode sends retrieved context to your configured local model. Failures surface as explicit errors.'}
            </p>
          </Card>

          <Card
            title="Answer"
            description={lastRunAt ? `Completed ${new Date(lastRunAt).toLocaleString()}` : 'No run in this session yet.'}
            actions={
              lastRun ? (
                <>
                  <Link href="/verification" className="btn btn-ghost btn-sm">
                    Claims
                  </Link>
                  <Link href="/recovery" className="btn btn-ghost btn-sm">
                    Recovery log
                  </Link>
                </>
              ) : null
            }
          >
            {loading ? (
              <LoadingLines lines={4} />
            ) : lastRun ? (
              <div className="stack" style={{ gap: 12 }}>
                <div className="answer-head">
                  <StatusBadge status={lastRun.reliability.status} />
                  {providerLabel ? <Badge tone={lastRun.provider === 'ollama' ? 'accent' : 'neutral'}>{providerLabel}</Badge> : null}
                  {lastRun.context_validation.date_gap ? (
                    <Badge tone="warn">
                      <AlertTriangle size={11} aria-hidden /> Year gap detected
                    </Badge>
                  ) : null}
                </div>
                <div className="answer">{lastRun.answer}</div>
                <div className="row-wrap">
                  <span className="chip">
                    Sources <b>{lastRun.chunks.length}</b>
                  </span>
                  <span className="chip">
                    Claims <b>{lastRun.claims.length}</b>
                  </span>
                  <span className="chip">
                    Recovery <b>{lastRun.recovery_attempts}</b>
                  </span>
                  <span className="chip">
                    Context coverage <b>{percent(lastRun.context_validation.query_term_coverage)}</b>
                  </span>
                </div>
                {lastRun.reliability.verification_status === 'conflict_detected' ? (
                  <Notice>
                    <b>Conflicting evidence.</b> Retrieved documents disagree on a numeric requirement for
                    the same period, so no value was presented as established.
                  </Notice>
                ) : null}
              </div>
            ) : busy ? (
              <div className="row-wrap" style={{ padding: '18px 0' }}>
                <span className="spinner" aria-hidden />
                <span className="muted">Retrieving, validating context, and verifying claims…</span>
              </div>
            ) : (
              <EmptyState
                icon={Sparkles}
                title="No answer yet"
                description="Submit a question to run retrieval, context screening, bounded recovery and claim verification."
              />
            )}
          </Card>

          {lastRun?.chunks.length ? (
            <Card
              title="Retrieved evidence"
              description={`Passages returned for this answer by the ${lastRun.retrieval_mode ?? 'lexical'} method, with the score that method produced.`}
            >
              {lastRun.chunks.map((chunk, index) => (
                <div className="source" key={chunk.chunk_id}>
                  <div className="source-head">
                    <span className="source-index">[{index + 1}]</span>
                    <span className="source-name">{chunk.document_name}</span>
                    {chunk.page ? <Badge tone="neutral">page {chunk.page}</Badge> : null}
                    <span className="right mono">
                      {chunk.retrieval_method ?? 'lexical'} · {chunk.score.toFixed(3)}
                    </span>
                  </div>
                  <div className="source-text">{chunk.text}</div>
                </div>
              ))}
            </Card>
          ) : null}
        </div>

        <div className="stack">
          <Card title="Run configuration">
            <div className="stack" style={{ gap: 16 }}>
              <Switch
                checked={demoMode}
                onChange={(next) => {
                  setDemoMode(next);
                  setLocalError(null);
                }}
                label="Deterministic demo mode"
                description="Real excerpts, no model inference."
              />
              <div className="divider" />
              <div className="list">
                <div className="list-row">
                  <Cpu size={14} color="#8492a9" aria-hidden />
                  <div className="grow">
                    <div className="row-title">Configured model</div>
                    <div className="row-meta mono">{settings?.ollama_model ?? '—'}</div>
                  </div>
                </div>
                <div className="list-row">
                  <Layers size={14} color="#8492a9" aria-hidden />
                  <div className="grow">
                    <div className="row-title">Top K · threshold</div>
                    <div className="row-meta">
                      {effectiveTopK} chunks · {settings ? settings.similarity_threshold.toFixed(2) : '—'}
                    </div>
                  </div>
                </div>
                <div className="list-row">
                  <ShieldCheck size={14} color="#8492a9" aria-hidden />
                  <div className="grow">
                    <div className="row-title">Recovery bound</div>
                    <div className="row-meta">{settings?.max_recovery_attempts ?? 0} attempts maximum</div>
                  </div>
                </div>
                <div className="list-row">
                  <Layers size={14} color="#8492a9" aria-hidden />
                  <div className="grow">
                    <div className="row-title">Retrieval method</div>
                    <div className="row-meta mono">{settings?.retrieval_mode ?? 'lexical'}</div>
                  </div>
                </div>
              </div>
              <Link href="/settings" className="btn btn-secondary btn-sm">
                Edit configuration
              </Link>
            </div>
          </Card>

          {lastRun ? (
            <Card
              title="Reliability scorecard"
              description="Derived from this run only."
              actions={
                <Link href="/verification" className="btn btn-ghost btn-sm">
                  Evidence map
                </Link>
              }
            >
              <ReliabilityScorecard run={lastRun} bound={settings?.max_recovery_attempts} />
            </Card>
          ) : null}

          <Card title="Session context">
            <div className="stack" style={{ gap: 12 }}>
              <Field label="Index state">
                <div className="help">
                  {documents.length} documents · {stats?.chunks ?? 0} chunks · {settings?.embedding_model ?? 'lexical index'}
                </div>
              </Field>
              <Notice>
                Live mode requires Ollama and the configured model to be installed. If either is
                missing, the API returns an explicit error instead of a silent fallback.
              </Notice>
            </div>
          </Card>
        </div>
      </div>

      <p className="note" style={{ marginTop: 16 }}>
        Answers are only as reliable as the retrieved evidence. Demo mode reproduces source text; it
        must not be presented as model output.
      </p>
    </>
  );
}
