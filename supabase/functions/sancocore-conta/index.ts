// Edge Function de conta do Core (exclusão LGPD e acervo). Lógica em handler.js,
// testada em Node por tests/functions/. Publicar com verify_jwt = false: a função
// confere a sessão do membro no Auth por conta própria.
import { criarHandler } from './handler.js';

Deno.serve(criarHandler({ env: () => Deno.env.toObject() }));
