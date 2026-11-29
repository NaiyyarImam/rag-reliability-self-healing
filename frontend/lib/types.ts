export type DocumentRow = {
  id: string;
  name: string;
  status: string;
  chunk_count: number;
  created_at?: string;
};

export type StatusCount = { status: string; count: number };

export type Stats = {
  documents: number;
  chunks: number;
  queries: number;
  successful_validations: number;
  recovery_attempts: number;
  insufficient_evidence: number;
  successful_recoveries?: number;
  conflicted_runs?: number;
  status_breakdown?: StatusCount[];
  average_chunks_per_document?: number;
  latest_run_at?: string | null;
};

export type DocumentChunk = {
  id: string;
  page: number | null;
  position: number;
  characters: number;
  text: string;
};

export type DocumentDetail = DocumentRow & {
  chunks: DocumentChunk[];
};

export type HistoryRow = {
  id: string;
  question: string;
  answer: string;
  status: string;
  recovery_attempts: number;
  validated: boolean;
  created_at: string;
};

export type Settings = {
  ollama_url: string;
  ollama_model: string;
  embedding_model: string;
  top_k: number;
  similarity_threshold: number;
  max_recovery_attempts: number;
  runtime_settings_file?: string;
  overridden_fields?: string[];
  persisted?: boolean;
};

export type OllamaStatus = {
  reachable: boolean;
  models: string[];
  configured_model: string;
  model_available: boolean;
  error: string | null;
  checked_at: string;
};

export type EvidenceChunk = {
  chunk_id: string;
  document_id: string;
  document_name: string;
  page: number | null;
  text: string;
  score: number;
  /** Reserved for the CP3-B hybrid retrieval metadata; absent today. */
  retrieval_method?: string;
  bm25_score?: number;
  semantic_score?: number;
  hybrid_score?: number;
  rerank_score?: number;
};

export type Claim = {
  claim: string;
  label: 'Supported' | 'Partially Supported' | 'Unsupported' | 'Contradicted' | string;
  support_ratio: number;
  evidence: EvidenceChunk | null;
};

export type ContextValidation = {
  relevant: boolean;
  sufficient: boolean;
  query_term_coverage: number;
  duplicate_chunks: number;
  dated_sources_present: boolean;
  requested_years: number[];
  missing_years: number[];
  date_gap: boolean;
  contradiction_candidates: {
    sources: string[];
    period: string[];
    values: string[][];
    reason: string;
  }[];
  limitations: string;
};

export type RecoveryEvent = {
  attempt: number;
  stage: string;
  message: string;
};

export type Reliability = {
  status: string;
  evidence_coverage: number;
  supported_claim_count: number;
  unsupported_claim_count: number;
  contradicted_claim_count: number;
  verification_status: string;
};

export type AskResult = {
  id: string;
  question: string;
  answer: string;
  provider: string;
  chunks: EvidenceChunk[];
  context_validation: ContextValidation;
  claims: Claim[];
  reliability: Reliability;
  recovery_attempts: number;
  recovery_log: RecoveryEvent[];
  validated: boolean;
};
