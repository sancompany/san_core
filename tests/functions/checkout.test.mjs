// Testes da Edge Function sancocore-checkout, sem rede: o banco (PostgREST),
// o Auth e a API do Checkout são falsos e registram o que receberam.
//   node --test tests/functions
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarHandler, hmacHex } from '../../supabase/functions/sancocore-checkout/handler.js';

const KEY = 'chave-de-teste-do-checkout';
const ENV = {
  SANCOCORE_CHECKOUT_KEY: KEY,
  SANCOCORE_CHECKOUT_API_URL: 'https://api.checkout.test',
  SANCOCORE_CHECKOUT_CONTRATANTE_ID: 'sancocore',
  SANCOCORE_CONCILIACAO_SECRET: 'segredo-da-conciliacao',
  SUPABASE_URL: 'https://projeto.supabase.test',
  SUPABASE_SERVICE_ROLE_KEY: 'eyJ.servico',
  SUPABASE_ANON_KEY: 'eyJ.anon',
  SANCOCORE_SITE_ORIGINS: 'https://sancocore.com.br',
};
const BASE = 'https://projeto.supabase.test/functions/v1/sancocore-checkout';
const PEDIDO = '91000000-0000-0000-0000-000000000001';
const AGORA = 1_765_000_000_000;

/** fetch falso: `rpcs[nome]` e `checkout[rota]` dizem o que responder. */
function falso({ rpcs = {}, checkout = {}, usuario = { id: 'cccccccc-0000-0000-0000-000000000006' }, resend = 200 } = {}) {
  const chamadas = [];
  const fetch = async (url, init = {}) => {
    const corpo = init.body ? JSON.parse(init.body) : null;
    chamadas.push({ url, init, corpo });
    const resp = (dados, status = 200) => new Response(JSON.stringify(dados), { status });
    if (url.startsWith(`${ENV.SUPABASE_URL}/rest/v1/rpc/`)) {
      const nome = url.split('/').pop();
      const r = rpcs[nome];
      if (r === undefined) return resp({ message: `rpc ${nome} não esperada` }, 500);
      return typeof r === 'function' ? resp(await r(corpo)) : resp(r);
    }
    if (url === `${ENV.SUPABASE_URL}/auth/v1/user`) {
      return init.headers.authorization === 'Bearer token-bom' ? resp(usuario) : resp({ msg: 'invalid' }, 401);
    }
    if (url === 'https://api.resend.com/emails') {
      if (resend === 'rede') throw new Error('ECONNRESET');
      return resp(resend === 200 ? { id: 'email_1' } : { message: 'erro' }, resend);
    }
    if (url.startsWith(ENV.SANCOCORE_CHECKOUT_API_URL)) {
      const rota = url.slice(ENV.SANCOCORE_CHECKOUT_API_URL.length);
      const r = checkout[rota];
      if (!r) return resp({ erro: 'rota não esperada' }, 500);
      if (r === 'rede') throw new Error('ECONNRESET');
      return resp(r.dados, r.status);
    }
    throw new Error(`fetch inesperado: ${url}`);
  };
  return { fetch, chamadas };
}

const app = (f, env = ENV) => criarHandler({ env, fetch: f.fetch, agora: () => AGORA });

async function webhook(corpo, { segredo = KEY, ts = Math.floor(AGORA / 1000), assinatura } = {}) {
  const cru = typeof corpo === 'string' ? corpo : JSON.stringify(corpo);
  const sig = assinatura ?? `sha256=${await hmacHex(segredo, `${ts}.${cru}`)}`;
  return new Request(`${BASE}/webhook`, {
    method: 'POST', body: cru,
    headers: { 'x-checkout-signature': sig, 'x-checkout-timestamp': String(ts), 'content-type': 'application/json' },
  });
}

// ---- configuração -----------------------------------------------------------

test('sem SANCOCORE_CHECKOUT_KEY nada responde além de 503 (falha fechada)', async () => {
  const f = falso();
  const r = await app(f, { ...ENV, SANCOCORE_CHECKOUT_KEY: '' })(new Request(`${BASE}/pedido/${PEDIDO}`));
  assert.equal(r.status, 503);
  assert.equal(f.chamadas.length, 0);
});

// ---- GET /pedido ------------------------------------------------------------

