// Rodapé único do site: um modelo, todas as páginas. Leva a identificação do
// fornecedor (Decreto 7.962/2013, art. 2º) lida de js/config.js e os links para
// os Termos de Uso e a Política de Privacidade. Cada página só tem
// <footer class="site-footer" data-rodape>, com um <noscript> de reserva.
(() => {
  const alvo = document.querySelector('footer[data-rodape]');
  if (!alvo) return;
  const F = window.SANCOCORE?.fornecedor || {};

  const el = (tag, props = {}, ...filhos) => {
    const n = document.createElement(tag);
    Object.entries(props).forEach(([k, v]) => { if (k in n) n[k] = v; else n.setAttribute(k, v); });
    filhos.flat().forEach((f) => n.append(f instanceof Node ? f : document.createTextNode(String(f))));
    return n;
  };
  const link = (href, texto, extra = {}) => el('a', { href, ...extra }, texto);

  const marca = el('a', { href: '/', className: 'brand' },
    el('img', { src: '/assets/logo/logo-sanco.png', alt: 'Brasão San & Co.' }),
    el('span', {}, 'San ', el('span', { className: 'amp' }, '&'), ' Co.'));

  const nav = el('nav', { className: 'footer-nav', 'aria-label': 'Rodapé' },
    link('/', 'Home'), link('/community', 'Comunidade'), link('/vitrine', 'Vitrine'),
    link('/conta', 'Minha conta'), link('/empresas', 'Empresas'), link('/contato', 'Contato'));

  const identificacao = [F.nomeComercial, F.razaoSocial, F.cnpj && `CNPJ ${F.cnpj}`,
    F.endereco ? F.endereco : 'Endereço: a informar'].filter(Boolean).join(' · ');

  const legal = el('div', { className: 'footer-legal' },
    el('p', {}, identificacao),
    el('p', {},
      link('/termos', 'Termos de Uso'), ' · ', link('/privacidade', 'Política de Privacidade'), ' · ',
      link('/contato', 'Atendimento'),
      ...(F.atendimento ? [' · ', link(F.atendimento, 'WhatsApp', { target: '_blank', rel: 'noopener' })] : [])));

  // Termos e Privacidade mostram os mesmos dados do fornecedor (o HTML traz a reserva).
  document.querySelectorAll('[data-fornecedor]').forEach((n) => { const v = F[n.dataset.fornecedor]; if (v) n.textContent = v; });
  document.querySelectorAll('[data-fornecedor-link]').forEach((n) => { const v = F[n.dataset.fornecedorLink]; if (v) n.href = v; });
  const versao = window.SANCOCORE?.termosVersao;
  if (versao) document.querySelectorAll('[data-termos-versao]').forEach((n) => { n.textContent = versao; });

  alvo.replaceChildren(
    el('div', { className: 'container' },
      el('div', {}, marca, el('p', { className: 'footer-tag' },
        'Núcleo de engenharia e infraestrutura por trás de um ecossistema de negócios independentes.')),
      nav),
    el('div', { className: 'container' }, legal),
    el('p', { className: 'footer-bottom' }, `© ${new Date().getFullYear()} San & Co. Todos os direitos reservados.`));
})();
