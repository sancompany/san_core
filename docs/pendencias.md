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
- [x] `sancocore_ledger_exige_pedido_pago` aplicada em 01/12/2026 (achado da revisão do PR #1):
      compra só credita pedido `pago`, estorno só debita pedido `estornado`. Core vazio na hora
      (0 pedidos, 0 lançamentos); impressão digital da Mostraí e TICK idêntica antes e depois
      (`242948e0…`, 2.918 itens). Advisor de segurança passou a listar `tem_papel` e
      `nivel_do_usuario` como `security definer` executáveis por `anon`/`authenticated`
      (lints 0028/0029): **esperado** — as políticas de RLS chamam essas funções com o papel de
      quem consulta, e elas só respondem sobre a própria conta (`auth.uid()`)
- [ ] CI verde em Postgres 17 (precisa do workflow colado pelo dono)
- [x] `docs/funcional.md` (criado na Etapa 2)

## Etapa 2 — Checkout (aberta em 01/12/2026, a pedido do dono com o CI da Etapa 1 ainda por colar)

- [x] Migration `20261201000300_checkout.sql`: `criar_pedido`, `pedido_para_checkout`,
      `aplicar_status_checkout`, arrependimento, conciliação; testes em `tests/db/test_03_checkout.sql`
- [x] Edge Function `sancocore-checkout` (`supabase/functions/`), testes em `tests/functions/`
- [x] Migration `sancocore_checkout` aplicada e função `sancocore-checkout` publicada (v1,
      `verify_jwt` desligado: a função se autentica sozinha) em 01/12/2026. Core vazio na hora;
      Mostraí e TICK idênticas antes e depois (`242948e0…`, 2.918 itens). Sem secrets, todas as
      rotas respondem 503 no ar (conferido). Advisor novo: `criar_pedido` executável por
      `authenticated` (lint 0029) — **esperado**, é a única porta do membro e usa `auth.uid()`
- [ ] Secrets da função configurados e contratante cadastrado no Checkout (abaixo, "Só o dono faz")
- [ ] Agendamento diário da conciliação (decisão do dono: `pg_cron` é extensão do banco inteiro)
- [ ] E-mail de confirmação da compra ao comprador (CDC; o Checkout não manda) — precisa de
      provedor de e-mail; antes de abrir a venda
- [ ] Nota fiscal por venda — antes de abrir a venda (contador)
- [ ] Os seis passos do API.md §11 com pagamento real de valor baixo (Pix), incluindo estorno
      pelo arrependimento, depois dos secrets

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

1. ~~**Data API.**~~ Feito pelo dono em 01/12/2026: `sancocore` exposto.
2. **Termos com a cláusula do Título** (`CONSTRAINTS.md` §1) e revisão
   jurídica antes da divulgação.
3. **CI.** Copie `infra/ci/ci.yml` para `.github/workflows/ci.yml` (pelo
   site do GitHub: Add file → Create new file).
4. **Cloudflare.** Configure a origem do `www` e coloque `/admin/*` atrás
   do Access.
5. **Etapa 2 — ligar o Checkout.** Ordem: cadastrar o contratante, depois os secrets.
   - Painel do San Checkout (`/admin.html`) → novo contratante:
     id `sancocore`; apiBaseUrl
     `https://wnbztsprmzarexnncchg.supabase.co/functions/v1/sancocore-checkout`;
     webhookUrl `…/sancocore-checkout/webhook`; métodos Pix e cartão;
     `retornoDominios` `https://sancocore.com.br`. Guardar a `api_key` que ele devolve.
   - Supabase (projeto MostrAi) → Edge Functions → Secrets: `SANCOCORE_CHECKOUT_KEY` (a `api_key`),
     `SANCOCORE_CHECKOUT_API_URL` = `https://api.sancocore.com.br`, `SANCOCORE_CHECKOUT_CONTRATANTE_ID` =
     `sancocore`, `SANCOCORE_CONCILIACAO_SECRET` (aleatório, `openssl rand -hex 32`), `SANCOCORE_SITE_ORIGINS` =
     `https://sancocore.com.br`. `SUPABASE_URL`, `SUPABASE_ANON_KEY` e
     `SUPABASE_SERVICE_ROLE_KEY` o Supabase já injeta.
6. **Etapa 4.** Forneça a chave da API da Claude.
