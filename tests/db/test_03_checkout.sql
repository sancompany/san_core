-- Etapa 2 — pedido, webhook do Checkout, arrependimento e conciliação.
-- Tudo numa transação desfeita no fim.

begin;

create schema teste3;
grant usage on schema teste3 to anon, authenticated, service_role;
create function teste3.espera_erro(cmd text, contem text default null) returns void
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
grant execute on function teste3.espera_erro(text, text) to anon, authenticated, service_role;
create function teste3.como(uid text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', uid)::text, true);
$$;
grant execute on function teste3.como(text) to anon, authenticated, service_role;
create table teste3.ids (nome text primary key, id uuid);
grant all on teste3.ids to anon, authenticated, service_role;

insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-0000-0000-0000-000000000001', 'compra@teste', '{"nome":"Carla"}'),
  ('22222222-0000-0000-0000-000000000002', 'outra@teste', '{}');

-- 1. Visitante não cria pedido; quantidade fora de 2..500 é recusada.
set local role anon;
select teste3.espera_erro($$select sancocore.criar_pedido(2)$$, 'permission');
reset role;

select teste3.como('11111111-0000-0000-0000-000000000001');
set local role authenticated;
select teste3.espera_erro($$select sancocore.criar_pedido(1)$$, 'quantidade entre 2 e 500');
select teste3.espera_erro($$select sancocore.criar_pedido(501)$$, 'quantidade entre 2 e 500');
insert into teste3.ids values ('p1', sancocore.criar_pedido(3));
-- O cliente não chama as funções do servidor.
select teste3.espera_erro($$select sancocore.processar_evento_checkout('{}')$$, 'permission');
select teste3.espera_erro($$select sancocore.pedido_para_checkout(gen_random_uuid())$$, 'permission');
select teste3.espera_erro($$select sancocore.registrar_arrependimento(gen_random_uuid(), auth.uid())$$, 'permission');
do $$ begin
  assert (select (passes, valor, status) from sancocore.pedidos where id = (select id from teste3.ids where nome = 'p1'))
         = (3, 8.70::numeric(10,2), 'pendente'::text), 'pedido congela 3 × R$ 2,90';
end $$;
reset role;

-- 2. O que o Checkout recebe no GET /pedido.
do $$
declare j jsonb := sancocore.pedido_para_checkout((select id from teste3.ids where nome = 'p1'));
begin
  assert j ->> 'status' = 'pendente', 'status pendente';
  assert (j ->> 'valor')::numeric = 8.70, 'valor 8,70';
  assert j ->> 'email' = 'compra@teste', 'e-mail do pagador';
  assert (j ->> 'isentarTaxa')::boolean, 'taxa isentada';
  assert sancocore.pedido_para_checkout(gen_random_uuid()) is null, 'pedido inexistente = null';
end $$;

-- 3. Confirmação credita uma vez; o mesmo eventoId é "repetido"; outro
--    eventoId para o mesmo fato não credita de novo.
set local role service_role;
do $$
declare
  p uuid := (select id from teste3.ids where nome = 'p1');
  ev jsonb := jsonb_build_object('versao', 2, 'tipo', 'pedido', 'eventoId', 'e0000000-0000-0000-0000-000000000001',
    'pedidoId', p, 'chargeId', 'pay_1', 'status', 'confirmado', 'valorComDesconto', 8.70,
    'metodoPagamento', 'pix', 'ocorridoEm', '2026-12-01T12:00:00Z', 'campoNovo', 'ignorado');
begin
  assert sancocore.processar_evento_checkout(ev) = 'creditado', 'primeira confirmação credita';
  assert sancocore.processar_evento_checkout(ev) = 'repetido', 'mesmo eventoId não reprocessa';
  assert sancocore.processar_evento_checkout(ev || '{"eventoId":"e0000000-0000-0000-0000-000000000002"}') = 'creditado',
         'outro eventoId para o mesmo fato passa';
  assert (select total_passes from sancocore.profiles where id = '11111111-0000-0000-0000-000000000001') = 3, '3 Títulos, não 6';
  assert (select nivel_atual from sancocore.profiles where id = '11111111-0000-0000-0000-000000000001') = 1, 'virou Membro';
  assert (select (status, charge_id, metodo_pagamento) from sancocore.pedidos where id = p) = ('pago'::text, 'pay_1'::text, 'pix'::text), 'pedido pago';
  assert (sancocore.pedido_para_checkout(p) ->> 'status') = 'pago', 'Checkout passa a recusar cobrar de novo';
  -- Status desconhecido e tipo desconhecido: 200 sem efeito.
  assert sancocore.processar_evento_checkout(ev || '{"eventoId":"e0000000-0000-0000-0000-000000000003","status":"status_do_futuro"}') = 'registrado', 'status novo';
  assert sancocore.processar_evento_checkout('{"tipo":"assinatura","eventoId":"e0000000-0000-0000-0000-000000000004"}') = 'ignorado_tipo', 'assinatura';
  assert sancocore.processar_evento_checkout('{"tipo":"pedido","pedidoId":"PED-123","status":"confirmado","eventoId":"e0000000-0000-0000-0000-000000000005"}') = 'pedido_desconhecido', 'pedido alheio';
end $$;
select teste3.espera_erro($$select sancocore.processar_evento_checkout('{"status":"confirmado"}')$$, 'eventoId ausente');
select teste3.espera_erro($$select sancocore.processar_evento_checkout('{"eventoId":"nao-e-uuid"}')$$, 'eventoId inválido');
reset role;

-- 4. Valor divergente não credita: vai para a fila humana.
select teste3.como('22222222-0000-0000-0000-000000000002');
set local role authenticated;
insert into teste3.ids values ('p2', sancocore.criar_pedido(2));
reset role;
set local role service_role;
do $$ begin
  assert sancocore.processar_evento_checkout(jsonb_build_object('eventoId', 'e0000000-0000-0000-0000-000000000010',
    'pedidoId', (select id from teste3.ids where nome = 'p2'), 'status', 'confirmado', 'valorComDesconto', 1.00)) = 'escalonado_valor', 'valor errado';
  assert (select total_passes from sancocore.profiles where id = '22222222-0000-0000-0000-000000000002') = 0, 'nada creditado';
  assert exists (select 1 from sancocore.escalonamentos where origem_id = (select id::text from teste3.ids where nome = 'p2')), 'escalonado';
end $$;
reset role;

-- 5. Arrependimento: só o dono, só pago, só em 7 dias; repetir é seguro.
set local role service_role;
do $$
declare p uuid := (select id from teste3.ids where nome = 'p1');
begin
  perform teste3.espera_erro(format($f$select sancocore.registrar_arrependimento(%L, '22222222-0000-0000-0000-000000000002')$f$, p), 'não encontrado');
  perform teste3.espera_erro(format($f$select sancocore.registrar_arrependimento(%L, '22222222-0000-0000-0000-000000000002')$f$,
    (select id from teste3.ids where nome = 'p2')), 'só pedido pago');
  assert (sancocore.registrar_arrependimento(p, '11111111-0000-0000-0000-000000000001') ->> 'repetido') = 'false', 'registra';
  assert (sancocore.registrar_arrependimento(p, '11111111-0000-0000-0000-000000000001') ->> 'repetido') = 'true', 'repetição';
end $$;
reset role;
-- Fora do prazo.
update sancocore.pedidos set pago_em = now() - interval '8 days' where id = (select id from teste3.ids where nome = 'p1');
delete from sancocore.arrependimentos;
set local role service_role;
select teste3.espera_erro(format($f$select sancocore.registrar_arrependimento(%L, '11111111-0000-0000-0000-000000000001')$f$,
  (select id from teste3.ids where nome = 'p1')), '7 dias');
reset role;
update sancocore.pedidos set pago_em = now() - interval '6 days' where id = (select id from teste3.ids where nome = 'p1');
set local role service_role;
select sancocore.registrar_arrependimento((select id from teste3.ids where nome = 'p1'), '11111111-0000-0000-0000-000000000001');

-- 6. O estorno (webhook) retira os Títulos, rebaixa e fecha o arrependimento.
do $$
declare p uuid := (select id from teste3.ids where nome = 'p1');
begin
  assert sancocore.processar_evento_checkout(jsonb_build_object('eventoId', 'e0000000-0000-0000-0000-000000000020',
    'pedidoId', p, 'chargeId', 'pay_1', 'status', 'estornado')) = 'estornado', 'estorno';
  assert sancocore.processar_evento_checkout(jsonb_build_object('eventoId', 'e0000000-0000-0000-0000-000000000021',
    'pedidoId', p, 'chargeId', 'pay_1', 'status', 'estornado')) = 'estornado', 'estorno repetido com outro id não retira duas vezes';
  assert (select total_passes from sancocore.profiles where id = '11111111-0000-0000-0000-000000000001') = 0, 'saldo zerado';
  assert (select nivel_atual from sancocore.profiles where id = '11111111-0000-0000-0000-000000000001') = 0, 'volta a Gratuito';
  assert (select status from sancocore.pedidos where id = p) = 'estornado', 'pedido estornado';
  assert (sancocore.pedido_para_checkout(p) ->> 'status') = 'cancelado', 'Checkout recusa cobrar estornado';
  assert (select status from sancocore.arrependimentos where pedido_id = p) = 'estornado', 'arrependimento concluído';
  -- Estorno parcial: fila humana, sem mexer no saldo.
  assert sancocore.processar_evento_checkout(jsonb_build_object('eventoId', 'e0000000-0000-0000-0000-000000000022',
    'pedidoId', p, 'status', 'estornado_parcialmente', 'valorEstornado', 2.90)) = 'escalonado_parcial', 'parcial';
end $$;

-- 7. Conciliação lista só pendentes com mais de 15 minutos.
do $$ begin
  assert not exists (select 1 from sancocore.pedidos_para_conciliar()), 'p2 acabou de nascer';
end $$;
reset role;
update sancocore.pedidos set created_at = now() - interval '1 hour' where id = (select id from teste3.ids where nome = 'p2');
set local role service_role;
do $$ begin
  assert (select array_agg(pedido_id) from sancocore.pedidos_para_conciliar()) = array[(select id from teste3.ids where nome = 'p2')], 'p2 entra';
end $$;
reset role;

-- 8. Arrependimento é lido só pelo dono.
select teste3.como('22222222-0000-0000-0000-000000000002');
set local role authenticated;
do $$ begin
  assert (select count(*) from sancocore.arrependimentos) = 0, 'outra conta não vê';
end $$;
reset role;

rollback;
