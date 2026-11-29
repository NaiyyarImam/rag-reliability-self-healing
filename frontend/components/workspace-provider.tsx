'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api } from '../lib/api';
import { errorMessage } from '../lib/format';
import type {
  AskResult,
  DocumentRow,
  HistoryRow,
  OllamaStatus,
  Settings,
  Stats,
  StoredVerification,
} from '../lib/types';

type WorkspaceValue = {
  documents: DocumentRow[];
  stats: Stats | null;
  history: HistoryRow[];
  settings: Settings | null;
  ollama: OllamaStatus | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
  lastRun: AskResult | null;
  lastRunAt: string | null;
  refresh: () => Promise<void>;
  retryOllama: () => Promise<OllamaStatus | null>;
  runQuestion: (input: { question: string; demoMode: boolean; topK: number }) => Promise<AskResult>;
  uploadDocuments: (files: File[]) => Promise<DocumentRow[]>;
  deleteDocument: (id: string) => Promise<void>;
  seedDemo: () => Promise<string[]>;
  saveSettings: (next: Settings) => Promise<Settings>;
  resetSettings: () => Promise<Settings>;
  clearRun: () => void;
};

const WorkspaceContext = createContext<WorkspaceValue | null>(null);

// The most recent run payload is cached for this browser tab so claim and
// recovery views survive a refresh. It is the actual API response, never
// synthetic data, and it is cleared when the user clears the run.
const LAST_RUN_KEY = 'ragflow:last-run';

