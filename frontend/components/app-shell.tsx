'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Cpu, Menu, Network, Search, X } from 'lucide-react';
import { ALL_ITEMS, NAV_GROUPS, isActivePath } from '../lib/navigation';
import { CommandPalette } from './command-palette';
import { useWorkspace } from './workspace-provider';

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { error, loading, settings } = useWorkspace();
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const active = ALL_ITEMS.find((item) => isActivePath(pathname, item.href));
  const connection = loading ? 'wait' : error ? 'down' : 'ok';
  const connectionLabel = loading ? 'Connecting' : error ? 'API offline' : 'API connected';

  return (
    <div className="app-shell">
      {menuOpen ? (
        <div className="nav-overlay" onClick={() => setMenuOpen(false)} aria-hidden />
      ) : null}

      <aside className={`sidebar ${menuOpen ? 'open' : ''}`} aria-label="Primary">
        <Link href="/" className="sidebar-brand">
          <span className="brand-mark" aria-hidden>
            <Network size={18} />
          </span>
          <span>
            <span className="brand-name">RAGFlow</span>
            <span className="brand-sub">Reliability OS</span>
          </span>
        </Link>

        <nav className="nav-scroll">
          {NAV_GROUPS.map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="nav-label">{group.label}</div>
              {group.items.map((item) => {
                const isActive = isActivePath(pathname, item.href);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`nav-link ${isActive ? 'active' : ''}`}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    <Icon size={15} aria-hidden />
                    <span>{item.label}</span>
                    {item.tag ? <span className="nav-item-tag">{item.tag}</span> : null}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="local-badge">
            <span className="pulse" aria-hidden />
            <span>
              Local-first · v0.3.0
              <br /> Evidence first. Answers with receipts.
            </span>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-nav-toggle"
              onClick={() => setMenuOpen((open) => !open)}
              aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
              aria-expanded={menuOpen}
            >
              {menuOpen ? <X size={16} /> : <Menu size={16} />}
            </button>
            <div className="breadcrumb">
              <span>Workspace</span>
              <span aria-hidden>/</span>
              <b>{active?.label ?? 'Overview'}</b>
            </div>
          </div>

          <div className="topbar-right">
            <button
              type="button"
              className="palette-trigger"
              onClick={() => window.dispatchEvent(new Event('ragflow:open-palette'))}
              aria-label="Open command palette"
              title="Search pages and actions (⌘K on macOS, Ctrl+K on Windows/Linux)"
            >
              <Search size={13} aria-hidden />
              <span className="label">Search</span>
              <span className="kbd">⌘K</span>
            </button>
            {settings ? (
              <span className="chip model-chip" title="Configured Ollama model (Settings)">
                <Cpu size={12} aria-hidden />
                {settings.ollama_model}
              </span>
            ) : null}
            <span
              className={`connection-chip ${connection}`}
              title={error ?? 'FastAPI backend reachability'}
            >
              <span className="dot" aria-hidden />
              {connectionLabel}
            </span>
          </div>
        </header>

        <main className="content" id="main-content">
          {children}
        </main>
      </div>

      <CommandPalette />
    </div>
  );
}
