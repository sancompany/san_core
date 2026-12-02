# Mapa de telas e teia de navegação

**Estado: proposta para validação do dono.** Auditado em 02/12/2026 sobre a `main` (`ea3a963`,
o que está no ar) e o PR #4 (`c9d78ff`), com as políticas de RLS e os privilégios lidos do banco
de produção (schema `sancocore`). Nada aqui foi construído além do que está marcado como pronto.

Legenda de escopo:
- ✅ **pronto no PR #4**;
- 🟡 **v1, falta construir**: sem isso o fluxo quebra ou a oferta promete o que não entrega;
- 🔵 **v1.1**: fica para depois.

## Quem é quem

| Nível (derivado do saldo) | | Papel de equipe (`user_roles`) | |
|---|---|---|---|
| Visitante | sem login | `admin` | tudo; concede papéis |
| Gratuito | logado, 0 Títulos de Membro | `moderator` | aprova e remove produtos da vitrine |
| Membro | logado, ≥ 1 Título de Membro | `editor` | cria e edita o acervo |
| | | `support` | atende a fila humana; lê pedidos, extrato e perfis |
| | | `ai_agent` | rotinas automáticas, só pelo servidor (`service_role`) |

O papel não depende do nível: quem é da equipe também tem conta e nível próprios.

## Resumo

| # | Tela | Rota | Hoje no ar | No PR #4 | Corte |
|---|---|---|---|---|---|
| 1 | Home | `/` | existe, sem oferta | oferta + menu "Comunidade" | ✅ |
| 2 | Comunidade (Visitante, Gratuito, Membro) | `/community` | não existe | completa | ✅ |
| 3 | Conta e configurações | hoje dentro de `/community`; proposta: `/conta` | não existe | pedidos, extrato, desistência, exportar, excluir | ✅ parcial; perfil 🟡 |
| 4 | Vitrine da comunidade | proposta: `/vitrine` | não existe | só banco | 🟡 |
| 5 | Loja pública do membro | `/loja/:slug` | não existe | não existe (nem no banco) | 🔵 |
| 6 | Minha loja (painel do vendedor) | proposta: `/minha-loja` | não existe | só banco | 🟡 |
| 7 | Admin | `/admin` | tela de login falsa | igual | 🟡 mínimo |
| — | Termos de Uso, Política de Privacidade | propostas: `/termos`, `/privacidade` | não existem | não existem | 🟡 **bloqueia o merge** |
| — | Contato | `/contato` | formulário que descarta a mensagem | igual | 🟡 |
| — | Empresas | `/empresas` | existe | igual | ✅ |
| — | Página 404 | — | qualquer endereço devolve a home | igual | 🟡 pequeno |
| — | Tela de pagamento (externa) | `checkout.sancocore.com.br` | San Checkout | integrada | ✅ (falta configurar) |

## A teia

Linha contínua: existe no PR #4. Tracejada: proposta para a v1. Pontilhada fina: v1.1.

