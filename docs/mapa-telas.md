# Mapa de telas e teia de navegação

**Estado: construído no PR #4** (fechamento da v1, 02/12/2026), sobre as decisões do dono do
mesmo dia (ver o fim). Banco: migration `20261202000100_v1_fechamento.sql`. A auditoria anterior,
que propôs este corte, está no histórico do git (commit `bcc4d43`).

Legenda: ✅ pronto no PR #4 · 🔵 v1.1 (`docs/proximas-versoes.md`) · ⛔ depende do dono.

## Quem é quem

| Nível (derivado do saldo) | | Papel de equipe (`user_roles`) | |
|---|---|---|---|
| Visitante | sem login | `admin` | tudo; concede papéis (por SQL, `RUNBOOK.md`) |
| Gratuito | logado, 0 Títulos de Membro | `moderator` | aprova, reprova e remove anúncios da vitrine |
| Membro | logado, ≥ 1 Título de Membro | `editor` | cria e edita o acervo, sobe PDF/EPUB |
| | | `support` | atende a fila humana e o contato; lê pedidos, extrato e perfis |
| | | `ai_agent` | rotinas automáticas, só pelo servidor (`service_role`) |

O papel não depende do nível. Quem decide o que cada um vê é o RLS do banco; as telas só mostram.

## Rotas

| Rota | Arquivo | Quem usa | O que tem | Estado |
|---|---|---|---|---|
| `/` | `index.html` | todos | apresentação, oferta do Título de Membro, diagrama do ecossistema | ✅ |
| `/community` | `community.html` + `js/community.js` | todos | acervo com cadeado, login por link mágico, compra com **aceite obrigatório dos Termos** antes do botão | ✅ |
| `/conta` | `conta.html` + `js/conta.js` | logado | nome de exibição, nível e saldo, extrato imutável, pedidos com "Desistir da compra" (só até 7 dias após a confirmação), baixar dados (JSON e CSV), excluir conta com "EXCLUIR" digitado | ✅ |
| `/vitrine` | `vitrine.html` + `js/vitrine.js` | todos | anúncios aprovados de quem é Membro; botão para o site/WhatsApp do vendedor (`rel="noopener noreferrer nofollow ugc"`); aviso de venda fora da plataforma | ✅ |
| `/minha-loja` | `minha-loja.html` + `js/minha-loja.js` | Membro | cadastrar, editar e apagar anúncios; situação (em revisão, publicado, reprovado com motivo, removido); Gratuito vê a explicação | ✅ |
| `/admin/` | `admin/index.html` + `js/admin.js` | equipe | sessão do Supabase + papéis; abas por papel: Vitrine (moderação com motivo), Acervo (conteúdo + arquivo no bucket privado), Fila humana (com o contato), Registros do agente | ✅ · Access ⛔ |
| `/termos` | `termos.html` | todos | Termos de Uso v1.0 (cláusula obrigatória do §1, compra, 7 dias, vitrine) | ✅ · revisão jurídica ⛔ |
| `/privacidade` | `privacidade.html` | todos | Política v1.0 (dados mínimos, operadores, transferência internacional, retenção de 5 anos, direitos) | ✅ · revisão jurídica ⛔ |
| `/contato` | `contato.html` + `js/contato.js` | todos | formulário que grava em `mensagens_contato` e abre item na fila `support`; limite contra abuso | ✅ |
| `/empresas` | `empresas.html` | todos | projetos do ecossistema | ✅ |
| 404 | `404.html` | todos | botões para `/` e `/community` (o Pages serve em qualquer rota inexistente) | ✅ |
| `/loja/:slug` | — | — | loja pública por Membro | 🔵 |

Rodapé único em todas as páginas (`js/rodape.js`, com `<noscript>` de reserva): identificação do
fornecedor lida de `js/config.js` (`fornecedor`: razão social, CNPJ, endereço, atendimento), links
para Termos, Privacidade, Atendimento e WhatsApp. **Endereço físico ⛔:** está "a informar" até o
dono preencher `fornecedor.endereco`.

## A teia

