// CONSTRAINTS.md §1 vira teste: nenhum texto público usa palavra proibida, e
// "Título" nunca aparece solto (sempre "Título de Membro" / "Título de Acesso").
// Varre o que o visitante, o comprador e o Checkout veem: páginas, script da
// comunidade, e-mails e mensagens das Edge Functions. Comentários de código ficam fora.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const PUBLICOS = [
  'index.html', 'community.html', 'empresas.html', 'contato.html', 'conta.html', 'vitrine.html',
  'minha-loja.html', 'privacidade.html', '404.html', 'admin/index.html',
  'js/community.js', 'js/conta.js', 'js/vitrine.js', 'js/minha-loja.js', 'js/admin.js', 'js/sb.js',
  'js/rodape.js', 'js/contato.js', 'js/diagrama.js',
  'supabase/functions/sancocore-checkout/emails.js',
  'supabase/functions/sancocore-checkout/handler.js',
  'supabase/functions/sancocore-conta/handler.js',
];

const PROIBIDAS = /\b(cotas?|participação|sócios?|sociedade|investimentos?|ação|ações|acionistas?|rendimentos?|rende|lucros?|dividendos?|valoriza\w*|revend\w*|resgat\w*|portador|subscrição|capitalização|patrimonial)\b/iu;
const TITULO_SOLTO = /Títulos?\b(?! de (?:Membro|Acesso))/u;

function linhasPublicas(arquivo) {
  return readFileSync(new URL(`../../${arquivo}`, import.meta.url), 'utf8')
    .split('\n')
    .map((texto, i) => ({ texto, n: i + 1 }))
    .filter(({ texto }) => !/^\s*(\/\/|\*|\/\*|<!--)/.test(texto));
}

test('nenhum texto público usa palavra proibida pelo CONSTRAINTS.md §1', () => {
  const achados = [];
  for (const f of PUBLICOS) {
    for (const { texto, n } of linhasPublicas(f)) {
      const m = texto.match(PROIBIDAS);
      if (m) achados.push(`${f}:${n} "${m[0]}"`);
    }
  }
  assert.deepEqual(achados, []);
});

// Os Termos são a exceção do §1: a cláusula que define o produto PRECISA negar,
// com as palavras da lei, o que ele não é. Por isso ficam fora da varredura de
// palavras proibidas, mas entram na do "Título" solto e têm a cláusula conferida.
const TERMOS = 'termos.html';

test('"Título" nunca aparece sem o complemento', () => {
  const achados = [];
  for (const f of [...PUBLICOS, TERMOS]) {
    for (const { texto, n } of linhasPublicas(f)) {
      const m = texto.match(TITULO_SOLTO);
      if (m) achados.push(`${f}:${n} …${texto.slice(Math.max(0, m.index - 25), m.index + 25).trim()}…`);
    }
  }
  assert.deepEqual(achados, []);
});

test('os Termos trazem a cláusula obrigatória e as regras de compra', () => {
  const t = readFileSync(new URL(`../../${TERMOS}`, import.meta.url), 'utf8').replace(/\s+/g, ' ');
  for (const trecho of [
    'licença pessoal e intransferível de acesso',
    'não é título patrimonial, valor mobiliário, ação, cota societária, título de capitalização nem investimento, '
      + 'não gera dividendos, não possui rendimento financeiro e não é resgatável em dinheiro',
    'R$ 2,90 por Título de Membro', 'Mínimo de 2 Títulos de Membro por pedido (R$ 5,80) e máximo de 500',
    'em até 7 dias', 'art. 49', 'só um catálogo', 'Endereço:', 'CNPJ',
  ]) assert.ok(t.includes(trecho), `faltou nos Termos: ${trecho}`);
});

test('a versão dos Termos é a mesma no site, nas páginas e no banco', () => {
  const ler = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
  const site = ler('js/config.js').match(/termosVersao:\s*'([^']+)'/)[1];
  const banco = ler('supabase/migrations/20261202000100_v1_fechamento.sql').match(/versao_termos\(\)[\s\S]*?select '([^']+)'/)[1];
  assert.equal(site, banco);
  for (const f of ['termos.html', 'privacidade.html']) assert.ok(ler(f).includes(`<span data-termos-versao>${site}</span>`), f);
});

test('toda página pública tem o rodapé legal com Termos e Privacidade', () => {
  const ler = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
  for (const f of ['index.html', 'community.html', 'empresas.html', 'contato.html', 'conta.html', 'vitrine.html',
    'minha-loja.html', 'termos.html', 'privacidade.html', '404.html', 'admin/index.html']) {
    const h = ler(f);
    assert.ok(h.includes('data-rodape') && /rodape\.js/.test(h), `${f}: sem rodapé`);
    assert.ok(h.includes('href="/termos"') && h.includes('href="/privacidade"'), `${f}: sem links legais de reserva`);
  }
  const r = ler('js/rodape.js');
  assert.ok(r.includes("'/termos'") && r.includes("'/privacidade'") && r.includes('cnpj') && r.includes('endereco'));
});

test('a compra exige o aceite dos Termos antes do botão', () => {
  const h = readFileSync(new URL('../../community.html', import.meta.url), 'utf8');
  const aceite = h.indexOf('id="cm-aceite"');
  assert.ok(aceite > 0 && aceite < h.indexOf('id="cm-comprar"'), 'checkbox antes do botão');
  assert.match(h, /id="cm-aceite"[^>]*required/);
  const js = readFileSync(new URL('../../js/community.js', import.meta.url), 'utf8');
  assert.match(js, /p_termos_versao: C\.termosVersao/);
  assert.match(js, /cm-aceite'\)\.checked/);
});

test('o teste pega o que deve pegar', () => {
  assert.match('Não é investimento', PROIBIDAS);
  assert.match('R$ 2,90 por Título', TITULO_SOLTO);
  assert.doesNotMatch('R$ 2,90 por Título de Membro', TITULO_SOLTO);
  assert.doesNotMatch('Desistência em andamento', PROIBIDAS);
});
