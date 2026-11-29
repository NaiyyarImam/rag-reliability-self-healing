'use client';

import { useCallback, useRef, useState, type DragEvent } from 'react';
import {
  BookOpen,
  Eye,
  FileText,
  Layers,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  StatCard,
} from '../../components/ui';
import { DocumentExplorer } from '../../components/document-explorer';
import { useWorkspace } from '../../components/workspace-provider';
import { errorMessage, formatDate, formatNumber } from '../../lib/format';

export default function KnowledgePage() {
  const { documents, stats, loading, error, refresh, uploadDocuments, deleteDocument, seedDemo } =
    useWorkspace();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadingCount, setUploadingCount] = useState(0);
  const [seeding, setSeeding] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [explorerId, setExplorerId] = useState<string | null>(null);

  const closeExplorer = useCallback(() => setExplorerId(null), []);

  const averageChunks = documents.length
    ? Math.round((stats?.chunks ?? 0) / documents.length)
    : 0;

  const needle = filter.trim().toLowerCase();
  const visibleDocuments = needle
    ? documents.filter((document) => document.name.toLowerCase().includes(needle))
    : documents;

  async function handleFiles(files: File[]) {
    if (!files.length) return;
    setUploading(true);
    setUploadingCount(files.length);
    setLocalError(null);
    setNotice(null);
    try {
      const created = await uploadDocuments(files);
      setNotice(`${created.length} document${created.length === 1 ? '' : 's'} ingested and chunked.`);
    } catch (cause) {
      setLocalError(errorMessage(cause));
    } finally {
      setUploading(false);
      setUploadingCount(0);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  async function handleSeed() {
    setSeeding(true);
    setLocalError(null);
    setNotice(null);
    try {
      const seeded = await seedDemo();
      setNotice(
        seeded.length
          ? `Added ${seeded.join(', ')}.`
          : 'Both sample policies are already indexed — nothing changed.',
      );
    } catch (cause) {
      setLocalError(errorMessage(cause));
    } finally {
      setSeeding(false);
    }
  }

  async function handleDelete(id: string) {
    setLocalError(null);
    setNotice(null);
    try {
      await deleteDocument(id);
      setConfirmId(null);
      setNotice('Document and its chunks were removed.');
    } catch (cause) {
      setLocalError(errorMessage(cause));
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Sources"
        title="Document intelligence"
        description="Documents are parsed locally, split into overlapping chunks, and indexed for retrieval. Open any source to inspect its stored passages and metadata."
        actions={
          <>
            <Button variant="ghost" icon={RefreshCw} onClick={() => void refresh()} disabled={loading}>
              Refresh
            </Button>
            <Button
              variant="secondary"
              icon={Upload}
              loading={uploading}
              onClick={() => inputRef.current?.click()}
            >
              Upload documents
            </Button>
          </>
        }
      />

      {error ? (
        <div style={{ marginBottom: 16 }}>
          <ErrorState message={error} onRetry={() => void refresh()} />
        </div>
      ) : null}
      {localError ? (
        <div style={{ marginBottom: 16 }}>
          <ErrorState message={localError} />
        </div>
      ) : null}
      {notice ? (
        <div className="notice" style={{ marginBottom: 16 }}>
          <Sparkles size={14} aria-hidden />
          <div>{notice}</div>
        </div>
      ) : null}

      <div className="grid grid-3" style={{ marginBottom: 16 }}>
        <StatCard
          label="Documents"
          value={formatNumber(stats?.documents)}
          icon={BookOpen}
          loading={loading}
          note="Indexed sources"
        />
        <StatCard
          label="Chunks"
          value={formatNumber(stats?.chunks)}
          icon={Layers}
          loading={loading}
          note="Retrievable passages"
        />
        <StatCard
          label="Average chunks / document"
          value={formatNumber(averageChunks)}
          icon={FileText}
          loading={loading}
          note="900 characters, 120 overlap"
        />
      </div>

      <div className="stack" style={{ marginBottom: 16 }}>
        <div
          className={`dropzone rise ${dragOver ? 'over' : ''}`}
          onDragOver={(event: DragEvent<HTMLDivElement>) => {
            event.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(event: DragEvent<HTMLDivElement>) => {
            event.preventDefault();
            setDragOver(false);
            void handleFiles(Array.from(event.dataTransfer.files));
          }}
        >
          <Upload size={20} color="#8ea5ff" aria-hidden />
          <h4>
            {uploading
              ? `Uploading and chunking ${uploadingCount} file${uploadingCount === 1 ? '' : 's'}…`
              : 'Drop documents here'}
          </h4>
          <p>PDF, TXT, or DOCX · up to 20 MB per file · processed locally</p>
          <input
            ref={inputRef}
            type="file"
            accept=".pdf,.txt,.docx"
            multiple
            onChange={(event) => void handleFiles(Array.from(event.target.files ?? []))}
          />
          <Button
            variant="secondary"
            size="sm"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? 'Processing…' : 'Choose files'}
          </Button>
        </div>
      </div>

      <Card
        title={`Documents (${visibleDocuments.length}${needle ? ` of ${documents.length}` : ''})`}
        description="Open a document to explore its chunks, or delete it to remove its passages from retrieval."
        actions={
          <Button variant="ghost" size="sm" icon={Sparkles} loading={seeding} onClick={() => void handleSeed()}>
            Add sample policies
          </Button>
        }
      >
        <div className="row-wrap" style={{ marginBottom: 14 }}>
          <div style={{ position: 'relative', flex: '1 1 260px', maxWidth: 340 }}>
            <Search
              size={13}
              aria-hidden
              style={{ position: 'absolute', left: 10, top: 10, color: 'var(--muted-2)' }}
            />
            <input
              className="input"
              style={{ paddingLeft: 30 }}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter documents by name…"
              aria-label="Filter documents by name"
            />
          </div>
          <Badge tone="neutral">
            <Layers size={11} aria-hidden /> {formatNumber(stats?.chunks)} passages indexed
          </Badge>
        </div>

        {loading ? (
          <div className="skeleton" style={{ height: 120 }} />
        ) : visibleDocuments.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Document</th>
                  <th scope="col">Status</th>
                  <th scope="col">Chunks</th>
                  <th scope="col">Added</th>
                  <th scope="col">
                    <span className="muted">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {visibleDocuments.map((document) => (
                  <tr key={document.id}>
                    <td>
                      <div className="doc-cell">
                        <span className="doc-icon" aria-hidden>
                          <FileText size={14} />
                        </span>
                        <span>
                          <button
                            type="button"
                            className="doc-name"
                            style={{
                              display: 'block',
                              border: 0,
                              padding: 0,
                              background: 'transparent',
                              color: 'var(--text)',
                              textAlign: 'left',
                              maxWidth: 420,
                            }}
                            onClick={() => setExplorerId(document.id)}
                            title={`Open ${document.name}`}
                          >
                            {document.name}
                          </button>
                          <span className="doc-meta" style={{ display: 'block' }}>
                            index {document.id.slice(0, 8)}
                          </span>
                        </span>
                      </div>
                    </td>
                    <td>
                      <Badge tone={document.status === 'processed' ? 'success' : 'warn'} dot>
                        {document.status}
                      </Badge>
                    </td>
                    <td className="num">{document.chunk_count}</td>
                    <td className="num">{formatDate(document.created_at)}</td>
                    <td>
                      {confirmId === document.id ? (
                        <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                          <span className="note">Remove?</span>
                          <Button
                            variant="danger"
                            size="sm"
                            onClick={() => void handleDelete(document.id)}
                          >
                            Confirm
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setConfirmId(null)}>
                            Cancel
                          </Button>
                        </div>
                      ) : (
                        <div className="row-wrap" style={{ justifyContent: 'flex-end' }}>
                          <Button
                            variant="ghost"
                            size="sm"
                            icon={Eye}
                            onClick={() => setExplorerId(document.id)}
                            aria-label={`Open ${document.name}`}
                          >
                            Open
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            icon={Trash2}
                            aria-label={`Delete ${document.name}`}
                            onClick={() => setConfirmId(document.id)}
                          />
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            icon={BookOpen}
            title={needle ? 'No documents match this filter' : 'No documents indexed'}
            description={
              needle
                ? 'Clear the filter to see every indexed document again.'
                : 'Upload your own PDF, TXT or DOCX files, or add the two illustrative attendance policies used by the demo.'
            }
          >
            {needle ? (
              <Button variant="secondary" size="sm" onClick={() => setFilter('')}>
                Clear filter
              </Button>
            ) : (
              <Button variant="secondary" size="sm" icon={Sparkles} onClick={() => void handleSeed()} loading={seeding}>
                Add sample policies
              </Button>
            )}
          </EmptyState>
        )}
        <p className="note" style={{ marginTop: 14 }}>
          Page numbers are attached only when available in the source PDF. Text and DOCX uploads do
          not receive fabricated page references.
        </p>
      </Card>

      {explorerId ? <DocumentExplorer documentId={explorerId} onClose={closeExplorer} /> : null}
    </>
  );
}
