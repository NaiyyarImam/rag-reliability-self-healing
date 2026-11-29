'use client';

import Link from 'next/link';
import {
  Activity,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Clock3,
  Cpu,
  Database,
  FileText,
  Layers,
  MessageSquare,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ActivityChart, StatusChart } from '../components/charts';
import {
  Badge,
  Card,
  EmptyState,
  ErrorState,
  LoadingLines,
  Meter,
  PageHeader,
  StatCard,
  StatusBadge,
} from '../components/ui';
import { useWorkspace } from '../components/workspace-provider';
import { activitySeries } from '../lib/analytics';
import { formatDateTime, formatNumber, percent } from '../lib/format';

const FLOW = ['Ask', 'Retrieve', 'Analyze', 'Verify', 'Recover', 'Decide'];

export default function OverviewPage() {
  const {
    documents,
    stats,
    history,
    settings,
    ollama,
    loading,
    error,
    lastRun,
    lastRunAt,
    refresh,
  } = useWorkspace();

  const activity = activitySeries(history);
  const totalRuns = stats?.queries ?? 0;
  const validated = stats?.successful_validations ?? 0;
  const abstained = stats?.insufficient_evidence ?? 0;
  const validatedShare = totalRuns ? validated / totalRuns : 0;
  const abstainedShare = totalRuns ? abstained / totalRuns : 0;
  const statusCounts = stats?.status_breakdown ?? [];

  const modelBadge = (() => {
    if (!ollama) return <Badge tone="neutral">Model status unavailable</Badge>;
    if (!ollama.reachable) return <Badge tone="danger">Ollama unreachable</Badge>;
    if (!ollama.model_available) return <Badge tone="warn">Model not installed</Badge>;
    return <Badge tone="success">Model ready</Badge>;
  })();

  return (
    <>
      <PageHeader
        eyebrow="Reliability control room"
        title="AI command centre"
        description="Retrieval, evidence screening, claim checks and abstention decisions — summarised from stored runs, never from synthetic activity."
        actions={
          <>
            <Link href="/knowledge" className="btn btn-secondary">
              <BookOpen size={14} aria-hidden />
              Knowledge base
            </Link>
            <Link href="/workspace" className="btn btn-primary">
              <Sparkles size={14} aria-hidden />
              Ask a question
            </Link>
          </>
        }
      />

      {error ? (
        <div style={{ marginBottom: 16 }}>
          <ErrorState message={error} onRetry={() => void refresh()} />
        </div>
      ) : null}

      <section className="hero rise" style={{ marginBottom: 18 }}>
        <div className="eyebrow">
          <Sparkles size={12} aria-hidden />
          Evidence-first generation
        </div>
        <h2>Grounded answers with receipts — or an explicit abstention.</h2>
        <p>
          Each run retrieves local chunks, screens context sufficiency, and checks generated claims
          against the same evidence. Deterministic demo mode returns real source excerpts; it is
          never presented as model output.
        </p>

        <div className="hero-flow" aria-label="Pipeline stages">
          {FLOW.map((stage, index) => (
            <span key={stage} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className={`chain-node ${index === FLOW.length - 1 ? 'accent' : ''}`}>{stage}</span>
              {index < FLOW.length - 1 ? (
                <ArrowRight size={11} color="#67748a" aria-hidden />
              ) : null}
            </span>
          ))}
        </div>

        <div className="hero-actions">
          <Link href="/workspace" className="btn btn-primary">
            Run the pipeline
            <ArrowRight size={14} aria-hidden />
          </Link>
          <Link href="/live" className="btn btn-secondary">
            <Activity size={14} aria-hidden />
            Inspect stage trace
          </Link>
          {modelBadge}
        </div>

        <div className="hero-meta">
          <div>
            <span>Configured model</span>
            <b>{settings?.ollama_model ?? '—'}</b>
          </div>
          <div>
            <span>Top K</span>
            <b>{settings?.top_k ?? '—'}</b>
          </div>
          <div>
            <span>Similarity threshold</span>
            <b>{settings ? settings.similarity_threshold.toFixed(2) : '—'}</b>
          </div>
          <div>
            <span>Recovery bound</span>
            <b>{settings ? `${settings.max_recovery_attempts} attempts` : '—'}</b>
          </div>
          <div>
            <span>Embedding backend</span>
            <b>{settings?.embedding_model ?? '—'}</b>
          </div>
        </div>
      </section>

      <div className="stat-grid">
        <StatCard
          label="Documents indexed"
          value={formatNumber(stats?.documents)}
          icon={BookOpen}
          note="PDF · TXT · DOCX"
          loading={loading}
        />
        <StatCard
          label="Total chunks"
          value={formatNumber(stats?.chunks)}
          icon={Layers}
          note={`${stats?.average_chunks_per_document ?? 0} avg / document`}
          loading={loading}
        />
        <StatCard
          label="Queries processed"
          value={formatNumber(stats?.queries)}
          icon={MessageSquare}
          note="Stored in query history"
          loading={loading}
        />
        <StatCard
          label="Claims verified"
          value={formatNumber(stats?.claims)}
          icon={ShieldCheck}
          note={`${formatNumber(stats?.supported_claims)} supported · ${formatNumber(stats?.contradicted_claims)} contradicted`}
          loading={loading}
        />
        <StatCard
          label="Insufficient claims"
          value={formatNumber(stats?.insufficient_claims)}
          icon={ShieldAlert}
          note="Persisted claim verdicts"
          loading={loading}
        />
        <StatCard
          label="Recovery attempts"
          value={formatNumber(stats?.recovery_attempts)}
          icon={RefreshCw}
          note="Bounded reformulation retries"
          loading={loading}
        />
        <StatCard
          label="Successful recoveries"
          value={formatNumber(stats?.successful_recoveries)}
          icon={CheckCircle2}
          note="Validated after ≥ 1 retry"
          loading={loading}
        />
        <StatCard
          label="Abstentions"
          value={formatNumber(stats?.insufficient_evidence)}
          icon={ShieldAlert}
          note="Insufficient evidence withheld"
          loading={loading}
        />
      </div>

      <p className="note" style={{ marginBottom: 18 }}>
        Claim totals come from persisted verification rows. Runs recorded before claim storage
        existed are not counted, so the totals describe stored claim verdicts rather than every
        answer ever generated.
      </p>

      <div className="split" style={{ marginBottom: 16 }}>
        <Card
          className="rise rise-1"
          title="Query volume"
          description="Runs recorded per day over the last 7 days."
          actions={
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void refresh()}>
              <RefreshCw size={13} aria-hidden />
              Refresh
            </button>
          }
        >
          {loading ? (
            <LoadingLines lines={5} />
          ) : history.length ? (
            <>
              <ActivityChart data={activity} />
              <div className="chart-legend">
                <span>
                  <i style={{ background: '#8ea5ff' }} /> Questions asked
                </span>
                <span>
                  <i style={{ background: '#3ddcae' }} /> Validated answers
                </span>
              </div>
            </>
          ) : (
            <EmptyState
              title="No recorded runs yet"
              description="Ask a question in the AI workspace and its outcome will appear here."
            >
              <Link href="/workspace" className="btn btn-secondary btn-sm">
                Open AI workspace
              </Link>
            </EmptyState>
          )}
        </Card>

        <Card
          className="rise rise-2"
          title="Reliability distribution"
          description="Final decision stored for every recorded run."
        >
          {loading ? (
            <LoadingLines lines={4} />
          ) : statusCounts.length ? (
            <div className="stack" style={{ gap: 12 }}>
              <StatusChart data={statusCounts} />
              <Meter
                label="Fully validated runs"
                value={validatedShare}
                detail={`${validated} / ${totalRuns}`}
                tone="green"
              />
              <Meter
                label="Abstained for insufficient evidence"
                value={abstainedShare}
                detail={`${abstained} / ${totalRuns}`}
                tone="amber"
              />
            </div>
          ) : (
            <EmptyState title="No outcomes recorded" description="Run a question to create the first decision." />
          )}
        </Card>
      </div>

      <div className="split" style={{ marginBottom: 16 }}>
        <Card
          className="rise rise-1"
          title="Activity timeline"
          description="The most recent pipeline operations, newest first."
          actions={
            <Link href="/analytics" className="btn btn-ghost btn-sm">
              Analytics
            </Link>
          }
        >
          {loading ? (
            <LoadingLines lines={5} />
          ) : history.length ? (
            <div className="timeline">
              {history.slice(0, 6).map((row) => (
                <div className="timeline-item" key={row.id}>
                  <span
                    className={`timeline-dot ${
                      row.validated ? 'ok' : row.status === 'INSUFFICIENT EVIDENCE' ? 'warn' : ''
                    }`}
                  >
                    <Clock3 size={10} aria-hidden />
                  </span>
                  <div>
                    <div className="timeline-head">
                      <span className="timeline-title">{row.question}</span>
                      <StatusBadge status={row.status} />
                    </div>
                    <div className="timeline-msg">
                      {formatDateTime(row.created_at)} · {row.recovery_attempts} recovery attempts ·{' '}
                      {row.validated ? 'all claims supported' : 'not fully validated'}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState
              title="Nothing recorded yet"
              description="Query history is written by the backend each time a question completes."
            />
          )}
        </Card>

        <Card
          className="rise rise-2"
          title="Latest query"
          description={lastRunAt ? `Completed ${formatDateTime(lastRunAt)}` : 'Run a question to inspect it here.'}
        >
          {lastRun ? (
            <div className="stack" style={{ gap: 12 }}>
              <div className="answer-head">
                <StatusBadge status={lastRun.reliability.status} />
                <Badge tone={lastRun.provider === 'ollama' ? 'accent' : 'neutral'}>
                  {lastRun.provider === 'ollama'
                    ? `Live LLM · ${settings?.ollama_model ?? 'configured model'}`
                    : lastRun.provider === 'deterministic_demo'
                      ? 'Deterministic demo'
                      : 'No generation'}
                </Badge>
              </div>
              <p style={{ fontSize: 12.5, color: 'var(--text-2)' }}>{lastRun.question}</p>
              <div className="row-wrap">
                <span className="chip">
                  Claims <b>{lastRun.claims.length}</b>
                </span>
                <span className="chip">
                  Sources <b>{lastRun.chunks.length}</b>
                </span>
                <span className="chip">
                  Recovery <b>{lastRun.recovery_attempts}</b>
                </span>
                <span className="chip">
                  Coverage <b>{percent(lastRun.reliability.evidence_coverage)}</b>
                </span>
              </div>
              <div className="row-wrap">
                <Link href="/verification" className="btn btn-secondary btn-sm">
                  Inspect claims
                </Link>
                <Link href="/recovery" className="btn btn-ghost btn-sm">
                  Recovery log
                </Link>
                <Link href="/live" className="btn btn-ghost btn-sm">
                  Stage trace
                </Link>
              </div>
            </div>
          ) : (
            <EmptyState
              icon={Sparkles}
              title="No run in this session"
              description="Answers, claim labels and recovery traces appear here after a question completes."
            >
              <Link href="/workspace" className="btn btn-secondary btn-sm">
                Ask the first question
              </Link>
            </EmptyState>
          )}
        </Card>
      </div>

      <div className="split" style={{ marginBottom: 16 }}>
        <Card
          className="rise rise-1"
          title="Recent AI operations"
          description="Stored runs with their decision, recovery count and validation flag."
        >
          {loading ? (
            <LoadingLines lines={5} />
          ) : history.length ? (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Question</th>
                    <th scope="col">Decision</th>
                    <th scope="col">Recovery</th>
                    <th scope="col">Recorded</th>
                  </tr>
                </thead>
                <tbody>
                  {history.slice(0, 6).map((row) => (
                    <tr key={row.id}>
                      <td>
                        <span className="row-title">{row.question}</span>
                      </td>
                      <td>
                        <StatusBadge status={row.status} />
                      </td>
                      <td className="num">{row.recovery_attempts}</td>
                      <td className="num">{formatDateTime(row.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="No operations recorded" />
          )}
        </Card>

        <Card
          className="rise rise-2"
          title="System health"
          description="Live checks against the running backend."
          actions={
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void refresh()}>
              <RefreshCw size={13} aria-hidden />
              Recheck
            </button>
          }
        >
          <div className="health">
            <div className="health-row">
              <span className={`health-dot ${error ? 'down' : loading ? 'warn' : 'ok'}`} aria-hidden />
              <span className="health-name">FastAPI backend</span>
              <span className="health-value">{error ? 'unreachable' : loading ? 'checking…' : 'connected'}</span>
            </div>
            <div className="health-row">
              <span
                className={`health-dot ${
                  !ollama ? 'warn' : ollama.reachable ? 'ok' : 'down'
                }`}
                aria-hidden
              />
              <span className="health-name">Ollama endpoint</span>
              <span className="health-value">
                {!ollama ? 'unknown' : ollama.reachable ? 'reachable' : 'unreachable'}
              </span>
            </div>
            <div className="health-row">
              <span
                className={`health-dot ${
                  !ollama ? 'warn' : ollama.model_available ? 'ok' : 'warn'
                }`}
                aria-hidden
              />
              <span className="health-name">Configured model</span>
              <span className="health-value">{settings?.ollama_model ?? '—'}</span>
            </div>
            <div className="health-row">
              <span className="health-dot ok" aria-hidden />
              <span className="health-name">Retrieval index</span>
              <span className="health-value">
                {formatNumber(stats?.documents)} docs · {formatNumber(stats?.chunks)} chunks
              </span>
            </div>
            <div className="health-row">
              <span className="health-dot warn" aria-hidden />
              <span className="health-name">Embeddings</span>
              <span className="health-value">lexical only · semantic pending</span>
            </div>
            <div className="health-row">
              <span className="health-dot ok" aria-hidden />
              <span className="health-name">Runtime overrides</span>
              <span className="health-value">
                {settings?.overridden_fields?.length ?? 0} saved field
                {(settings?.overridden_fields?.length ?? 0) === 1 ? '' : 's'}
              </span>
            </div>
          </div>
          <div className="row-wrap" style={{ marginTop: 12 }}>
            <Badge tone={error ? 'danger' : 'success'} dot>
              {error ? 'Backend offline' : 'Local-first stack'}
            </Badge>
            <Badge tone="neutral">
              <Database size={11} aria-hidden /> SQLite
            </Badge>
            <Badge tone="neutral">
              <Server size={11} aria-hidden /> FastAPI
            </Badge>
            <Badge tone="neutral">
              <Cpu size={11} aria-hidden /> Ollama
            </Badge>
          </div>
        </Card>
      </div>

      <Card
        className="rise rise-1"
        title="Knowledge base"
        description={`${formatNumber(documents.length)} documents available for retrieval.`}
        actions={
          <Link href="/knowledge" className="btn btn-secondary btn-sm">
            Open explorer
          </Link>
        }
      >
        <div className="row-wrap" style={{ marginBottom: 14, gap: 18 }}>
          <div className="metric-inline">
            <b>{formatNumber(stats?.chunks)}</b>
            <span>indexed chunks</span>
          </div>
          <div className="metric-inline">
            <b>{formatNumber(stats?.documents)}</b>
            <span>documents</span>
          </div>
          <div className="metric-inline">
            <b>{stats?.average_chunks_per_document ?? 0}</b>
            <span>avg chunks / doc</span>
          </div>
        </div>
        {documents.length ? (
          <div className="list">
            {documents.slice(0, 4).map((document) => (
              <div className="list-row" key={document.id}>
                <span className="doc-icon" aria-hidden>
                  <FileText size={14} />
                </span>
                <div className="grow">
                  <div className="row-title">{document.name}</div>
                  <div className="row-meta">
                    {document.chunk_count} chunks · {document.status} · index {document.id.slice(0, 8)}
                  </div>
                </div>
                <span className="row-badge">
                  <Badge tone="neutral">indexed</Badge>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="note">No documents yet. Upload files or seed the illustrative sample policies.</p>
        )}
        <p className="note" style={{ marginTop: 14 }}>
          {totalRuns ? `${percent(validatedShare)} of recorded runs were fully validated.` : 'No runs recorded yet.'}{' '}
          Page numbers are only shown when the source document contains them.
        </p>
      </Card>
    </>
  );
}