```mermaid
flowchart LR
  classDef pronto fill:#1f3b2a,stroke:#4caf50,color:#fff
  classDef v11 fill:#1f2a3b,stroke:#5c8fd6,color:#fff
  classDef ext fill:#2b2b2b,stroke:#888,color:#ddd

  HOME["/ Home"]:::pronto
  COM["/community<br/>acervo · compra"]:::pronto
  CONTA["/conta<br/>perfil · pedidos · extrato · LGPD"]:::pronto
  VIT["/vitrine"]:::pronto
  MLOJA["/minha-loja"]:::pronto
  ADM["/admin/<br/>vitrine · acervo · fila · logs"]:::pronto
  LEGAL["/termos · /privacidade"]:::pronto
  CONT["/contato"]:::pronto
  EMP["/empresas"]:::pronto
  NF["404"]:::pronto
  LOJA["/loja/:slug"]:::v11
  CHK["San Checkout"]:::ext
  MAIL["E-mails<br/>link mágico · compra · estorno"]:::ext
  FORA["Site/WhatsApp do vendedor"]:::ext

  HOME -- "menu / oferta" --> COM
  HOME -- "menu" --> VIT
  HOME -- "menu" --> EMP
  HOME -- "menu" --> CONT
  COM -- "Enviar link de acesso" --> MAIL
  MAIL -- "link mágico" --> COM
  COM -- "aceite + Comprar" --> CHK
  CHK -- "returnUrl ?pedido=" --> COM
  COM -- "Minha conta" --> CONTA
  COM -- "Minha loja (Membro)" --> MLOJA
  COM -- "Ver a vitrine" --> VIT
  COM -- "links do aceite" --> LEGAL
  CONTA -- "Comprar Títulos de Membro" --> COM
  CONTA -- "Minha loja (Membro)" --> MLOJA
  CONTA -- "Excluir conta → sai" --> HOME
  VIT -- "Falar com o vendedor ↗" --> FORA
  VIT -- "Anunciar" --> MLOJA
  MLOJA -- "enviar para revisão" --> ADM
  ADM -- "aprovar" --> VIT
  ADM -- "publicar conteúdo" --> COM
  CONT -- "fila support" --> ADM
  NF -- "Home / Comunidade" --> HOME
  NF --> COM
  VIT -.- LOJA
```

Todas as páginas levam ao rodapé (Termos, Privacidade, Atendimento, Minha conta). Nenhuma rota fica
sem saída: as páginas logadas mostram o formulário de link mágico a quem chega sem sessão, e o
link volta para a mesma rota.

## Regras que o banco garante (não a tela)

- **Vitrine:** anúncio novo ou editado pelo dono volta a `em_revisao` e perde o motivo antigo; o dono
  não se aprova. Reprovar ou remover exige motivo (≤ 500), gravado com quem e quando. O visitante
  não vê o id do vendedor.
- **Ex-Membro:** a leitura pública exige `membro_ativo(membro_id)`. Quem volta a Gratuito (desistência,
  estorno, contestação) some da vitrine sem nada ser apagado e reaparece ao voltar a ser Membro. A
  conta excluída tem os anúncios apagados.
- **Acervo em arquivo:** bucket privado `sancocore-acervo` (PDF/EPUB, 50 MB). Políticas só nele e
  só para `editor`/`admin`. O Membro não lê o bucket: o link de 5 minutos sai da função
  `sancocore-conta/acervo/{id}`, que antes pergunta ao banco com o token do Membro (RLS por nível).
  Nenhum bucket ou política da Mostraí ou da TICK foi tocado (verificado antes e depois).
- **Compra:** `criar_pedido(p_passes, p_termos_versao)` recusa versão diferente da vigente
  (`versao_termos()` = `1.0`) e grava a versão aceita no pedido.
- **Contato:** só pela função `enviar_contato` (3 por e-mail por hora, 100 no total por hora); quem
  escreveu logado lê as próprias mensagens; a exclusão da conta apaga as mensagens dela.
- **Equipe:** `conceder_papel_por_email` (só `service_role`) concede na hora ou deixa convite, usado
  no primeiro login.

## Jornadas ponta a ponta

1. **Visitante → Membro:** `/` → `/community` → link mágico → marca o aceite → Checkout (Pix) →
   volta com `?pedido=` → a tela espera o banco confirmar → acervo aberto; e-mail de confirmação.
2. **Desistência:** `/conta` → "Desistir da compra" (até 7 dias) → estorno no Checkout → Títulos de
   Membro debitados → se o saldo zera, Gratuito e anúncios fora da vitrine.
3. **Anúncio:** `/minha-loja` → enviar → fila "Em revisão" no `/admin/` → aprovar (aparece em
   `/vitrine`) ou reprovar com motivo (o Membro lê o motivo e edita, o que volta para revisão).
4. **Conteúdo:** `/admin/` (editor) → conteúdo + PDF → "Publicado" e "Membro" → aparece com cadeado em
   `/community`; o Membro baixa pelo link temporário.
5. **Contato:** `/contato` → fila `support` no `/admin/` → resposta por e-mail → "Marcar resolvido".
6. **LGPD:** `/conta` → baixar JSON/CSV; ou excluir → dados pessoais apagados, login bloqueado,
   pedidos e extrato anonimizados por 5 anos.

## Decisões do dono (02/12/2026)

1. Vitrine na v1: **sim**, só catálogo com link externo; tudo passa pela moderação.
2. Produto de quem deixou de ser Membro: **esconder automaticamente**, sem apagar.
3. `/conta`: **rota separada**.
4. Bucket privado do acervo: **aprovado** (exceção registrada no `CONSTRAINTS.md` §4).
5. Primeiro `admin`: por e-mail, com o comando idempotente do `RUNBOOK.md` (e-mail a preencher pelo dono).
