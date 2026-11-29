import './globals.css';
import type { ReactNode } from 'react';
import { AppShell } from '../components/app-shell';
import { WorkspaceProvider } from '../components/workspace-provider';

export const metadata = {
  title: {
    default: 'RAGFlow | Reliability workspace',
    template: '%s · RAGFlow',
  },
  description:
    'Evidence-first retrieval augmented generation: inspect retrieval, claim verification, recovery and abstention decisions.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <WorkspaceProvider>
          <AppShell>{children}</AppShell>
        </WorkspaceProvider>
      </body>
    </html>
  );
}
