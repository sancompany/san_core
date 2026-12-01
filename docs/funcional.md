# O que o sistema faz

Só o que existe. Cada seção é reescrita na mesma tarefa em que o comportamento muda.
Nome público do produto: **Título de Membro** (no banco, `passes`; `CONSTRAINTS.md` §1).

## Compra de Títulos (Etapa 2)

1. **Criar o pedido.** O membro logado escolhe a quantidade e chama
   `sancocore.criar_pedido(quantidade)`.
   - Aceita de 2 a 500 Títulos, a R$ 2,90 cada.
   - O preço, a quantidade e a isenção da taxa ficam congelados no pedido.
   - O id do pedido é um UUID.
   - Cada conta pode ter no máximo 5 pedidos em aberto criados na última hora.
   - Sem login, a função recusa.
2. **Pagar.** O site manda o membro para
   `https://checkout.sancocore.com.br/index.html?c={contratante}&pedido={id}`.
   O Checkout busca o pedido em `GET …/sancocore-checkout/pedido/{id}`,
   conferindo a `X-Checkout-Key`, e cobra exatamente o valor anunciado,
   porque a taxa é isentada. Pedido já pago, cancelado, estornado ou
   contestado responde como pago ou cancelado, e o Checkout recusa cobrar de
   novo.
3. **Confirmar.** O Checkout avisa em `POST …/sancocore-checkout/webhook`.
   - A função confere a assinatura HMAC com janela de 300 s e só então
     aplica o evento no banco, numa transação.
   - Se o banco falhar, a função responde 500 e o Checkout tenta de novo.
   - O mesmo `eventoId` nunca é processado duas vezes.

### O que cada aviso do Checkout faz com o pedido

| Aviso | Pedido | Títulos | Fila humana |
|---|---|---|---|
| `confirmado` | pendente ou cancelado → **pago** | credita a quantidade do pedido; a conta vira Membro | se `pagamentoDuplicado`, para devolver a cobrança que sobra |
| `confirmado` com valor diferente do pedido | nada | **nada** | sim (valor divergente) |
| `em_analise`, `estorno_negado`, status desconhecido | nada | nada | — |
| `recusado`, `vencido` | pendente → cancelado | — | — |
| `estornado` | pago → **estornado** | debita tudo; volta a Gratuito se o saldo zerar | — |
| `chargeback` | pago → **contestado** | debita tudo | sim (disputa) |
| `estornado_parcialmente` | nada | nada | sim, decide-se à mão |
| `pendente` (baixa desfeita) com pedido pago | nada | nada | sim |
| evento de assinatura | ignorado | — | — |

**Conciliação** (`POST …/sancocore-checkout/conciliar`, com `X-Conciliacao-Secret`):
- consulta no Checkout cada pedido pendente há mais de 15 minutos e aplica a
  resposta pela mesma regra da tabela;
- pedido sem nenhuma cobrança há mais de 2 dias é encerrado;
- repete os arrependimentos que ficaram no meio.

Roda todo dia às 06:17 (Brasília) pelo `.github/workflows/conciliacao.yml`, que falha e avisa por e-mail quando a conciliação não roda ou acusa erro.

## Arrependimento em 7 dias (CDC art. 49)

`POST …/sancocore-checkout/arrependimento`, chamado pelo site com a sessão do
membro. O CORS só libera as origens de `SANCOCORE_SITE_ORIGINS`.

- **Quem pede:** só o dono do pedido. A conta vem da sessão, nunca do corpo
  da requisição.
- **Quando:** o pedido precisa estar pago há no máximo 7 dias. Depois disso,
  a resposta é 422 e manda falar com o suporte.
- **Repetição:** há um arrependimento por pedido. Pedir de novo devolve o
  mesmo, com a mesma chave de idempotência do estorno.
