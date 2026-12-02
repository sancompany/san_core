// Página /community: acesso por link mágico, nível Gratuito/Membro, compra de
// Títulos de Membro pelo San Checkout (com aceite dos Termos) e acervo com
// cadeado. A gestão da conta (pedidos, extrato, desistência, LGPD) mora em /conta.
//
// Quem decide o que cada um vê é o banco (RLS no schema `sancocore`). Este
// arquivo só mostra. Texto vindo do banco entra sempre por textContent.
(() => {
  const S = window.SC;
  if (!S) {
    const a = document.getElementById('aviso');
    if (a) { a.hidden = false; a.textContent = 'Não foi possível carregar a comunidade. Recarregue a página.'; }
    return;
  }
  const { C, sb, $, el, brl, aviso } = S;

  let sessao = null;
  let conta = null;
  let preco = { preco_unitario: 2.9, minimo_por_pedido: 2, maximo_por_pedido: 500 };
  let leituraAtual = null;

  // ---- preço (público) -------------------------------------------------------
  async function carregarPreco() {
    const { data: p } = await sb.from('precos_passe')
      .select('preco_unitario, minimo_por_pedido, maximo_por_pedido').eq('ativo', true).maybeSingle();
    if (p) preco = p;
    $('cm-preco-unit').textContent = brl(preco.preco_unitario);
    const qtd = $('cm-qtd');
    qtd.min = preco.minimo_por_pedido;
    qtd.max = preco.maximo_por_pedido;
    if (Number(qtd.value) < preco.minimo_por_pedido) qtd.value = preco.minimo_por_pedido;
    document.querySelectorAll('[data-minimo]').forEach((s) => { s.textContent = preco.minimo_por_pedido; });
    document.querySelectorAll('[data-maximo]').forEach((s) => { s.textContent = preco.maximo_por_pedido; });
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
    $('cm-compra-login').hidden = !!s;
    $('cm-comprar').disabled = !s;
    conta = s ? await S.minhaConta() : null;
    if (s) {
      $('cm-email-logado').textContent = s.user.email;
      $('cm-nivel').textContent = conta?.nivelNome || 'Gratuito';
      $('cm-saldo').textContent = conta?.total_passes ?? 0;
      $('cm-link-loja').hidden = !conta?.membro;
    }
    await carregarAcervo();
  }

  // ---- acervo ----------------------------------------------------------------
  async function carregarAcervo() {
    const lista = $('cm-acervo');
    const { data: itens, error } = await sb.from('conteudos')
      .select('id, tipo, titulo, resumo, nivel_minimo_exigido, publicado_em')
      .eq('status', 'publicado').order('publicado_em', { ascending: false }).limit(100);
    lista.replaceChildren();
    lista.hidden = false;
    $('cm-leitura').hidden = true;
    if (error) { lista.append(el('li', { className: 'cm-vazio' }, 'Não foi possível carregar o acervo agora.')); return; }
    if (!itens?.length) { lista.append(el('li', { className: 'cm-vazio' }, 'O acervo está sendo preparado. Volte em breve.')); return; }
    const meuNivel = sessao ? (conta?.nivel_atual ?? 0) : -1;
    const TIPO = { ebook: 'E-book', post: 'Ensinamento', guia: 'Guia', video: 'Vídeo' };
    itens.forEach((c) => {
      const fechado = c.nivel_minimo_exigido > meuNivel;
      const botao = el('button', { type: 'button', className: 'btn btn-ghost', dataset: { abrir: c.id } },
        fechado ? (!sessao && c.nivel_minimo_exigido === 0 ? 'Entrar para ler' : 'Exclusivo para Membros') : 'Ler');
      if (fechado) botao.dataset.fechado = c.nivel_minimo_exigido > 0 ? 'membro' : 'login';
      lista.append(el('li', { className: `cm-item${fechado ? ' is-fechado' : ''}` },
        el('span', { className: 'cm-item__tipo' }, TIPO[c.tipo] || c.tipo, fechado ? ' · 🔒' : ''),
        el('h3', { className: 'cm-item__titulo' }, c.titulo),
        c.resumo ? el('p', { className: 'cm-item__resumo' }, c.resumo) : '',
        botao));
    });
  }

  async function abrirConteudo(id, fechado) {
    if (fechado === 'login') { aviso('Entre com o seu e-mail para ler os conteúdos abertos.'); $('cm-email').focus(); return; }
    if (fechado === 'membro') {
      aviso('Este conteúdo é exclusivo para Membros. Com 1 Título de Membro ou mais, o acervo inteiro se abre.');
      $('titulos').scrollIntoView({ behavior: 'smooth' });
      return;
    }
    const [{ data: c }, { data: corpo }] = await Promise.all([
      sb.from('conteudos').select('id, titulo').eq('id', id).maybeSingle(),
      sb.from('conteudos_corpo').select('corpo, arquivo_path').eq('conteudo_id', id).maybeSingle(),
    ]);
    if (!corpo) { aviso('Não foi possível abrir este conteúdo.', 'erro'); return; }
    leituraAtual = id;
    $('cm-leitura-titulo').textContent = c?.titulo || '';
    $('cm-leitura-corpo').replaceChildren(...String(corpo.corpo || '').split(/\n{2,}/).filter(Boolean).map((p) => el('p', {}, p)));
    $('cm-leitura-arquivo').hidden = !corpo.arquivo_path;
    $('cm-acervo').hidden = true;
    const art = $('cm-leitura');
    art.hidden = false;
    art.focus();
  }

  async function baixarArquivo() {
    const { status, dados } = await S.funcao(`sancocore-conta/acervo/${leituraAtual}`, null, 'GET');
    if (status === 200 && dados.url) window.location.assign(dados.url);
    else aviso(dados.erro || 'Arquivo indisponível no momento.', 'erro');
  }

  // ---- compra ----------------------------------------------------------------
  async function comprar(e) {
    e.preventDefault();
    if (!sessao) { $('cm-email').focus(); return; }
    const q = Math.floor(Number($('cm-qtd').value));
    if (!(q >= preco.minimo_por_pedido && q <= preco.maximo_por_pedido)) {
      aviso(`Escolha entre ${preco.minimo_por_pedido} e ${preco.maximo_por_pedido} Títulos de Membro.`, 'erro');
      return;
    }
    if (!$('cm-aceite').checked) {
      aviso('Para comprar, leia e aceite os Termos de Uso e a Política de Privacidade.', 'erro');
      $('cm-aceite').focus();
      return;
    }
    const botao = $('cm-comprar');
    botao.disabled = true;
    const { data: r, error } = await sb.rpc('criar_pedido', { p_passes: q, p_termos_versao: C.termosVersao });
    if (error) { botao.disabled = false; aviso(error.message || 'Não foi possível criar o pedido.', 'erro'); return; }
    const volta = `${window.location.origin}/community?pedido=${r.pedidoId}`;
    const destino = `${C.checkout}?c=${encodeURIComponent(C.contratante)}&pedido=${encodeURIComponent(r.pedidoId)}&returnUrl=${encodeURIComponent(volta)}`;
    window.location.assign(destino);
  }

  // A volta do Checkout NÃO prova pagamento (API.md §3.1): quem diz é o banco.
  async function acompanharRetorno() {
    const id = new URLSearchParams(window.location.search).get('pedido');
    if (!id || !sessao) return;
    history.replaceState(null, '', window.location.pathname);
    aviso('Conferindo o pagamento… Isso leva alguns segundos.');
    for (let i = 0; i < 20; i++) {
      const { data: p } = await sb.from('pedidos').select('status').eq('id', id).maybeSingle();
      if (p?.status === 'pago') {
        aviso('Pagamento confirmado. Bem-vindo, Membro: o acervo inteiro está aberto.', 'ok');
        await aplicarSessao(sessao);
        return;
      }
      if (p && p.status !== 'pendente') { aviso(`Este pedido está ${S.SITUACAO[p.status]?.toLowerCase() || p.status}.`); return; }
      await new Promise((ok) => setTimeout(ok, 3000));
    }
    aviso('Ainda não recebemos a confirmação. No Pix ela costuma ser imediata; se você já pagou, ela aparece aqui em instantes e você recebe um e-mail.');
  }

  // ---- eventos ---------------------------------------------------------------
  S.ligarLogin('cm-form-login', 'cm-email', '/community');
  $('cm-form-compra').addEventListener('submit', comprar);
  $('cm-qtd').addEventListener('input', atualizarTotal);
  document.addEventListener('click', (e) => {
    const alvo = e.target.closest('button');
    if (!alvo) return;
    if (alvo.dataset.abrir) abrirConteudo(alvo.dataset.abrir, alvo.dataset.fechado);
    else if ('fecharLeitura' in alvo.dataset) { $('cm-leitura').hidden = true; $('cm-acervo').hidden = false; }
    else if ('baixar' in alvo.dataset) baixarArquivo();
    else if ('sair' in alvo.dataset) S.sair();
  });

  (async () => {
    await carregarPreco();
    await S.sessao(aplicarSessao);
    await acompanharRetorno();
  })();
})();