test('GET /pedido recusa chave ausente ou errada', async () => {
  const f = falso();
  assert.equal((await app(f)(new Request(`${BASE}/pedido/${PEDIDO}`))).status, 401);
  const errada = new Request(`${BASE}/pedido/${PEDIDO}`, { headers: { 'x-checkout-key': 'outra' } });
  assert.equal((await app(f)(errada)).status, 401);
  assert.equal(f.chamadas.length, 0, 'não consulta o banco sem a chave certa');
});

test('GET /pedido devolve o corpo do banco e 404 para id inexistente ou inválido', async () => {
  const corpo = { pedidoId: PEDIDO, status: 'pendente', valorComDesconto: 5.8 };
  const f = falso({ rpcs: { pedido_para_checkout: (a) => (a.p_pedido === PEDIDO ? corpo : null) } });
  const h = { headers: { 'x-checkout-key': KEY } };
  const ok = await app(f)(new Request(`${BASE}/pedido/${PEDIDO}`, h));
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), corpo);
  const rpc = f.chamadas[0];
  assert.equal(rpc.init.headers['content-profile'], 'sancocore', 'chama o schema do Core');
  assert.equal(rpc.init.headers.authorization, 'Bearer eyJ.servico');
  const outro = '91000000-0000-0000-0000-000000000009';
  assert.equal((await app(f)(new Request(`${BASE}/pedido/${outro}`, h))).status, 404);
  assert.equal((await app(f)(new Request(`${BASE}/pedido/1`, h))).status, 404, 'id não-UUID nem chega ao banco');
  assert.equal((await app(f)(new Request(`${BASE}/pedido/%E0%A4%A`, h))).status, 404, '% malformado');
  assert.equal(f.chamadas.length, 2);
});

test('chave nova (sb_secret_) vai só no apikey', async () => {
  const f = falso({ rpcs: { pedido_para_checkout: { pedidoId: PEDIDO } } });
  await app(f, { ...ENV, SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_x' })(
    new Request(`${BASE}/pedido/${PEDIDO}`, { headers: { 'x-checkout-key': KEY } }));
  assert.equal(f.chamadas[0].init.headers.apikey, 'sb_secret_x');
  assert.equal(f.chamadas[0].init.headers.authorization, undefined);
});

// ---- POST /webhook ----------------------------------------------------------

const EVENTO = { versao: 2, tipo: 'pedido', eventoId: '0e000000-0000-0000-0000-000000000001',
                 pedidoId: PEDIDO, chargeId: 'pay_1', status: 'confirmado', valorComDesconto: 5.8 };

test('webhook com assinatura certa é aplicado com o eventoId', async () => {
  const f = falso({ rpcs: { aplicar_status_checkout: 'creditado' } });
  const r = await app(f)(await webhook(EVENTO));
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { recebido: true, resultado: 'creditado' });
  assert.deepEqual(f.chamadas[0].corpo, { p_evento: EVENTO, p_evento_id: EVENTO.eventoId, p_origem: 'webhook' });
});

test('webhook confere o corpo CRU: reserializar quebraria a assinatura', async () => {
  const f = falso({ rpcs: { aplicar_status_checkout: 'creditado' } });
  const cru = '{"status":"confirmado",  "pedidoId":"' + PEDIDO + '"}';   // espaçamento fora do padrão
  assert.equal((await app(f)(await webhook(cru))).status, 200);
});

test('webhook recusa assinatura errada, segredo errado, sem headers e fora da janela', async () => {
  const f = falso({ rpcs: { aplicar_status_checkout: 'creditado' } });
  assert.equal((await app(f)(await webhook(EVENTO, { assinatura: 'sha256=00' }))).status, 401);
  assert.equal((await app(f)(await webhook(EVENTO, { segredo: 'outra-chave' }))).status, 401);
  assert.equal((await app(f)(await webhook(EVENTO, { ts: Math.floor(AGORA / 1000) - 301 }))).status, 401, 'replay');
  assert.equal((await app(f)(await webhook(EVENTO, { ts: Math.floor(AGORA / 1000) + 301 }))).status, 401);
  const semHeaders = new Request(`${BASE}/webhook`, { method: 'POST', body: JSON.stringify(EVENTO) });
  assert.equal((await app(f)(semHeaders)).status, 401);
  assert.equal(f.chamadas.length, 0, 'nada chega ao banco');
});

test('webhook assinado com corpo que não é objeto responde 400, sem tocar o banco', async () => {
  const f = falso();
  for (const cru of ['null', '[]', '"texto"', '{quebrado']) {
    assert.equal((await app(f)(await webhook(cru))).status, 400, cru);
  }
  assert.equal(f.chamadas.length, 0);
});

