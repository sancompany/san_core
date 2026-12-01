// Configuração PÚBLICA do site. Nada aqui é segredo: a chave publicável do
// Supabase foi feita para o navegador (quem protege os dados é o RLS), e o
// endereço do Checkout é o que o comprador vê. Segredos ficam nas Edge Functions.
window.SANCOCORE = Object.freeze({
  supabaseUrl: 'https://wnbztsprmzarexnncchg.supabase.co',
  supabaseChavePublica: 'sb_publishable_LxfQic9xG8t1kvbhl_-J_w_Ls7WjHKn',
  funcoes: 'https://wnbztsprmzarexnncchg.supabase.co/functions/v1',
  checkout: 'https://checkout.sancocore.com.br/index.html',
  contratante: 'sancocore',
});
