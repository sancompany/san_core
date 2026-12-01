// Configuração PÚBLICA do site do Core (nada aqui é segredo).
// O banco é o projeto Supabase compartilhado com a Mostraí; o Core só enxerga
// o schema `sancocore` (CONSTRAINTS §4). A chave publicável é feita para o
// navegador: quem decide o que ela lê é o RLS. A chave do San Checkout NUNCA
// entra aqui — ela vive só nos secrets das Edge Functions.
//
// Uso (Etapa 3, área de membros):
//   supabase.createClient(CORE.supabaseUrl, CORE.supabaseKey, { db: { schema: CORE.schema } })
//   criar pedido: rpc('criar_pedido', { p_quantidade }) → UUID → linkDoCheckout()
window.CORE = Object.freeze({
  supabaseUrl: 'https://wnbztsprmzarexnncchg.supabase.co',
  supabaseKey: 'sb_publishable_LxfQic9xG8t1kvbhl_-J_w_Ls7WjHKn',
  schema: 'sancocore',
  funcoes: 'https://wnbztsprmzarexnncchg.supabase.co/functions/v1',
  checkout: 'https://checkout.sancocore.com.br',
  // A confirmar no cadastro do contratante no painel do San Checkout.
  contratanteId: 'san-core',
  retorno: 'https://sancocore.com.br/obrigado',
});
