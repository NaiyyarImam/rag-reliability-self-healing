export type DocumentRow = {
  id: string;
  name: string;
  status: string;
  chunk_count: number;
  created_at?: string;
};

export type StatusCount = { status: string; count: number };
export type DecisionCount = { decision: string; count: number };

export type Stats = {
  documents: number;
  chunks: number;
  queries: number;
  successful_validations: number;
  recovery_attempts: number;
  insufficient_evidence: number;
  successful_recoveries?: number;
  failed_recoveries?: number;
  abstentions?: number;
  final_decision_distribution?: DecisionCount[];
  attempt_decision_distribution?: DecisionCount[];
  metric_definitions?: Record<string, string>;
  conflicted_runs?: number;
  claims?: number;
  supported_claims?: number;
  contradicted_claims?: number;
  insufficient_claims?: number;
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

export type RetrievalMode = 'lexical' | 'bm25' | 'semantic' | 'hybrid' | 'hybrid_rerank';

export type Settings = {
  ollama_url: string;
  ollama_model: string;
  embedding_model: string;
  top_k: number;
  similarity_threshold: number;
  max_recovery_attempts: number;
  max_recovery_additional_chunks?: number;
  max_recovery_seconds?: number;
  min_evidence_threshold?: number;
  recovery_retrieval_mode?: RetrievalMode;
  retrieval_mode?: RetrievalMode;
  hybrid_weight_lexical?: number;
  hybrid_weight_bm25?: number;
  hybrid_weight_semantic?: number;
  rerank_candidates?: number;
  rerank_enabled?: boolean;
  semantic_model?: string;
  rerank_model?: string;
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
  rank?: number;
  retrieval_method?: string;
  lexical_score?: number;
  bm25_score?: number;
  semantic_score?: number;
  hybrid_score?: number;
  rerank_score?: number;
  component_ranks?: Record<string, number>;
  component_scores?: Record<string, number | null>;
};

/* ------------------------------ CP3-B retrieval ------------------------------ */

export type RetrievalMethodId = RetrievalMode;

export type RetrievalHit = {
  rank: number;
  chunk_id: string;
  document_id: string;
  document_name: string;
  page: number | null;
  text: string;
  text_length: number;
  score: number | null;
  retrieval_method: string;
  scores: Record<string, number | null>;
  component_ranks?: Record<string, number> | null;
  component_scores?: Record<string, number | null> | null;
  hybrid_rank?: number | null;
};

export type RetrievalMethodResult = {
  id: RetrievalMethodId;
  label: string;
  short: string;
  description: string;
  score_label: string;
  score_scale: string;
  available: boolean;
  unavailable_reason?: string;
  duration_ms: number;
  result_count: number;
  results: RetrievalHit[];
};

export type RetrievalOverlap = {
  a: string;
  b: string;
  shared_at_k: number;
  k: number;
  overlap: number;
  jaccard: number;
};

export type EmbeddingBuild = {
  model: string;
  dimension: number;
  total_chunks: number;
  embedded_now: number;
  remaining: number;
  batches: number;
  duration_ms: number;
  model_load_ms: number | null;
};

export type EmbeddingStatus = {
  name: string;
  dimension: number;
  loaded: boolean;
  load_ms: number | null;
  error: string | null;
  total_chunks: number;
  embedded_chunks: number;
  remaining_chunks: number;
  coverage: number;
  last_embedded_at: string | null;
};

export type ModelInfo = {
  name: string;
  loaded: boolean;
  load_ms: number | null;
  error: string | null;
  dimension?: number;
};

export type RetrievalComparison = {
  query: string;
  generated_at: string;
  top_k: number;
  corpus: {
    documents: number;
    chunks: number;
    scoped_chunks: number;
    period_filter_applied: boolean;
  };
  config: {
    rrf_k: number;
    weights: Record<string, number>;
    rerank_candidates: number;
    embedding_model: string;
    rerank_model: string;
    lexical_threshold: number;
    identical_corpus: boolean;
  };
  embeddings: {
    build: EmbeddingBuild | null;
    error: string | null;
    status: EmbeddingStatus;
  };
  methods: RetrievalMethodResult[];
  overlap: RetrievalOverlap[];
  notes: string[];
};

export type RetrievalStatus = {
  corpus: { documents: number; chunks: number };
  embeddings: EmbeddingStatus;
  models: { embedding: ModelInfo; rerank: ModelInfo };
  config: {
    retrieval_mode: RetrievalMode;
    top_k: number;
    weights: Record<string, number>;
    rerank_candidates: number;
    rrf_k: number;
  };
  methods: Omit<RetrievalMethodResult, 'available' | 'duration_ms' | 'result_count' | 'results'>[];
  database: {
    engine: string;
    path: string | null;
    size_bytes: number | null;
    schema_version: number;
    row_counts: Record<string, number>;
    integrity: string;
    migration: Record<string, unknown> | null;
    backup_directory: string;
  };
};

/* ------------------------------ CP3-C claim verification ------------------------------ */

export type ClaimStatus = 'SUPPORTED' | 'CONTRADICTED' | 'INSUFFICIENT';

export type ClaimVersion = {
  label: string;
  year: number | null;
  session: string | null;
  effective: string;
  years: number[];
};

export type ClaimAttributes = {
  numbers: { value: number; unit: string | null; raw: string }[];
  years: number[];
  sessions: number[][];
  dates: { month: string; year: number; raw: string }[];
  entities: string[];
  negated: boolean;
};

export type ClaimEvidenceLink = {
  chunk_id: string;
  document_id: string;
  document_name: string;
  page: number | null;
  text: string;
  role: 'supports' | 'contradicts' | string;
  score: number;
  coverage?: number;
  rank: number | null;
  retrieval_method: string | null;
  numeric_state?: string;
  year_state?: string;
  reason?: string;
  version?: ClaimVersion;
};

export type ClaimRecord = {
  id: string;
  index: number;
  text: string;
  source_sentence: string;
  kind: string;
  status: ClaimStatus | string;
  method: string;
  evidence_strength: number;
  explanation: string;
  attributes: ClaimAttributes;
  supporting_evidence: ClaimEvidenceLink[];
  contradicting_evidence: ClaimEvidenceLink[];
  version_differences?: string[];
};

export type ConflictSide = {
  chunk_id: string;
  document_id: string;
  document_name: string;
  page: number | null;
  version: ClaimVersion;
  retrieval_method: string | null;
  rank: number | null;
};

export type EvidenceConflict = {
  kind: string;
  is_contradiction: boolean;
  topic_overlap: number;
  left: ConflictSide;
  right: ConflictSide;
  left_value: string | null;
  right_value: string | null;
  unit: string | null;
  reason: string;
};

export type ClaimSummary = {
  total_claims: number;
  supported: number;
  contradicted: number;
  insufficient: number;
  evidence_coverage: number;
  method: string;
  assisted_claims?: number;
  model_error?: string | null;
  invalid_citation_ids?: string[];
  evidence_conflicts?: number;
  version_differences?: number;
  summary?: string;
  excluded_segments?: number;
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
  unsupported_claim_count?: number;
  insufficient_claim_count?: number;
  total_claim_count?: number;
  contradicted_claim_count: number;
  verification_status: string;
};

export type FinalDecisionRecord = {
  decision: 'RETURN' | 'RECOVER' | 'ABSTAIN' | string;
  reason: string;
  claim_outcomes: ClaimOutcome[];
  budget: RecoveryBudgetSnapshot;
  hard_conflicts?: EvidenceConflict[];
  created_at?: string;
};

export type RecoveryBudgetSnapshot = {
  max_attempts: number;
  attempts_used: number;
  remaining_attempts: number;
  max_chunks: number;
  chunks_added: number;
  remaining_chunks: number;
  max_seconds: number;
  elapsed_ms: number;
  min_evidence: number;
};

export type ClaimOutcome = {
  claim_id: string | null;
  index: number;
  text: string;
  status: string;
  strength: number;
  method: string;
  explanation: string;
  supporting_evidence: ClaimEvidenceLink[];
  contradicting_evidence: ClaimEvidenceLink[];
  version_differences: string[];
};

export type RecoveryAttemptRecord = {
  id: string;
  claim_id: string;
  claim_text: string;
  attempt_number: number;
  trigger_status: string;
  query: string;
  query_strategy: string;
  retrieval_mode: string;
  retrieved: (ClaimEvidenceLink & {
    added?: boolean;
    duplicate?: boolean;
    budget_capped?: boolean;
    text?: string;
  })[];
  added_chunk_ids: string[];
  before: Partial<ClaimRecord>;
  after: Partial<ClaimRecord>;
  before_status: string;
  after_status: string;
  before_strength: number;
  after_strength: number;
  recovered: boolean;
  decision: string;
  duration_ms: number;
  failure_reason: string | null;
  budget: RecoveryBudgetSnapshot;
  created_at: string;
};

export type RecoveryRunSummary = {
  id: string;
  question: string;
  status: string;
  validated: boolean;
  created_at: string;
  decision: string | null;
  attempts: number;
};

export type RecoveryView = {
  run: StoredRunMeta | null;
  attempts: RecoveryAttemptRecord[];
  decision: FinalDecisionRecord | null;
  claims: ClaimRecord[];
  summary: StoredVerification['summary'];
};

export type AskResult = {
  id: string;
  question: string;
  answer: string;
  provider: string;
  chunks: EvidenceChunk[];
  context_validation: ContextValidation;
  claims: ClaimRecord[];
  claim_summary?: ClaimSummary;
  evidence_conflicts?: EvidenceConflict[];
  restored?: boolean;
  reliability: Reliability;
  recovery_attempts: number;
  recovery_events?: Omit<RecoveryAttemptRecord, 'id' | 'created_at'>[];
  final_decision?: FinalDecisionRecord;
  recovery_log: RecoveryEvent[];
  validated: boolean;
  retrieval_mode?: RetrievalMode;
};

export type StoredRunMeta = {
  id: string;
  question: string;
  answer: string;
  status: string;
  validated: boolean;
  created_at: string;
  recovery_attempts: number;
};

export type StoredVerification = {
  run: StoredRunMeta | null;
  claims: ClaimRecord[];
  evidence_conflicts: EvidenceConflict[];
  summary: {
    total_claims: number;
    supported: number;
    contradicted: number;
    insufficient: number;
    evidence_coverage: number;
    method?: string;
    assisted_claims?: number;
    invalid_citation_ids?: string[];
    evidence_conflicts?: number;
    version_differences?: number;
    meta_persisted?: boolean;
  } | null;
};
