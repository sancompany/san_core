/**
 * E-mails transacionais ao comprador. Texto público: segue o CONSTRAINTS.md §1
 * ("Título de Membro" sempre com o complemento; nada de rendimento, cota,
 * participação, resgate ou portador).
 *
 * Confirmação da compra: o Decreto 7.962/2013 (art. 4º, III) pede confirmação
 * imediata; o art. 2º pede a identificação do fornecedor; o CDC art. 49 dá 7
 * dias para desistir — os três estão no corpo.
 */

const FORNECEDOR_PADRAO = 'SAN & CO. — 68.949.029 BRUNO HENRIQUE SANCHES · CNPJ 68.949.029/0001-58';

const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const METODOS = { pix: 'Pix', boleto: 'Boleto', cartao_credito: 'Cartão de crédito' };

function dataBR(iso) {
  if (!iso) return null;
  return new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
}

function escapar(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function titulos(n) {
  return n === 1 ? '1 Título de Membro' : `${n} Títulos de Membro`;
}

/** Monta { subject, text, html } a partir do que `sancocore.email_do_pedido` devolveu. */
export function montarEmail(d, cfg = {}) {
  const site = cfg.siteUrl || 'https://sancocore.com.br';
  const fornecedor = cfg.fornecedor || FORNECEDOR_PADRAO;
  const ola = d.nome ? `Olá, ${d.nome}.` : 'Olá.';
  const linhas = [];
  let assunto;

  if (d.tipo === 'confirmacao') {
    assunto = `Compra confirmada: ${titulos(d.passes)} — San & Co. Core`;
    linhas.push(
      ola,
      '',
      'Recebemos o pagamento do seu pedido. Seu acesso de Membro à comunidade já está liberado.',
      '',
      'Resumo da compra',
      `Produto: Título de Membro (título de acesso comunitário, pessoal e intransferível)`,
      `Quantidade: ${titulos(d.passes)}`,
      `Valor pago: ${brl(d.valor)}`,
      ...(METODOS[d.metodo] ? [`Forma de pagamento: ${METODOS[d.metodo]}`] : []),
      ...(d.pagoEm ? [`Data: ${dataBR(d.pagoEm)}`] : []),
      `Pedido: ${d.pedidoId}`,
      '',
      'O Título de Membro dá acesso a conteúdo, ferramentas e benefícios da comunidade. Não é investimento,',
      'não rende e não se valoriza.',
      '',
      `Acesse: ${site}/community`,
      '',
      'Direito de arrependimento: você pode desistir desta compra em até 7 dias a contar do pagamento',
      `(Código de Defesa do Consumidor, art. 49), com devolução integral, pelo botão "Desistir da compra"`,
      `em ${site}/community ou respondendo a este e-mail.`,
      ...(cfg.termosUrl ? ['', `Termos de Uso: ${cfg.termosUrl}`] : []),
    );
  } else if (d.tipo === 'estorno') {
    assunto = 'Estorno concluído — San & Co. Core';
    linhas.push(
      ola,
      '',
      `Devolvemos ${brl(d.valor)} referentes ao pedido ${d.pedidoId}.`,
      `Os ${titulos(d.passes)} desta compra foram retirados da sua conta.`,
      '',
      'No Pix, o valor volta para a conta de origem. No cartão, o estorno aparece na fatura conforme o prazo',
      'do banco emissor.',
      '',
      `Sua conta continua ativa em ${site}/community.`,
    );
  } else {
    throw new Error(`tipo de e-mail desconhecido: ${d.tipo}`);
  }

  linhas.push('', '—', fornecedor);
  const text = linhas.join('\n');
  const html = `<!doctype html><html lang="pt-BR"><body style="font-family:Arial,sans-serif;line-height:1.5;color:#1d1a17">`
    + linhas.map((l) => (l === '' ? '<br>' : `<div>${escapar(l)}</div>`)).join('')
    + '</body></html>';
  return { subject: assunto, text, html };
}
