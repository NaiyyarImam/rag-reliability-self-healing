'use client';

import Link from 'next/link';
import { useState } from 'react';
import { BarChart3, Download, ListFilter, MessageSquare } from 'lucide-react';
import {
  ActivityChart,
  RecoveryChart,
  StatusChart,
} from '../../components/charts';
import {
  Badge,
  Card,
  EmptyState,
  LoadingLines,
  PageHeader,
  StatCard,
  StatusBadge,
} from '../../components/ui';
import { useWorkspace } from '../../components/workspace-provider';
import { activitySeries, recoverySeries, statusDistribution } from '../../lib/analytics';
import { downloadCsv, formatDateTime, percent } from '../../lib/format';

export default function AnalyticsPage() {
  const { history, stats, loading } = useWorkspace();
  const [status, setStatus] = useState('all');
  const [validation, setValidation] = useState('all');

  const statuses = Array.from(new Set(history.map((row) => row.status)));
  const filtered = history.filter((row) => {
    if (status !== 'all' && row.status !== status) return false;
    if (validation === 'validated' && !row.validated) return false;
    if (validation === 'unvalidated' && row.validated) return false;
    return true;
  });

  const validatedShown = filtered.filter((row) => row.validated).length;

  function exportRuns() {
    downloadCsv(`ragflow-runs-${new Date().toISOString().slice(0, 10)}.csv`, [
      ['Question', 'Status', 'Validated', 'Recovery attempts', 'Recorded at', 'Answer'],
      ...filtered.map((row) => [
        row.question,
        row.status,
        row.validated,
        row.recovery_attempts,
        row.created_at,
        row.answer,
      ]),
    ]);
  }

  return (
    <>
      <PageHeader
        eyebrow="Insight"
        title="Reliability analytics"
        description="Recorded pipeline outcomes and recovery behaviour from the backend run history. Filters and export apply to the latest stored runs."
        actions={
          <button
            type="button"
            className="btn btn-secondary"
            onClick={exportRuns}
            disabled={!filtered.length}
          >
            <Download size={14} aria-hidden />
            Export CSV
          </button>
        }
      />

      <div className="stat-grid">
        <StatCard label="Runs shown" value={filtered.length} icon={MessageSquare} loading={loading} note={`of ${history.length} stored`} />
        <StatCard label="Validated" value={validatedShown} icon={ListFilter} loading={loading} note={filtered.length ? `${percent(validatedShown / filtered.length)} of shown` : 'No runs'} />
        <StatCard label="Abstained" value={stats?.abstentions ?? filtered.filter((row) => row.status === 'INSUFFICIENT EVIDENCE').length} icon={BarChart3} loading={loading} note="Stored final decisions" />
        <StatCard label="Run-level retries" value={filtered.reduce((sum, row) => sum + row.recovery_attempts, 0)} icon={ListFilter} loading={loading} note="Stored run counters, including context recovery" />
      </div>

      <div className="stat-grid">
        <StatCard label="Recovery attempts" value={stats?.recovery_attempts ?? 0} icon={ListFilter} loading={loading} note="Persisted claim-specific rows" />
        <StatCard label="Successful recoveries" value={stats?.successful_recoveries ?? 0} icon={ListFilter} loading={loading} note="Attempts that met the evidence gate" />
        <StatCard label="Failed recoveries" value={stats?.failed_recoveries ?? 0} icon={BarChart3} loading={loading} note="Attempts that stayed below the gate" />
        <StatCard label="Abstentions" value={stats?.abstentions ?? 0} icon={BarChart3} loading={loading} note="Final ABSTAIN decisions" />
      </div>

      <div className="split-even" style={{ marginBottom: 16 }}>
        <Card title="Final decision distribution" description="Stored decisions per run: RETURN, or ABSTAIN after unresolved evidence. RECOVER is attempt-level, not a final outcome.">
          {stats?.final_decision_distribution?.length ? (
            <StatusChart
              data={stats.final_decision_distribution.map((row) => ({
                status: row.decision,
                count: row.count,
              }))}
            />
          ) : (
            <EmptyState title="No CP3-D decisions yet" description="Run a question to create the first persisted decision." />
          )}
        </Card>
        <Card title="Metric definitions" description="What each number counts; no inferred correctness.">
          <div className="list">
            {Object.entries(stats?.metric_definitions ?? {}).map(([key, definition]) => (
              <div className="list-row" key={key}>
                <span className="grow row-title mono">{key.replaceAll('_', ' ')}</span>
                <span className="row-meta" style={{ maxWidth: '65%', textAlign: 'right' }}>{definition}</span>
              </div>
            ))}
          </div>
          {stats?.attempt_decision_distribution?.length ? (
            <div className="row-wrap" style={{ marginTop: 12 }}>
              {stats.attempt_decision_distribution.map((row) => (
                <Badge tone="neutral" key={row.decision}>
                  {row.decision}: {row.count}
                </Badge>
              ))}
            </div>
          ) : null}
        </Card>
      </div>

      <Card
        title="Filters"
        description="Applied to every chart, the table, and the exported CSV."
      >
        <div className="form-grid">
          <div className="field">
            <label className="label" htmlFor="status-filter">
              Run status
            </label>
            <select
              id="status-filter"
              className="select"
              value={status}
              onChange={(event) => setStatus(event.target.value)}
            >
              <option value="all">All statuses</option>
              {statuses.map((value) => (
                <option value={value} key={value}>
                  {value}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label className="label" htmlFor="validation-filter">
              Validation
            </label>
            <select
              id="validation-filter"
              className="select"
              value={validation}
              onChange={(event) => setValidation(event.target.value)}
            >
              <option value="all">All runs</option>
              <option value="validated">Fully validated</option>
              <option value="unvalidated">Not fully validated</option>
            </select>
          </div>
        </div>
      </Card>

      {loading ? (
        <div className="card" style={{ marginTop: 16 }}>
          <LoadingLines lines={5} />
        </div>
      ) : history.length ? (
        <>
          <div className="split-even" style={{ marginTop: 16 }}>
            <Card title="Run activity" description="Questions and validated answers per day.">
              <ActivityChart data={activitySeries(filtered)} />
              <div className="chart-legend">
                <span>
                  <i style={{ background: '#8ea5ff' }} /> Questions
                </span>
                <span>
                  <i style={{ background: '#3ddcae' }} /> Validated
                </span>
              </div>
            </Card>
            <Card title="Outcome distribution" description="Stored runs by final status.">
              {statusDistribution(history).length ? (
                <StatusChart data={statusDistribution(history)} />
              ) : (
                <EmptyState title="No outcomes yet" />
              )}
            </Card>
          </div>

          <div className="split" style={{ marginTop: 16 }}>
            <Card title="Recovery attempts" description="Per run, oldest to newest among the shown runs.">
              {filtered.length ? (
                <RecoveryChart data={recoverySeries(filtered)} />
              ) : (
                <EmptyState title="No runs match the filters" />
              )}
            </Card>
            <Card title="Measurement limits" description="Read these before drawing conclusions.">
              <div className="stack" style={{ gap: 10 }}>
                <p className="note">
                  History is limited to the 20 most recent runs returned by the API. Outcomes are
                  pipeline statuses, not independently graded correctness labels.
                </p>
                <p className="note">
                  No hallucination-reduction rate is computed here, because no controlled evaluation
                  has been executed. CSV export contains the underlying rows so results can be
                  inspected directly.
                </p>
                <Badge tone="neutral">{stats?.queries ?? 0} runs recorded in total</Badge>
              </div>
            </Card>
          </div>

          <Card title={`Runs (${filtered.length})`} description="Newest first.">
            {filtered.length ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th scope="col">Question</th>
                      <th scope="col">Status</th>
                      <th scope="col">Validated</th>
                      <th scope="col">Recovery</th>
                      <th scope="col">Recorded</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <span className="row-title">{row.question}</span>
                        </td>
                        <td>
                          <StatusBadge status={row.status} />
                        </td>
                        <td>
                          <Badge tone={row.validated ? 'success' : 'neutral'}>
                            {row.validated ? 'validated' : 'no'}
                          </Badge>
                        </td>
                        <td className="num">{row.recovery_attempts}</td>
                        <td className="num">{formatDateTime(row.created_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="No runs match these filters"
                description="Clear a filter to see recorded runs again."
              />
            )}
          </Card>
        </>
      ) : (
        <Card className="section-gap">
          <EmptyState
            icon={BarChart3}
            title="No analytics yet"
            description="Analytics are computed from stored query runs. Ask a question to create the first data point."
          >
            <Link href="/workspace" className="btn btn-secondary btn-sm">
              Ask a question
            </Link>
          </EmptyState>
        </Card>
      )}
    </>
  );
}
