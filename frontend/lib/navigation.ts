import type { LucideIcon } from 'lucide-react';
import {
  ArrowLeftRight,
  BarChart3,
  BookOpen,
  LayoutDashboard,
  MessageSquare,
  RefreshCw,
  Settings as SettingsIcon,
  ShieldCheck,
  Sparkles,
  Workflow,
} from 'lucide-react';

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Short honesty tag rendered next to the label. */
  tag?: string;
  /** Extra terms the command palette can match on. */
  keywords?: string;
};

export const NAV_GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Workspace',
    items: [
      { href: '/', label: 'Overview', icon: LayoutDashboard, keywords: 'command centre dashboard home' },
      { href: '/workspace', label: 'AI Workspace', icon: MessageSquare, keywords: 'ask question answer query' },
      { href: '/knowledge', label: 'Knowledge Base', icon: BookOpen, keywords: 'documents upload chunks sources' },
    ],
  },
  {
    label: 'Evidence',
    items: [
      { href: '/live', label: 'Live Intelligence', icon: Sparkles, tag: 'trace', keywords: 'pipeline stages log' },
      { href: '/verification', label: 'Claim Verification', icon: ShieldCheck, keywords: 'claims evidence support' },
      { href: '/recovery', label: 'Recovery Monitor', icon: RefreshCw, keywords: 'retry abstention' },
      { href: '/comparison', label: 'Retrieval Lab', icon: ArrowLeftRight, tag: 'lab', keywords: 'bm25 semantic hybrid rerank comparison laboratory' },
    ],
  },
  {
    label: 'Insight',
    items: [
      { href: '/analytics', label: 'Reliability Analytics', icon: BarChart3, keywords: 'charts outcomes export' },
      { href: '/architecture', label: 'Architecture', icon: Workflow, keywords: 'system stages design' },
    ],
  },
  {
    label: 'System',
    items: [{ href: '/settings', label: 'Settings', icon: SettingsIcon, keywords: 'model ollama config' }],
  },
];

export const ALL_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

export function isActivePath(pathname: string, href: string): boolean {
  return href === '/' ? pathname === '/' : pathname.startsWith(href);
}
