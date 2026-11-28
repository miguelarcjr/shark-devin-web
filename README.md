# Shark Devin Web

Plataforma agêntica **local-first**, **multi-repositório** e **poliglota** (TypeScript, Java, Go, Python) construída com Next.js 15 App Router, React 19, SQLite (`node:sqlite` + WAL) e alimentada por [`shark-sdk`](https://github.com/miguelarcjr/shark-sdk).

## Principais Recursos

- **Ask & Deep Research:** navegação arquitetural top-down via DeepWiki (`repo-note` L0 → páginas L1 → índice de símbolos L2 + LSP headless), citações verificadas (`repo/path:Lstart-Lend`) e pesquisa multi-turno com coletores paralelos e reflexão de lacunas.
- **Execução Agêntica Isolada:** worktrees Git isolados na branch `shark/<slug>` sem tocar na branch principal, gates determinísticos (LSP/Compilador, Testes, Verificação em Browser e Guardrails L1 de terminal).
- **Sessões Conversacionais Multi-Turn:** histórico persistido em `session_messages`, fila de instruções, preview de diff, push/PR e terminal interativo.
- **DeepWiki Automático:** indexação Map-Reduce com diagramas Mermaid e reindexação incremental por diff Git.
- **Personalizações (`/customize`):** Skills, MCP Servers, Hooks (`PreToolUse`/`PostToolUse`/`Stop`) com histórico de versões, Regras (`always` / `glob`) e Memória persistente.
- **Zero-Config pela Interface (`/settings`):**
  - Alternância entre **StackSpot AI** (com 2 agentes dedicados `shark-devin-agent` + `shark-devin-worker`, schemas Draft-07 enxutos, prompts prontos para copiar, teste de autenticação e armazenamento criptografado AES-256-GCM de `Client ID`/`Client Key`) e **OpenAI-Compatible** (via `~/.sharkrc` ou diretamente pela UI).
  - Seleção visual de repositórios locais em `/settings/repositories` via seletor de pastas do sistema operacional ou navegador de diretórios inline.

## Requisitos

- Node.js `>= 22.0.0` (necessário para `node:sqlite`)
- Git instalado no PATH

## Como Executar

```bash
npm install
npm run build
npm run start
```

Para desenvolvimento:

```bash
npm run dev
```

Acesse `http://127.0.0.1:3030` (ou `http://localhost:3030`), configure seu provedor de IA em **`/settings`** e conecte um repositório em **`/settings/repositories`**.

## Scripts Úteis

- `npm run typecheck` — Verificação TypeScript (`tsc --noEmit`)
- `npm run test:kernel` — Testes unitários e de integração do kernel
- `npx tsx --test tests/stackspot.test.ts` — Validação de schemas estritos, factory e protocolo StackSpot
- `npm run export-schema -- agent|worker [--minified] [--prompt]` — Exporta o Output JSON Schema e System Prompt dos agentes StackSpot via CLI

## Licença

MIT © 2026 Miguel Arcangelo
