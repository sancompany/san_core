-- Etapa 2: pedido, eventos do Checkout (webhook e conciliação) e arrependimento.
-- Roda depois de test_01 (que deixa as contas A e B); aqui entram C e D, só deste arquivo.

\set C  '''cccccccc-0000-0000-0000-000000000006'''
\set D  '''dddddddd-0000-0000-0000-000000000007'''

create schema teste;
grant usage on schema teste to anon, authenticated;
create function teste.espera_erro(cmd text, contem text default null) returns void
language plpgsql as $$
begin
  begin
    execute cmd;
  exception when others then
    if contem is not null and position(contem in sqlerrm) = 0 then
      raise exception 'erro diferente do esperado em [%]: %', cmd, sqlerrm;
    end if;
    return;
  end;
  raise exception 'deveria ter falhado: %', cmd;
end;
$$;
grant execute on function teste.espera_erro(text, text) to anon, authenticated;
create function teste.como(uid text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid)::text, true);
$$;
grant execute on function teste.como(text) to anon, authenticated;

-- Evento no formato do webhook de pedido (API.md §4.3.3).
create function teste.evento(p_pedido uuid, p_status text, p_valor numeric, p_extra jsonb default '{}')
returns jsonb language sql as $$
  select jsonb_build_object('versao', 2, 'tipo', 'pedido', 'pedidoId', p_pedido, 'chargeId', 'pay_' || left(p_pedido::text, 8),
                            'status', p_status, 'valorComDesconto', p_valor, 'valorCobrado', p_valor,
                            'metodoPagamento', 'pix', 'ocorridoEm', now()) || p_extra;
$$;

insert into auth.users (id, email, raw_user_meta_data) values
  (:C, 'c@teste', '{"nome":"Carla"}'),
  (:D, 'd@teste', '{}');

-- 1. criar_pedido: só logado, entre o mínimo e o máximo, preço congelado e UUID.
select teste.espera_erro($$select sancocore.criar_pedido(2, '1.0')$$, 'login');
begin;
select teste.como(:C);
set local role authenticated;
select teste.espera_erro($$select sancocore.criar_pedido(1, '1.0')$$, 'entre 2 e 500');
select teste.espera_erro($$select sancocore.criar_pedido(501, '1.0')$$, 'entre 2 e 500');
select teste.espera_erro($$select sancocore.criar_pedido(null, '1.0')$$, 'entre 2 e 500');
do $$
declare r jsonb;
begin
  r := sancocore.criar_pedido(3, '1.0');
  assert (r ->> 'valor')::numeric = 8.70, 'valor = 3 × 2,90';
  assert (r ->> 'pedidoId') ~ '^[0-9a-f-]{36}$', 'id é UUID';
  assert (select status from sancocore.pedidos where id = (r ->> 'pedidoId')::uuid) = 'pendente', 'nasce pendente';
  assert (select isentar_taxa from sancocore.pedidos where id = (r ->> 'pedidoId')::uuid), 'taxa isentada';
end $$;
-- O membro não chama as funções de dinheiro.
select teste.espera_erro($$select sancocore.aplicar_status_checkout('{}'::jsonb)$$, 'permission');
select teste.espera_erro($$select sancocore.pedido_para_checkout(gen_random_uuid())$$, 'permission');
select teste.espera_erro($$select sancocore.registrar_arrependimento(auth.uid(), gen_random_uuid())$$, 'permission');
-- Freio: no máximo 5 pedidos em aberto por hora.
select sancocore.criar_pedido(2, '1.0') from generate_series(1, 4);
select teste.espera_erro($$select sancocore.criar_pedido(2, '1.0')$$, 'demais em aberto');
rollback;

-- Pedido fixo de C para o resto do arquivo: 4 Títulos, R$ 11,60.
insert into sancocore.pedidos (id, user_id, preco_id, passes, valor, isentar_taxa)
  select '91000000-0000-0000-0000-000000000001', :C, id, 4, 11.60, true from sancocore.precos_passe where ativo;

-- 2. GET /pedido: o corpo que o Checkout lê (API.md §4.1).
do $$
declare r jsonb := sancocore.pedido_para_checkout('91000000-0000-0000-0000-000000000001');
begin
  assert r ->> 'status' = 'pendente', 'status pendente';
  assert (r ->> 'valorComDesconto')::numeric = 11.60 and (r ->> 'valorCheio')::numeric = 11.60, 'valores';
  assert (r -> 'itens' -> 0 ->> 'quantidade')::int = 4 and (r -> 'itens' -> 0 ->> 'valorUnitario')::numeric = 2.90, 'item';
  assert r -> 'itens' -> 0 ->> 'nome' = 'Título de Membro', 'nome público do produto';
  assert (r ->> 'isentarTaxa')::boolean, 'isenta a taxa';
  assert r -> 'pagador' ->> 'email' = 'c@teste' and r -> 'pagador' ->> 'nome' = 'Carla', 'pagador pré-preenchido';
  assert sancocore.pedido_para_checkout(gen_random_uuid()) is null, 'pedido inexistente = null (404)';