```mermaid
flowchart LR
  classDef pronto fill:#1f3b2a,stroke:#4caf50,color:#fff
  classDef v1 fill:#3b331f,stroke:#d4af37,color:#fff
  classDef v11 fill:#1f2a3b,stroke:#5c8fd6,color:#fff
  classDef ext fill:#2b2b2b,stroke:#888,color:#ddd

  HOME["/ Home"]:::pronto
  COM["/community<br/>Visitante · Gratuito · Membro"]:::pronto
  CONTA["/conta<br/>perfil · pedidos · extrato · LGPD"]:::v1
  VIT["/vitrine<br/>produtos aprovados"]:::v1
  MLOJA["/minha-loja<br/>ofertas do Membro"]:::v1
  LOJA["/loja/:slug<br/>loja pública"]:::v11
  ADM["/admin<br/>vitrine · acervo · fila · logs"]:::v1
  TERMOS["/termos · /privacidade"]:::v1
  CONT["/contato"]:::pronto
  EMP["/empresas"]:::pronto
  CHK["San Checkout<br/>(externo)"]:::ext
  MAIL["E-mails<br/>link mágico · compra · estorno"]:::ext
  FORA["Site do vendedor<br/>(link externo)"]:::ext

  HOME -- "menu / oferta" --> COM
  HOME -- "menu" --> EMP
  HOME -- "menu / CTA" --> CONT
  EMP -- "menu" --> COM
  CONT -- "menu" --> COM
  COM -- "Enviar link de acesso" --> MAIL
  MAIL -- "link mágico / Acesse" --> COM
  COM -- "Comprar Títulos de Membro" --> CHK
  CHK -- "returnUrl ?pedido=" --> COM
  COM -. "Minha conta" .-> CONTA
  CONTA -. "Desistir da compra (7 dias)" .-> CONTA
  CONTA -. "Excluir conta → sai" .-> HOME
  COM -. "Vitrine" .-> VIT
  VIT -. "Ir para o site ↗" .-> FORA
  CONTA -. "Minha loja (Membro)" .-> MLOJA
  MLOJA -. "enviar para revisão" .-> ADM
  ADM -. "aprovar" .-> VIT
  VIT -.- LOJA
  LOJA -.- FORA
  COM -. "antes de comprar" .-> TERMOS
  HOME -. "rodapé" .-> TERMOS
  ADM -. "publicar conteúdo" .-> COM
```

## Tela por tela

### 1. Home `/` · ✅ (oferta no PR #4)

- **Quem acessa:** todos.
- **Entradas:** domínio raiz; logo e "Home" no menu de todas as páginas; "Voltar" do Checkout não
  vem para cá (vai para `/community`); qualquer endereço inexistente (hoje cai aqui com 200).
- **Banco:** nenhum.
- **Saídas:**

  | Ação | Destino |
  |---|---|
  | "Ver como funciona" | âncora `#estrutura` |
  | "Falar com a holding" | `/contato` |
  | Nós do diagrama | sites do ecossistema (externo) |
  | "Explorar Ecossistema" | `/empresas` |
  | "Conhecer a comunidade" | `/community#titulos` |
  | Menu e rodapé | Home, Comunidade, Empresas, Contato |

- **Problemas encontrados:**
  - rodapé sem razão social, CNPJ e endereço (Decreto 7.962, art. 2º) e sem links de Termos e
    Privacidade 🟡;
  - no celular o diagrama empilha os nós sob o núcleo;
  - dois nós do diagrama levam a sites que não respondem (`trimundi`, `anakor`);
  - `www` responde 522.

### 2. Comunidade `/community` · ✅

- **Quem acessa:**

  | Estado | O que vê | O que faz |
  |---|---|---|
  | Visitante | acervo publicado (título, tipo, resumo) com cadeado; oferta | pede o link mágico |
  | Gratuito | o mesmo, e lê o conteúdo de nível 0 | compra; seção "Minha conta" |
  | Membro | lê tudo; baixa arquivo (quando houver bucket) | compra mais; "Minha conta" |

- **Entradas:** menu de todas as páginas; CTA da home (`#titulos`); link mágico do e-mail
  (`emailRedirectTo` = `/community`); volta do Checkout (`/community?pedido=…`); links dos
  e-mails de compra e estorno.
- **Banco (`sancocore`):**
  - **lê** `precos_passe`, `niveis_config`, `conteudos`, `conteudos_corpo` (RLS por nível),
    `profiles`, `pedidos`, `arrependimentos`, `passes_ledger`;
  - **RPC** `criar_pedido`;
  - **Auth** `signInWithOtp`, `getSession`, `signOut`;
  - **Edge** `sancocore-conta/acervo/{id}` (link de 5 min).