- **O estorno:** a função pede ao Checkout o estorno total
  (`/api/checkout/estornar`).
  - **Estornado na hora:** debita os Títulos, a conta volta a Gratuito se o
    saldo zerar, e a resposta diz "concluído".
  - **Falha definitiva** (parcelamento no cartão, duas cobranças pagas, 4xx):
    vai para a fila humana com o prazo legal anotado.
  - **Falha passageira** (5xx, 429, rede): a conciliação repete. Depois de
    24 h sem concluir, também vai para a fila humana.
- **Acesso:** o membro continua Membro até o estorno acontecer de fato.

## Fila humana (`sancocore.escalonamentos`)

Os casos acima entram com motivo `pagamento` ou `reembolso` na fila
`support`, uma linha por fato, sem duplicar. Pela regra do `CONSTRAINTS.md`
§2, nem o agente nem a automação resolvem esses casos.

## E-mail ao comprador

Sai pelo Resend, pela Edge Function `sancocore-checkout`:

- **Confirmação da compra**, quando um aviso credita os Títulos (webhook ou conciliação). Leva o
  resumo, o valor, a data, o direito de desistir em 7 dias e a identificação do fornecedor
  (`SANCOCORE_FORNECEDOR`).
- **Estorno concluído**, quando o estorno debita os Títulos (webhook, conciliação ou
  arrependimento). Chargeback não manda e-mail de estorno.

Cada pedido recebe no máximo um e-mail de cada tipo (`pedidos.email_*_em`, mais a
`Idempotency-Key` do Resend). E-mail nunca derruba pagamento: sem `SANCOCORE_RESEND_API_KEY`, ou
com erro do Resend, o webhook segue 200 e a conciliação reenvia por 7 dias.

## Página `/community` (Etapa 3)

- **Visitante** vê o acervo publicado (título, tipo e resumo) com cadeado e a oferta do Título de
  Membro. Para ler até o conteúdo aberto, entra com o e-mail: o Supabase Auth manda um link
  mágico, sem senha.
- **Gratuito** lê o conteúdo de nível 0; o resto aparece com "Exclusivo para Membros", que leva à
  oferta.
- **Membro** lê tudo. Conteúdo com arquivo tem "Baixar arquivo", que pede à `sancocore-conta` um
  link de 5 minutos. Quem decide se pode é o RLS, consultado com o token do próprio membro.
- **Comprar**: o membro escolhe de 2 a 500 Títulos (total ao vivo, sem taxas adicionais),
  `criar_pedido` cria o pedido e a página leva ao Checkout com `returnUrl` de volta para
  `/community?pedido=…`. Na volta, a página **consulta o banco** (até 1 minuto) e só diz
  "confirmado" quando o pedido está pago. A volta nunca é prova de pagamento.
- **Minha conta**: pedidos com situação e "Desistir da compra" (só pago e dentro de 7 dias, sem
  desistência já pedida), extrato de Títulos, "Baixar meus dados" e "Excluir minha conta".
- Texto vindo do banco entra na página só como texto, nunca como HTML.

## Direitos do titular (LGPD art. 18)

- **Exportar**: o navegador monta um JSON com tudo o que o RLS deixa o membro ler (conta, perfil,
  pedidos, extrato, desistências, pedidos do titular, produtos) e registra a exportação em
  `solicitacoes_titular`.
- **Excluir**: o membro digita EXCLUIR. A `sancocore-conta` primeiro anonimiza no banco
  (`anonimizar_conta`: apaga o nome, os produtos da vitrine e os papéis; registra a exclusão),
  depois troca o e-mail do Auth por `excluido+{id}@sancocore.invalid` e bloqueia o login. Pedidos,
  extrato e eventos de pagamento ficam 5 anos, ligados só ao id. Conta excluída não compra mais.

## Ainda não existe

- Nota fiscal por venda (antes de abrir a venda).
- Bucket do acervo (decisão do dono); sem ele, o acervo mostra só texto.
- Termos de Uso e Política de Privacidade.
