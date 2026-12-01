# RUNBOOK — San & Co. Core

Iniciado em 27/11/2026. Cresce a cada etapa e só descreve o que já existe.

## Reverter o site

O Cloudflare Pages guarda cada deploy. No painel, abra Workers & Pages →
`san-core` → Deployments, escolha o deploy anterior e clique em
**Rollback**. Para deixar o repositório no mesmo estado, faça
`git revert <commit>` na `main`.

## Banco

- Migrations só para frente. Migration aplicada não se edita: a correção é
  uma migration nova (Lei 6).
- **O `passes_ledger` não aceita UPDATE, DELETE nem TRUNCATE.** Para
  corrigir um saldo, faça um lançamento `ajuste` com `motivo` e `criado_por`.
- **Banco compartilhado:** o Core mora no schema `sancocore` do projeto Supabase da
  Mostraí. Backup e restauração são os da Mostraí (`pg_dump` do banco inteiro, job
  `backup` no Northflank; RUNBOOK da Mostraí): restaurar o banco restaura Mostraí,
  TICK e Core juntos. Nunca rodar `revoke`/`grant` fora de `in schema sancocore`.
- Toda tabela nova: ligar RLS e revogar os privilégios padrão que o Supabase dá a
  `anon`/`authenticated` (o topo da migration base explica).