- **Saídas:**

  | Ação | Destino |
  |---|---|
  | "Enviar link de acesso" | e-mail → volta para `/community` |
  | "Ler" | painel de leitura na própria página → "Voltar ao acervo" |
  | "Exclusivo para Membros" | rola até a oferta |
  | "Entrar para ler" | foca o campo de e-mail |
  | "Baixar arquivo" | URL assinada do Storage, de 5 minutos (abre na mesma aba) |
  | "Comprar Títulos de Membro" | Checkout (externo) → `/community?pedido=…` → a página consulta o banco por até 1 min |
  | "Sair" | mesma página, estado Visitante |

- **Problemas encontrados:**
  - acervo vazio: vender acesso a "está sendo preparado" é risco de publicidade enganosa 🟡;
  - sem link para os Termos antes do botão de compra 🟡;
  - a oferta e a spec prometem "publicação na vitrine" ao Membro, mas não há tela de vitrine
    (ver 4 e 6);
  - não há link para a vitrine nem para "Minha loja".

### 3. Conta e configurações · ✅ parcial (dentro de `/community`) · perfil 🟡

Hoje é a seção "Minha conta" da `/community`. **Proposta:** levar para `/conta` na v1, porque vai
ganhar perfil e o atalho para "Minha loja", e a `/community` volta a ser só acervo e oferta. Se
preferir manter na mesma página, basta a âncora `#conta`; o banco não muda.

- **Quem acessa:** Gratuito e Membro; Visitante vai para o login.
- **Entradas:** "Minha conta" no menu (proposto, só logado); links dos e-mails.
- **Banco:**

  | Bloco | Lê | Altera |
  |---|---|---|
  | Perfil 🟡 | `profiles` | `profiles.nome` (o grant de coluna já existe) |
  | Pedidos | `pedidos`, `arrependimentos` | — |
  | Desistência (7 dias) ✅ | — | Edge `sancocore-checkout/arrependimento` → `registrar_arrependimento` → Checkout `/estornar` |
  | Extrato ✅ | `passes_ledger` | — |
  | Exportar ✅ | todas as tabelas acima e `solicitacoes_titular`, `produtos_comunidade` | RPC `registrar_exportacao` |
  | Excluir ✅ | — | Edge `sancocore-conta/excluir` → `anonimizar_conta` + Auth admin |

- **Saídas:**
  - "Desistir da compra" → mensagem na própria tela; o pedido vira "Desistência em andamento" ou
    "concluída".
  - "Baixar meus dados" → arquivo JSON.
  - "Excluir minha conta" → sai da sessão e fica na página como Visitante. Proposta: levar à Home
    com a mensagem.
  - "Minha loja" (Membro) → `/minha-loja` 🟡.
- **Problemas encontrados:** a confirmação usa `confirm()` e `prompt()` do navegador, que é
  funcional mas fraco em acessibilidade (v1.1: diálogo próprio).

### 4. Vitrine da comunidade `/vitrine` · 🟡 v1

- **Quem acessa:** todos leem; só aparece o que está `publicado`.
- **Entradas:** menu (proposto); link na `/community`; "Ver na vitrine" no `/minha-loja`.
- **Banco:** lê `produtos_comunidade` com `status = publicado`. O RLS já libera para `anon`, e
  **nada novo é preciso no banco**.
- **Saídas:** "Ir para o site do vendedor ↗" → `link_externo` (sempre `https://`, nova aba, com
  o aviso "a compra acontece fora da San & Co." — `CONSTRAINTS.md` §2, sem intermediação).
- **Decisão pendente — produto de quem deixou de ser Membro:** depois de uma desistência ou de um
  estorno, a pessoa volta a Gratuito, e os produtos dela **continuam publicados** (o RLS de
  leitura só olha o `status`). Proposta v1: a leitura pública passa a exigir que o dono do
  produto ainda seja Membro (uma condição a mais na política; reversível).

### 5. Loja pública do membro `/loja/:slug` · 🔵 v1.1

- **Por que não na v1:** precisa de uma identidade pública do vendedor que hoje não existe. O
  `profiles` só é lido pelo próprio dono e pela equipe, e expor o perfil quebraria isso.
