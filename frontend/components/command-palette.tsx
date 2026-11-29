'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CornerDownLeft,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  type LucideIcon,
} from 'lucide-react';
import { ALL_ITEMS } from '../lib/navigation';
import { useWorkspace } from './workspace-provider';

type Command = {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: LucideIcon;
  keywords?: string;
  run: () => void;
};

export function CommandPalette() {
  const router = useRouter();
  const { refresh } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);

  const close = useCallback(() => setOpen(false), []);

  const commands = useMemo<Command[]>(
    () => [
      ...ALL_ITEMS.map((item) => ({
        id: `nav:${item.href}`,
        group: 'Navigate',
        label: item.label,
        hint: item.href,
        icon: item.icon,
        keywords: item.keywords,
        run: () => router.push(item.href),
      })),
      {
        id: 'action:ask',
        group: 'Actions',
        label: 'Ask a new question',
        hint: '/workspace',
        icon: Plus,
        keywords: 'query submit',
        run: () => router.push('/workspace'),
      },
      {
        id: 'action:upload',
        group: 'Actions',
        label: 'Upload documents',
        hint: '/knowledge',
        icon: Upload,
        keywords: 'pdf txt docx ingest',
        run: () => router.push('/knowledge'),
      },
      {
        id: 'action:refresh',
        group: 'Actions',
        label: 'Refresh workspace data',
        icon: RefreshCw,
        keywords: 'reload sync stats history',
        run: () => void refresh(),
      },
    ],
    [router, refresh],
  );

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return commands;
    return commands.filter((command) =>
      `${command.label} ${command.group} ${command.hint ?? ''} ${command.keywords ?? ''}`
        .toLowerCase()
        .includes(needle),
    );
  }, [commands, query]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((current) => !current);
      }
    }
    function onRequest() {
      setOpen(true);
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('ragflow:open-palette', onRequest);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('ragflow:open-palette', onRequest);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    restoreRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery('');
    setActive(0);
    // Move focus into the search field. A click on the trigger focuses the
    // button after this effect in some browsers, so retry once on the next
    // task as well as in the animation frame.
    const focusInput = () => inputRef.current?.focus();
    focusInput();
    const frame = requestAnimationFrame(focusInput);
    const retry = window.setTimeout(focusInput, 60);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(retry);
      document.body.style.overflow = previousOverflow;
      restoreRef.current?.focus();
    };
  }, [open]);

  useEffect(() => {
    setActive((current) => Math.min(current, Math.max(filtered.length - 1, 0)));
  }, [filtered.length]);

  function runCommand(target?: Command) {
    const command = target ?? filtered[active];
    if (!command) return;
    setOpen(false);
    command.run();
  }

  if (!open) return null;

  let lastGroup = '';

  return (
    <div
      className="palette-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div className="palette" role="dialog" aria-modal="true" aria-label="Command palette">
        <div className="palette-search">
          <Search size={16} aria-hidden />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                close();
              } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive((current) => Math.min(current + 1, filtered.length - 1));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive((current) => Math.max(current - 1, 0));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                runCommand();
              }
            }}
            placeholder="Search pages and actions…"
            aria-label="Search commands"
            autoFocus
            autoComplete="off"
            spellCheck={false}
          />
          <span className="kbd">esc</span>
        </div>

        <div className="palette-list" role="listbox" aria-label="Commands">
          {filtered.length ? (
            filtered.map((command, index) => {
              const Icon = command.icon;
              const header = command.group !== lastGroup ? command.group : null;
              lastGroup = command.group;
              return (
                <div key={command.id}>
                  {header ? <div className="palette-group">{header}</div> : null}
                  <button
                    type="button"
                    role="option"
                    aria-selected={index === active}
                    className="palette-item"
                    data-active={index === active}
                    onMouseEnter={() => setActive(index)}
                    onClick={() => runCommand(command)}
                  >
                    <Icon size={14} aria-hidden />
                    <span>{command.label}</span>
                    {command.hint ? <span className="kbd">{command.hint}</span> : null}
                  </button>
                </div>
              );
            })
          ) : (
            <div className="palette-empty">No page or action matches “{query}”.</div>
          )}
        </div>

        <div className="palette-foot">
          <span>
            <span className="kbd">↑</span>
            <span className="kbd">↓</span> move
          </span>
          <span>
            <CornerDownLeft size={11} aria-hidden /> open
          </span>
          <span>
            <span className="kbd">esc</span> close
          </span>
          <span style={{ marginLeft: 'auto' }}>
            <Sparkles size={11} aria-hidden /> RAGFlow
          </span>
        </div>
      </div>
    </div>
  );
}