test('webhook aceita a borda da janela (300 s)', async () => {
  const f = falso({ rpcs: { aplicar_status_checkout: 'creditado' } });
  assert.equal((await app(f)(await webhook(EVENTO, { ts: Math.floor(AGORA / 1000) - 300 }))).status, 200);
});

test('falha no banco devolve 500 para o Checkout tentar de novo', async () => {
  const f = falso({ rpcs: {} });   // a rpc não existe → PostgREST 500
  const r = await app(f)(await webhook(EVENTO));
  assert.equal(r.status, 500);
});

test('eventoId fora do formato vira null (a idempotência por fato continua no banco)', async () => {
  const f = falso({ rpcs: { aplicar_status_checkout: 'ja_pago' } });
  await app(f)(await webhook({ ...EVENTO, eventoId: 'x' }));
  assert.equal(f.chamadas[0].corpo.p_evento_id, null);
});

// ---- POST /arrependimento ---------------------------------------------------

const arrependimento = (token = 'token-bom', origem = 'https://sancocore.com.br', corpo = { pedidoId: PEDIDO }) =>
  new Request(`${BASE}/arrependimento`, {
    method: 'POST', body: JSON.stringify(corpo),
    headers: { authorization: `Bearer ${token}`, origin: origem, 'content-type': 'application/json' },
  });

test('arrependimento exige sessão válida e devolve CORS só para a origem do site', async () => {
  const f = falso();
  const semLogin = await app(f)(arrependimento('token-ruim'));
  assert.equal(semLogin.status, 401);
  assert.equal(semLogin.headers.get('access-control-allow-origin'), 'https://sancocore.com.br');
  const preflight = await app(f)(new Request(`${BASE}/arrependimento`, { method: 'OPTIONS', headers: { origin: 'https://golpe.tld' } }));
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);
});

test('arrependimento estornado na hora: debita pelo banco e responde concluído', async () => {
  const f = falso({
    rpcs: {
      registrar_arrependimento: { ok: true, id: 'a1000000-0000-0000-0000-000000000001', status: 'solicitado', repetido: false },
      aplicar_status_checkout: 'debitado',
    },
    checkout: { '/api/checkout/estornar': { status: 200, dados: { chargeId: 'pay_1', status: 'estornado' } } },
  });
  // Tenta se passar por outra conta pelo corpo: tem que ser ignorado.
  const r = await app(f)(arrependimento('token-bom', 'https://sancocore.com.br',
    { pedidoId: PEDIDO, userId: 'dddddddd-0000-0000-0000-000000000007', p_user: 'dddddddd-0000-0000-0000-000000000007' }));
  assert.equal(r.status, 200);
  assert.equal((await r.json()).status, 'concluido');
  const reg = f.chamadas.find((c) => c.url.endsWith('/registrar_arrependimento'));
  assert.deepEqual(reg.corpo, { p_user: 'cccccccc-0000-0000-0000-000000000006', p_pedido: PEDIDO }, 'usa o id da sessão, nunca do corpo');
  const est = f.chamadas.find((c) => c.url.endsWith('/api/checkout/estornar'));
  assert.equal(est.init.headers['x-checkout-key'], KEY);
  assert.deepEqual(est.corpo, { pedidoId: PEDIDO, chaveIdempotencia: 'arrep-a1000000-0000-0000-0000-000000000001' });
  const ap = f.chamadas.find((c) => c.url.endsWith('/aplicar_status_checkout'));
  assert.equal(ap.corpo.p_evento.status, 'estornado');
  assert.equal(ap.corpo.p_origem, 'arrependimento');
});

test('arrependimento fora do prazo responde 422 com a mensagem e não chama o Checkout', async () => {
  const f = falso({ rpcs: { registrar_arrependimento: { ok: false, codigo: 'fora_do_prazo' } } });
  const r = await app(f)(arrependimento());
  assert.equal(r.status, 422);
  assert.match((await r.json()).erro, /7 dias/);
  assert.equal(f.chamadas.some((c) => c.url.startsWith(ENV.SANCOCORE_CHECKOUT_API_URL)), false);
});

