# O que o sistema faz

Só o que existe. Cada seção é reescrita na mesma tarefa em que o comportamento muda.
Nome público do produto: **Título de Membro** (no banco, `passes`; `CONSTRAINTS.md` §1).

## Compra de Títulos (Etapa 2 — banco e Edge Function; tela na Etapa 3)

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

O agendamento diário ainda não existe (`docs/pendencias.md`).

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

## Ainda não existe

- Telas de compra, do extrato e do botão de arrependimento (Etapa 3).
- E-mail de confirmação da compra e nota fiscal, obrigatórios antes de
  abrir a venda (`docs/pendencias.md`).
