// Testes da Edge Function sancocore-conta, sem rede.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarHandler } from '../../supabase/functions/sancocore-conta/handler.js';

const ENV = {
  SUPABASE_URL: 'https://projeto.supabase.test',
  SUPABASE_SERVICE_ROLE_KEY: 'eyJ.servico',
  SUPABASE_ANON_KEY: 'sb_publishable_x',
  SANCOCORE_SITE_ORIGINS: 'https://sancocore.com.br',
};
const BASE = 'https://projeto.supabase.test/functions/v1/sancocore-conta';
const USER = 'cccccccc-0000-0000-0000-000000000006';
const CONTEUDO = 'c1000000-0000-0000-0000-000000000000';

function falso({ anonimizar = { ok: true, repetido: false }, auth = 200, corpo = [{ arquivo_path: 'ebooks/guia.pdf' }], sign = 200 } = {}) {
  const chamadas = [];
  const fetch = async (url, init = {}) => {
    chamadas.push({ url, init, corpo: init.body ? JSON.parse(init.body) : null });
    const resp = (d, s = 200) => new Response(JSON.stringify(d), { status: s });
    if (url === `${ENV.SUPABASE_URL}/auth/v1/user`) {
      return init.headers.authorization === 'Bearer token-bom' ? resp({ id: USER }) : resp({}, 401);
    }
    if (url.endsWith('/rest/v1/rpc/anonimizar_conta')) return resp(anonimizar);
    if (url === `${ENV.SUPABASE_URL}/auth/v1/admin/users/${USER}`) return resp({}, auth);
    if (url.includes('/rest/v1/conteudos_corpo')) return resp(corpo);
    if (url.includes('/storage/v1/object/sign/')) return resp({ signedURL: '/object/sign/sancocore-acervo/ebooks/guia.pdf?token=t' }, sign);
    throw new Error(`fetch inesperado: ${url}`);
  };
  return { fetch, chamadas };
}
const app = (f) => criarHandler({ env: ENV, fetch: f.fetch });
const req = (rota, { metodo = 'GET', token = 'token-bom', corpo } = {}) => new Request(`${BASE}${rota}`, {
  method: metodo, headers: { authorization: `Bearer ${token}`, origin: 'https://sancocore.com.br' },
  ...(corpo ? { body: JSON.stringify(corpo) } : {}),
});

test('sem sessão válida, nada acontece', async () => {
  const f = falso();
  assert.equal((await app(f)(req('/excluir', { metodo: 'POST', token: 'ruim', corpo: { confirmacao: 'EXCLUIR' } }))).status, 401);
  assert.equal(f.chamadas.length, 1, 'só a conferência da sessão');
});

test('excluir exige a confirmação digitada', async () => {
  const f = falso();
  assert.equal((await app(f)(req('/excluir', { metodo: 'POST', corpo: { confirmacao: 'sim' } }))).status, 400);
  assert.equal(f.chamadas.some((c) => c.url.includes('anonimizar')), false);
});

test('excluir anonimiza no banco ANTES de bloquear no Auth, com o id da sessão', async () => {
  const f = falso();
  const r = await app(f)(req('/excluir', { metodo: 'POST', corpo: { confirmacao: 'EXCLUIR', p_user: 'outra-conta' } }));
  assert.equal(r.status, 200);
  const i = f.chamadas.findIndex((c) => c.url.endsWith('/anonimizar_conta'));
  const j = f.chamadas.findIndex((c) => c.url.includes('/auth/v1/admin/users/'));
  assert.ok(i > 0 && j > i, 'banco primeiro, Auth depois');
  assert.deepEqual(f.chamadas[i].corpo, { p_user: USER });
  const auth = f.chamadas[j];
  assert.equal(auth.init.method, 'PUT');
  assert.equal(auth.corpo.email, `excluido+${USER}@sancocore.invalid`);
  assert.equal(auth.corpo.ban_duration, '876000h');
  assert.deepEqual(auth.corpo.user_metadata, {});
  assert.equal(r.headers.get('access-control-allow-origin'), 'https://sancocore.com.br');
});

test('falha no Auth devolve 500 para o membro tentar de novo (o banco é idempotente)', async () => {
  const r = await app(falso({ auth: 500 }))(req('/excluir', { metodo: 'POST', corpo: { confirmacao: 'EXCLUIR' } }));
  assert.equal(r.status, 500);
});

test('acervo pergunta ao banco com o token do MEMBRO e assina por 5 minutos', async () => {
  const f = falso();
  const r = await app(f)(req(`/acervo/${CONTEUDO}`));
  assert.equal(r.status, 200);
  assert.equal((await r.json()).url, `${ENV.SUPABASE_URL}/storage/v1/object/sign/sancocore-acervo/ebooks/guia.pdf?token=t`);
  const leitura = f.chamadas.find((c) => c.url.includes('/rest/v1/conteudos_corpo'));
  assert.equal(leitura.init.headers.authorization, 'Bearer token-bom', 'RLS decide pelo token do membro');
  const assinatura = f.chamadas.find((c) => c.url.includes('/object/sign/'));
  assert.equal(assinatura.corpo.expiresIn, 300);
});

test('acervo fora do nível (RLS devolve vazio) responde 403 e não assina nada', async () => {
  const f = falso({ corpo: [] });
  assert.equal((await app(f)(req(`/acervo/${CONTEUDO}`))).status, 403);
  assert.equal(f.chamadas.some((c) => c.url.includes('/object/sign/')), false);
});

test('acervo com id inválido responde 404', async () => {
  assert.equal((await app(falso())(req('/acervo/../../segredo'))).status, 404);
});
