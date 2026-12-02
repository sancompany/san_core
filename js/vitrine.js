// Página /vitrine: ofertas publicadas de quem é Membro, sempre como o público as
// vê (consulta sem sessão: o banco já esconde anúncio em revisão, reprovado ou de
// quem deixou de ser Membro). A compra é fora da plataforma, pelo link do vendedor.
(() => {
  const S = window.SC;
  const lista = document.getElementById('vt-lista');
  if (!S) { lista.replaceChildren(); lista.textContent = 'Não foi possível carregar a vitrine. Recarregue a página.'; return; }
  const { C, el, brl } = S;

  async function carregar() {
    const campos = 'id,titulo,descricao,preco_exibido,link_externo,updated_at';
    let itens = null;
    try {
      const r = await fetch(`${C.supabaseUrl}/rest/v1/produtos_comunidade?select=${campos}&status=eq.publicado&order=updated_at.desc&limit=200`, {
        headers: { apikey: C.supabaseChavePublica, 'accept-profile': 'sancocore' },
      });
      if (r.ok) itens = await r.json();
    } catch { /* rede */ }
    lista.replaceChildren();
    if (!itens) { lista.append(el('li', { className: 'cm-vazio' }, 'Não foi possível carregar a vitrine agora.')); return; }
    if (!itens.length) { lista.append(el('li', { className: 'cm-vazio' }, 'Ainda não há ofertas aprovadas. Volte em breve.')); return; }
    itens.forEach((p) => {
      const seguro = /^https:\/\//i.test(p.link_externo || '');
      lista.append(el('li', { className: 'cm-produto' },
        el('h2', { className: 'cm-item__titulo' }, p.titulo),
        p.preco_exibido != null ? el('p', { className: 'cm-produto__preco' }, brl(p.preco_exibido)) : '',
        p.descricao ? el('p', { className: 'cm-produto__desc' }, p.descricao) : '',
        seguro ? el('a', { className: 'btn btn-secondary', href: p.link_externo, target: '_blank', rel: 'noopener noreferrer nofollow ugc' },
          'Falar com o vendedor ↗') : ''));
    });
  }
  carregar();
})();
