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
- **Fila humana:** aba "Fila humana" do `/admin/` (ou `select * from sancocore.escalonamentos where status <> 'resolvido'`). Valor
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

## Equipe e painel (`/admin/`)

- **Primeiro admin** (uma vez, no SQL Editor do projeto MostrAi). Funciona antes ou depois do
  primeiro login; é idempotente (rodar de novo não duplica):

  ```sql
  select sancocore.conceder_papel_por_email('[PREENCHER_EMAIL_ADMIN]', 'admin');
  -- 'concedido'          → a conta já existia e já é admin
  -- 'convite_registrado' → vira admin no primeiro login por link mágico em /admin/
  ```

  Mesmo comando para `moderator`, `editor` e `support`. Tirar um papel:
  `delete from sancocore.user_roles where role = 'editor' and user_id = (select id from auth.users where email = '…');`
  e `delete from sancocore.convites_equipe where email = '…';`.
- **Duas camadas:** o Cloudflare Access na frente de `/admin/*` (só os e-mails da equipe) e, dentro, a
  sessão do Supabase com o papel. Quem passa do Access sem papel vê "Sem acesso" e o banco não
  entrega nada.
- **Vitrine:** aba "Vitrine" → "Em revisão" → Aprovar, ou Reprovar com motivo (o Membro lê). Um
  anúncio publicado com problema: "Publicados" → motivo → "Remover da vitrine".
- **Acervo:** aba "Acervo" → nome, resumo (público), texto, "Visível para", situação e o arquivo. O
  arquivo vai para o bucket privado `sancocore-acervo`; "Conferir" abre um link de 2 minutos.
  Trocar o arquivo = enviar outro (o antigo fica no bucket; só admin apaga, pelo painel do Storage).
- **Contato:** chega na "Fila humana" com nome, e-mail e mensagem. Responder pelo e-mail e "Marcar
  resolvido". `select * from sancocore.mensagens_contato order by created_at desc;`
- **Termos novos:** mudar o texto, subir `termosVersao` em `js/config.js`, o
  `<span data-termos-versao>` das duas páginas e a função `sancocore.versao_termos()` numa
  migration nova, juntos (o teste `textos` confere). Pedidos antigos guardam a versão aceita.