test('estorno impossível (parcelamento) vai para humano; falha transitória fica para repetir', async () => {
  const reg = { ok: true, id: 'a1000000-0000-0000-0000-000000000002', status: 'solicitado' };
  const definitivo = falso({
    rpcs: { registrar_arrependimento: reg, concluir_arrependimento: null },
    checkout: { '/api/checkout/estornar': { status: 409, dados: { codigo: 'estorno_de_parcelamento', erro: 'parcelado' } } },
  });
  const r1 = await app(definitivo)(arrependimento());
  assert.equal(r1.status, 202);
  const fim = definitivo.chamadas.find((c) => c.url.endsWith('/concluir_arrependimento'));
  assert.equal(fim.corpo.p_status, 'falhou');

  for (const resposta of [{ status: 502, dados: { erro: 'asaas' } }, 'rede']) {
    const transitorio = falso({ rpcs: { registrar_arrependimento: reg }, checkout: { '/api/checkout/estornar': resposta } });
    const r2 = await app(transitorio)(arrependimento());
    assert.equal(r2.status, 202);
    assert.equal(transitorio.chamadas.some((c) => c.url.endsWith('/concluir_arrependimento')), false, 'não desiste');
  }
});

test('arrependimento que já falhou não chama o Checkout de novo', async () => {
  const f = falso({ rpcs: { registrar_arrependimento: { ok: true, id: 'a1', status: 'falhou', repetido: true } } });
  const r = await app(f)(arrependimento());
  assert.equal(r.status, 202);
  assert.equal(f.chamadas.some((c) => c.url.startsWith(ENV.SANCOCORE_CHECKOUT_API_URL)), false);
});

// ---- POST /conciliar --------------------------------------------------------

test('conciliação exige o segredo', async () => {
  const f = falso();
  const r = await app(f)(new Request(`${BASE}/conciliar`, { method: 'POST', headers: { 'x-conciliacao-secret': 'errado' } }));
  assert.equal(r.status, 401);
  assert.equal(f.chamadas.length, 0);
});

test('conciliação aplica o que o Checkout responde, encerra abandonado e repete arrependimentos', async () => {
  const P2 = '91000000-0000-0000-0000-000000000002';
  const f = falso({
    rpcs: {
      pedidos_para_conciliar: [{ pedido_id: PEDIDO, criado_em: 'x' }, { pedido_id: P2, criado_em: 'y' }],
      aplicar_status_checkout: 'creditado',
      encerrar_pedido_abandonado: true,
      arrependimentos_para_reprocessar: [{ id: 'a1000000-0000-0000-0000-000000000003', pedido_id: PEDIDO }],
    },
    checkout: {
      [`/api/checkout/cobranca/sancocore/${PEDIDO}`]: { status: 200, dados: { pedidoId: PEDIDO, status: 'confirmado' } },
      [`/api/checkout/cobranca/sancocore/${P2}`]: { status: 404, dados: { erro: 'sem cobrança' } },
      '/api/checkout/estornar': { status: 503, dados: { erro: 'fora' } },
    },
  });
  const r = await app(f)(new Request(`${BASE}/conciliar`, { method: 'POST', headers: { 'x-conciliacao-secret': ENV.SANCOCORE_CONCILIACAO_SECRET } }));
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { consultados: 2, aplicados: { creditado: 1 }, abandonados: 1, erros: 0, arrependimentos: 1, emails: {} });
  const ap = f.chamadas.find((c) => c.url.endsWith('/aplicar_status_checkout'));
  assert.equal(ap.corpo.p_origem, 'conciliacao');
  assert.equal(ap.corpo.p_evento_id, null);
});

test('rota desconhecida responde 404', async () => {
  assert.equal((await app(falso())(new Request(`${BASE}/qualquer`))).status, 404);
});

// ---- E-mail (Resend) --------------------------------------------------------

const DADOS_EMAIL = { tipo: 'confirmacao', pedidoId: PEDIDO, para: 'c@teste', nome: 'Carla', passes: 4, valor: 11.6,
                      metodo: 'pix', pagoEm: '2026-12-01T15:00:00Z' };
const COM_EMAIL = { ...ENV, SANCOCORE_RESEND_API_KEY: 're_teste', SANCOCORE_EMAIL_FROM: 'Core <ola@sancocore.com.br>' };

