import './globals.css';
import type { ReactNode } from 'react';
export const metadata = { title: 'RAGFlow | Evidence workspace', description: 'Reliability-focused retrieval augmented generation prototype' };
export default function RootLayout({children}:{children:ReactNode}) { return <html lang="en"><body>{children}</body></html>; }
