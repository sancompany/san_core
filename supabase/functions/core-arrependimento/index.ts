// Direito de arrependimento (CDC art. 49): a pessoa desiste em até 7 dias da
// confirmação do pagamento e recebe o valor integral de volta, no mesmo meio.
//   POST …/core-arrependimento   { pedidoId }   (JWT do Supabase Auth do Core)
// Confere dono, status e prazo no banco (registrar_arrependimento), pede o
// estorno TOTAL ao Checkout com chave de idempotência fixa por pedido — repetir
// nunca devolve duas vezes — e quem retira os Títulos é o webhook `estornado`.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { ehUuid, origemPermitida } from '../_shared/checkout.ts';

const CHAVE = Deno.env.get('CHECKOUT_KEY') ?? '';
const API = (Deno.env.get('CHECKOUT_API_URL') ?? 'https://api.sancocore.com.br').replace(/\/$/, '');
const ORIGENS = Deno.env.get('ORIGENS_PERMITIDAS') ?? 'https://sancocore.com.br,https://www.sancocore.com.br';
const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', {
  db: { schema: 'sancocore' },
  auth: { persistSession: false, autoRefreshToken: false },
});

function resposta(status: number, corpo: unknown, origem: string | null) {
  const h: Record<string, string> = { 'Content-Type': 'application/json; charset=utf-8', Vary: 'Origin' };
  if (origem) {
    h['Access-Control-Allow-Origin'] = origem;
    h['Access-Control-Allow-Headers'] = 'authorization, apikey, content-type, x-client-info';
    h['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
  }
  return new Response(status === 204 ? null : JSON.stringify(corpo), { status, headers: h });
}

Deno.serve(async (req) => {
  const origem = origemPermitida(req.headers.get('origin'), ORIGENS);
  if (req.method === 'OPTIONS') return resposta(204, null, origem);
  if (req.method !== 'POST') return resposta(405, { erro: 'use POST' }, origem);
  if (!CHAVE) return resposta(503, { erro: 'integração com o Checkout não configurada' }, origem);

  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const { data: quem, error: semLogin } = await db.auth.getUser(token);
  if (semLogin || !quem?.user) return resposta(401, { erro: 'entre na sua conta' }, origem);

  let pedidoId: unknown;
  try {
    pedidoId = (await req.json())?.pedidoId;
  } catch {
    return resposta(400, { erro: 'corpo inválido' }, origem);
  }
  if (!ehUuid(pedidoId)) return resposta(400, { erro: 'pedidoId inválido' }, origem);

  const reg = await db.rpc('registrar_arrependimento', { p_pedido: pedidoId, p_user: quem.user.id });
  if (reg.error) {
    const codigo = (reg.error as { code?: string }).code;
    if (codigo === 'P0002') return resposta(404, { erro: 'pedido não encontrado' }, origem);
    if (codigo === '55000') return resposta(409, { erro: reg.error.message }, origem);
    console.error('registrar_arrependimento', reg.error.message);
    return resposta(500, { erro: 'não foi possível registrar o pedido de desistência' }, origem);
  }
  if (reg.data?.status === 'estornado') {
    return resposta(200, { ok: true, status: 'estornado', mensagem: 'Este pedido já foi devolvido.' }, origem);
  }

  // Estorno TOTAL, chave fixa por pedido (API.md §5.4): repetir é seguro.
  let r: Response;
  try {
    r = await fetch(`${API}/api/checkout/estornar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Checkout-Key': CHAVE },
      body: JSON.stringify({ pedidoId, chaveIdempotencia: `arrep-${pedidoId}` }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    await db.rpc('anotar_arrependimento', { p_pedido: pedidoId, p_status: 'solicitado', p_resposta: { erro: String(e) } });
    return resposta(502, { erro: 'o pagamento não respondeu agora; tente de novo em alguns minutos' }, origem);
  }
  const corpo = await r.json().catch(() => ({}));
  if (r.ok) {
    const status = corpo.status === 'estornado' ? 'estornado' : corpo.status === 'estorno_solicitado' ? 'em_analise' : 'solicitado';
    await db.rpc('anotar_arrependimento', { p_pedido: pedidoId, p_status: status, p_resposta: corpo });
    return resposta(
      202,
      {
        ok: true,
        status,
        mensagem:
          status === 'em_analise'
            ? 'Desistência registrada. Pagamentos por boleto pedem seus dados bancários: você recebe o link de devolução.'
            : 'Desistência registrada. A devolução sai pelo mesmo meio do pagamento, e os Títulos saem do seu perfil.',
      },
      origem,
    );
  }
  // Recusa do Checkout (parcelado no cartão, estorno em reconciliação…): gente resolve.
  await db.rpc('anotar_arrependimento', { p_pedido: pedidoId, p_status: 'falhou', p_resposta: { http: r.status, ...corpo } });
  await db.from('escalonamentos').insert({
    motivo: 'reembolso',
    origem_tabela: 'arrependimentos',
    origem_id: String(pedidoId),
    user_id: quem.user.id,
    fila: 'support',
    resumo: `Arrependimento dentro do prazo, estorno recusado pelo Checkout (${r.status} ${corpo.codigo ?? ''}): ${corpo.erro ?? ''}`.slice(0, 500),
  });
  return resposta(
    202,
    { ok: true, status: 'em_analise', mensagem: 'Desistência registrada. A equipe conclui a devolução e avisa você por e-mail.' },
    origem,
  );
});
