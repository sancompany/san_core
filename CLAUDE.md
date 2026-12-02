# San & Co. Core (sancocore.com.br)

Projeto da San & Co. Segue as leis do plugin `san-co`.

## Antes de propor ou escrever qualquer coisa, leia
- `CONSTRAINTS.md`: o que NÃO se faz, incluindo a regra de comunicação dos passes
- `docs/specs/2026-11-27-plataforma-passes.md`: escopo da v1 (Gratuito vs. Membro)
- `docs/pendencias.md`: o que falta e o que só o dono faz
- `docs/inventario-de-dados.md`: dados pessoais e subprocessadores
- `docs/proximas-versoes.md`: o que ficou para depois
- `RUNBOOK.md`: como reverter e operar
- `README.md`: como rodar e testar

## Classificação
Projeto, não estrutura. Consome o San Checkout, o Cloudflare (Pages, DNS e Access) e o Workspace.
Banco: schema `sancocore` no projeto Supabase da Mostraí (compartilhado, decisão do dono de 01/12/2026 — `CONSTRAINTS.md` §4). Rigor: topo da escala (dinheiro, dado de terceiro, vida longa).

## Estado na esteira
Estação atual: 5 (Construção), Etapa 3 (Comunidade), aberta em 01/12/2026. Etapas 1 e 2 no ar, inertes até os secrets.
Fechadas:
- 1 Escopo: spec validada pelo dono em 27/11/2026 · evidência: `docs/specs/2026-11-27-plataforma-passes.md`
- 2 Fronteiras: classificação e hospedagem · evidência: spec §5
- 3 Fundação: repositório, `.gitignore`, testes e CI · evidência: CI verde no PR #4 (`47a2745`), Postgres 17
Falta para fechar a atual: ver "Etapa 3" em `docs/pendencias.md`.

## Mapa de caminhos
- Páginas: `index.html`, `community.html`, `conta.html`, `vitrine.html`, `minha-loja.html`, `termos.html`, `privacidade.html`, `404.html`, `empresas.html`, `contato.html`, `admin/index.html` (mapa: `docs/mapa-telas.md`) · deploy: Cloudflare Pages; `_redirects` protege os docs
- Estilos: `css/variables.css` (tokens), `css/main.css`, `css/sections/` · scripts: `js/` (config pública e fornecedor em `js/config.js`; base comum `js/sb.js`; rodapé `js/rodape.js`)
- Banco: `supabase/migrations/` · testes: `tests/db/` (`tests/db/run.sh`)
- Edge Functions: `supabase/functions/sancocore-checkout/` (Checkout e e-mail) e `sancocore-conta/` (LGPD, acervo) · testes: `tests/functions/`
- CI e conciliação diária: `.github/workflows/`

## Conformidade
Uma violação segue o ciclo da skill `leis`: corrige ou vira exceção registrada no `CONSTRAINTS.md`.

## Pendências que bloqueiam a esteira
- Termos de Uso e Política v1.0 escritos no PR #4; antes do merge (que abre a venda): revisão jurídica,
  endereço do fornecedor em `js/config.js` e teste com Pix de R$ 5,80 no preview
