'use client';

import type { ButtonHTMLAttributes, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { AlertTriangle, Inbox, RefreshCw } from 'lucide-react';

/* ---------------------------------- page header ---------------------------------- */

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1 className="page-title">{title}</h1>
        <p className="page-desc">{description}</p>
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

/* ------------------------------------- card ------------------------------------- */

export function Card({
  title,
  description,
  actions,
  children,
  className = '',
  bodyClassName = '',
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`card ${className}`}>
      {title || actions ? (
        <div className="card-head">
          <div>
            {title ? <h3 className="card-title">{title}</h3> : null}
            {description ? <p className="card-desc">{description}</p> : null}
          </div>
          {actions ? <div className="card-actions">{actions}</div> : null}
        </div>
      ) : null}
      <div className={`card-body ${bodyClassName}`}>{children}</div>
    </section>
  );
}

/* ------------------------------------ button ------------------------------------ */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: 'sm' | 'md';
  icon?: LucideIcon;
  loading?: boolean;
};

export function Button({
  variant = 'secondary',
  size = 'md',
  icon: Icon,
  loading = false,
  children,
  className = '',
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      className={`btn btn-${variant} ${size === 'sm' ? 'btn-sm' : ''} ${className}`}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <span className="spinner" aria-hidden /> : Icon ? <Icon size={14} /> : null}
      {children}
    </button>
  );
}

/* ------------------------------------ badge ------------------------------------- */

type BadgeTone = 'neutral' | 'success' | 'warn' | 'danger' | 'accent';

export function Badge({
  tone = 'neutral',
  children,
  dot = false,
}: {
  tone?: BadgeTone;
  children: ReactNode;
  dot?: boolean;
}) {
  return (
    <span className={`badge ${tone === 'neutral' ? '' : `badge-${tone}`}`}>
      {dot ? <span className="dot" aria-hidden /> : null}
      {children}
    </span>
  );
}

const STATUS_TONES: Record<string, BadgeTone> = {
  HIGH: 'success',
  MODERATE: 'warn',
  LOW: 'danger',
  'INSUFFICIENT EVIDENCE': 'warn',
  SUPPORTED: 'success',
  'PARTIALLY SUPPORTED': 'warn',
  CONTRADICTED: 'danger',
  UNSUPPORTED: 'danger',
};

export function StatusBadge({ status }: { status: string }) {
  const tone = STATUS_TONES[status.toUpperCase()] ?? 'neutral';
  return (
    <Badge tone={tone} dot>
      {status}
    </Badge>
  );
}

/* ----------------------------------- stat card ---------------------------------- */

export function StatCard({
  label,
  value,
  icon: Icon,
  note,
  loading = false,
  unavailable = false,
}: {
  label: string;
  value: string | number;
  icon: LucideIcon;
  note?: string;
  loading?: boolean;
  /** Renders an honest “not recorded yet” value instead of inventing a number. */
  unavailable?: boolean;
}) {
  return (
    <div className={`stat-card ${unavailable ? 'na' : ''}`}>
      <div>
        <div className="stat-label">{label}</div>
        {loading ? (
          <div className="skeleton" style={{ width: 54, height: 26, marginTop: 8 }} />
        ) : (
          <div className="stat-value">{unavailable ? '—' : value}</div>
        )}
        {note ? <div className="stat-note">{note}</div> : null}
      </div>
      <div className="stat-icon" aria-hidden>
        <Icon size={16} />
      </div>
    </div>
  );
}

/* ------------------------------------ states ------------------------------------ */

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  children,
}: {
  icon?: LucideIcon;
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon" aria-hidden>
        <Icon size={17} />
      </div>
      <h4>{title}</h4>
      {description ? <p>{description}</p> : null}
      {children}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
  retryLabel = 'Retry',
}: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  return (
    <div className="error-panel" role="alert">
      <AlertTriangle size={15} aria-hidden />
      <div>{message}</div>
      {onRetry ? (
        <Button size="sm" variant="ghost" icon={RefreshCw} onClick={onRetry}>
          {retryLabel}
        </Button>
      ) : null}
    </div>
  );
}

export function LoadingLines({ lines = 3 }: { lines?: number }) {
  return (
    <div aria-hidden>
      {Array.from({ length: lines }).map((_, index) => (
        <div
          className="skeleton skeleton-line"
          key={index}
          style={index === lines - 1 ? { width: '58%' } : undefined}
        />
      ))}
    </div>
  );
}

/* ------------------------------------- form ------------------------------------- */

export function Field({
  label,
  htmlFor,
  help,
  children,
}: {
  label: string;
  htmlFor?: string;
  help?: string;
  children: ReactNode;
}) {
  return (
    <div className="field">
      <label className="label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {help ? <div className="help">{help}</div> : null}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <div className="switch-row">
      <div>
        <div className="label">{label}</div>
        {description ? <div className="help">{description}</div> : null}
      </div>
      <label className="switch">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          aria-label={label}
        />
        <span className="switch-track" aria-hidden />
      </label>
    </div>
  );
}

export function Meter({
  label,
  value,
  detail,
  tone = '',
}: {
  label: string;
  value: number;
  detail?: string;
  tone?: 'green' | 'amber' | '';
}) {
  const clamped = Math.max(0, Math.min(1, value));
  return (
    <div className="meter">
      <div className="meter-head">
        <span>{label}</span>
        <b>{detail ?? `${Math.round(clamped * 100)}%`}</b>
      </div>
      <div className="meter-track">
        <div className={`meter-fill ${tone}`} style={{ width: `${clamped * 100}%` }} />
      </div>
    </div>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="notice">
      <AlertTriangle size={14} aria-hidden />
      <div>{children}</div>
    </div>
  );
}
