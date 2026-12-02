// Página /community: acesso por link mágico, nível Gratuito/Membro, compra de
// Títulos pelo San Checkout, acervo com cadeado, pedidos com arrependimento,
// extrato e os direitos do titular (exportar e excluir).
//
// Quem decide o que cada um vê é o banco (RLS no schema `sancocore`). Este
// arquivo só mostra. Texto vindo do banco entra sempre por textContent.
(() => {
  const C = window.SANCOCORE;
  const aviso = document.getElementById('cm-aviso');
  if (!C || !window.supabase) {
    if (aviso) { aviso.hidden = false; aviso.textContent = 'Não foi possível carregar a comunidade. Recarregue a página.'; }
    return;
  }
  const sb = window.supabase.createClient(C.supabaseUrl, C.supabaseChavePublica, {
    db: { schema: 'sancocore' },
    auth: { flowType: 'pkce', persistSession: true, detectSessionInUrl: true },
  });

  const $ = (id) => document.getElementById(id);
  const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const data = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');
  const titulos = (n) => `${n} ${Math.abs(n) === 1 ? 'Título de Membro' : 'Títulos de Membro'}`;
  const SITUACAO = { pendente: 'Aguardando pagamento', pago: 'Pago', cancelado: 'Cancelado', estornado: 'Estornado', contestado: 'Contestado' };
  const MOVIMENTO = { compra: 'Compra', estorno: 'Estorno', ajuste: 'Ajuste', bonus: 'Bônus' };
  const SETE_DIAS = 7 * 24 * 60 * 60 * 1000;

  let sessao = null;
  let perfil = null;
  let niveis = [];
  let preco = { preco_unitario: 2.9, minimo_por_pedido: 2, maximo_por_pedido: 500 };
  let leituraAtual = null;

  function mostrarAviso(texto, tipo = 'info') {
    aviso.hidden = !texto;
    aviso.textContent = texto || '';
    aviso.dataset.tipo = tipo;
    if (texto) aviso.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function el(tag, props = {}, ...filhos) {
    const n = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => {
      if (k === 'dataset') Object.assign(n.dataset, v);
      else if (k in n) n[k] = v;
      else n.setAttribute(k, v);
    });
    filhos.flat().forEach((f) => n.append(f instanceof Node ? f : document.createTextNode(String(f ?? ''))));
    return n;
  }

  async function chamarFuncao(caminho, corpo, metodo = 'POST') {
    const r = await fetch(`${C.funcoes}/${caminho}`, {
      method: metodo,
      headers: { authorization: `Bearer ${sessao.access_token}`, 'content-type': 'application/json' },
      ...(corpo ? { body: JSON.stringify(corpo) } : {}),
    });
    let dados = {};
    try { dados = await r.json(); } catch { /* sem corpo */ }
    return { status: r.status, dados };
  }

  // ---- preço e níveis (públicos) ---------------------------------------------
  async function carregarConfig() {
    const [{ data: p }, { data: n }] = await Promise.all([
      sb.from('precos_passe').select('preco_unitario, minimo_por_pedido, maximo_por_pedido').eq('ativo', true).maybeSingle(),
      sb.from('niveis_config').select('nivel_id, nome').order('nivel_id'),
    ]);
    if (p) preco = p;
    niveis = n || [];
    $('cm-preco-unit').textContent = brl(preco.preco_unitario);
    const qtd = $('cm-qtd');
    qtd.min = preco.minimo_por_pedido;
    qtd.max = preco.maximo_por_pedido;
    if (Number(qtd.value) < preco.minimo_por_pedido) qtd.value = preco.minimo_por_pedido;
    document.querySelectorAll('[data-minimo]').forEach((s) => { s.textContent = preco.minimo_por_pedido; });
    atualizarTotal();
  }

  function atualizarTotal() {
    const q = Math.floor(Number($('cm-qtd').value) || 0);
    $('cm-total').textContent = q > 0 ? brl(Math.round(q * preco.preco_unitario * 100) / 100) : '—';
  }

  // ---- sessão ----------------------------------------------------------------
  async function aplicarSessao(s) {
    sessao = s;
    $('cm-deslogado').hidden = !!s;
    $('cm-logado').hidden = !s;
    $('cm-minha-conta').hidden = !s;
    $('cm-compra-login').hidden = !!s;
    $('cm-comprar').disabled = !s;
    if (s) {
      $('cm-email-logado').textContent = s.user.email;
      await carregarConta();
    } else {
      perfil = null;
    }
    await carregarAcervo();
  }

  async function carregarConta() {
    const { data: p } = await sb.from('profiles').select('id, nome, total_passes, nivel_atual').eq('id', sessao.user.id).maybeSingle();
    perfil = p;
    const nivel = niveis.find((n) => n.nivel_id === p?.nivel_atual);
    $('cm-nivel').textContent = nivel ? nivel.nome : 'Gratuito';
    $('cm-saldo').textContent = p?.total_passes ?? 0;
    await Promise.all([carregarPedidos(), carregarExtrato()]);
  }

  // ---- acervo ----------------------------------------------------------------
  async function carregarAcervo() {
    const lista = $('cm-acervo');
    const { data: itens, error } = await sb.from('conteudos')
      .select('id, tipo, titulo, resumo, nivel_minimo_exigido, publicado_em')
      .eq('status', 'publicado').order('publicado_em', { ascending: false }).limit(100);
    lista.replaceChildren();
    if (error) { lista.append(el('li', { className: 'cm-vazio' }, 'Não foi possível carregar o acervo agora.')); return; }
    if (!itens?.length) { lista.append(el('li', { className: 'cm-vazio' }, 'O acervo está sendo preparado. Volte em breve.')); return; }
    const meuNivel = sessao ? (perfil?.nivel_atual ?? 0) : -1;
    const TIPO = { ebook: 'E-book', post: 'Ensinamento', guia: 'Guia', video: 'Vídeo' };
    itens.forEach((c) => {
      const fechado = c.nivel_minimo_exigido > meuNivel;
      const precisaLogin = !sessao;
      const botao = el('button', { type: 'button', className: 'btn btn-ghost', dataset: { abrir: c.id } },
        fechado ? (precisaLogin && c.nivel_minimo_exigido === 0 ? 'Entrar para ler' : 'Exclusivo para Membros') : 'Ler');
      if (fechado) botao.dataset.fechado = c.nivel_minimo_exigido > 0 ? 'membro' : 'login';
      lista.append(el('li', { className: `cm-item${fechado ? ' is-fechado' : ''}` },
        el('span', { className: 'cm-item__tipo' }, TIPO[c.tipo] || c.tipo, fechado ? ' · 🔒' : ''),
        el('h3', { className: 'cm-item__titulo' }, c.titulo),
        c.resumo ? el('p', { className: 'cm-item__resumo' }, c.resumo) : '',
        botao));
    });
  }

  async function abrirConteudo(id, fechado) {
    if (fechado === 'login') { mostrarAviso('Entre com o seu e-mail para ler os conteúdos abertos.'); $('cm-email').focus(); return; }
    if (fechado === 'membro') {
      mostrarAviso('Este conteúdo é exclusivo para Membros. Com 1 Título de Membro ou mais, o acervo inteiro se abre.');
      document.getElementById('titulos').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const [{ data: c }, { data: corpo }] = await Promise.all([
      sb.from('conteudos').select('id, titulo').eq('id', id).maybeSingle(),
      sb.from('conteudos_corpo').select('corpo, arquivo_path').eq('conteudo_id', id).maybeSingle(),
    ]);
    if (!corpo) { mostrarAviso('Não foi possível abrir este conteúdo.', 'erro'); return; }
    leituraAtual = id;
    $('cm-leitura-titulo').textContent = c?.titulo || '';
    const alvo = $('cm-leitura-corpo');
    alvo.replaceChildren(...String(corpo.corpo || '').split(/\n{2,}/).filter(Boolean).map((p) => el('p', {}, p)));
    $('cm-leitura-arquivo').hidden = !corpo.arquivo_path;
    $('cm-acervo').hidden = true;
    const art = $('cm-leitura');
    art.hidden = false;
    art.focus();
  }

  async function baixarArquivo() {
    const { status, dados } = await chamarFuncao(`sancocore-conta/acervo/${leituraAtual}`, null, 'GET');
    if (status === 200 && dados.url) window.location.assign(dados.url);
    else mostrarAviso(dados.erro || 'Arquivo indisponível no momento.', 'erro');
  }

  // ---- compra ----------------------------------------------------------------
  async function comprar(e) {
    e.preventDefault();
    if (!sessao) { $('cm-email').focus(); return; }
    const q = Math.floor(Number($('cm-qtd').value));
    if (!(q >= preco.minimo_por_pedido && q <= preco.maximo_por_pedido)) {
      mostrarAviso(`Escolha entre ${preco.minimo_por_pedido} e ${preco.maximo_por_pedido} Títulos de Membro.`, 'erro');
      return;
    }
    const botao = $('cm-comprar');
    botao.disabled = true;
    const { data: r, error } = await sb.rpc('criar_pedido', { p_passes: q });
    if (error) { botao.disabled = false; mostrarAviso(error.message || 'Não foi possível criar o pedido.', 'erro'); return; }
    const volta = `${window.location.origin}/community?pedido=${r.pedidoId}`;
    const destino = `${C.checkout}?c=${encodeURIComponent(C.contratante)}&pedido=${encodeURIComponent(r.pedidoId)}&returnUrl=${encodeURIComponent(volta)}`;
    window.location.assign(destino);
  }

  // A volta do Checkout NÃO prova pagamento (API.md §3.1): quem diz é o banco.
  async function acompanharRetorno() {
    const id = new URLSearchParams(window.location.search).get('pedido');
    if (!id || !sessao) return;
    history.replaceState(null, '', window.location.pathname);
    mostrarAviso('Conferindo o pagamento… Isso leva alguns segundos.');
    for (let i = 0; i < 20; i++) {
      const { data: p } = await sb.from('pedidos').select('status').eq('id', id).maybeSingle();
      if (p?.status === 'pago') { mostrarAviso('Pagamento confirmado. Bem-vindo, Membro: o acervo inteiro está aberto.', 'ok'); await carregarConta(); await carregarAcervo(); return; }
      if (p && p.status !== 'pendente') { mostrarAviso(`Este pedido está ${SITUACAO[p.status]?.toLowerCase() || p.status}.`); return; }
      await new Promise((ok) => setTimeout(ok, 3000));
    }
    mostrarAviso('Ainda não recebemos a confirmação. No Pix ela costuma ser imediata; se você já pagou, ela aparece aqui em instantes e você recebe um e-mail.');
  }

  // ---- pedidos, extrato, arrependimento --------------------------------------
  async function carregarPedidos() {
    const [{ data: pedidos }, { data: arr }] = await Promise.all([
      sb.from('pedidos').select('id, passes, valor, status, created_at, pago_em').order('created_at', { ascending: false }).limit(50),
      sb.from('arrependimentos').select('pedido_id, status'),
    ]);
    const corpo = $('cm-pedidos');
    corpo.replaceChildren();
    if (!pedidos?.length) { corpo.append(el('tr', {}, el('td', { colSpan: 5, className: 'cm-vazio' }, 'Nenhum pedido ainda.'))); return; }
    const arrPorPedido = Object.fromEntries((arr || []).map((a) => [a.pedido_id, a.status]));
    pedidos.forEach((p) => {
      let acao = '';
      if (arrPorPedido[p.id]) {
        acao = el('span', { className: 'cm-legenda' }, arrPorPedido[p.id] === 'concluido' ? 'Desistência concluída' : 'Desistência em andamento');
      } else if (p.status === 'pago' && p.pago_em && Date.now() - new Date(p.pago_em).getTime() < SETE_DIAS) {
        acao = el('button', { type: 'button', className: 'btn btn-ghost cm-perigo', dataset: { desistir: p.id } }, 'Desistir da compra');
      }
      corpo.append(el('tr', {},
        el('td', {}, data(p.created_at)), el('td', {}, titulos(p.passes)), el('td', {}, brl(p.valor)),
        el('td', {}, SITUACAO[p.status] || p.status), el('td', {}, acao)));
    });
  }

  async function carregarExtrato() {
    const { data: linhas } = await sb.from('passes_ledger').select('quantidade, tipo, created_at').order('created_at', { ascending: false }).limit(100);
    const corpo = $('cm-extrato');
    corpo.replaceChildren();
    if (!linhas?.length) { corpo.append(el('tr', {}, el('td', { colSpan: 3, className: 'cm-vazio' }, 'Sem movimentos.'))); return; }
    linhas.forEach((l) => corpo.append(el('tr', {},
      el('td', {}, data(l.created_at)), el('td', {}, MOVIMENTO[l.tipo] || l.tipo),
      el('td', { className: l.quantidade < 0 ? 'cm-neg' : 'cm-pos' }, `${l.quantidade > 0 ? '+' : ''}${l.quantidade}`))));
  }

  async function desistir(pedidoId, botao) {
    if (!window.confirm('Desistir desta compra? O valor é devolvido integralmente e os Títulos de Membro dela saem da sua conta.')) return;
    botao.disabled = true;
    const { status, dados } = await chamarFuncao('sancocore-checkout/arrependimento', { pedidoId });
    mostrarAviso(dados.mensagem || dados.erro || 'Não foi possível registrar agora.', status < 300 ? 'ok' : 'erro');
    await carregarConta();
    await carregarAcervo();
  }

  // ---- direitos do titular ---------------------------------------------------
  async function exportar() {
    const tabelas = ['profiles', 'pedidos', 'passes_ledger', 'arrependimentos', 'solicitacoes_titular'];
    const resultados = await Promise.all(tabelas.map((t) => sb.from(t).select('*')));
    const { data: produtos } = await sb.from('produtos_comunidade').select('*').eq('membro_id', sessao.user.id);
    const pacote = {
      geradoEm: new Date().toISOString(),
      conta: { id: sessao.user.id, email: sessao.user.email, criadaEm: sessao.user.created_at },
      ...Object.fromEntries(tabelas.map((t, i) => [t, resultados[i].data || []])),
      produtos_comunidade: produtos || [],
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(pacote, null, 2)], { type: 'application/json' }));
    const a = el('a', { href: url, download: 'meus-dados-sancocore.json' });
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    await sb.rpc('registrar_exportacao');
    mostrarAviso('Pronto: o arquivo com os seus dados foi baixado.', 'ok');
  }

  async function excluir() {
    const resposta = window.prompt('Excluir a conta apaga seus dados pessoais e encerra o acesso. Pedidos e extrato ficam guardados sem identificação pelo prazo da lei fiscal.\n\nDigite EXCLUIR para confirmar.');
    if (resposta !== 'EXCLUIR') return;
    const { status, dados } = await chamarFuncao('sancocore-conta/excluir', { confirmacao: 'EXCLUIR' });
    if (status === 200) {
      await sb.auth.signOut();
      mostrarAviso(dados.mensagem, 'ok');
    } else {
      mostrarAviso(dados.erro || 'Não foi possível excluir agora.', 'erro');
    }
  }

  // ---- eventos ---------------------------------------------------------------
  $('cm-form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = $('cm-email').value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { mostrarAviso('Digite um e-mail válido.', 'erro'); return; }
    const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: `${window.location.origin}/community` } });
    mostrarAviso(error ? 'Não foi possível enviar o link agora. Tente de novo em alguns minutos.'
                       : `Enviamos um link de acesso para ${email}. Abra o e-mail neste aparelho.`, error ? 'erro' : 'ok');
  });
  $('cm-form-compra').addEventListener('submit', comprar);
  $('cm-qtd').addEventListener('input', atualizarTotal);
  document.addEventListener('click', (e) => {
    const alvo = e.target.closest('button');
    if (!alvo) return;
    if (alvo.dataset.abrir) abrirConteudo(alvo.dataset.abrir, alvo.dataset.fechado);
    else if (alvo.dataset.desistir) desistir(alvo.dataset.desistir, alvo);
    else if ('fecharLeitura' in alvo.dataset) { $('cm-leitura').hidden = true; $('cm-acervo').hidden = false; }
    else if ('baixar' in alvo.dataset) baixarArquivo();
    else if ('exportar' in alvo.dataset) exportar();
    else if ('excluir' in alvo.dataset) excluir();
    else if ('sair' in alvo.dataset) sb.auth.signOut();
  });

  // A sessão inicial é aplicada uma vez, logo abaixo; aqui só entram mudanças
  // depois disso (login pelo link, saída, renovação do token).
  sb.auth.onAuthStateChange((evento, s) => {
    if (evento === 'INITIAL_SESSION') return;
    if ((s?.access_token || null) !== (sessao?.access_token || null)) aplicarSessao(s);
  });

  (async () => {
    await carregarConfig();
    const { data: { session } } = await sb.auth.getSession();
    await aplicarSessao(session);
    await acompanharRetorno();
  })();
})();
