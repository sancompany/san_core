// Página /conta: perfil (nome de exibição), nível e saldo, extrato imutável,
// pedidos com desistência em 7 dias e os direitos do titular (exportar, excluir).
// Quem decide o que cada um vê e altera é o banco (RLS); aqui só se mostra.
(() => {
  const S = window.SC;
  if (!S) {
    const a = document.getElementById('aviso');
    if (a) { a.hidden = false; a.textContent = 'Não foi possível carregar a sua conta. Recarregue a página.'; }
    return;
  }
  const { sb, $, el, brl, data, titulos, aviso } = S;

  let sessao = null;
  let pedidos = [];
  let extrato = [];

  async function aplicarSessao(s) {
    sessao = s;
    $('bloco-login').hidden = !!s;
    $('bloco-conta').hidden = !s;
    if (s) await carregar();
  }

  async function carregar() {
    const conta = await S.minhaConta();
    if (!conta) { aviso('Não foi possível carregar a sua conta agora.', 'erro'); return; }
    $('conta-email').textContent = sessao.user.email;
    $('perfil-nome').value = conta.nome || '';
    $('conta-nivel').textContent = conta.nivelNome;
    $('conta-saldo').textContent = conta.total_passes ?? 0;
    $('conta-explica').textContent = conta.membro
      ? 'Como Membro, você lê o acervo inteiro e pode anunciar na vitrine.'
      : 'Com 1 Título de Membro ou mais, sua conta vira Membro e o acervo inteiro se abre.';
    $('conta-comprar').textContent = conta.membro ? 'Comprar mais Títulos de Membro' : 'Comprar Títulos de Membro';
    $('conta-loja').hidden = !conta.membro;
    await Promise.all([carregarPedidos(), carregarExtrato()]);
  }

  async function carregarPedidos() {
    const [{ data: p }, { data: arr }] = await Promise.all([
      sb.from('pedidos').select('id, passes, valor, status, created_at, pago_em').eq('user_id', sessao.user.id)
        .order('created_at', { ascending: false }).limit(100),
      sb.from('arrependimentos').select('pedido_id, status'),
    ]);
    pedidos = p || [];
    const corpo = $('conta-pedidos');
    corpo.replaceChildren();
    if (!pedidos.length) { corpo.append(el('tr', {}, el('td', { colSpan: 5, className: 'cm-vazio' }, 'Nenhum pedido ainda.'))); return; }
    const arrPorPedido = Object.fromEntries((arr || []).map((a) => [a.pedido_id, a.status]));
    pedidos.forEach((x) => {
      let acao = '';
      if (arrPorPedido[x.id]) {
        acao = el('span', { className: 'cm-legenda' }, arrPorPedido[x.id] === 'concluido' ? 'Desistência concluída' : 'Desistência em andamento');
      } else if (x.status === 'pago' && x.pago_em && Date.now() - new Date(x.pago_em).getTime() < S.SETE_DIAS_MS) {
        acao = el('button', { type: 'button', className: 'btn btn-ghost cm-perigo', dataset: { desistir: x.id } }, 'Desistir da compra');
      }
      corpo.append(el('tr', {},
        el('td', {}, data(x.created_at)), el('td', {}, titulos(x.passes)), el('td', {}, brl(x.valor)),
        el('td', {}, S.SITUACAO[x.status] || x.status), el('td', {}, acao)));
    });
  }

  async function carregarExtrato() {
    const { data: l } = await sb.from('passes_ledger').select('quantidade, tipo, created_at').eq('user_id', sessao.user.id)
      .order('created_at', { ascending: false }).limit(200);
    extrato = l || [];
    const corpo = $('conta-extrato');
    corpo.replaceChildren();
    if (!extrato.length) { corpo.append(el('tr', {}, el('td', { colSpan: 3, className: 'cm-vazio' }, 'Sem movimentos.'))); return; }
    extrato.forEach((x) => corpo.append(el('tr', {},
      el('td', {}, data(x.created_at)), el('td', {}, S.MOVIMENTO[x.tipo] || x.tipo),
      el('td', { className: x.quantidade < 0 ? 'cm-neg' : 'cm-pos' }, `${x.quantidade > 0 ? '+' : ''}${x.quantidade}`))));
  }

  async function salvarNome(e) {
    e.preventDefault();
    const nome = $('perfil-nome').value.trim().slice(0, 80);
    const { error } = await sb.from('profiles').update({ nome: nome || null }).eq('id', sessao.user.id);
    aviso(error ? 'Não foi possível salvar agora.' : 'Nome salvo.', error ? 'erro' : 'ok');
  }

  async function desistir(pedidoId, botao) {
    if (!window.confirm('Desistir desta compra? O valor é devolvido integralmente e os Títulos de Membro dela saem da sua conta.')) return;
    botao.disabled = true;
    const { status, dados } = await S.funcao('sancocore-checkout/arrependimento', { pedidoId });
    aviso(dados.mensagem || dados.erro || 'Não foi possível registrar agora.', status < 300 ? 'ok' : 'erro');
    await carregar();
  }

  // ---- direitos do titular ---------------------------------------------------
  function baixar(nome, conteudo, tipo) {
    const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
    const a = el('a', { href: url, download: nome });
    document.body.append(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  const csvCampo = (v) => {
    const s = v == null ? '' : String(v);
    return /[";\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  async function exportar(formato) {
    if (formato === 'csv') {
      const linhas = [['registro', 'data', 'tipo_ou_situacao', 'titulos_de_membro', 'valor_brl', 'pedido']];
      pedidos.forEach((p) => linhas.push(['pedido', p.created_at, p.status, p.passes, p.valor, p.id]));
      extrato.forEach((x) => linhas.push(['extrato', x.created_at, x.tipo, x.quantidade, '', '']));
      baixar('extrato-e-pedidos-sancocore.csv', `﻿${linhas.map((l) => l.map(csvCampo).join(';')).join('\r\n')}\r\n`, 'text/csv;charset=utf-8');
    } else {
      const tabelas = ['profiles', 'pedidos', 'passes_ledger', 'arrependimentos', 'solicitacoes_titular', 'mensagens_contato'];
      const r = await Promise.all(tabelas.map((t) => sb.from(t).select('*').eq(t === 'profiles' ? 'id' : 'user_id', sessao.user.id)));
      const { data: produtos } = await sb.from('produtos_comunidade').select('*').eq('membro_id', sessao.user.id);
      const pacote = {
        geradoEm: new Date().toISOString(),
        conta: { id: sessao.user.id, email: sessao.user.email, criadaEm: sessao.user.created_at },
        ...Object.fromEntries(tabelas.map((t, i) => [t, r[i].data || []])),
        produtos_comunidade: produtos || [],
      };
      baixar('meus-dados-sancocore.json', JSON.stringify(pacote, null, 2), 'application/json');
    }
    await sb.rpc('registrar_exportacao');
    aviso('Pronto: o arquivo com os seus dados foi baixado.', 'ok');
  }

  async function excluir(e) {
    e.preventDefault();
    if ($('excluir-confirma').value.trim() !== 'EXCLUIR') {
      aviso('Para excluir a conta, digite EXCLUIR no campo de confirmação.', 'erro');
      $('excluir-confirma').focus();
      return;
    }
    if (!window.confirm('Última confirmação: excluir a sua conta agora? Isso não pode ser desfeito.')) return;
    const { status, dados } = await S.funcao('sancocore-conta/excluir', { confirmacao: 'EXCLUIR' });
    if (status === 200) {
      await S.sair();
      aviso(dados.mensagem, 'ok');
    } else {
      aviso(dados.erro || 'Não foi possível excluir agora.', 'erro');
    }
  }

  S.ligarLogin('form-login', 'login-email', '/conta');
  $('form-perfil').addEventListener('submit', salvarNome);
  $('form-excluir').addEventListener('submit', excluir);
  document.addEventListener('click', (e) => {
    const alvo = e.target.closest('button');
    if (!alvo) return;
    if (alvo.dataset.desistir) desistir(alvo.dataset.desistir, alvo);
    else if (alvo.dataset.exportar) exportar(alvo.dataset.exportar);
    else if ('sair' in alvo.dataset) S.sair();
  });

  S.sessao(aplicarSessao);
})();
