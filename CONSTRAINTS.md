# CONSTRAINTS — San & Co. Core

O que este projeto **não** faz e os limites que ele assume. Um item daqui só
sai por decisão explícita do dono, nunca porque alguém (pessoa ou IA) achou
que seria boa ideia.

## 1. Comunicação dos Títulos — REGRA OBRIGATÓRIA

**Nome público (decisão do dono, 01/12/2026):** **"Título de Membro"** ou
**"Título de Acesso à Comunidade"**; no plural, "Títulos". É o nome na
interface, na comunicação com os usuários e nos Termos. **Nome interno:**
`passes` (tabelas, funções, código e testes) — a troca é só de rótulo, não
de regra.

O que é obrigatório junto com o nome:
- Os Termos dizem, na cláusula que define o produto, que o Título é **um
  título de acesso comunitário**: direito pessoal de acesso a conteúdo,
  ferramentas, status e benefícios da comunidade; **não é título
  patrimonial, valor mobiliário, título de capitalização nem investimento**;
  não dá fração do patrimônio, participação em resultado nem voto; é
  **pessoal e intransferível**; não rende, não se valoriza e não se resgata
  em dinheiro.
- Sempre com o complemento: "Título de Membro" ou "Título de Acesso", nunca
  "título" solto em frase de preço ou de venda que possa ser lida como
  papel financeiro.
- **Nunca usar:** "título patrimonial", "título de sócio", "título de
  clube" no sentido de fração do clube, "título de capitalização",
  "emissão de títulos", "subscrição", "resgate", "portador".

**Por que o complemento importa:** "título" é exatamente a palavra que a
Lei 6.385/76 (art. 2º) e as regras da SUSEP usam para valor mobiliário e
capitalização, e "título de clube" costuma ser fração do patrimônio — o
que esta seção veta. O nome foi escolhido pelo dono sabendo disso; a
cláusula acima e as proibições abaixo são o que o mantém do lado do
acesso. Revisão jurídica do texto dos Termos antes da divulgação:
**obrigatória** para este nome.

**Nunca prometer, sugerir ou insinuar,** nem na interface nem no texto que
o agente gera:
- rendimento, retorno, lucro, dividendo ou ganho financeiro passivo;
- participação no lucro, no capital, no CNPJ ou em decisões da empresa,
  incluindo as palavras "cota", "participação", "sócio", "sociedade",
  "investimento", "ação" e "acionista", inclusive em comparação ("é tipo
  uma ação");
- valorização do passe ou revenda;
- ganho por indicar novos compradores.

O Título (o passe, no banco) vale **apenas** acesso: conteúdo, ferramentas,
status e benefícios dentro da comunidade.

**Por quê:** a CVM trata como valor mobiliário (contrato de investimento
coletivo, Lei 6.385/76, art. 2º, IX) a oferta pública de um título que dá
expectativa de ganho pelo esforço de outra pessoa. E renda vinda da entrada
de novos participantes caracteriza pirâmide (Lei 1.521/51, art. 2º, IX). O
que conta é o que é oferecido, não o nome. A revisão jurídica antes da
divulgação continua recomendada: o operador é MEI, com atividades e teto
de faturamento limitados.

## 2. Escopo negativo

- **Cobrança própria — VETADO.** Todo pagamento passa pelo San Checkout.
- **Transferir ou revender passes entre contas — VETADO.** Cria mercado
  secundário com preço (§1). Decisão do dono, 27/11/2026.
- **Expirar passes — FORA da v1.** Decisão do dono, 27/11/2026.
- **Lançamento `bonus` no extrato — só cortesia ou compensação de falha nossa**, lançado pela
  equipe com motivo e autor (o banco exige os dois). Nunca por indicação, nunca como prêmio
  de sorteio sem autorização (Lei 5.768/71), nunca em troca de compra de terceiros.
- **Comissão ou passe por indicação — VETADO.** É o gatilho de pirâmide da
  §1.
- **A plataforma intermediar a venda dos produtos dos Membros — VETADO na
  v1.** A vitrine só divulga, com link externo `https://`. Intermediar faria
  a San & Co. receber dinheiro de terceiros e responder como marketplace.
- **O agente executar estorno, reembolso ou ajuste de passes — VETADO.**
  Esses casos vão para `escalonamentos`.
- **Alterar ou apagar uma linha do `passes_ledger` — VETADO**, garantido
  por trigger. Correção é um lançamento novo, com motivo e autor.
- **Apagar a conta direto em `auth.users` — BLOQUEADO** pela FK
  `on delete restrict`. A exclusão LGPD será um fluxo de anonimização
  (Etapa 3), porque pedido e extrato têm guarda fiscal.

## 3. Limites assumidos

Ainda não medidos. Entram aqui quando o banco estiver no ar.

## 4. Dispensas e exceções

- **Banco compartilhado com a Mostraí (decisão do dono, 01/12/2026).** O
  limite de 2 projetos do plano Free é por conta; em vez de um projeto
  `san_core` próprio, o Core mora no projeto Supabase da Mostraí
  (`wnbztsprmzarexnncchg`, `sa-east-1`), no **schema `sancocore`**. O San
  Checkout segue em projeto separado. Regras que valem por isso:
  - nada do Core fora do schema `sancocore`, exceto o trigger
    `auth_users_cria_perfil` em `auth.users` (o Auth do projeto é do Core: a
    Mostraí não usa o Supabase Auth);
  - `revoke`/`grant` só `in schema sancocore` — nunca no `public`, que é da
    Mostraí (provado por `tests/db/test_02_isolamento.sql`);
  - a chave `anon` deste projeto vai para o site do Core: as tabelas da
    Mostraí (`public`) e da TICK (`trimundi`) precisam seguir sem leitura
    para `anon` (hoje: RLS ligado e nenhuma política; `trimundi` sem
    `usage`). Toda política nova nesses schemas é decisão que afeta o Core;
  - o backup é o da Mostraí (`pg_dump` do banco inteiro, job `backup` do
    Northflank), e a restauração do banco restaura os três juntos.

- **Bucket privado do acervo no Storage do projeto compartilhado (decisão do
  dono, 02/12/2026).** É o único objeto do Core fora do schema `sancocore`
  além do trigger do Auth. Regras:
  - um bucket só, `sancocore-acervo`, privado, PDF/EPUB até 50 MB;
  - políticas em `storage.objects` só com o prefixo `sancocore_` e presas a
    `bucket_id = 'sancocore-acervo'`; leitura e upload só `editor`/`admin`,
    remoção só `admin`; o Membro baixa por link de 5 minutos gerado pela
    função `sancocore-conta` depois de o banco conferir o nível;
  - nenhum bucket ou política existente (Mostraí, TICK) é alterado; o
    `tests/db/test_06_v1.sql` prova isso no banco de teste e a impressão
    digital de produção é conferida antes e depois de cada migration.

- **Testes de banco locais em Postgres 16; o Supabase roda 17.** O CI usa
  `postgres:17`. A migration não usa nada que mude entre as duas versões.
