// CONSTRAINTS.md §1 vira teste: nenhum texto público usa palavra proibida, e
// "Título" nunca aparece solto (sempre "Título de Membro" / "Título de Acesso").
// Varre o que o visitante, o comprador e o Checkout veem: páginas, script da
// comunidade, e-mails e mensagens das Edge Functions. Comentários de código ficam fora.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const PUBLICOS = [
  'index.html', 'community.html', 'empresas.html', 'contato.html',
  'js/community.js',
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

test('"Título" nunca aparece sem o complemento', () => {
  const achados = [];
  for (const f of PUBLICOS) {
    for (const { texto, n } of linhasPublicas(f)) {
      const m = texto.match(TITULO_SOLTO);
      if (m) achados.push(`${f}:${n} …${texto.slice(Math.max(0, m.index - 25), m.index + 25).trim()}…`);
    }
  }
  assert.deepEqual(achados, []);
});

test('o teste pega o que deve pegar', () => {
  assert.match('Não é investimento', PROIBIDAS);
  assert.match('R$ 2,90 por Título', TITULO_SOLTO);
  assert.doesNotMatch('R$ 2,90 por Título de Membro', TITULO_SOLTO);
  assert.doesNotMatch('Desistência em andamento', PROIBIDAS);
});