- **O que exige:**
  - uma tabela nova `lojas` (membro, `slug` único, nome público, descrição, status), com leitura
    pública e escrita do dono;
  - moderação do nome e do slug;
  - no Cloudflare Pages, a regra `/loja/* /loja.html 200` (rota dinâmica num site estático).
- **Entradas e saídas:** a partir da vitrine ("ver loja"); dela, para os produtos e o link externo.

### 6. Minha loja (painel do vendedor) `/minha-loja` · 🟡 v1

- **Quem acessa:** Membro. O Gratuito vê a explicação e o caminho para virar Membro.
- **Entradas:** "Minha loja" em `/conta`; aviso de produto aprovado ou removido (v1.1: e-mail).
- **Banco:** **nada novo**, os grants e o RLS já existem.

  | Ação | Como |
  |---|---|
  | Cadastrar oferta | `insert` em `produtos_comunidade` (título, descrição, preço exibido, link `https://`); entra em `em_revisao`; o RLS só deixa se o nível tem `vitrine_publicar` (Membro) |
  | Editar | `update` das próprias linhas; **volta para `em_revisao` sozinho** (trigger) |
  | Remover | `delete` das próprias linhas |
  | Ver status | `select` das próprias linhas: em revisão, publicado, removido |

- **Saídas:** "Ver na vitrine" (se publicado) → `/vitrine`; "Voltar" → `/conta`.

### 7. Admin `/admin` · 🟡 v1 mínimo

Hoje a tela de login é falsa (`alert`) e está aberta na internet.

- **Portas, nesta ordem:**
  1. Cloudflare Access em `/admin/*` (dono);
  2. login pelo mesmo link mágico do Supabase;
  3. a tela só mostra os módulos dos papéis que a pessoa tem;
  4. o RLS decide de novo cada leitura e escrita.
- **Entradas:** endereço direto; nenhum link público aponta para cá, de propósito.
- **Módulos:**

  | Módulo | Papel | Banco (já existe) | Corte |
  |---|---|---|---|
  | Vitrine: fila de revisão, aprovar, remover | `moderator`, `admin` | `produtos_comunidade` select e `update(status, revisado_por)` | 🟡 v1 |
  | Acervo: criar, editar, publicar, nível 0 ou 1 | `editor`, `admin` | `conteudos` e `conteudos_corpo` insert e update; autoria sempre `human` pelo cliente | 🟡 v1 |
  | Acervo: arquivo do e-book | `editor`, `admin` | Storage, bucket `sancocore-acervo` | 🟡 v1, **depende da decisão do bucket** |
  | Fila humana (`needs_human` = `escalonamentos`) | `support`, `admin` | select e `update(status, atribuido_a)` | 🟡 v1 |
  | Auditoria do agente (`agent_logs`) | `admin` | select | 🟡 v1 (só leitura) |
  | Consulta de conta (pedidos, extrato, desistências) | `support`, `admin` | select já liberado | 🟡 v1 (ajuda a fila) |
  | Gerir papéis | `admin` | `user_roles` insert e delete | 🔵 v1.1 (na v1, por SQL) |
  | Ajuste ou bônus de saldo | `admin` | **não existe caminho pelo cliente** (o ledger só aceita o servidor) | 🔵 v1.1 (RPC com motivo; na v1, por SQL) |

- **Saídas:** cada ação fica na própria tela; "Publicar conteúdo" aparece em `/community`; "Aprovar"
  aparece em `/vitrine`; "Sair" → login do admin.
- **Antes do primeiro uso:** o primeiro `admin` é concedido por SQL (não há quem conceda pela tela).

### Telas de apoio que o fluxo exige

