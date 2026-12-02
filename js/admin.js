// Painel da equipe (/admin). Duas camadas: o Cloudflare Access na frente da rota e,
// aqui, a sessão do Supabase com os papéis de `sancocore.user_roles`. As abas só
// aparecem para o papel certo, mas quem barra de verdade é o RLS do banco: uma
// conta sem papel que abrir esta página não lê nem altera nada.
(() => {
  const S = window.SC;
  if (!S) {
    const a = document.getElementById('aviso');
    if (a) { a.hidden = false; a.textContent = 'Não foi possível carregar o painel. Recarregue a página.'; }
    return;
  }
  const { sb, $, el, brl, dataHora, aviso } = S;
  const ABAS = {
    vitrine: ['moderator', 'admin'],
    acervo: ['editor', 'admin'],
    fila: ['support', 'moderator', 'editor', 'admin'],
    logs: ['admin'],
  };
  const STATUS_PRODUTO = { em_revisao: 'Em revisão', publicado: 'Publicado', reprovado: 'Reprovado', removido: 'Removido' };
  const STATUS_CONTEUDO = { rascunho: 'Rascunho', publicado: 'Publicado', arquivado: 'Arquivado' };
  const TIPO = { ebook: 'E-book', post: 'Ensinamento', guia: 'Guia', video: 'Vídeo' };
  const BUCKET = 'sancocore-acervo';

  let sessao = null;
  let papeis = [];
  let conteudos = [];
  let corpos = {};

  async function aplicarSessao(s) {
    sessao = s;
    papeis = [];
    if (s) {
      const { data } = await sb.from('user_roles').select('role').eq('user_id', s.user.id);
      papeis = (data || []).map((r) => r.role).filter((r) => r !== 'ai_agent');
    }
    $('bloco-login').hidden = !!s;
    $('bloco-sem-acesso').hidden = !s || papeis.length > 0;
    $('bloco-painel').hidden = !s || papeis.length === 0;
    if (!s || !papeis.length) { if (s) $('sem-acesso-email').textContent = s.user.email; return; }
    $('adm-email').textContent = s.user.email;
    $('adm-papeis').textContent = papeis.join(', ');
    const visiveis = Object.keys(ABAS).filter((a) => ABAS[a].some((p) => papeis.includes(p)));
    document.querySelectorAll('[data-aba]').forEach((b) => { b.hidden = !visiveis.includes(b.dataset.aba); });
    abrirAba(visiveis[0]);
  }

  function abrirAba(nome) {
    document.querySelectorAll('[data-aba]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.aba === nome)));
    Object.keys(ABAS).forEach((a) => { $(`aba-${a}`).hidden = a !== nome; });
    ({ vitrine: carregarVitrine, acervo: carregarAcervo, fila: carregarFila, logs: carregarLogs })[nome]?.();
  }

  // ---- Vitrine ---------------------------------------------------------------
  async function carregarVitrine() {
    const filtro = $('vt-filtro').value;
    const { data, error } = await sb.from('produtos_comunidade')
      .select('id, membro_id, titulo, descricao, preco_exibido, link_externo, status, motivo_reprovacao, revisado_em, updated_at')
      .eq('status', filtro).order('updated_at', { ascending: true }).limit(200);
    const lista = $('vt-fila');
    lista.replaceChildren();
    if (error) { lista.append(el('li', { className: 'cm-vazio' }, 'Sem permissão ou erro ao carregar.')); return; }
    if (!data.length) { lista.append(el('li', { className: 'cm-vazio' }, 'Nada aqui.')); return; }
    data.forEach((p) => {
      const motivo = el('textarea', { className: 'adm-motivo', maxLength: 500, placeholder: 'Motivo (obrigatório para reprovar ou remover; o Membro vê)' });
      const acoes = el('div', { className: 'cm-acoes' },
        p.status !== 'publicado' ? el('button', { type: 'button', className: 'btn btn-primary', onclick: () => moderar(p.id, 'publicado') }, 'Aprovar') : '',
        p.status === 'em_revisao' ? el('button', { type: 'button', className: 'btn btn-ghost cm-perigo', onclick: () => moderar(p.id, 'reprovado', motivo.value) }, 'Reprovar') : '',
        p.status === 'publicado' ? el('button', { type: 'button', className: 'btn btn-ghost cm-perigo', onclick: () => moderar(p.id, 'removido', motivo.value) }, 'Remover da vitrine') : '');
      lista.append(el('li', { className: 'cm-produto' },
        el('span', { className: 'cm-selo', dataset: { status: p.status } }, STATUS_PRODUTO[p.status]),
        el('h3', { className: 'cm-item__titulo' }, p.titulo),
        p.preco_exibido != null ? el('p', { className: 'cm-produto__preco' }, brl(p.preco_exibido)) : '',
        p.descricao ? el('p', { className: 'cm-produto__desc' }, p.descricao) : '',
        el('p', { className: 'cm-legenda' }, 'Link: ', el('span', { className: 'cm-email' }, p.link_externo)),
        el('p', { className: 'cm-legenda' }, `Membro ${p.membro_id.slice(0, 8)} · atualizado ${dataHora(p.updated_at)}`),
        p.motivo_reprovacao ? el('p', { className: 'cm-motivo' }, `Motivo: ${p.motivo_reprovacao}`) : '',
        p.status === 'publicado' || p.status === 'em_revisao' ? motivo : '',
        acoes));
    });
  }

  async function moderar(id, status, motivo) {
    const m = (motivo || '').trim();
    if ((status === 'reprovado' || status === 'removido') && m.length < 5) {
      aviso('Escreva o motivo (pelo menos 5 caracteres). O Membro vai ler.', 'erro');
      return;
    }
    const { error } = await sb.from('produtos_comunidade')
      .update({ status, motivo_reprovacao: status === 'publicado' ? null : m }).eq('id', id);
    aviso(error ? `Não foi possível salvar: ${error.message}` : `Anúncio ${STATUS_PRODUTO[status].toLowerCase()}.`, error ? 'erro' : 'ok');
    carregarVitrine();
  }

  // ---- Acervo ----------------------------------------------------------------
  async function carregarAcervo() {
    const [{ data: c, error }, { data: k }] = await Promise.all([
      sb.from('conteudos').select('id, tipo, titulo, resumo, nivel_minimo_exigido, status, publicado_em, author_type, created_at')
        .order('created_at', { ascending: false }).limit(300),
      sb.from('conteudos_corpo').select('conteudo_id, corpo, arquivo_path'),
    ]);
    conteudos = c || [];
    corpos = Object.fromEntries((k || []).map((x) => [x.conteudo_id, x]));
    const corpo = $('ac-lista');
    corpo.replaceChildren();
    if (error) { corpo.append(el('tr', {}, el('td', { colSpan: 6, className: 'cm-vazio' }, 'Sem permissão ou erro ao carregar.'))); return; }
    if (!conteudos.length) { corpo.append(el('tr', {}, el('td', { colSpan: 6, className: 'cm-vazio' }, 'Nenhum conteúdo ainda.'))); return; }
    conteudos.forEach((x) => corpo.append(el('tr', {},
      el('td', {}, x.titulo, x.author_type === 'ai_agent' ? ' (agente)' : ''),
      el('td', {}, TIPO[x.tipo] || x.tipo),
      el('td', {}, x.nivel_minimo_exigido >= 1 ? 'Membro' : 'Gratuito'),
      el('td', {}, STATUS_CONTEUDO[x.status] || x.status),
      el('td', {}, corpos[x.id]?.arquivo_path ? el('button', { type: 'button', className: 'btn btn-ghost', onclick: () => conferirArquivo(corpos[x.id].arquivo_path) }, 'Conferir') : '—'),
      el('td', {}, el('button', { type: 'button', className: 'btn btn-ghost', onclick: () => editarConteudo(x.id) }, 'Editar')))));
  }

  function limparConteudo() {
    $('form-conteudo').reset();
    $('ac-id').value = '';
    $('ac-arquivo-atual').textContent = '';
    $('ac-form-titulo').textContent = 'Novo conteúdo';
    $('ac-cancelar').hidden = true;
  }

  function editarConteudo(id) {
    const x = conteudos.find((c) => c.id === id);
    if (!x) return;
    $('ac-id').value = x.id;
    $('ac-tipo').value = x.tipo;
    $('ac-titulo').value = x.titulo;
    $('ac-resumo').value = x.resumo || '';
    $('ac-corpo').value = corpos[id]?.corpo || '';
    $('ac-nivel').value = String(x.nivel_minimo_exigido);
    $('ac-status').value = x.status;
    $('ac-arquivo-atual').textContent = corpos[id]?.arquivo_path ? `Arquivo atual: ${corpos[id].arquivo_path} (envie outro para trocar)` : '';
    $('ac-form-titulo').textContent = 'Editar conteúdo';
    $('ac-cancelar').hidden = false;
    $('form-conteudo').scrollIntoView({ behavior: 'smooth' });
  }

  const nomeSeguro = (n) => n.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(-80);

  async function salvarConteudo(e) {
    e.preventDefault();
    const titulo = $('ac-titulo').value.trim();
    if (!titulo) { aviso('O conteúdo precisa de um título.', 'erro'); return; }
    const arquivo = $('ac-arquivo').files[0];
    if (arquivo && !/\.(pdf|epub)$/i.test(arquivo.name)) { aviso('Envie um PDF ou EPUB.', 'erro'); return; }
    if (arquivo && arquivo.size > 50 * 1024 * 1024) { aviso('O arquivo passa de 50 MB.', 'erro'); return; }
    const id = $('ac-id').value;
    const atual = conteudos.find((c) => c.id === id);
    const status = $('ac-status').value;
    const dados = {
      tipo: $('ac-tipo').value, titulo, resumo: $('ac-resumo').value.trim() || null,
      nivel_minimo_exigido: Number($('ac-nivel').value), status,
      publicado_em: status === 'publicado' ? (atual?.publicado_em || new Date().toISOString()) : (atual?.publicado_em || null),
    };
    let conteudoId = id;
    if (id) {
      const { error } = await sb.from('conteudos').update(dados).eq('id', id);
      if (error) { aviso(`Não foi possível salvar: ${error.message}`, 'erro'); return; }
    } else {
      const { data, error } = await sb.from('conteudos')
        .insert({ ...dados, author_type: 'human', author_id: sessao.user.id }).select('id').single();
      if (error) { aviso(`Não foi possível criar: ${error.message}`, 'erro'); return; }
      conteudoId = data.id;
    }
    let arquivoPath = corpos[conteudoId]?.arquivo_path || null;
    if (arquivo) {
      const caminho = `${conteudoId}/${Date.now()}-${nomeSeguro(arquivo.name)}`;
      const tipo = /\.epub$/i.test(arquivo.name) ? 'application/epub+zip' : 'application/pdf';
      const { error } = await sb.storage.from(BUCKET).upload(caminho, arquivo, { contentType: tipo, upsert: false });
      if (error) { aviso(`Conteúdo salvo, mas o arquivo não subiu: ${error.message}`, 'erro'); await carregarAcervo(); return; }
      arquivoPath = caminho;
    }
    const { error: e2 } = await sb.from('conteudos_corpo')
      .upsert({ conteudo_id: conteudoId, corpo: $('ac-corpo').value || null, arquivo_path: arquivoPath });
    aviso(e2 ? `Conteúdo salvo, mas o texto não: ${e2.message}` : 'Conteúdo salvo.', e2 ? 'erro' : 'ok');
    limparConteudo();
    await carregarAcervo();
  }

  async function conferirArquivo(caminho) {
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(caminho, 120);
    if (error || !data?.signedUrl) { aviso('Não foi possível abrir o arquivo.', 'erro'); return; }
    window.open(data.signedUrl, '_blank', 'noopener');
  }

  // ---- Fila humana -----------------------------------------------------------
  async function carregarFila() {
    const filtro = $('fl-filtro').value;
    let q = sb.from('escalonamentos').select('id, motivo, origem_tabela, origem_id, user_id, fila, status, resumo, created_at');
    q = filtro === 'resolvido' ? q.eq('status', 'resolvido') : q.in('status', ['aberto', 'em_atendimento']);
    const { data, error } = await q.order('created_at', { ascending: true }).limit(200);
    const lista = $('fl-lista');
    lista.replaceChildren();
    if (error) { lista.append(el('li', { className: 'cm-vazio' }, 'Sem permissão ou erro ao carregar.')); return; }
    if (!data.length) { lista.append(el('li', { className: 'cm-vazio' }, 'Fila vazia.')); return; }
    const idsMsg = data.filter((x) => x.origem_tabela === 'mensagens_contato').map((x) => x.origem_id);
    let msgs = {};
    if (idsMsg.length) {
      const { data: m } = await sb.from('mensagens_contato').select('id, nome, email, assunto, mensagem, status').in('id', idsMsg);
      msgs = Object.fromEntries((m || []).map((x) => [x.id, x]));
    }
    data.forEach((x) => {
      const m = msgs[x.origem_id];
      lista.append(el('li', {},
        el('span', { className: 'cm-selo' }, `${x.motivo} · fila ${x.fila} · ${x.status.replace('_', ' ')}`),
        el('strong', {}, x.resumo),
        m ? el('p', { className: 'cm-legenda' }, `${m.nome} · `, el('a', { href: `mailto:${m.email}` }, m.email)) : '',
        m ? el('p', { className: 'adm-msg' }, m.mensagem) : '',
        x.origem_tabela && !m ? el('p', { className: 'cm-legenda' }, `Origem: ${x.origem_tabela} ${x.origem_id || ''}`) : '',
        el('p', { className: 'cm-legenda' }, dataHora(x.created_at)),
        el('div', { className: 'cm-acoes' },
          x.status === 'aberto' ? el('button', { type: 'button', className: 'btn btn-ghost', onclick: () => atender(x, 'em_atendimento') }, 'Assumir') : '',
          x.status !== 'resolvido' ? el('button', { type: 'button', className: 'btn btn-secondary', onclick: () => atender(x, 'resolvido') }, 'Marcar resolvido') : '',
          x.status === 'resolvido' ? el('button', { type: 'button', className: 'btn btn-ghost', onclick: () => atender(x, 'aberto') }, 'Reabrir') : '')));
    });
  }

  async function atender(x, status) {
    const { error } = await sb.from('escalonamentos')
      .update({ status, ...(status === 'em_atendimento' ? { atribuido_a: sessao.user.id } : {}) }).eq('id', x.id);
    if (!error && x.origem_tabela === 'mensagens_contato') {
      await sb.from('mensagens_contato').update({ status: status === 'resolvido' ? 'respondida' : 'nova' }).eq('id', x.origem_id);
    }
    aviso(error ? `Não foi possível atualizar: ${error.message}` : 'Fila atualizada.', error ? 'erro' : 'ok');
    carregarFila();
  }

  // ---- Registros do agente ---------------------------------------------------
  async function carregarLogs() {
    const { data, error } = await sb.from('agent_logs').select('id, acao, alvo_tabela, alvo_id, entrada, saida, modelo, created_at')
      .order('created_at', { ascending: false }).limit(100);
    const corpo = $('lg-lista');
    corpo.replaceChildren();
    if (error) { corpo.append(el('tr', {}, el('td', { colSpan: 5, className: 'cm-vazio' }, 'Sem permissão ou erro ao carregar.'))); return; }
    if (!data.length) { corpo.append(el('tr', {}, el('td', { colSpan: 5, className: 'cm-vazio' }, 'O agente ainda não registrou nada.'))); return; }
    data.forEach((x) => corpo.append(el('tr', {},
      el('td', {}, dataHora(x.created_at)), el('td', {}, x.acao),
      el('td', {}, [x.alvo_tabela, x.alvo_id].filter(Boolean).join(' ') || '—'), el('td', {}, x.modelo || '—'),
      el('td', {}, el('pre', { className: 'adm-json' }, JSON.stringify({ entrada: x.entrada, saida: x.saida }, null, 1).slice(0, 600))))));
  }

  // ---- eventos ---------------------------------------------------------------
  S.ligarLogin('form-login', 'login-email', '/admin/');
  $('vt-filtro').addEventListener('change', carregarVitrine);
  $('fl-filtro').addEventListener('change', carregarFila);
  $('form-conteudo').addEventListener('submit', salvarConteudo);
  $('ac-cancelar').addEventListener('click', limparConteudo);
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.aba) abrirAba(b.dataset.aba);
    else if ('sair' in b.dataset) S.sair();
  });

  S.sessao(aplicarSessao);
})();
