# Pendências

## Etapa 1 — Banco (aberta)

- [x] Migration `supabase/migrations/20261127000100_base.sql`
- [x] Testes de saldo, nível e RLS passando (`tests/db/run.sh`, Postgres 16)
- [x] Banco: schema `sancocore` no projeto Supabase da Mostraí (decisão do dono, 01/12/2026)
- [x] Migrations aplicadas em 01/12/2026 no projeto compartilhado (`sancocore_base` e
      `sancocore_rls_initplan`, depois do backup do banco). Advisors do `sancocore`: segurança
      só com o INFO esperado (`webhook_eventos` sem política: só `service_role`); performance
      só com "índice ainda não usado" (tabelas vazias). Mostraí e TICK conferidas idênticas antes
      e depois (impressão digital de tabelas, funções, políticas e privilégios)
- [ ] CI verde em Postgres 17 (precisa do workflow colado pelo dono)
- [ ] `docs/funcional.md`, antes de construir as telas (Etapas 2 e 3)

## Achados da auditoria de 27/11/2026

- `www.sancocore.com.br` responde **522**: a origem do `www` não está
  configurada no Cloudflare.
- `/admin/` está público, sem Cloudflare Access. É obrigatório antes de o
  login virar real.
- `js/contato.js` descarta a mensagem e mostra "enviado".
- Endereço inexistente responde 200 com a home: falta uma página 404.
- Não há Termos de Uso nem Política de Privacidade.
- O log de IP de login por 6 meses (Marco Civil) não está garantido
  (`docs/inventario-de-dados.md`).

## Só o dono faz

1. **Data API (antes da Etapa 3).** No painel do projeto MostrAi →
   Project Settings → Data API → Exposed schemas, acrescentar `sancocore`
   (sem tirar `public`). Sem isso o site do Core não alcança as tabelas.
2. **Termos com a cláusula do Título** (`CONSTRAINTS.md` §1) e revisão
   jurídica antes da divulgação.
3. **CI.** Copie `infra/ci/ci.yml` para `.github/workflows/ci.yml` (pelo
   site do GitHub: Add file → Create new file).
4. **Cloudflare.** Configure a origem do `www` e coloque `/admin/*` atrás
   do Access.
5. **Etapa 2.** Cadastre este projeto como contratante no painel do San
   Checkout (API.md §2).
6. **Etapa 4.** Forneça a chave da API da Claude.
