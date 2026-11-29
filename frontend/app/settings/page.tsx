'use client';

import { useEffect, useState } from 'react';
import {
  Check,
  Cpu,
  Database,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  Sliders,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Field,
  LoadingLines,
  Notice,
  PageHeader,
  Switch,
} from '../../components/ui';
import { useWorkspace } from '../../components/workspace-provider';
import { errorMessage } from '../../lib/format';
import type { Settings } from '../../lib/types';

const COMPARE_KEYS = [
  'ollama_url',
  'ollama_model',
  'embedding_model',
  'top_k',
  'similarity_threshold',
  'max_recovery_attempts',
] as const;

export default function SettingsPage() {
  const { settings, ollama, loading, error, refresh, retryOllama, saveSettings, resetSettings } =
    useWorkspace();
  const [form, setForm] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [saved, setSaved] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (settings) setForm(settings);
  }, [settings]);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 3500);
    return () => clearTimeout(timer);
  }, [saved]);

  function update(patch: Partial<Settings>) {
    setForm((current) => (current ? { ...current, ...patch } : current));
    setSaved(false);
  }

  async function handleSave() {
    if (!form) return;
    setSaving(true);
    setLocalError(null);
    try {
      await saveSettings(form);
      setSaved(true);
    } catch (cause) {
      setLocalError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  async function handleReset() {
    setResetting(true);
    setLocalError(null);
    try {
      const restored = await resetSettings();
      setForm(restored);
      setSaved(false);
    } catch (cause) {
      setLocalError(errorMessage(cause));
    } finally {
      setResetting(false);
    }
  }

  async function handleCheck() {
    setChecking(true);
    await retryOllama();
    setChecking(false);
  }

  const dirty = Boolean(
    form && settings && COMPARE_KEYS.some((key) => form[key] !== settings[key]),
  );

  if (!form) {
    return (
      <>
        <PageHeader
          eyebrow="Configuration"
          title="Settings"
          description="Runtime configuration for retrieval, recovery bounds, and the local generation model."
        />
        {error ? <ErrorState message={error} onRetry={() => void refresh()} /> : <LoadingLines lines={6} />}
      </>
    );
  }

  const thresholdFill = `${Math.min(100, (form.similarity_threshold / 0.5) * 100)}%`;
  const topKFill = `${((form.top_k - 1) / 14) * 100}%`;
  const recoveryFill = `${(form.max_recovery_attempts / 5) * 100}%`;

  return (
    <>
      <PageHeader
        eyebrow="Configuration"
        title="Settings"
        description="Changes are saved to a runtime overrides file and re-applied on restart. backend/.env is never modified."
        actions={
          <>
            <Badge tone={settings?.overridden_fields?.length ? 'accent' : 'neutral'} dot>
              {settings?.overridden_fields?.length
                ? `${settings.overridden_fields.length} saved override${settings.overridden_fields.length === 1 ? '' : 's'}`
                : 'Using deployment values'}
            </Badge>
            <Button
              variant={dirty ? 'primary' : 'secondary'}
              icon={Save}
              loading={saving}
              disabled={!dirty}
              onClick={() => void handleSave()}
            >
              {dirty ? 'Save changes' : 'Everything saved'}
            </Button>
          </>
        }
      />

      {error ? <div style={{ marginBottom: 16 }}><ErrorState message={error} onRetry={() => void refresh()} /></div> : null}
      {localError ? <div style={{ marginBottom: 16 }}><ErrorState message={localError} /></div> : null}
      {saved ? (
        <div className="notice" style={{ marginBottom: 16 }}>
          <Check size={14} color="#3ddcae" aria-hidden />
          <div>
            <b>Settings persisted.</b> Stored in <span className="mono">{settings?.runtime_settings_file}</span> and
            applied to this process immediately.
          </div>
        </div>
      ) : null}

      <div className="settings-grid">
        <div className="stack">
          <Card title="Generation provider" description="Local Ollama endpoint and model used in live LLM mode.">
            <div className="stack" style={{ gap: 14 }}>
              <Field label="Ollama endpoint" htmlFor="ollama-url" help="Must be reachable from the FastAPI process.">
                <input
                  id="ollama-url"
                  className="input"
                  value={form.ollama_url}
                  onChange={(event) => update({ ollama_url: event.target.value })}
                  placeholder="http://localhost:11434"
                  spellCheck={false}
                />
              </Field>

              <Field
                label="Model"
                htmlFor="ollama-model"
                help="Enter an exact installed tag. Deterministic demo mode never calls this model."
              >
                <input
                  id="ollama-model"
                  className="input"
                  value={form.ollama_model}
                  onChange={(event) => update({ ollama_model: event.target.value })}
                  list="installed-models"
                  spellCheck={false}
                />
                <datalist id="installed-models">
                  {(ollama?.models ?? []).map((model) => (
                    <option value={model} key={model} />
                  ))}
                </datalist>
              </Field>

              <div className="divider" />

              <div className="switch-row">
                <div>
                  <div className="label">Deterministic demo mode</div>
                  <div className="help">
                    Selectable per question in the AI Workspace. It returns real matched excerpts and
                    performs no inference.
                  </div>
                </div>
                <Badge tone="neutral">per run</Badge>
              </div>
            </div>
          </Card>

          <Card title="Retrieval and recovery" description="Applied to the next question; no restart required.">
            <div className="stack" style={{ gap: 18 }}>
              <Field label={`Top K retrieval · ${form.top_k}`} htmlFor="top-k" help="Maximum chunks passed to validation and generation.">
                <input
                  id="top-k"
                  className="input"
                  type="range"
                  min={1}
                  max={15}
                  value={form.top_k}
                  style={{ background: `linear-gradient(90deg, var(--accent) ${topKFill}, #1b2638 ${topKFill})` }}
                  onChange={(event) => update({ top_k: Number(event.target.value) })}
                />
              </Field>

              <Field
                label={`Similarity threshold · ${form.similarity_threshold.toFixed(2)}`}
                htmlFor="threshold"
                help="Lexical cosine cutoff for retrieval. This is a retrieval filter, not factual confidence."
              >
                <input
                  id="threshold"
                  className="input"
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.01}
                  value={form.similarity_threshold}
                  style={{ background: `linear-gradient(90deg, var(--accent) ${thresholdFill}, #1b2638 ${thresholdFill})` }}
                  onChange={(event) => update({ similarity_threshold: Number(event.target.value) })}
                />
              </Field>

              <Field
                label={`Maximum recovery attempts · ${form.max_recovery_attempts}`}
                htmlFor="recovery"
                help="Hard upper bound on reformulation and re-retrieval loops. The pipeline cannot run unbounded."
              >
                <input
                  id="recovery"
                  className="input"
                  type="range"
                  min={0}
                  max={5}
                  value={form.max_recovery_attempts}
                  style={{ background: `linear-gradient(90deg, var(--accent) ${recoveryFill}, #1b2638 ${recoveryFill})` }}
                  onChange={(event) => update({ max_recovery_attempts: Number(event.target.value) })}
                />
              </Field>

              <Field
                label="Embedding backend"
                htmlFor="embedding-model"
                help="The lexical index is active. FastEmbed ONNX semantic embeddings arrive in a later checkpoint with lexical fallback."
              >
                <input id="embedding-model" className="input" value={form.embedding_model} readOnly />
              </Field>
            </div>
          </Card>
        </div>

        <div className="stack">
          <Card
            title="Ollama health"
            description={ollama?.checked_at ? `Checked ${new Date(ollama.checked_at).toLocaleTimeString()}` : 'No check recorded yet.'}
            actions={
              <Button variant="ghost" size="sm" icon={RefreshCw} loading={checking} onClick={() => void handleCheck()}>
                Check
              </Button>
            }
          >
            {ollama ? (
              <div className="stack" style={{ gap: 12 }}>
                <div className="row-wrap">
                  <Badge tone={ollama.reachable ? 'success' : 'danger'} dot>
                    {ollama.reachable ? 'Endpoint reachable' : 'Endpoint unreachable'}
                  </Badge>
                  <Badge tone={ollama.model_available ? 'success' : 'warn'} dot>
                    {ollama.model_available ? 'Model available' : 'Model missing'}
                  </Badge>
                </div>
                {!ollama.reachable ? (
                  <Notice>
                    Could not reach <span className="mono">{form.ollama_url}</span>. Check that Ollama is
                    running, then press Check. Deterministic demo mode still works.
                  </Notice>
                ) : null}
                {ollama.reachable && !ollama.model_available ? (
                  <Notice>
                    <b>{form.ollama_model}</b> is not installed on this Ollama instance. Choose an
                    installed tag below or pull the model first.
                  </Notice>
                ) : null}
                <div>
                  <div className="label" style={{ marginBottom: 7 }}>
                    Installed models
                  </div>
                  {ollama.models.length ? (
                    <div className="list">
                      {ollama.models.map((model) => (
                        <div className="list-row" key={model}>
                          <Cpu size={14} color="#8492a9" aria-hidden />
                          <div className="grow">
                            <div className="row-title mono">{model}</div>
                          </div>
                          {model === form.ollama_model ? (
                            <Badge tone="accent">selected</Badge>
                          ) : (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => update({ ollama_model: model })}
                            >
                              Use
                            </Button>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="note">{ollama.error ?? 'No models reported by the endpoint.'}</p>
                  )}
                </div>
              </div>
            ) : (
              <EmptyState
                icon={Server}
                title="Model status unavailable"
                description="The backend could not be queried. Refresh the page or check the API connection."
              >
                <Button variant="secondary" size="sm" onClick={() => void handleCheck()}>
                  Check again
                </Button>
              </EmptyState>
            )}
          </Card>

          <Card title="Persistence" description="Where saved settings live.">
            <div className="stack" style={{ gap: 12 }}>
              <div className="list">
                <div className="list-row">
                  <Sliders size={14} color="#8492a9" aria-hidden />
                  <div className="grow">
                    <div className="row-title">Runtime overrides file</div>
                    <div className="row-meta mono">{settings?.runtime_settings_file ?? 'runtime_settings.json'}</div>
                  </div>
                </div>
                <div className="list-row">
                  <Database size={14} color="#8492a9" aria-hidden />
                  <div className="grow">
                    <div className="row-title">Deployment configuration</div>
                    <div className="row-meta">backend/.env — read at startup, never written by the UI</div>
                  </div>
                </div>
              </div>
              <p className="note">
                Saving writes all six values atomically, so the next startup restores them without
                editing environment files or committing secrets.
              </p>
              <div>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={RotateCcw}
                  loading={resetting}
                  onClick={() => void handleReset()}
                >
                  Remove saved overrides
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
