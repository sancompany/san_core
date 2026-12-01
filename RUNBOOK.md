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

## Pagamentos (San Checkout)

- **Onde olhar:** logs da Edge Function `sancocore-checkout` (painel Supabase → Edge Functions →
  Logs; cada webhook registra `pedidoId`, `status` e o resultado) e a tabela
  `sancocore.webhook_eventos` (`resultado` diz o que cada aviso fez).
- **Fila humana:** `select * from sancocore.escalonamentos where status <> 'resolvido'`. Valor
  divergente, duplicidade, chargeback, estorno parcial, baixa desfeita e arrependimento que o
  estorno automático não concluiu chegam aqui. Resolver no painel do Checkout/Asaas e marcar
  `resolvido`.
- **Estorno manual** (o que a fila pede): pelo painel do San Checkout ou
  `POST https://api.sancocore.com.br/api/checkout/estornar` com a chave do contratante. O webhook
  `estornado` debita os Títulos sozinho.
- **Aviso perdido:** a conciliação (`POST …/sancocore-checkout/conciliar` com o header
  `X-Conciliacao-Secret`) reconsulta os pendentes; pode ser chamada à mão a qualquer hora.
- **Desligar a integração em emergência:** apagar o secret `SANCOCORE_CHECKOUT_KEY` da função — tudo passa a
  responder 503 e o Checkout para de conseguir cobrar pedidos novos. Reverter a função: publicar a
  versão anterior do repositório.

## E-mail e conta

- **E-mail não chegou:** logs da `sancocore-checkout` mostram `email: desligado` (sem chave), `falhou`
  (Resend recusou; o motivo vem junto) ou nada (o pedido não estava no estado certo). A conciliação
  reenvia por 7 dias. `select id, email_confirmacao_em from sancocore.pedidos where status = 'pago'`.
- **Exclusão de conta pela metade** (perfil anonimizado, login ainda ativo): a pessoa pode clicar de
  novo, ou o admin bloqueia em Authentication → Users. `select * from sancocore.solicitacoes_titular`.
