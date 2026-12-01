// Edge Function do Core para o San Checkout. A lógica está em handler.js
// (testada em Node por tests/functions/); aqui só se liga ao runtime do Deno.
// Publicar com verify_jwt = false: o Checkout não manda JWT do Supabase — a
// função confere a X-Checkout-Key, o HMAC do webhook e o JWT do membro por conta própria.
import { criarHandler } from './handler.js';

Deno.serve(criarHandler({ env: () => Deno.env.toObject() }));