end $$;
-- Mudar a tabela de preços depois não muda o que o pedido mostra.
begin;
update sancocore.precos_passe set preco_unitario = 3.10 where ativo;
do $$ begin
  assert (sancocore.pedido_para_checkout('91000000-0000-0000-0000-000000000001') -> 'itens' -> 0 ->> 'valorUnitario')::numeric = 2.90,
         'unitário congelado no pedido';
end $$;
rollback;

-- 3. Webhook confirmado: credita, vira Membro; o mesmo eventoId não reprocessa;
--    conciliação trazendo o mesmo fato não duplica.
do $$
declare
  p uuid := '91000000-0000-0000-0000-000000000001';
  e uuid := '0e000000-0000-0000-0000-000000000001';
begin
  assert sancocore.aplicar_status_checkout(teste.evento(p, 'em_analise', 11.60), gen_random_uuid()) = 'sem_efeito', 'em análise não libera';
  assert (select status from sancocore.pedidos where id = p) = 'pendente', 'segue pendente';

  assert sancocore.aplicar_status_checkout(teste.evento(p, 'confirmado', 11.60), e) = 'creditado', 'confirmado credita';
  assert (select total_passes from sancocore.profiles where id = 'cccccccc-0000-0000-0000-000000000006') = 4, '4 Títulos';
  assert (select nivel_atual from sancocore.profiles where id = 'cccccccc-0000-0000-0000-000000000006') = 1, 'virou Membro';
  assert (select status from sancocore.pedidos where id = p) = 'pago', 'pedido pago';
  assert (select charge_id from sancocore.pedidos where id = p) = 'pay_91000000', 'guarda o chargeId';
  assert sancocore.pedido_para_checkout(p) ->> 'status' = 'pago', 'Checkout passa a recusar cobrar de novo';

  assert sancocore.aplicar_status_checkout(teste.evento(p, 'confirmado', 11.60), e) = 'duplicado', 'mesmo eventoId';
  assert sancocore.aplicar_status_checkout(teste.evento(p, 'confirmado', 11.60), null, 'conciliacao') = 'ja_pago', 'conciliação idempotente';
  assert (select total_passes from sancocore.profiles where id = 'cccccccc-0000-0000-0000-000000000006') = 4, 'não duplicou';
  assert (select resultado from sancocore.webhook_eventos where evento_id = e) = 'webhook:creditado', 'registro do evento';
end $$;

-- 4. Defesas: valor divergente não credita; status e tipo desconhecidos são ignorados;
--    pedido inexistente não quebra.
begin;
insert into sancocore.pedidos (id, user_id, preco_id, passes, valor, isentar_taxa)
  select '91000000-0000-0000-0000-000000000002', :D, id, 2, 5.80, true from sancocore.precos_passe where ativo;