/** Rebuild the ask-shaped view from persisted claim rows (no invented fields). */
function fromStored(stored: StoredVerification): AskResult | null {
  if (!stored.run) return null;
  const seen = new Map<string, AskResult['chunks'][number]>();
  for (const claim of stored.claims) {
    for (const link of [...claim.supporting_evidence, ...claim.contradicting_evidence]) {
      if (seen.has(link.chunk_id)) continue;
      seen.set(link.chunk_id, {
        chunk_id: link.chunk_id,
        document_id: link.document_id,
        document_name: link.document_name,
        page: link.page,
        text: link.text,
        score: link.score,
        rank: link.rank ?? undefined,
        retrieval_method: link.retrieval_method ?? undefined,
      });
    }
  }
  const summary = stored.summary;
  return {
    id: stored.run.id,
    question: stored.run.question,
    answer: stored.run.answer,
    provider: 'stored',
    chunks: [...seen.values()],
    context_validation: {
      relevant: true,
      sufficient: false,
      query_term_coverage: 0,
      duplicate_chunks: 0,
      dated_sources_present: false,
      requested_years: [],
      missing_years: [],
      date_gap: false,
      contradiction_candidates: [],
      limitations: 'Restored from stored claim rows; retrieval-time context checks are not persisted.',
    },
    claims: stored.claims,
    claim_summary: summary
      ? {
          total_claims: summary.total_claims,
          supported: summary.supported,
          contradicted: summary.contradicted,
          insufficient: summary.insufficient,
          evidence_coverage: summary.evidence_coverage,
          method: summary.method ?? 'stored',
          assisted_claims: summary.assisted_claims ?? 0,
          invalid_citation_ids: summary.invalid_citation_ids ?? [],
          evidence_conflicts: summary.evidence_conflicts,
          version_differences: summary.version_differences,
        }
      : undefined,
    evidence_conflicts: stored.evidence_conflicts,
    reliability: {
      status: stored.run.status,
      evidence_coverage: summary?.evidence_coverage ?? 0,
      total_claim_count: summary?.total_claims,
      supported_claim_count: summary?.supported ?? 0,
      insufficient_claim_count: summary?.insufficient ?? 0,
      contradicted_claim_count: summary?.contradicted ?? 0,
      verification_status: summary?.method ?? 'stored',
    },
    recovery_attempts: stored.run.recovery_attempts,
    recovery_log: [],
    validated: stored.run.validated,
    restored: true,
  };
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [documents, setDocuments] = useState<DocumentRow[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [ollama, setOllama] = useState<OllamaStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRun, setLastRun] = useState<AskResult | null>(null);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const [nextDocuments, nextStats, nextHistory, nextSettings, nextOllama] = await Promise.all([
        api.documents(),
        api.stats(),
        api.history(),
        api.settings(),
        api.ollamaStatus().catch(() => null),
      ]);
      setDocuments(nextDocuments);
      setStats(nextStats);
      setHistory(nextHistory);
      setSettings(nextSettings);
      setOllama(nextOllama);
      setError(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(LAST_RUN_KEY);
      const cached = raw ? (JSON.parse(raw) as { run?: AskResult; at?: string }) : null;
      if (cached?.run?.id) {
        setLastRun(cached.run);
        setLastRunAt(cached.at ?? null);
        return;
      }
    } catch {
      /* unavailable or corrupt cache: fall through to stored rows */
    }
    // No tab cache: reload the last persisted verification so claim results
    // survive an API or browser restart.
    void api
      .verificationLatest()
      .then((stored) => {
        const restored = fromStored(stored);
        if (restored) {
          setLastRun(restored);
          setLastRunAt(stored.run?.created_at ?? null);
        }
      })
      .catch(() => {
        /* no persisted run yet */
      });
  }, []);

  useEffect(() => {
    if (!lastRun) return;
    try {
      window.sessionStorage.setItem(LAST_RUN_KEY, JSON.stringify({ run: lastRun, at: lastRunAt }));
    } catch {
      /* storage full or blocked: in-memory run still works */
    }
  }, [lastRun, lastRunAt]);

  const retryOllama = useCallback(async () => {
    try {
      const status = await api.ollamaStatus();
      setOllama(status);
      return status;
    } catch {
      setOllama(null);
      return null;
    }
  }, []);

  const runQuestion = useCallback<WorkspaceValue['runQuestion']>(
    async ({ question, demoMode, topK }) => {
      const result = await api.ask({ question, demo_mode: demoMode, top_k: topK });
      setLastRun(result);
      setLastRunAt(new Date().toISOString());
      setHistory((current) => [
        {
          id: result.id,
          question: result.question,
          answer: result.answer,
          status: result.reliability.status,
          recovery_attempts: result.recovery_attempts,
          validated: result.validated,
          created_at: new Date().toISOString(),
        },
        ...current,
      ].slice(0, 20));
      void refresh();
      return result;
    },
    [refresh],
  );

  const uploadDocuments = useCallback<WorkspaceValue['uploadDocuments']>(
    async (files) => {
      const form = new FormData();
      files.forEach((file) => form.append('files', file));
      const created = await api.upload(form);
      await refresh();
      return created;
    },
    [refresh],
  );

  const deleteDocument = useCallback<WorkspaceValue['deleteDocument']>(
    async (id) => {
      await api.deleteDocument(id);
      await refresh();
    },
    [refresh],
  );

  const seedDemo = useCallback<WorkspaceValue['seedDemo']>(async () => {
    const result = await api.seedDemo();
    await refresh();
    return result.seeded;
  }, [refresh]);

  const saveSettings = useCallback<WorkspaceValue['saveSettings']>(async (next) => {
    const saved = await api.saveSettings({
      ollama_url: next.ollama_url,
      ollama_model: next.ollama_model,
      embedding_model: next.embedding_model,
      top_k: next.top_k,
      similarity_threshold: next.similarity_threshold,
      max_recovery_attempts: next.max_recovery_attempts,
      max_recovery_additional_chunks: next.max_recovery_additional_chunks,
      max_recovery_seconds: next.max_recovery_seconds,
      min_evidence_threshold: next.min_evidence_threshold,
      recovery_retrieval_mode: next.recovery_retrieval_mode,
      retrieval_mode: next.retrieval_mode,
      hybrid_weight_lexical: next.hybrid_weight_lexical,
      hybrid_weight_bm25: next.hybrid_weight_bm25,
      hybrid_weight_semantic: next.hybrid_weight_semantic,
      rerank_candidates: next.rerank_candidates,
      rerank_enabled: next.rerank_enabled,
    });
    setSettings(saved);
    void retryOllama();
    return saved;
  }, [retryOllama]);

  const resetSettings = useCallback<WorkspaceValue['resetSettings']>(async () => {
    const restored = await api.resetSettings();
    setSettings(restored);
    void retryOllama();
    return restored;
  }, [retryOllama]);

  const clearRun = useCallback(() => {
    setLastRun(null);
    setLastRunAt(null);
    try {
      window.sessionStorage.removeItem(LAST_RUN_KEY);
    } catch {
      /* ignore unavailable storage */
    }
  }, []);

  const value = useMemo<WorkspaceValue>(
    () => ({
      documents,
      stats,
      history,
      settings,
      ollama,
      loading,
      refreshing,
      error,
      lastRun,
      lastRunAt,
      refresh,
      retryOllama,
      runQuestion,
      uploadDocuments,
      deleteDocument,
      seedDemo,
      saveSettings,
      resetSettings,
      clearRun,
    }),
    [
      documents,
      stats,
      history,
      settings,
      ollama,
      loading,
      refreshing,
      error,
      lastRun,
      lastRunAt,
      refresh,
      retryOllama,
      runQuestion,
      uploadDocuments,
      deleteDocument,
      seedDemo,
      saveSettings,
      resetSettings,
      clearRun,
    ],
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error('useWorkspace must be used inside WorkspaceProvider');
  return value;
}
