/**
 * sancocore-conta — o que o site do Core faz em nome do membro e que o
 * navegador não pode fazer sozinho (precisa da chave de serviço):
 *
 *   POST /excluir        LGPD art. 18: anonimiza a conta e bloqueia o login
 *   GET  /acervo/{id}    link temporário (5 min) para o arquivo de um conteúdo
 *
 * As duas exigem a sessão do membro (JWT do Supabase Auth), conferida no Auth.
 * O acervo pergunta ao banco COM o token do membro: quem decide se ele pode ler
 * é o RLS (nível), não este arquivo. Publicar com verify_jwt = false (a função
 * se autentica sozinha, como a sancocore-checkout).
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKET = 'sancocore-acervo';

function json(corpo, status = 200, extra = {}) {
  return new Response(JSON.stringify(corpo), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...extra },
  });
}

export function criarHandler({ env, fetch: buscar = fetch }) {
  return async function handler(req) {
    const E = typeof env === 'function' ? env() : env;
    const url = new URL(req.url);
    const caminho = url.pathname.replace(/^\/(functions\/v1\/)?sancocore-conta/, '') || '/';
    const servico = E.SUPABASE_SERVICE_ROLE_KEY;
    const publica = E.SUPABASE_ANON_KEY || servico;

    const origens = (E.SANCOCORE_SITE_ORIGINS || 'https://sancocore.com.br').split(',').map((s) => s.trim());
    const origem = req.headers.get('origin');
    const cors = origem && origens.includes(origem)
      ? {
          'access-control-allow-origin': origem,
          'access-control-allow-methods': 'GET, POST, OPTIONS',
          'access-control-allow-headers': 'authorization, content-type, apikey, x-client-info',
          vary: 'Origin',
        }
      : {};

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!E.SUPABASE_URL || !servico) return json({ erro: 'Serviço indisponível.' }, 503, cors);

    const cabServico = {
      apikey: servico,
      ...(servico.startsWith('eyJ') ? { authorization: `Bearer ${servico}` } : {}),
      'content-type': 'application/json',
    };

    try {
      const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
      if (!token) return json({ erro: 'Faça login para continuar.' }, 401, cors);
      const quem = await buscar(`${E.SUPABASE_URL}/auth/v1/user`, {
        headers: { apikey: publica, authorization: `Bearer ${token}` },
      });
      if (!quem.ok) return json({ erro: 'Sessão inválida. Entre de novo.' }, 401, cors);
      const usuario = await quem.json();
      if (!UUID.test(usuario?.id ?? '')) return json({ erro: 'Sessão inválida. Entre de novo.' }, 401, cors);

      // ---- POST /excluir ----------------------------------------------------
      if (caminho === '/excluir' && req.method === 'POST') {
        let corpo;
        try { corpo = await req.json(); } catch { corpo = {}; }
        if (corpo?.confirmacao !== 'EXCLUIR') {
          return json({ erro: 'Digite EXCLUIR para confirmar.' }, 400, cors);
        }
        // 1) O que é do Core: anonimiza (idempotente). Primeiro, para que uma
        //    falha no passo 2 deixe a pessoa ainda capaz de tentar de novo.
        const r = await buscar(`${E.SUPABASE_URL}/rest/v1/rpc/anonimizar_conta`, {
          method: 'POST',
          headers: { ...cabServico, 'content-profile': 'sancocore', 'accept-profile': 'sancocore' },
          body: JSON.stringify({ p_user: usuario.id }),
        });
        if (!r.ok) throw new Error(`anonimizar_conta respondeu ${r.status}`);
        const res = await r.json();
        if (!res?.ok) return json({ erro: 'Conta não encontrada.' }, 404, cors);

        // 2) O Auth: tira o e-mail e o nome, e bloqueia o login.
        const a = await buscar(`${E.SUPABASE_URL}/auth/v1/admin/users/${usuario.id}`, {
          method: 'PUT',
          headers: cabServico,
          body: JSON.stringify({
            email: `excluido+${usuario.id}@sancocore.invalid`,
            email_confirm: true,
            user_metadata: {},
            ban_duration: '876000h',
          }),
        });
        if (!a.ok) throw new Error(`auth admin respondeu ${a.status}`);
        console.log(JSON.stringify({ rota: 'excluir', usuario: usuario.id, repetido: res.repetido }));
        return json({
          ok: true,
          mensagem: 'Conta excluída. Seus dados pessoais foram apagados; pedidos e extrato ficam guardados sem '
            + 'identificação pelo prazo que a lei fiscal exige.',
        }, 200, cors);
      }

      // ---- GET /acervo/{id} -------------------------------------------------
      const mAcervo = caminho.match(/^\/acervo\/([^/]+)$/);
      if (mAcervo && req.method === 'GET') {
        const id = mAcervo[1];
        if (!UUID.test(id)) return json({ erro: 'Conteúdo não encontrado.' }, 404, cors);
        // Pergunta com o token do MEMBRO: o RLS devolve vazio se o nível não alcança.
        const r = await buscar(`${E.SUPABASE_URL}/rest/v1/conteudos_corpo?conteudo_id=eq.${id}&select=arquivo_path`, {
          headers: { apikey: publica, authorization: `Bearer ${token}`, 'accept-profile': 'sancocore' },
        });
        if (!r.ok) throw new Error(`conteudos_corpo respondeu ${r.status}`);
        const linhas = await r.json();
        const caminhoArquivo = linhas?.[0]?.arquivo_path;
        if (!caminhoArquivo) {
          return json({ erro: 'Este conteúdo é exclusivo para Membros ou não tem arquivo.' }, 403, cors);
        }
        const s = await buscar(`${E.SUPABASE_URL}/storage/v1/object/sign/${BUCKET}/${caminhoArquivo.split('/').map(encodeURIComponent).join('/')}`, {
          method: 'POST',
          headers: cabServico,
          body: JSON.stringify({ expiresIn: 300 }),
        });
        if (!s.ok) {
          console.error(JSON.stringify({ rota: 'acervo', conteudo: id, http: s.status }));
          return json({ erro: 'Arquivo indisponível no momento.' }, 404, cors);
        }
        const { signedURL } = await s.json();
        return json({ url: `${E.SUPABASE_URL}/storage/v1${signedURL}` }, 200, cors);
      }

      return json({ erro: 'Rota não encontrada.' }, 404, cors);
    } catch (erro) {
      console.error(JSON.stringify({ rota: caminho, erro: String(erro?.message || erro) }));
      return json({ erro: 'Não foi possível concluir agora. Tente de novo em alguns minutos.' }, 500, cors);
    }
  };
}
