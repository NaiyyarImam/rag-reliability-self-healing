'use client';

import Link from 'next/link';
import { History, RefreshCw, ShieldCheck, Timer } from 'lucide-react';
import {
  Badge,
  Card,
  EmptyState,
  Notice,
  PageHeader,
  StatCard,
  StatusBadge,
} from '../../components/ui';
import { useWorkspace } from '../../components/workspace-provider';
import { formatDateTime } from '../../lib/format';

export default function RecoveryPage() {
  const { lastRun, settings, stats, history } = useWorkspace();
  const bound = settings?.max_recovery_attempts ?? 0;

  return (
    <>
      <PageHeader
        eyebrow="Self-healing pipeline"
        title="Recovery monitor"
        description="Recovery is bounded: reformulation and re-retrieval can only run up to the configured attempt limit, then the pipeline returns or abstains."
        actions={
          lastRun ? (
            <Badge tone={lastRun.recovery_attempts >= bound && bound > 0 ? 'warn' : 'neutral'} dot>
              {lastRun.recovery_attempts} / {bound} attempts used
            </Badge>
          ) : null
        }
      />

      <div className="grid grid-3" style={{ marginBottom: 16 }}>
        <StatCard
          label="Attempts in latest run"
          value={lastRun ? lastRun.recovery_attempts : '—'}
          icon={RefreshCw}
          note={lastRun ? `Bound: ${bound}` : 'No run in this session'}
        />
        <StatCard
          label="Attempts recorded in history"
          value={stats?.recovery_attempts ?? 0}
          icon={History}
          note="Sum across stored runs"
        />
        <StatCard
          label="Abstained runs"
          value={stats?.insufficient_evidence ?? 0}
          icon={ShieldCheck}
          note="Evidence remained insufficient"
        />
      </div>

      <div className="split">
        <Card
          title="Recovery trace"
          description={lastRun ? `Question: ${lastRun.question}` : 'Run a question to record a real trace.'}
        >
          {lastRun ? (
            <>
              <div className="row-wrap" style={{ marginBottom: 14 }}>
                <StatusBadge status={lastRun.reliability.status} />
                <Badge tone="neutral">
                  <Timer size={11} aria-hidden /> {lastRun.recovery_log.length} logged events
                </Badge>
              </div>
              <div className="timeline">
                {lastRun.recovery_log.map((event, index) => (
                  <div className="timeline-item" key={`${event.stage}-${index}`}>
                    <span className={`timeline-dot ${event.stage.includes('abstention') ? '' : 'ok'}`}>
                      {event.attempt}
                    </span>
                    <div>
                      <div className="timeline-head">
                        <span className="timeline-title">{event.stage.replaceAll('_', ' ')}</span>
                        <span className="note">attempt {event.attempt}</span>
                      </div>
                      <div className="timeline-msg">{event.message}</div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <EmptyState
              icon={RefreshCw}
              title="No trace in this session"
              description="The pipeline writes a recovery event for each retrieval, screening, reformulation and decision step."
            >
              <Link href="/workspace" className="btn btn-secondary btn-sm">
                Ask a question
              </Link>
            </EmptyState>
          )}
        </Card>

        <div className="stack">
          <Card title="Bounds in force" description="From the persisted settings.">
            <div className="list">
              <div className="list-row">
                <span className="grow row-title">Maximum attempts</span>
                <span className="mono">{bound}</span>
              </div>
              <div className="list-row">
                <span className="grow row-title">Top K</span>
                <span className="mono">{settings?.top_k ?? '—'}</span>
              </div>
              <div className="list-row">
                <span className="grow row-title">Similarity threshold</span>
                <span className="mono">{settings ? settings.similarity_threshold.toFixed(2) : '—'}</span>
              </div>
              <div className="list-row">
                <span className="grow row-title">Loop guarantee</span>
                <Badge tone="success">hard bound</Badge>
              </div>
            </div>
            <p className="note" style={{ marginTop: 12 }}>
              The loop condition also checks the attempt counter, so a failing retrieval cannot spin
              indefinitely. Setting the bound to 0 disables every retry.
            </p>
          </Card>

          <Card title="Recent attempts" description="Latest stored runs.">
            {history.length ? (
              <div className="list">
                {history.slice(0, 5).map((row) => (
                  <div className="list-row" key={row.id}>
                    <div className="grow">
                      <div className="row-title">{row.question}</div>
                      <div className="row-meta">{formatDateTime(row.created_at)}</div>
                    </div>
                    <Badge tone={row.recovery_attempts ? 'warn' : 'neutral'}>
                      {row.recovery_attempts} retries
                    </Badge>
                  </div>
                ))}
              </div>
            ) : (
              <p className="note">No runs stored yet.</p>
            )}
          </Card>

          <Notice>
            Recovery expands the query with policy and attendance terms and adds newly retrieved
            chunks. It does not invent evidence, and the final decision is recorded in the run status.
          </Notice>
        </div>
      </div>
    </>
  );
}