test('crédito confirmado manda o e-mail de confirmação, com chave de idempotência, e marca enviado', async () => {
  const f = falso({ rpcs: { aplicar_status_checkout: 'creditado', email_do_pedido: DADOS_EMAIL, marcar_email_enviado: null } });
  const r = await app(f, COM_EMAIL)(await webhook(EVENTO));
  assert.equal(r.status, 200);
  const envio = f.chamadas.find((c) => c.url === 'https://api.resend.com/emails');
  assert.ok(envio, 'chamou o Resend');
  assert.equal(envio.init.headers.authorization, 'Bearer re_teste');
  assert.equal(envio.init.headers['idempotency-key'], `sancocore-confirmacao-${PEDIDO}`);
  assert.deepEqual(envio.corpo.to, ['c@teste']);
  assert.equal(envio.corpo.from, 'Core <ola@sancocore.com.br>');
  assert.match(envio.corpo.subject, /4 Títulos de Membro/);
  assert.match(envio.corpo.text, /R\$\s?11,60/);
  assert.match(envio.corpo.text, /7 dias/);
  assert.match(envio.corpo.text, /CNPJ/);
  assert.doesNotMatch(envio.corpo.text, /\bcota|participação|rendimento|resgate|portador/i, 'CONSTRAINTS §1');
  const marca = f.chamadas.find((c) => c.url.endsWith('/marcar_email_enviado'));
  assert.deepEqual(marca.corpo, { p_pedido: PEDIDO, p_tipo: 'confirmacao' });
});

test('sem chave do Resend o webhook segue 200 e nem consulta o e-mail', async () => {
  const f = falso({ rpcs: { aplicar_status_checkout: 'creditado' } });
  const r = await app(f)(await webhook(EVENTO));
  assert.equal(r.status, 200);
  assert.equal(f.chamadas.some((c) => c.url.includes('resend') || c.url.endsWith('/email_do_pedido')), false);
});

test('Resend fora do ar ou recusando não derruba o webhook e não marca enviado', async () => {
  for (const resend of [500, 403, 'rede']) {
    const f = falso({ rpcs: { aplicar_status_checkout: 'creditado', email_do_pedido: DADOS_EMAIL }, resend });
    const r = await app(f, COM_EMAIL)(await webhook(EVENTO));
    assert.equal(r.status, 200, String(resend));
    assert.equal(f.chamadas.some((c) => c.url.endsWith('/marcar_email_enviado')), false, String(resend));
  }
});

test('aviso que não credita não manda e-mail; estorno manda o de estorno', async () => {
  const semEfeito = falso({ rpcs: { aplicar_status_checkout: 'ja_pago' } });
  await app(semEfeito, COM_EMAIL)(await webhook(EVENTO));
  assert.equal(semEfeito.chamadas.some((c) => c.url.includes('resend')), false);

  const estorno = falso({ rpcs: { aplicar_status_checkout: 'debitado', email_do_pedido: { ...DADOS_EMAIL, tipo: 'estorno' }, marcar_email_enviado: null } });
  await app(estorno, COM_EMAIL)(await webhook({ ...EVENTO, status: 'estornado' }));
  const pedido = estorno.chamadas.find((c) => c.url.endsWith('/email_do_pedido'));
  assert.equal(pedido.corpo.p_tipo, 'estorno');
  assert.match(estorno.chamadas.find((c) => c.url.includes('resend')).corpo.subject, /Estorno concluído/);

  const chargeback = falso({ rpcs: { aplicar_status_checkout: 'debitado' } });
  await app(chargeback, COM_EMAIL)(await webhook({ ...EVENTO, status: 'chargeback' }));
  assert.equal(chargeback.chamadas.some((c) => c.url.includes('resend') || c.url.endsWith('/email_do_pedido')), false, 'chargeback não manda e-mail de estorno');
});

test('nome do comprador é escapado no HTML', async () => {
  const { montarEmail } = await import('../../supabase/functions/sancocore-checkout/emails.js');
  const { html } = montarEmail({ ...DADOS_EMAIL, nome: '<script>x</script>' });
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});

test('conciliação reenvia e-mails pendentes quando há chave', async () => {
  const f = falso({
    rpcs: {
      pedidos_para_conciliar: [], arrependimentos_para_reprocessar: [],
      emails_pendentes: [{ pedido_id: PEDIDO, tipo: 'confirmacao' }],
      email_do_pedido: DADOS_EMAIL, marcar_email_enviado: null,
    },
  });
  const r = await app(f, COM_EMAIL)(new Request(`${BASE}/conciliar`, { method: 'POST', headers: { 'x-conciliacao-secret': ENV.SANCOCORE_CONCILIACAO_SECRET } }));
  assert.deepEqual((await r.json()).emails, { enviado: 1 });
});
