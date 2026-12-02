# Pendências

## Etapa 1 — Banco

- [x] Migrations e testes de saldo, nível e RLS (`tests/db/run.sh`)
- [x] Banco: schema `sancocore` no projeto Supabase da Mostraí (decisão do dono, 01/12/2026)
- [x] Migrations aplicadas no projeto compartilhado, sempre conferindo que a Mostraí e a TICK
      ficaram idênticas antes e depois (impressão digital de funções, políticas, RLS e
      privilégios; `242948e0…`, 2.918 itens em 01/12/2026). Lista no banco:
      `select * from supabase_migrations.schema_migrations`.
- [x] Workflow de CI em `.github/workflows/ci.yml` (banco em Postgres 17 + funções + gitleaks)
- [x] CI verde num push real (01/12/2026, PR #4, commit `47a2745`): banco em Postgres 17, funções e gitleaks

Avisos do advisor de segurança que são **esperados**: `tem_papel` e `nivel_do_usuario`
(lints 0028/0029; as políticas de RLS as chamam com o papel de quem consulta e elas só
respondem sobre a própria conta), `criar_pedido` e `registrar_exportacao` (0029; portas do
membro, usam `auth.uid()`), `webhook_eventos` sem política (só `service_role`).

## Etapa 2 — Checkout

- [x] Pedido, webhook idempotente, conciliação e arrependimento (CDC) — `docs/funcional.md`
- [x] Achados das revisões do PR #1 e do PR #3 corrigidos e aplicados
- [x] Edge Function `sancocore-checkout` publicada; sem secrets, responde 503 (conferido no ar)
- [x] Workflow da conciliação diária em `.github/workflows/conciliacao.yml`
- [x] E-mail de confirmação da compra e do estorno via Resend (desligado até a chave existir)
- [ ] Secrets da função e contratante cadastrado no Checkout ("Só o dono faz", 1 e 2)
- [ ] Os seis passos do API.md §11 com Pix real de R$ 5,80, incluindo o arrependimento
- [ ] Nota fiscal por venda — antes de abrir a venda (contador)

## Etapa 3 — Comunidade (aberta em 01/12/2026)

- [x] `/community`: acesso por link mágico, nível, compra, acervo com cadeado, pedidos com
      "Desistir da compra", extrato, exportar dados e excluir conta (LGPD)
- [x] Oferta na home e "Comunidade" no menu
- [x] Edge Function `sancocore-conta` (excluir conta; link do arquivo do acervo) publicada
- [ ] Auth do Supabase configurado para o site ("Só o dono faz", 3)
- [x] Bucket privado `sancocore-acervo` (aprovado em 02/12/2026) e upload pelo `/admin/`
- [x] Fechamento da v1 (02/12/2026): `/conta`, `/vitrine`, `/minha-loja`, `/admin/` real, `/termos`,
      `/privacidade`, 404, contato gravando no banco, rodapé legal, aceite dos Termos na compra
- [ ] Conteúdo do acervo publicado (texto ou arquivos)
- [x] Termos de Uso e Política de Privacidade v1.0 escritos e no PR (publicam junto com o merge)
- [ ] **Revisão jurídica dos Termos e da Política** antes da divulgação (`CONSTRAINTS.md` §1)
- [ ] **Endereço físico do fornecedor** em `js/config.js` → `fornecedor.endereco` (Decreto 7.962)
- [ ] Teste de ponta a ponta com Pix de R$ 5,80 no preview, antes do merge

## Achados da auditoria de 27/11/2026

- `www.sancocore.com.br` responde **522**: a origem do `www` não está configurada no Cloudflare.
- `/admin/` está público, sem Cloudflare Access (o login real e os papéis já protegem os dados; o
  Access é a segunda camada, "Só o dono faz", 7).
- ~~`js/contato.js` descarta a mensagem~~ — resolvido: grava em `mensagens_contato`.
- ~~Endereço inexistente responde a home~~ — resolvido: `404.html`.
- No celular, o diagrama da home empilha todos os projetos sob o núcleo e impede o clique.
- O log de IP de login por 6 meses (Marco Civil) não está garantido (`docs/inventario-de-dados.md`).

## Só o dono faz

1. **Cadastrar o contratante no San Checkout** (`/admin.html`): id `sancocore`; apiBaseUrl
   `https://wnbztsprmzarexnncchg.supabase.co/functions/v1/sancocore-checkout`; webhookUrl
   `…/sancocore-checkout/webhook`; métodos Pix e cartão; `retornoDominios`
   `https://sancocore.com.br` e `https://ccr-82e0cbd7-rm2g7s.san-core.pages.dev` (o preview, para
   o teste). Guardar a `api_key` gerada.
2. **Secrets da Edge Function** (Supabase, projeto MostrAi → Edge Functions → Secrets):

   | Secret | Valor |
   |---|---|
   | `SANCOCORE_CHECKOUT_KEY` | a `api_key` do passo 1 |
   | `SANCOCORE_CHECKOUT_API_URL` | `https://api.sancocore.com.br` |
   | `SANCOCORE_CHECKOUT_CONTRATANTE_ID` | `sancocore` |
   | `SANCOCORE_CONCILIACAO_SECRET` | aleatório; o mesmo valor vai no secret do GitHub abaixo |
   | `SANCOCORE_SITE_ORIGINS` | `https://sancocore.com.br,https://ccr-82e0cbd7-rm2g7s.san-core.pages.dev` |
   | `SANCOCORE_RESEND_API_KEY` | chave do Resend (depois do domínio verificado, item 4) |
   | `SANCOCORE_EMAIL_FROM` | `San & Co. Core <nao-responda@sancocore.com.br>` |
   | `SANCOCORE_EMAIL_REPLY_TO` | o e-mail de atendimento (opcional) |
   | `SANCOCORE_FORNECEDOR` | razão social, CNPJ **e endereço** (Decreto 7.962, art. 2º); sem ele, sai razão social e CNPJ |
   | `SANCOCORE_TERMOS_URL` | `https://sancocore.com.br/termos` |

   E no GitHub (Settings → Secrets and variables → Actions): `SANCOCORE_CONCILIACAO_SECRET`, mesmo
   valor.
3. **Auth do Supabase** (projeto MostrAi → Authentication → URL Configuration): Site URL
   `https://sancocore.com.br`; Redirect URLs, para `https://sancocore.com.br` e para
   `https://ccr-82e0cbd7-rm2g7s.san-core.pages.dev`: `/community`, `/conta`, `/minha-loja` e
   `/admin/` (8 endereços). Em Authentication → SMTP, ligar o
   SMTP do Resend (o padrão do Supabase manda poucos e-mails por hora).
4. **Resend**: criar a conta, verificar o domínio `sancocore.com.br` (registros DNS no Cloudflare)
   e gerar a chave.
5. **Primeiro admin**: rodar o comando do `RUNBOOK.md` ("Equipe e painel") com o e-mail da conta.
6. **Termos com a cláusula do Título** (`CONSTRAINTS.md` §1) e revisão jurídica antes da divulgação.
7. **Cloudflare**: origem do `www` e `/admin/*` atrás do Access.
8. **Etapa 4**: chave da API da Claude.
