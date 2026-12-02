// Página /minha-loja: o Membro cadastra, edita e remove os próprios anúncios.
// Todo anúncio novo ou editado entra "em revisão" (o banco garante, não esta
// página); só a moderação publica ou reprova, com motivo.
(() => {
  const S = window.SC;
  if (!S) {
    const a = document.getElementById('aviso');
    if (a) { a.hidden = false; a.textContent = 'Não foi possível carregar a sua loja. Recarregue a página.'; }
    return;
  }
  const { sb, $, el, brl, dataHora, aviso } = S;
  const STATUS = { em_revisao: 'Em revisão', publicado: 'Publicado', reprovado: 'Reprovado', removido: 'Removido pela moderação' };

  let sessao = null;
  let produtos = [];

  async function aplicarSessao(s) {
    sessao = s;
    const conta = s ? await S.minhaConta() : null;
    $('bloco-login').hidden = !!s;
    $('bloco-gratuito').hidden = !s || !!conta?.membro;
    $('bloco-loja').hidden = !s;
    $('form-produto').closest('section').hidden = !conta?.membro;
    if (s) await carregar();
  }

  async function carregar() {
    const { data, error } = await sb.from('produtos_comunidade')
      .select('id, titulo, descricao, preco_exibido, link_externo, status, motivo_reprovacao, revisado_em, updated_at')
      .eq('membro_id', sessao.user.id).order('updated_at', { ascending: false });
    const lista = $('ml-lista');
    lista.replaceChildren();
    produtos = data || [];
    if (error) { lista.append(el('li', { className: 'cm-vazio' }, 'Não foi possível carregar os seus anúncios.')); return; }
    if (!produtos.length) { lista.append(el('li', { className: 'cm-vazio' }, 'Você ainda não tem anúncios.')); return; }
    produtos.forEach((p) => lista.append(el('li', { className: 'cm-produto' },
      el('span', { className: 'cm-selo', dataset: { status: p.status } }, STATUS[p.status] || p.status),
      el('h3', { className: 'cm-item__titulo' }, p.titulo),
      p.preco_exibido != null ? el('p', { className: 'cm-produto__preco' }, brl(p.preco_exibido)) : '',
      p.descricao ? el('p', { className: 'cm-produto__desc' }, p.descricao) : '',
      p.motivo_reprovacao ? el('p', { className: 'cm-motivo' }, `Motivo da moderação: ${p.motivo_reprovacao}`) : '',
      el('p', { className: 'cm-legenda' }, `Atualizado em ${dataHora(p.updated_at)}`),
      el('div', { className: 'cm-acoes' },
        p.status !== 'removido' ? el('button', { type: 'button', className: 'btn btn-ghost', dataset: { editar: p.id } }, 'Editar') : '',
        el('button', { type: 'button', className: 'btn btn-ghost cm-perigo', dataset: { apagar: p.id } }, 'Apagar')))));
  }

  function limparForm() {
    $('form-produto').reset();
    $('pr-id').value = '';
    $('form-titulo').textContent = 'Novo anúncio';
    $('pr-cancelar').hidden = true;
  }

  function editar(id) {
    const p = produtos.find((x) => x.id === id);
    if (!p) return;
    $('pr-id').value = p.id;
    $('pr-titulo').value = p.titulo;
    $('pr-descricao').value = p.descricao || '';
    $('pr-preco').value = p.preco_exibido ?? '';
    $('pr-link').value = p.link_externo;
    $('form-titulo').textContent = 'Editar anúncio';
    $('pr-cancelar').hidden = false;
    $('form-produto').scrollIntoView({ behavior: 'smooth' });
  }

  async function salvar(e) {
    e.preventDefault();
    const titulo = $('pr-titulo').value.trim();
    const descricao = $('pr-descricao').value.trim();
    const precoTxt = $('pr-preco').value.trim();
    const link = $('pr-link').value.trim();
    if (titulo.length < 3) { aviso('O título precisa de pelo menos 3 caracteres.', 'erro'); return; }
    if (!/^https:\/\/[^\s]+\.[^\s]+/i.test(link)) { aviso('O link precisa começar com https:// (site ou WhatsApp).', 'erro'); return; }
    const preco = precoTxt === '' ? null : Number(precoTxt);
    if (preco !== null && !(preco >= 0)) { aviso('Preço inválido.', 'erro'); return; }
    const dados = { titulo, descricao: descricao || null, preco_exibido: preco, link_externo: link };
    const id = $('pr-id').value;
    const { error } = id
      ? await sb.from('produtos_comunidade').update(dados).eq('id', id)
      : await sb.from('produtos_comunidade').insert({ ...dados, membro_id: sessao.user.id });
    if (error) { aviso('Não foi possível salvar. Confira os campos e se a sua conta ainda é Membro.', 'erro'); return; }
    aviso('Anúncio enviado para revisão. Ele aparece na vitrine depois que a moderação aprovar.', 'ok');
    limparForm();
    await carregar();
  }

  async function apagar(id) {
    if (!window.confirm('Apagar este anúncio? Isso não pode ser desfeito.')) return;
    const { error } = await sb.from('produtos_comunidade').delete().eq('id', id);
    aviso(error ? 'Não foi possível apagar agora.' : 'Anúncio apagado.', error ? 'erro' : 'ok');
    await carregar();
  }

  S.ligarLogin('form-login', 'login-email', '/minha-loja');
  $('form-produto').addEventListener('submit', salvar);
  $('pr-cancelar').addEventListener('click', limparForm);
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.editar) editar(b.dataset.editar);
    else if (b.dataset.apagar) apagar(b.dataset.apagar);
  });

  S.sessao(aplicarSessao);
})();
