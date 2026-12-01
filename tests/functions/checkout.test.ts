// Testes do módulo puro da integração com o San Checkout.
// Rodar: node --test tests/functions/   (Node 22.18+, tipos removidos nativamente)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import {
  assinaturaValida,
  chaveConfere,
  ehUuid,
  iguaisTempoConstante,
  linkDoCheckout,
  origemPermitida,
  pedidoParaCheckout,
  uuidDoFato,
} from '../../supabase/functions/_shared/checkout.ts';

const CHAVE = 'chave-de-teste-nao-e-segredo';
const assinar = (ts: string, corpo: string, chave = CHAVE) =>
  `sha256=${createHmac('sha256', chave).update(`${ts}.${corpo}`).digest('hex')}`;

test('webhook: assinatura certa dentro da janela passa (igual ao exemplo Node do API.md)', async () => {
  const corpo = '{"eventoId":"x","status":"confirmado","valorComDesconto":5.80}';
  const ts = '1764590400';
  assert.deepEqual(await assinaturaValida(CHAVE, ts, assinar(ts, corpo), corpo, 1764590400 + 299), { ok: true });
});

test('webhook: corpo alterado, chave errada, timestamp velho ou ausente são recusados', async () => {
  const corpo = '{"status":"confirmado"}';
  const ts = '1764590400';
  const agora = 1764590400;
  assert.equal((await assinaturaValida(CHAVE, ts, assinar(ts, corpo), corpo.replace('confirmado', 'estornado'), agora)).ok, false);
  assert.equal((await assinaturaValida(CHAVE, ts, assinar(ts, corpo, 'outra'), corpo, agora)).ok, false);
  assert.equal((await assinaturaValida(CHAVE, ts, assinar(ts, corpo), corpo, agora + 301)).motivo, 'timestamp fora da janela');
  assert.equal((await assinaturaValida(CHAVE, ts, assinar(ts, corpo), corpo, agora - 301)).motivo, 'timestamp fora da janela');
  assert.equal((await assinaturaValida(CHAVE, null, assinar(ts, corpo), corpo, agora)).ok, false);
  assert.equal((await assinaturaValida(CHAVE, '12a', assinar(ts, corpo), corpo, agora)).ok, false);
  assert.equal((await assinaturaValida(CHAVE, ts, null, corpo, agora)).ok, false);
  assert.equal((await assinaturaValida('', ts, assinar(ts, corpo, ''), corpo, agora)).motivo, 'chave não configurada');
  // Reserializar o JSON muda os bytes: a assinatura não fecha (por isso o corpo cru).
  const reserializado = JSON.stringify(JSON.parse('{"b":1, "a":2}'));
  assert.equal((await assinaturaValida(CHAVE, ts, assinar(ts, '{"b":1, "a":2}'), reserializado, agora)).ok, false);
});

test('X-Checkout-Key: só a chave exata; vazio nunca passa', () => {
  assert.equal(chaveConfere(CHAVE, CHAVE), true);
  assert.equal(chaveConfere(CHAVE, `${CHAVE}x`), false);
  assert.equal(chaveConfere(CHAVE, null), false);
  assert.equal(chaveConfere('', ''), false);
  assert.equal(iguaisTempoConstante('', ''), false);
});

test('GET /pedido: total pronto em reais, itens só para exibição, isenção da taxa e pagador', () => {
  const corpo = pedidoParaCheckout(
    {
      pedidoId: '550e8400-e29b-41d4-a716-446655440000',
      status: 'pendente',
      passes: 2,
      valor: '5.80',
      valorUnitario: '2.90',
      isentarTaxa: true,
      nome: 'Carla',
      email: 'carla@exemplo.com',
    },
    'https://sancocore.com.br/assets/logo.png',
  );
  assert.equal(corpo.valorComDesconto, 5.8);
  assert.equal(corpo.valorCheio, 5.8);
  assert.equal(corpo.desconto, 0);
  assert.equal(corpo.isentarTaxa, true);
  assert.deepEqual(corpo.itens, [{ nome: 'Título de Membro — San & Co. Core', quantidade: 2, valorUnitario: 2.9 }]);
  assert.deepEqual(corpo.pagador, { nome: 'Carla', email: 'carla@exemplo.com' });
  assert.equal(corpo.contratanteLogoUrl, 'https://sancocore.com.br/assets/logo.png');
  // Comunicação do produto (CONSTRAINTS §1): nada de "cota", "investimento"...
  assert.doesNotMatch(JSON.stringify(corpo), /cota|invest|rendimento|ação|sócio/i);
  const semPagador = pedidoParaCheckout({ pedidoId: 'x', status: 'pago', passes: 2, valor: 5.8, valorUnitario: 2.9, isentarTaxa: false });
  assert.equal('pagador' in semPagador, false);
});

test('eventoId da conciliação: UUID válido, o mesmo para o mesmo fato, outro para outro fato', async () => {
  const a = await uuidDoFato('conciliacao|pay_1|confirmado|');
  assert.equal(ehUuid(a), true);
  assert.equal(a, await uuidDoFato('conciliacao|pay_1|confirmado|'));
  assert.notEqual(a, await uuidDoFato('conciliacao|pay_1|estornado|'));
  assert.equal(ehUuid('1'), false);
  assert.equal(ehUuid('550e8400-e29b-41d4-a716-446655440000'), true);
});

test('CORS: só as origens do Core', () => {
  const lista = 'https://sancocore.com.br, https://www.sancocore.com.br';
  assert.equal(origemPermitida('https://www.sancocore.com.br', lista), 'https://www.sancocore.com.br');
  assert.equal(origemPermitida('https://mostrai.sancocore.com.br', lista), null);
  assert.equal(origemPermitida('https://sancocore.com.br.golpe.tld', lista), null);
  assert.equal(origemPermitida(null, lista), null);
});

test('link do Checkout: só referências opacas, returnUrl codificado', () => {
  const l = new URL(
    linkDoCheckout('https://checkout.sancocore.com.br', 'san-core', 'abc-123', 'https://sancocore.com.br/obrigado?x=1'),
  );
  assert.equal(l.origin, 'https://checkout.sancocore.com.br');
  assert.equal(l.searchParams.get('c'), 'san-core');
  assert.equal(l.searchParams.get('pedido'), 'abc-123');
  assert.equal(l.searchParams.get('returnUrl'), 'https://sancocore.com.br/obrigado?x=1');
  assert.equal([...l.searchParams.keys()].length, 3);
});
