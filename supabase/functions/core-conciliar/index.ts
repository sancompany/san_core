// Conciliação diária (API.md §5.2, skill checkout): reconsulta no Checkout os
// pedidos que seguem pendentes do nosso lado — a ausência de aviso nunca quer
// dizer "pago" nem "não pago". O que a consulta responde é o correto, e passa
// pela MESMA porta do webhook (processar_evento_checkout), com um eventoId
// determinístico pelo fato: a mesma descoberta não conta duas vezes, e o
// webhook que chegar depois não credita de novo (unique no ledger).
//   POST …/core-conciliar   (Authorization: Bearer <service_role>)
// Agendar 1×/dia no painel (Integrations → Cron), com a chave service_role.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { uuidDoFato } from '../_shared/checkout.ts';

const CHAVE = Deno.env.get('CHECKOUT_KEY') ?? '';
const API = (Deno.env.get('CHECKOUT_API_URL') ?? 'https://api.sancocore.com.br').replace(/\/$/, '');
const CONTRATANTE = Deno.env.get('CHECKOUT_CONTRATANTE_ID') ?? '';
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', SERVICE, {
  db: { schema: 'sancocore' },
  auth: { persistSession: false, autoRefreshToken: false },
});
const LOTE = 40; // 60 consultas/min por IP no Checkout (§5.1): folga
const json = (status: number, corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });

function papelDoJwt(token: string): string | null {
  try {
    const parte = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(parte.padEnd(parte.length + ((4 - (parte.length % 4)) % 4), '='))).role ?? null;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json(405, { erro: 'use POST' });
  // verify_jwt já conferiu a assinatura do JWT; aqui, que é a chave do servidor.
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (papelDoJwt(token) !== 'service_role' && token !== SERVICE) return json(403, { erro: 'só o servidor concilia' });
  if (!CHAVE || !CONTRATANTE) return json(503, { erro: 'integração com o Checkout não configurada' });

  const { data: pendentes, error } = await db.rpc('pedidos_para_conciliar');
  if (error) return json(500, { erro: error.message });

  const resultado: Record<string, number> = {};
  for (const { pedido_id } of (pendentes ?? []).slice(0, LOTE)) {
    let acao = 'sem_cobranca';
    try {
      const r = await fetch(`${API}/api/checkout/cobranca/${encodeURIComponent(CONTRATANTE)}/${pedido_id}`, {
        headers: { 'X-Checkout-Key': CHAVE },
        signal: AbortSignal.timeout(20_000),
      });
      if (r.ok) {
        const c = await r.json();
        const eventoId = await uuidDoFato(`conciliacao|${c.chargeId}|${c.status}|${c.valorEstornado ?? ''}`);
        const p = await db.rpc('processar_evento_checkout', { p_evento: { ...c, tipo: 'pedido', eventoId } });
        acao = p.error ? 'erro_banco' : String(p.data);
      } else if (r.status !== 404) {
        acao = `checkout_${r.status}`;
      }
    } catch {
      acao = 'checkout_sem_resposta';
    }
    resultado[acao] = (resultado[acao] ?? 0) + 1;
    await new Promise((ok) => setTimeout(ok, 1100));
  }
  return json(200, { ok: true, conferidos: Math.min((pendentes ?? []).length, LOTE), resultado });
});
