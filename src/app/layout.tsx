import type { Metadata } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { AppShell } from '@/components/AppShell';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap'
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap'
});

export const metadata: Metadata = {
  title: 'Shark Devin — Plataforma Agêntica Multi-Repo',
  description: 'Plataforma local-first multi-repositório poliglota inspirada no Devin e alimentada pelo shark-sdk.'
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`dark ${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="font-sans bg-ground text-[rgba(255,255,255,0.9)] antialiased selection:bg-[#49b0ff]/30 selection:text-white overflow-hidden">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
