/**
 * sancocore-checkout — a ponta do Core no modelo pull do San Checkout
 * (contrato v2, API.md do repositório san_checkout).
 *
 *   GET  /pedido/{id}     o Checkout busca o pedido      (X-Checkout-Key)
 *   POST /webhook         o Checkout avisa o pagamento   (HMAC + janela de 300 s)
 *   POST /arrependimento  o membro desiste em 7 dias      (JWT do Supabase Auth)
 *   POST /conciliar       rotina diária                   (X-Conciliacao-Secret)
 *
 * Depois de creditar ou estornar, manda o e-mail ao comprador pelo Resend
 * (emails.js). E-mail nunca derruba pagamento: sem chave ou com erro, só loga,
 * e a conciliação reenvia o que ficou para trás.
 *
 * Toda regra de dinheiro mora no banco (funções `sancocore.*`, uma transação
 * por chamada). Este arquivo autentica, traduz HTTP e chama essas funções —
 * e falha fechado: sem a chave configurada, nada responde além de 503.
 *
 * Escrito só com APIs da Web (fetch, Request, Response, crypto.subtle) para
 * rodar igual no Deno do Supabase e no Node dos testes.
 */

import { montarEmail } from './emails.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JANELA_WEBHOOK_S = 300;

// Respostas do /estornar que não adianta repetir: o estorno vira trabalho humano.
const ESTORNO_DEFINITIVO = new Set([
  'estorno_de_parcelamento', 'mais_de_uma_cobranca_paga',
  'chave_idempotencia_reutilizada', 'estorno_impossivel',
]);

function json(corpo, status = 200, extra = {}) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...extra },
  });
}

/** Comparação em tempo constante; vazio nunca confere. */
export function iguais(a, b) {
  const A = new TextEncoder().encode(a ?? '');
  const B = new TextEncoder().encode(b ?? '');
  if (A.length === 0 || B.length === 0 || A.length !== B.length) return false;
  let d = 0;
  for (let i = 0; i < A.length; i++) d |= A[i] ^ B[i];
  return d === 0;
}

