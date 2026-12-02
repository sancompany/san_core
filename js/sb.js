// Base comum das páginas logadas do Core (/community, /conta, /vitrine,
// /minha-loja, /admin): cliente do Supabase no schema `sancocore`, sessão,
// login por link mágico, avisos e utilitários. Quem decide o que cada um vê e
// altera é o banco (RLS); estas páginas só mostram. Texto vindo do banco entra
// sempre como texto (textContent), nunca como HTML.
(() => {
  const C = window.SANCOCORE;
  if (!C || !window.supabase) {
    window.SC = null;
    return;
  }

  const sb = window.supabase.createClient(C.supabaseUrl, C.supabaseChavePublica, {
    db: { schema: 'sancocore' },
    auth: { flowType: 'pkce', persistSession: true, detectSessionInUrl: true },
  });

  const $ = (id) => document.getElementById(id);
  const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const data = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');
  const dataHora = (iso) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
  const titulos = (n) => `${n} ${Math.abs(n) === 1 ? 'Título de Membro' : 'Títulos de Membro'}`;

  /** Cria um elemento; filhos de texto viram nós de texto (sem HTML). */
  function el(tag, props = {}, ...filhos) {
    const n = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === 'dataset') Object.assign(n.dataset, v);
      else if (k in n) n[k] = v;
      else n.setAttribute(k, v);
    });
    filhos.flat().forEach((f) => { if (f !== '' && f != null) n.append(f instanceof Node ? f : document.createTextNode(String(f))); });
    return n;
  }

  /** Mostra (ou esconde, com texto vazio) a faixa de aviso da página. */
  function aviso(texto, tipo = 'info', id = 'aviso') {
    const a = $(id);
    if (!a) return;
    a.hidden = !texto;
    a.textContent = texto || '';
    a.dataset.tipo = tipo;
    if (texto) a.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  let sessaoAtual = null;

  /** Chama uma Edge Function do Core com o token da sessão. */
  async function funcao(caminho, corpo, metodo = 'POST') {
    const r = await fetch(`${C.funcoes}/${caminho}`, {
      method: metodo,
      headers: { authorization: `Bearer ${sessaoAtual?.access_token || ''}`, 'content-type': 'application/json' },
      ...(corpo ? { body: JSON.stringify(corpo) } : {}),
    });
    let dados = {};
    try { dados = await r.json(); } catch { /* sem corpo */ }
    return { status: r.status, dados };
  }

  /**
   * Liga a página à sessão: chama `aoMudar(sessao)` uma vez no início e de novo
   * a cada login, saída ou renovação do token.
   */
  async function sessao(aoMudar) {
    sb.auth.onAuthStateChange((evento, s) => {
      if (evento === 'INITIAL_SESSION') return;
      if ((s?.access_token || null) !== (sessaoAtual?.access_token || null)) { sessaoAtual = s; aoMudar(s); }
    });
    const { data: { session } } = await sb.auth.getSession();
    sessaoAtual = session;
    await aoMudar(session);
    return session;
  }

  /** Formulário de login por link mágico; volta para `destino` (caminho do site). */
  function ligarLogin(formId, emailId, destino, avisoId = 'aviso') {
    const form = $(formId);
    if (!form) return;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const email = $(emailId).value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { aviso('Digite um e-mail válido.', 'erro', avisoId); return; }
      const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: `${window.location.origin}${destino}` } });
      aviso(error ? 'Não foi possível enviar o link agora. Tente de novo em alguns minutos.'
                  : `Enviamos um link de acesso para ${email}. Abra o e-mail neste aparelho.`, error ? 'erro' : 'ok', avisoId);
    });
  }

  /** Perfil e nível da conta logada (ou null). */
  async function minhaConta() {
    if (!sessaoAtual) return null;
    const [{ data: p }, { data: n }] = await Promise.all([
      sb.from('profiles').select('id, nome, total_passes, nivel_atual').eq('id', sessaoAtual.user.id).maybeSingle(),
      sb.from('niveis_config').select('nivel_id, nome').order('nivel_id'),
    ]);
    if (!p) return null;
    const nivel = (n || []).find((x) => x.nivel_id === p.nivel_atual);
    return { ...p, nivelNome: nivel ? nivel.nome : 'Gratuito', membro: p.nivel_atual >= 1 };
  }

  window.SC = Object.freeze({
    C, sb, $, el, brl, data, dataHora, titulos, aviso, funcao, sessao, ligarLogin, minhaConta,
    sair: () => sb.auth.signOut(),
    SITUACAO: { pendente: 'Aguardando pagamento', pago: 'Pago', cancelado: 'Cancelado', estornado: 'Estornado', contestado: 'Contestado' },
    MOVIMENTO: { compra: 'Compra', estorno: 'Estorno', ajuste: 'Ajuste', bonus: 'Bônus' },
    SETE_DIAS_MS: 7 * 24 * 60 * 60 * 1000,
  });
})();
