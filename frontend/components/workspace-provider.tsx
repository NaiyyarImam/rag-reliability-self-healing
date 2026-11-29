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
      if (!raw) return;
      const cached = JSON.parse(raw) as { run?: AskResult; at?: string };
      if (cached?.run?.id) {
        setLastRun(cached.run);
        setLastRunAt(cached.at ?? null);
      }
    } catch {
      /* unavailable or corrupt cache: start with no run */
    }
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
