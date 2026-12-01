// Integração com o San Checkout (contrato v1/v2, API.md do Checkout).
// Só Web APIs (crypto.subtle, TextEncoder): roda igual no Deno das Edge
// Functions e no Node dos testes (tests/functions/). Sem I/O aqui.

export const JANELA_SEGUNDOS = 300; // API.md §4.3.1
const enc = new TextEncoder();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function ehUuid(v: unknown): boolean {
  return typeof v === 'string' && UUID.test(v);
}

async function hmacHex(chave: string, mensagem: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(chave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const assinatura = new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(mensagem)));
  return Array.from(assinatura, (b) => b.toString(16).padStart(2, '0')).join('');
}

// Comparação em tempo constante: percorre sempre o maior dos dois.
export function iguaisTempoConstante(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  const n = Math.max(x.length, y.length);
  let dif = x.length ^ y.length;
  for (let i = 0; i < n; i++) dif |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return dif === 0 && n > 0;
}

// X-Checkout-Key recebida no GET /pedido (API.md §4): 401 se não bater.
export function chaveConfere(esperada: string, recebida: string | null): boolean {
  if (!esperada || !recebida) return false;
  return iguaisTempoConstante(esperada, recebida);
}

// Webhook (API.md §4.3.1): janela de 300 s, "{timestamp}.{corpo cru}" sem
// reserializar, HMAC-SHA256 com a X-Checkout-Key, comparação em tempo constante.
export async function assinaturaValida(
  chave: string,
  timestamp: string | null,
  assinatura: string | null,
  corpoCru: string,
  agoraSegundos: number = Math.floor(Date.now() / 1000),
): Promise<{ ok: boolean; motivo?: string }> {
  if (!chave) return { ok: false, motivo: 'chave não configurada' };
  if (!timestamp || !/^\d{1,12}$/.test(timestamp)) return { ok: false, motivo: 'timestamp ausente' };
  if (Math.abs(agoraSegundos - Number(timestamp)) > JANELA_SEGUNDOS) {
    return { ok: false, motivo: 'timestamp fora da janela' };
  }
  const esperada = `sha256=${await hmacHex(chave, `${timestamp}.${corpoCru}`)}`;
  if (!assinatura || !iguaisTempoConstante(esperada, assinatura)) return { ok: false, motivo: 'assinatura inválida' };
  return { ok: true };
}

// O que o Checkout cobra (API.md §4.1), a partir de sancocore.pedido_para_checkout.
// O Checkout não soma nada: valorComDesconto é o total pronto, em reais.
export type PedidoDoBanco = {
  pedidoId: string;
  status: string;
  passes: number;
  valor: number | string;
  valorUnitario: number | string;
  isentarTaxa: boolean;
  nome?: string | null;
  email?: string | null;
};

export function pedidoParaCheckout(p: PedidoDoBanco, logoUrl?: string): Record<string, unknown> {
  const valor = Number(p.valor);
  const corpo: Record<string, unknown> = {
    pedidoId: p.pedidoId,
    status: p.status,
    itens: [{ nome: 'Título de Membro — San & Co. Core', quantidade: p.passes, valorUnitario: Number(p.valorUnitario) }],
    valorCheio: valor,
    desconto: 0,
    cupom: null,
    valorComDesconto: valor,
    frete: 0,
    taxaDoProjeto: 0,
    isentarTaxa: Boolean(p.isentarTaxa),
    descricao: `${p.passes} Títulos de Membro — Comunidade San & Co.`,
  };
  const pagador: Record<string, string> = {};
  if (p.nome) pagador.nome = p.nome;
  if (p.email) pagador.email = p.email;
  if (Object.keys(pagador).length) corpo.pagador = pagador;
  if (logoUrl) corpo.contratanteLogoUrl = logoUrl;
  return corpo;
}

// Id de evento para o que a conciliação descobre (a consulta §5.2 não traz
// eventoId): determinístico pelo fato, para a mesma descoberta não contar duas
// vezes. Formato UUID (a coluna webhook_eventos.evento_id é uuid).
export async function uuidDoFato(fato: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(fato))).slice(0, 16);
  h[6] = (h[6] & 0x0f) | 0x50; // versão 5 (nome)
  h[8] = (h[8] & 0x3f) | 0x80; // variante RFC 4122
  const x = Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

// CORS das funções chamadas pelo site: só as origens do Core.
export function origemPermitida(origem: string | null, lista: string): string | null {
  if (!origem) return null;
  const permitidas = lista.split(',').map((o) => o.trim()).filter(Boolean);
  return permitidas.includes(origem) ? origem : null;
}

// Link de pagamento (API.md §3). Só referências opacas na URL.
export function linkDoCheckout(base: string, contratanteId: string, pedidoId: string, returnUrl?: string): string {
  const u = new URL('/index.html', base);
  u.searchParams.set('c', contratanteId);
  u.searchParams.set('pedido', pedidoId);
  if (returnUrl) u.searchParams.set('returnUrl', returnUrl);
  return u.toString();
}
