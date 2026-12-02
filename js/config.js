// Configuração PÚBLICA do site. Nada aqui é segredo: a chave publicável do
// Supabase foi feita para o navegador (quem protege os dados é o RLS), e o
// endereço do Checkout é o que o comprador vê. Segredos ficam nas Edge Functions.
window.SANCOCORE = Object.freeze({
  supabaseUrl: 'https://wnbztsprmzarexnncchg.supabase.co',
  supabaseChavePublica: 'sb_publishable_LxfQic9xG8t1kvbhl_-J_w_Ls7WjHKn',
  funcoes: 'https://wnbztsprmzarexnncchg.supabase.co/functions/v1',
  checkout: 'https://checkout.sancocore.com.br/index.html',
  contratante: 'sancocore',
  // Versão vigente dos Termos de Uso e da Política de Privacidade. Muda junto com
  // termos.html, privacidade.html e sancocore.versao_termos() (o banco recusa compra
  // com versão diferente).
  termosVersao: '1.0',
  // Identificação do fornecedor (Decreto 7.962/2013, art. 2º), lida pelo rodapé e
  // pelos documentos legais. `endereco` em branco aparece como pendente.
  fornecedor: {
    nomeComercial: 'SAN & CO.',
    razaoSocial: '68.949.029 BRUNO HENRIQUE SANCHES',
    cnpj: '68.949.029/0001-58',
    endereco: '',
    atendimento: 'https://wa.me/5516994635946',
  },
});