do $$
declare p uuid := '91000000-0000-0000-0000-000000000002';
begin
  assert sancocore.aplicar_status_checkout(teste.evento(p, 'confirmado', 0.01), gen_random_uuid()) = 'valor_divergente', 'valor errado';
  assert (select nivel_atual from sancocore.profiles where id = 'dddddddd-0000-0000-0000-000000000007') = 0, 'não promoveu';
  assert exists (select 1 from sancocore.escalonamentos where origem_id = p::text and motivo = 'pagamento'), 'foi para a fila humana';
  assert sancocore.aplicar_status_checkout(teste.evento(p, 'status_que_nao_existe', 5.80), gen_random_uuid()) = 'sem_efeito', 'status novo';
  assert sancocore.aplicar_status_checkout(teste.evento(p, 'confirmado', 5.80, '{"tipo":"assinatura"}'), gen_random_uuid()) = 'ignorado_tipo', 'assinatura';
  assert sancocore.aplicar_status_checkout(teste.evento(gen_random_uuid(), 'confirmado', 5.80), gen_random_uuid()) = 'pedido_desconhecido', 'desconhecido';
  assert sancocore.aplicar_status_checkout('{"pedidoId":"nao-e-uuid","status":"confirmado"}', gen_random_uuid()) = 'pedido_desconhecido', 'id inválido';
  -- Confirmação sem valor não credita (revisão do PR #3).
  assert sancocore.aplicar_status_checkout(jsonb_build_object('tipo','pedido','pedidoId',p,'status','confirmado'),
                                           gen_random_uuid()) = 'valor_ausente', 'sem valor';
  assert (select status from sancocore.pedidos where id = p) = 'pendente', 'segue pendente';
  assert exists (select 1 from sancocore.escalonamentos where origem_id = p::text and resumo like '%sem valorComDesconto%'), 'na fila';
  assert sancocore.aplicar_status_checkout(teste.evento(p, 'vencido', 5.80), gen_random_uuid()) = 'cancelado', 'vencido cancela';
  -- Pagou depois de cancelado: quem pagou recebe.
  assert sancocore.aplicar_status_checkout(teste.evento(p, 'confirmado', 5.80, '{"pagamentoDuplicado":true,"duplicadoCom":["pay_x"]}'),
                                           gen_random_uuid()) = 'creditado', 'cancelado → pago';
  assert exists (select 1 from sancocore.escalonamentos where origem_id = p::text and motivo = 'reembolso'), 'duplicidade na fila';
end $$;
rollback;

-- 5. Arrependimento (CDC art. 49): dentro de 7 dias, um por pedido; o estorno debita e rebaixa.
do $$
declare
  p uuid := '91000000-0000-0000-0000-000000000001';
  c uuid := 'cccccccc-0000-0000-0000-000000000006';
  r jsonb;
begin
  assert (sancocore.registrar_arrependimento('dddddddd-0000-0000-0000-000000000007', p) ->> 'codigo') = 'pedido_nao_encontrado',
         'outra conta não pede arrependimento do pedido alheio';
  r := sancocore.registrar_arrependimento(c, p);
  assert (r ->> 'ok')::boolean and r ->> 'status' = 'solicitado' and not (r ->> 'repetido')::boolean, 'registrou';
  assert (sancocore.registrar_arrependimento(c, p) ->> 'repetido')::boolean, 'segunda vez devolve o mesmo';
  assert (sancocore.registrar_arrependimento(c, p) ->> 'id') = r ->> 'id', 'mesmo id = mesma chave de idempotência';

  -- O Checkout responde estornado (resposta do /estornar ou webhook).
  assert sancocore.aplicar_status_checkout(teste.evento(p, 'estornado', 11.60), gen_random_uuid()) = 'debitado', 'estorno debita';
  assert (select total_passes from sancocore.profiles where id = c) = 0, 'saldo zerado';
  assert (select nivel_atual from sancocore.profiles where id = c) = 0, 'voltou a Gratuito';
  assert (select status from sancocore.arrependimentos where pedido_id = p) = 'concluido', 'arrependimento concluído';
  assert sancocore.aplicar_status_checkout(teste.evento(p, 'estornado', 11.60), null, 'conciliacao') = 'ja_revertido', 'idempotente';
  assert (select count(*) from sancocore.passes_ledger where pedido_id = p) = 2, 'compra e estorno no extrato';
end $$;

-- 6. Fora do prazo, pedido não pago, e estorno automático que falha vai para humano.
begin;
insert into sancocore.pedidos (id, user_id, preco_id, passes, valor, isentar_taxa)
  select '91000000-0000-0000-0000-000000000003', :D, id, 2, 5.80, true from sancocore.precos_passe where ativo;
do $$
declare
  p uuid := '91000000-0000-0000-0000-000000000003';
  d uuid := 'dddddddd-0000-0000-0000-000000000007';
  r jsonb;
begin
  assert (sancocore.registrar_arrependimento(d, p) ->> 'codigo') = 'pedido_nao_pago', 'pendente não tem arrependimento';
  perform sancocore.aplicar_status_checkout(teste.evento(p, 'confirmado', 5.80), gen_random_uuid());
  update sancocore.pedidos set pago_em = now() - interval '8 days' where id = p;
  assert (sancocore.registrar_arrependimento(d, p) ->> 'codigo') = 'fora_do_prazo', 'oito dias depois';
  update sancocore.pedidos set pago_em = now() - interval '6 days' where id = p;
  r := sancocore.registrar_arrependimento(d, p);
  perform sancocore.concluir_arrependimento((r ->> 'id')::uuid, 'falhou', '{"erro":"estorno_de_parcelamento"}');
  assert exists (select 1 from sancocore.escalonamentos where origem_id = p::text and motivo = 'reembolso'
                  and resumo like '%CDC art. 49%estorno_de_parcelamento%'), 'falha vira fila humana';
  assert (select nivel_atual from sancocore.profiles where id = d) = 1, 'acesso segue até o estorno acontecer';
end $$;
rollback;

-- 7. Chargeback: reverte o acesso e avisa a fila; baixa desfeita só avisa.
begin;
insert into sancocore.pedidos (id, user_id, preco_id, passes, valor, isentar_taxa)
  select '91000000-0000-0000-0000-000000000004', :D, id, 2, 5.80, true from sancocore.precos_passe where ativo;
do $$
declare p uuid := '91000000-0000-0000-0000-000000000004';
begin
  perform sancocore.aplicar_status_checkout(teste.evento(p, 'confirmado', 5.80), gen_random_uuid());
  assert sancocore.aplicar_status_checkout(teste.evento(p, 'pendente', 5.80), gen_random_uuid()) = 'escalonado', 'baixa desfeita';
  assert (select nivel_atual from sancocore.profiles where id = 'dddddddd-0000-0000-0000-000000000007') = 1, 'baixa desfeita não mexe sozinha';
  assert sancocore.aplicar_status_checkout(teste.evento(p, 'chargeback', 5.80), gen_random_uuid()) = 'debitado', 'chargeback';
  assert (select status from sancocore.pedidos where id = p) = 'contestado', 'pedido contestado';
  assert (select nivel_atual from sancocore.profiles where id = 'dddddddd-0000-0000-0000-000000000007') = 0, 'acesso suspenso';
  assert (select count(*) from sancocore.escalonamentos where origem_id = p::text) = 2, 'baixa e chargeback na fila';
  assert sancocore.pedido_para_checkout(p) ->> 'status' = 'cancelado', 'contestado não volta a ser cobrável';
end $$;
rollback;

-- 8. Conciliação: lista só pendentes antigos; abandonado há 2 dias é encerrado.
begin;
insert into sancocore.pedidos (id, user_id, preco_id, passes, valor, isentar_taxa, created_at)
  select '91000000-0000-0000-0000-000000000005', :D, id, 2, 5.80, true, now() - interval '3 days' from sancocore.precos_passe where ativo;
insert into sancocore.pedidos (id, user_id, preco_id, passes, valor, isentar_taxa)
  select '91000000-0000-0000-0000-000000000006', :D, id, 2, 5.80, true from sancocore.precos_passe where ativo;
do $$ begin
  assert (select array_agg(pedido_id) from sancocore.pedidos_para_conciliar(50))
         = array['91000000-0000-0000-0000-000000000005'::uuid], 'só o pendente com mais de 15 min';
  assert sancocore.encerrar_pedido_abandonado('91000000-0000-0000-0000-000000000005'), 'encerra o de 3 dias';
  assert sancocore.encerrar_pedido_abandonado('91000000-0000-0000-0000-000000000006') is null, 'não encerra o recente';
end $$;
rollback;

-- 8b. Arrependimento travado: repetido depois de 5 min; na fila humana depois de 24 h.
begin;
insert into sancocore.pedidos (id, user_id, preco_id, passes, valor, isentar_taxa)
  select '91000000-0000-0000-0000-000000000007', :D, id, 2, 5.80, true from sancocore.precos_passe where ativo;
do $$
declare p uuid := '91000000-0000-0000-0000-000000000007'; r jsonb;
begin
  perform sancocore.aplicar_status_checkout(teste.evento(p, 'confirmado', 5.80), gen_random_uuid());
  r := sancocore.registrar_arrependimento('dddddddd-0000-0000-0000-000000000007', p);
  assert not exists (select 1 from sancocore.arrependimentos_para_reprocessar() x where x.pedido_id = p), 'recém-criado não repete';
  update sancocore.arrependimentos set atualizado_em = now() - interval '10 minutes' where pedido_id = p;
  assert exists (select 1 from sancocore.arrependimentos_para_reprocessar() x where x.pedido_id = p), 'repete depois de 5 min';
  assert not exists (select 1 from sancocore.escalonamentos where origem_id = p::text), 'ainda sem fila humana';
  update sancocore.arrependimentos set solicitado_em = now() - interval '25 hours' where pedido_id = p;
  perform sancocore.arrependimentos_para_reprocessar();
  perform sancocore.arrependimentos_para_reprocessar();
  assert (select count(*) from sancocore.escalonamentos where origem_id = p::text and motivo = 'reembolso') = 1,
         'depois de 24 h, uma linha na fila (sem repetir)';
end $$;
rollback;

-- 9. O membro lê o próprio arrependimento, não o alheio.
begin;
select teste.como(:D);
set local role authenticated;
do $$ begin
  assert (select count(*) from sancocore.arrependimentos) = 0, 'D não vê o de C';
end $$;
reset role;
select teste.como(:C);
set local role authenticated;
do $$ begin
  assert (select count(*) from sancocore.arrependimentos) = 1, 'C vê o próprio';
end $$;
rollback;

drop schema teste cascade;
