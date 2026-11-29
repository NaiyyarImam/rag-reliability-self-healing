import type {
  AskResult,
  DocumentDetail,
  DocumentRow,
  EmbeddingBuild,
  EmbeddingStatus,
  HistoryRow,
  OllamaStatus,
  RetrievalComparison,
  RetrievalMode,
  RetrievalStatus,
  RecoveryRunSummary,
  RecoveryView,
  Settings,
  Stats,
  StoredVerification,
} from './types';

export const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, init);
  } catch {
    throw new ApiError(
      `Cannot reach the RAGFlow API at ${API}. Start it with ./scripts/start.sh and retry.`,
      0,
    );
  }

  if (!response.ok) {
    const raw = await response.text();
    let message = raw;
    try {
      const parsed = JSON.parse(raw) as { detail?: string };
      if (parsed?.detail) message = parsed.detail;
    } catch {
      /* plain-text error body */
    }
    throw new ApiError(message || `Request failed with status ${response.status}`, response.status);
  }

  return (await response.json()) as T;
}

export const api = {
  health: () => request<{ status: string; model: string }>('/api/health'),
  documents: () => request<DocumentRow[]>('/api/documents'),
  document: (id: string) => request<DocumentDetail>(`/api/documents/${id}`),
  stats: () => request<Stats>('/api/stats'),
  history: () => request<HistoryRow[]>('/api/history'),
  settings: () => request<Settings>('/api/settings'),
  ollamaStatus: () => request<OllamaStatus>('/api/ollama/status'),
  ask: (payload: { question: string; demo_mode: boolean; top_k?: number }) =>
    request<AskResult>('/api/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  upload: (form: FormData) => request<DocumentRow[]>('/api/documents', { method: 'POST', body: form }),
  deleteDocument: (id: string) => request<{ deleted: string }>(`/api/documents/${id}`, { method: 'DELETE' }),
  seedDemo: () => request<{ seeded: string[]; note: string }>('/api/demo/seed', { method: 'POST' }),
  saveSettings: (payload: Omit<Settings, 'runtime_settings_file' | 'overridden_fields' | 'persisted'>) =>
    request<Settings>('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  resetSettings: () => request<Settings>('/api/settings/reset', { method: 'POST' }),
  retrievalStatus: () => request<RetrievalStatus>('/api/retrieval/status'),
  retrievalQuestions: () => request<{ question: string }[]>('/api/retrieval/questions'),
  compareRetrieval: (payload: {
    query: string;
    top_k: number;
    methods?: RetrievalMode[];
  }) =>
    request<RetrievalComparison>('/api/retrieval/compare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  backfillEmbeddings: (batch_size = 64) =>
    request<EmbeddingBuild & { status: EmbeddingStatus }>('/api/embeddings/backfill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ batch_size }),
    }),
  verificationLatest: () => request<StoredVerification>('/api/verification/latest'),
  runVerification: (id: string) => request<StoredVerification>(`/api/runs/${id}/verification`),
  recoveryLatest: () => request<RecoveryView>('/api/recovery/latest'),
  recoveryRuns: () => request<RecoveryRunSummary[]>('/api/recovery/runs'),
  runRecovery: (id: string) => request<RecoveryView>(`/api/runs/${id}/recovery`),
};
