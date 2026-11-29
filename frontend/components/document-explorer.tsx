'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  Layers,
  Search,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { errorMessage, formatDate } from '../lib/format';
import type { DocumentDetail } from '../lib/types';
import { Badge, ErrorState, LoadingLines } from './ui';
import { useWorkspace } from './workspace-provider';

function highlightFirst(text: string, needle: string) {
  if (!needle) return text;
  const index = text.toLowerCase().indexOf(needle);
  if (index === -1) return text;
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + needle.length)}</mark>
      {text.slice(index + needle.length)}
    </>
  );
}

/**
 * Read-only knowledge explorer for one document.
 *
 * Content is the stored chunk text — the app never kept the original binary, so
 * this is the authoritative "original document" view available today. Page
 * navigation only appears for sources that carry page numbers.
 */
export function DocumentExplorer({
  documentId,
  highlightChunkId,
  onClose,
}: {
  documentId: string;
  highlightChunkId?: string | null;
  onClose: () => void;
}) {
  const { lastRun } = useWorkspace();
  const [detail, setDetail] = useState<DocumentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState<number | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);

  const retrieve = useCallback(() => {
    let live = true;
    setDetail(null);
    setError(null);
    api
      .document(documentId)
      .then((next) => {
        if (!live) return;
        setDetail(next);
        const pages = Array.from(
          new Set(next.chunks.map((chunk) => chunk.page).filter((value): value is number => value !== null)),
        ).sort((a, b) => a - b);
        const target = highlightChunkId
          ? next.chunks.find((chunk) => chunk.id === highlightChunkId)?.page
          : null;
        setPage(target ?? pages[0] ?? null);
      })
      .catch((cause) => {
        if (live) setError(errorMessage(cause));
      });
    return () => {
      live = false;
    };
  }, [documentId, highlightChunkId]);

  useEffect(() => retrieve(), [retrieve]);

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previous?.focus();
    };
  }, [onClose]);

  const pages = useMemo(() => {
    if (!detail) return [] as number[];
    return Array.from(
      new Set(detail.chunks.map((chunk) => chunk.page).filter((value): value is number => value !== null)),
    ).sort((a, b) => a - b);
  }, [detail]);

  const retrievedIds = useMemo(() => {
    if (!lastRun) return new Set<string>();
    return new Set(lastRun.chunks.map((chunk) => chunk.chunk_id));
  }, [lastRun]);

  const needle = query.trim().toLowerCase();
  const searchResults = detail && needle
    ? detail.chunks.filter((chunk) => chunk.text.toLowerCase().includes(needle))
    : null;
  const visible = searchResults ?? (
    detail && page !== null
      ? detail.chunks.filter((chunk) => chunk.page === page)
      : detail?.chunks ?? []
  );

  useEffect(() => {
    if (detail && highlightChunkId) {
      highlightRef.current?.scrollIntoView({ block: 'center' });
    }
  }, [detail, highlightChunkId, page]);

  const pageIndex = page !== null ? pages.indexOf(page) : -1;

  return (
    <div
      className="drawer-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside className="drawer" role="dialog" aria-modal="true" aria-label="Document explorer">
        <div className="drawer-head">
          <span className="doc-icon" aria-hidden>
            <FileText size={15} />
          </span>
          <div className="grow">
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 15, fontWeight: 600, wordBreak: 'break-word' }}>
              {detail?.name ?? 'Loading document…'}
            </div>
            <div className="row-meta">
              {detail
                ? `${detail.chunk_count} chunks · added ${formatDate(detail.created_at)} · ${detail.status}`
                : 'Reading stored chunks from the index'}
            </div>
          </div>
          <button
            type="button"
            ref={closeRef}
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="Close document explorer"
          >
            <X size={15} aria-hidden />
          </button>
        </div>

        <div className="drawer-body">
          {error ? (
            <ErrorState message={error} onRetry={retrieve} />
          ) : !detail ? (
            <LoadingLines lines={8} />
          ) : (
            <>
              <div className="row-wrap" style={{ marginBottom: 14 }}>
                <span className="chip">
                  <Layers size={11} aria-hidden /> Chunks <b>{detail.chunks.length}</b>
                </span>
                <span className="chip">
                  Pages{' '}
                  <b>{pages.length ? `${pages[0]}–${pages[pages.length - 1]}` : 'not available'}</b>
                </span>
                <span className="chip">
                  Retrieved in latest run{' '}
                  <b>{detail.chunks.filter((chunk) => retrievedIds.has(chunk.id)).length}</b>
                </span>
                <Badge tone="neutral">Read only</Badge>
              </div>

              <div className="drawer-tools">
                <div className="field grow" style={{ minWidth: 200 }}>
                  <div style={{ position: 'relative' }}>
                    <Search
                      size={13}
                      aria-hidden
                      style={{ position: 'absolute', left: 10, top: 10, color: 'var(--muted-2)' }}
                    />
                    <input
                      className="input"
                      style={{ paddingLeft: 30 }}
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search inside this document…"
                      aria-label="Search inside this document"
                    />
                  </div>
                </div>
                {searchResults ? (
                  <span className="note">
                    {searchResults.length} match{searchResults.length === 1 ? '' : 'es'}
                  </span>
                ) : pages.length > 1 ? (
                  <div className="page-strip">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setPage(pages[Math.max(pageIndex - 1, 0)])}
                      disabled={pageIndex <= 0}
                      aria-label="Previous page"
                    >
                      <ChevronLeft size={13} aria-hidden />
                    </button>
                    <span className="mono" style={{ minWidth: 74, textAlign: 'center' }}>
                      page {page ?? '—'} / {pages[pages.length - 1]}
                    </span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setPage(pages[Math.min(pageIndex + 1, pages.length - 1)])}
                      disabled={pageIndex >= pages.length - 1}
                      aria-label="Next page"
                    >
                      <ChevronRight size={13} aria-hidden />
                    </button>
                  </div>
                ) : null}
              </div>

              {visible.length ? (
                <div>
                  {visible.map((chunk) => {
                    const isRetrieved = retrievedIds.has(chunk.id);
                    const isHighlighted = chunk.id === highlightChunkId;
                    return (
                      <div
                        key={chunk.id}
                        ref={isHighlighted ? highlightRef : undefined}
                        className={`chunk ${isRetrieved ? 'retrieved' : ''}`}
                      >
                        <div className="chunk-head">
                          <span className="mono">#{chunk.position}</span>
                          <span>{chunk.page !== null ? `page ${chunk.page}` : 'no page metadata'}</span>
                          <span>{chunk.characters.toLocaleString()} chars</span>
                          {isRetrieved ? <Badge tone="success">retrieved</Badge> : null}
                          {isHighlighted ? <Badge tone="accent">claim evidence</Badge> : null}
                        </div>
                        {highlightFirst(chunk.text, needle)}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="empty">
                  <h4>{needle ? 'No passage matches that search' : 'No stored text for this page'}</h4>
                  <p>
                    {needle
                      ? 'Try a shorter phrase. Search runs over the stored chunk text only.'
                      : 'This page produced no extractable text during ingestion.'}
                  </p>
                </div>
              )}

              <p className="note" style={{ marginTop: 14 }}>
                RAGFlow stores extracted chunk text, not the original binary. Page labels come from
                the source PDF; TXT and DOCX uploads have no page metadata. Highlighted passages were
                retrieved for the most recent run in this session.
              </p>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