export async function hmacHex(segredo, mensagem) {
  const chave = await crypto.subtle.importKey(
    'raw', new TextEncoder().encode(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', chave, new TextEncoder().encode(mensagem));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** API.md §4.3.1: `sha256=` + HMAC de "{timestamp}.{corpo cru}", janela de 300 s. */
export async function assinaturaConfere(corpoCru, cabecalhos, segredo, agoraMs) {
  const recebida = cabecalhos.get('x-checkout-signature');
  const timestamp = cabecalhos.get('x-checkout-timestamp');
  if (!recebida || !timestamp || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(Math.floor(agoraMs / 1000) - Number(timestamp)) > JANELA_WEBHOOK_S) return false;
  return iguais(recebida, `sha256=${await hmacHex(segredo, `${timestamp}.${corpoCru}`)}`);
}

export function criarHandler({ env, fetch: buscar = fetch, agora = () => Date.now() }) {
  return async function handler(req) {
    const E = typeof env === 'function' ? env() : env;
    const url = new URL(req.url);
    // Na nuvem o caminho chega com o nome da função na frente.
    const caminho = url.pathname.replace(/^\/(functions\/v1\/)?sancocore-checkout/, '') || '/';

    const chaveServico = E.SUPABASE_SERVICE_ROLE_KEY;

    async function rpc(nome, args) {
      const r = await buscar(`${E.SUPABASE_URL}/rest/v1/rpc/${nome}`, {
        method: 'POST',
        headers: {
          apikey: chaveServico,
          // Chave legada é JWT e vai também no Authorization; a nova (sb_secret_…) só no apikey.
          ...(chaveServico?.startsWith('eyJ') ? { authorization: `Bearer ${chaveServico}` } : {}),
          'content-type': 'application/json',
          'content-profile': 'sancocore',
          'accept-profile': 'sancocore',
        },
        body: JSON.stringify(args),
      });
      if (!r.ok) throw new Error(`rpc ${nome} respondeu ${r.status}: ${await r.text()}`);
      return r.json();
    }

    async function checkoutApi(metodo, rota, corpo) {
      const r = await buscar(`${E.SANCOCORE_CHECKOUT_API_URL}${rota}`, {
        method: metodo,
        headers: { 'x-checkout-key': E.SANCOCORE_CHECKOUT_KEY, 'content-type': 'application/json' },
        ...(corpo ? { body: JSON.stringify(corpo) } : {}),
      });
      let dados = null;
      try { dados = await r.json(); } catch { /* corpo vazio ou não-JSON */ }
      return { status: r.status, dados };
    }

    /** Envia o e-mail do pedido, se houver o que mandar. Nunca lança. */
    async function enviarEmail(pedidoId, tipo) {
      try {
        if (!E.SANCOCORE_RESEND_API_KEY) {
          console.log(JSON.stringify({ email: 'desligado', tipo, pedidoId }));
          return 'desligado';
        }
        const dados = await rpc('email_do_pedido', { p_pedido: pedidoId, p_tipo: tipo });
        if (!dados) return 'nada_a_enviar';
        const { subject, text, html } = montarEmail(dados, {
          siteUrl: E.SANCOCORE_SITE_URL, fornecedor: E.SANCOCORE_FORNECEDOR, termosUrl: E.SANCOCORE_TERMOS_URL,
        });
        const r = await buscar('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${E.SANCOCORE_RESEND_API_KEY}`,
            'content-type': 'application/json',
            // Se a marca de "enviado" falhar e o envio for repetido, o Resend não manda de novo.
            'idempotency-key': `sancocore-${tipo}-${pedidoId}`,
          },
          body: JSON.stringify({
            from: E.SANCOCORE_EMAIL_FROM || 'San & Co. Core <nao-responda@sancocore.com.br>',
            to: [dados.para],
            ...(E.SANCOCORE_EMAIL_REPLY_TO ? { reply_to: E.SANCOCORE_EMAIL_REPLY_TO } : {}),
            subject, text, html,
          }),
        });
        if (!r.ok) {
          console.error(JSON.stringify({ email: 'falhou', tipo, pedidoId, http: r.status, erro: (await r.text()).slice(0, 300) }));
          return 'falhou';
        }
        await rpc('marcar_email_enviado', { p_pedido: pedidoId, p_tipo: tipo });
        return 'enviado';
      } catch (erro) {
        console.error(JSON.stringify({ email: 'falhou', tipo, pedidoId, erro: String(erro?.message || erro) }));
        return 'falhou';
      }
    }

    /** Depois de aplicar um aviso, o e-mail que ele pede (se pedir). */
    async function emailDoResultado(resultado, evento) {
      if (resultado === 'creditado') return enviarEmail(evento.pedidoId, 'confirmacao');
      if (resultado === 'debitado' && evento.status === 'estornado') return enviarEmail(evento.pedidoId, 'estorno');
      return null;
    }

    // ---- CORS só para a rota que o navegador chama --------------------------
    const origens = (E.SANCOCORE_SITE_ORIGINS || 'https://sancocore.com.br').split(',').map((s) => s.trim());
    const origem = req.headers.get('origin');
    const cors = origem && origens.includes(origem)
      ? {
          'access-control-allow-origin': origem,
          'access-control-allow-methods': 'POST, OPTIONS',
          'access-control-allow-headers': 'authorization, content-type, apikey, x-client-info',
          vary: 'Origin',
        }
      : {};

    if (caminho === '/arrependimento' && req.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    if (!E.SANCOCORE_CHECKOUT_KEY || !E.SUPABASE_URL || !chaveServico) {
      return json({ erro: 'Integração com o Checkout ainda não configurada.' }, 503, cors);
    }

    try {
      // ---- GET /pedido/{id} (API.md §4.1) -----------------------------------
      const mPedido = caminho.match(/^\/pedidos?\/([^/]+)$/);
      if (mPedido && req.method === 'GET') {
        if (!iguais(req.headers.get('x-checkout-key'), E.SANCOCORE_CHECKOUT_KEY)) {
          return json({ erro: 'X-Checkout-Key inválida.' }, 401);
        }
        const id = mPedido[1];   // UUID não tem o que decodificar; % malformado cai no 404
        if (!UUID.test(id)) return json({ erro: 'Pedido não encontrado.' }, 404);
        const pedido = await rpc('pedido_para_checkout', { p_pedido: id });
        if (!pedido) return json({ erro: 'Pedido não encontrado.' }, 404);
        return json(pedido);
      }

      // ---- POST /webhook (API.md §4.3) --------------------------------------
      if (caminho === '/webhook' && req.method === 'POST') {
        const corpoCru = await req.text();
        if (!(await assinaturaConfere(corpoCru, req.headers, E.SANCOCORE_CHECKOUT_KEY, agora()))) {
          return json({ erro: 'Assinatura inválida.' }, 401);
        }
        let evento;
        try { evento = JSON.parse(corpoCru); } catch { return json({ erro: 'JSON inválido.' }, 400); }
        if (!evento || typeof evento !== 'object' || Array.isArray(evento)) {
          return json({ erro: 'Evento inválido.' }, 400);
        }
        const eventoId = UUID.test(evento?.eventoId ?? '') ? evento.eventoId : null;
        // Processa antes de responder: se o banco falhar, o 500 faz o Checkout
        // tentar de novo (1 min, 5 min, 15 min…) em vez de o aviso se perder.
        const resultado = await rpc('aplicar_status_checkout', {
          p_evento: evento, p_evento_id: eventoId, p_origem: 'webhook',
        });
        const email = await emailDoResultado(resultado, evento);
        console.log(JSON.stringify({ rota: 'webhook', pedidoId: evento?.pedidoId, status: evento?.status, resultado, email }));
        return json({ recebido: true, resultado });
      }

      // ---- POST /arrependimento (CDC art. 49) -------------------------------
      if (caminho === '/arrependimento' && req.method === 'POST') {
        const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
        if (!token) return json({ erro: 'Faça login para continuar.' }, 401, cors);
        const quem = await buscar(`${E.SUPABASE_URL}/auth/v1/user`, {
          headers: { apikey: E.SUPABASE_ANON_KEY || chaveServico, authorization: `Bearer ${token}` },
        });
        if (!quem.ok) return json({ erro: 'Sessão inválida. Entre de novo.' }, 401, cors);
        const usuario = await quem.json();

        let corpo;
        try { corpo = await req.json(); } catch { corpo = {}; }
        if (!UUID.test(corpo?.pedidoId ?? '')) return json({ erro: 'Pedido inválido.' }, 400, cors);

        const reg = await rpc('registrar_arrependimento', { p_user: usuario.id, p_pedido: corpo.pedidoId });
        if (!reg.ok) {
          const mensagens = {
            pedido_nao_encontrado: 'Pedido não encontrado na sua conta.',
            pedido_nao_pago: 'Este pedido não foi pago, então não há o que devolver.',
            fora_do_prazo: 'O prazo de 7 dias para desistir desta compra já passou. Fale com o suporte.',
          };
          return json({ codigo: reg.codigo, erro: mensagens[reg.codigo] || 'Não foi possível registrar.' }, 422, cors);
        }
        if (reg.status === 'concluido') {
          return json({ status: 'concluido', mensagem: 'O estorno desta compra já foi feito.' }, 200, cors);
        }
        if (reg.status === 'falhou' || reg.status === 'aguardando_pagador') {
          // Já está com a equipe (falhou) ou com o pagador (boleto): pedir de novo não muda nada.
          return json({ status: reg.status, mensagem: 'Sua desistência já foi registrada e está em andamento.' }, 202, cors);
        }
        const r = await pedirEstorno(reg.id, corpo.pedidoId);
        return json(r, r.status === 'concluido' ? 200 : 202, cors);
      }

      // ---- POST /conciliar (rotina diária; API.md §5.2) ---------------------
      if (caminho === '/conciliar' && req.method === 'POST') {
        if (!E.SANCOCORE_CONCILIACAO_SECRET || !iguais(req.headers.get('x-conciliacao-secret'), E.SANCOCORE_CONCILIACAO_SECRET)) {
          return json({ erro: 'Não autorizado.' }, 401);
        }
        const resumo = { consultados: 0, aplicados: {}, abandonados: 0, erros: 0, arrependimentos: 0 };
        const pendentes = await rpc('pedidos_para_conciliar', { p_limite: 50 });
        for (const { pedido_id: id } of pendentes) {
          resumo.consultados++;
          const r = await checkoutApi('GET', `/api/checkout/cobranca/${E.SANCOCORE_CHECKOUT_CONTRATANTE_ID}/${id}`);
          if (r.status === 200 && r.dados) {
            const res = await rpc('aplicar_status_checkout', { p_evento: r.dados, p_evento_id: null, p_origem: 'conciliacao' });
            resumo.aplicados[res] = (resumo.aplicados[res] || 0) + 1;
            await emailDoResultado(res, { ...r.dados, pedidoId: id });
          } else if (r.status === 404) {
            // Ninguém chegou a gerar cobrança; depois de 2 dias, o pedido é encerrado.
            if (await rpc('encerrar_pedido_abandonado', { p_pedido: id })) resumo.abandonados++;
          } else {
            resumo.erros++;
          }
        }
        for (const a of await rpc('arrependimentos_para_reprocessar', {})) {
          resumo.arrependimentos++;
          await pedirEstorno(a.id, a.pedido_id);
        }
        // E-mails que não saíram (chave ausente, domínio não verificado, Resend fora do ar).
        resumo.emails = {};
        if (E.SANCOCORE_RESEND_API_KEY) {
          for (const { pedido_id: id, tipo } of await rpc('emails_pendentes', {})) {
            const res = await enviarEmail(id, tipo);
            resumo.emails[res] = (resumo.emails[res] || 0) + 1;
          }
        }
        console.log(JSON.stringify({ rota: 'conciliar', ...resumo }));
        return json(resumo);
      }

      return json({ erro: 'Rota não encontrada.' }, 404, cors);
    } catch (erro) {
      console.error(JSON.stringify({ rota: caminho, erro: String(erro?.message || erro) }));
      return json({ erro: 'Erro interno.' }, 500, cors);
    }

    /** Pede o estorno total ao Checkout com chave estável (a repetição não devolve em dobro). */
    async function pedirEstorno(arrependimentoId, pedidoId) {
      let r;
      try {
        r = await checkoutApi('POST', '/api/checkout/estornar', {
          pedidoId, chaveIdempotencia: `arrep-${arrependimentoId}`,
        });
      } catch (erro) {
        r = { status: 0, dados: { erro: String(erro?.message || erro) } };
      }
      if (r.status === 200 && r.dados?.status === 'estornado') {
        const res = await rpc('aplicar_status_checkout', {
          p_evento: { tipo: 'pedido', pedidoId, chargeId: r.dados.chargeId, status: 'estornado' },
          p_evento_id: null, p_origem: 'arrependimento',
        });
        await emailDoResultado(res, { pedidoId, status: 'estornado' });
        return { status: 'concluido', mensagem: 'Pronto: o valor foi devolvido e os Títulos de Membro desta compra foram retirados da sua conta.' };
      }
      if (r.status === 200 && r.dados?.status === 'estorno_solicitado') {
        await rpc('concluir_arrependimento', { p_id: arrependimentoId, p_status: 'aguardando_pagador', p_resposta: r.dados });
        return { status: 'aguardando_pagador', mensagem: 'Estorno iniciado. Siga as instruções que chegarem para receber o valor.' };
      }
      const codigo = r.dados?.codigo;
      if ([400, 403, 404].includes(r.status) || ESTORNO_DEFINITIVO.has(codigo)) {
        await rpc('concluir_arrependimento', {
          p_id: arrependimentoId, p_status: 'falhou',
          p_resposta: { http: r.status, codigo: codigo ?? null, erro: r.dados?.erro ?? null },
        });
      }
      // Transitório (5xx, 429, rede, estorno em andamento): a conciliação repete com a mesma chave.
      return {
        status: 'em_andamento',
        mensagem: 'Recebemos sua desistência. O estorno será concluído e você será avisado.',
      };
    }
  };
}
