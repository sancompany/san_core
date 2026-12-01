// O lado do Core no modelo pull do San Checkout (API.md §4):
//   GET  …/core-checkout/pedido/{pedidoId}  → o que cobrar (X-Checkout-Key)
//   POST …/core-checkout/webhook            → aviso assinado (HMAC)
// verify_jwt desligado: quem chama é o Checkout, que se autentica pela chave
// e pela assinatura — nunca por JWT do Supabase. Sem CHECKOUT_KEY, tudo 503.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { assinaturaValida, chaveConfere, ehUuid, pedidoParaCheckout } from '../_shared/checkout.ts';

const CHAVE = Deno.env.get('CHECKOUT_KEY') ?? '';
const LOGO = Deno.env.get('CORE_LOGO_URL') ?? '';
const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', {
  db: { schema: 'sancocore' },
  auth: { persistSession: false, autoRefreshToken: false },
});

const json = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

Deno.serve(async (req) => {
  const caminho = new URL(req.url).pathname.replace(/^.*?\/core-checkout/, '') || '/';
  if (!CHAVE) return json(503, { erro: 'integração com o Checkout não configurada' });

  if (req.method === 'GET') {
    const m = caminho.match(/^\/pedido\/([^/]+)\/?$/);
    if (!m) return json(404, { erro: 'rota não encontrada' });
    if (!chaveConfere(CHAVE, req.headers.get('x-checkout-key'))) return json(401, { erro: 'chave inválida' });
    const id = decodeURIComponent(m[1]);
    if (!ehUuid(id)) return json(404, { erro: 'pedido não encontrado' });
    const { data, error } = await db.rpc('pedido_para_checkout', { p_pedido: id });
    if (error) {
      console.error('pedido_para_checkout', error.message);
      return json(500, { erro: 'erro ao carregar o pedido' });
    }
    if (!data) return json(404, { erro: 'pedido não encontrado' });
    return json(200, pedidoParaCheckout(data, LOGO || undefined));
  }

  if (req.method === 'POST' && /^\/webhook\/?$/.test(caminho)) {
    const corpo = await req.text(); // cru: a assinatura é sobre os bytes que chegaram
    const v = await assinaturaValida(
      CHAVE,
      req.headers.get('x-checkout-timestamp'),
      req.headers.get('x-checkout-signature'),
      corpo,
    );
    if (!v.ok) return json(401, { erro: v.motivo });
    let evento: unknown;
    try {
      evento = JSON.parse(corpo);
    } catch {
      return json(400, { erro: 'corpo não é JSON' });
    }
    const { data, error } = await db.rpc('processar_evento_checkout', { p_evento: evento });
    if (error) {
      // 5xx de propósito: o Checkout reenvia (1 min, 5 min, … 24 h) com o mesmo eventoId.
      console.error('processar_evento_checkout', error.message);
      return json(500, { erro: 'falha ao registrar o evento' });
    }
    return json(200, { ok: true, acao: data });
  }

  return json(req.method === 'GET' || req.method === 'POST' ? 404 : 405, { erro: 'rota não encontrada' });
});