| Tela | Corte | Por quê |
|---|---|---|
| `/termos` e `/privacidade` | 🟡 **bloqueia o merge** | O link precisa estar antes do botão de compra e no rodapé. Os Termos levam a cláusula do Título (`CONSTRAINTS.md` §1); a Política, os subprocessadores (`docs/inventario-de-dados.md`) |
| Rodapé com razão social, CNPJ e endereço | 🟡 bloqueia | Decreto 7.962, art. 2º |
| `/contato` funcionando | 🟡 | Hoje mostra "enviado" e descarta a mensagem. O Decreto 7.962 pede um canal de atendimento: mínimo, e-mail de atendimento visível e o WhatsApp que já existe |
| Página 404 | 🟡 pequeno | Hoje qualquer endereço devolve a home com 200, e endereço errado parece site quebrado |

## Jornadas ponta a ponta

1. **Virar Membro:** Home → "Conhecer a comunidade" → `/community#titulos` → login (e-mail →
   link mágico → volta) → "Comprar Títulos de Membro" → Checkout → volta `?pedido=` → a página
   espera o banco → Membro → e-mail de confirmação. Pronto, falta configurar.
2. **Desistir em 7 dias:** e-mail de confirmação ou `/community` → "Desistir da compra" →
   estorno → Gratuito → e-mail de estorno. Pronto. Decisão pendente: os produtos na vitrine (tela 4).
3. **Vender na vitrine:** `/conta` → "Minha loja" → cadastrar → em revisão → Admin/Vitrine →
   aprovar → `/vitrine` → site do vendedor. Falta construir; o banco está pronto.
4. **Publicar conteúdo:** Admin/Acervo → criar (nível 0 ou 1) → publicar → aparece em `/community`
   com ou sem cadeado. Falta construir; o banco está pronto; arquivo depende do bucket.
5. **Problema de pagamento:** webhook com valor divergente, chargeback, duplicidade ou desistência
   que falhou → `escalonamentos` → Admin/Fila → atender → resolver. A fila existe; a tela falta.
6. **Excluir conta:** `/conta` → "Excluir minha conta" → anonimização + bloqueio do login → sai.
   Pronto; proposta: terminar na Home.

## Órfãs e becos sem saída

- **Órfã por desenho:** `/admin`, sem nenhum link público. Está certo, desde que fique atrás do Access.
- **Becos hoje:**
  - endereço inexistente vira a home sem aviso (falta 404);
  - o formulário de contato finge que enviou;
  - dois nós do diagrama levam a sites fora do ar.
- **Promessa sem tela:** "publicação na vitrine" (spec §3) sem `/vitrine` nem `/minha-loja`.
  - **Opção A:** construir as duas na v1 (o banco já suporta).
  - **Opção B:** tirar a vitrine da oferta até a v1.1.
- **Nada no PR #4 leva a uma tela que não existe:** todos os links internos apontam para páginas
  presentes.

## Proposta de corte

**v1, para fechar o ciclo antes de abrir a venda:**
1. `/termos`, `/privacidade` e o rodapé legal (bloqueiam o merge).
2. `/admin` mínimo (vitrine, acervo, fila, logs), atrás do Access.
3. `/vitrine` e `/minha-loja` (opção A) — ou tirar a vitrine da oferta (opção B).
4. `/conta` separada, com perfil (nome).
5. 404 e contato honesto.
6. Conteúdo inicial no acervo.

**v1.1:** `/loja/:slug` (tabela `lojas`), gestão de papéis e ajuste de saldo pela tela, diálogos
próprios no lugar de `confirm()` e `prompt()`, e e-mail ao vendedor quando o produto é aprovado.

## Decisões do dono

1. **Vitrine na v1:** opção A (construir `/vitrine` e `/minha-loja`) ou opção B (tirar da oferta)?
2. **Produto de quem deixou de ser Membro:** esconder automaticamente (recomendado) ou manter?
3. **`/conta` separada** (recomendado) ou continuar dentro da `/community`?
4. **Bucket do acervo:** aprovar a exceção do Storage para ter e-books em arquivo?
5. **Quem será o primeiro `admin`** (e-mail da conta), para a concessão inicial por SQL.
