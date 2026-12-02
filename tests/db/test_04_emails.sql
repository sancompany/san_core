-- E-mail transacional: o que mandar, uma vez por tipo, e o que a conciliação reenvia.

\set E  '''eeeeeeee-0000-0000-0000-000000000008'''

insert into auth.users (id, email, raw_user_meta_data) values (:E, 'e8@teste', '{"nome":"Edu"}');

begin;
insert into sancocore.pedidos (id, user_id, preco_id, passes, valor, isentar_taxa)
  select '92000000-0000-0000-0000-000000000001', :E, id, 2, 5.80, true from sancocore.precos_passe where ativo;
do $$
declare
  p uuid := '92000000-0000-0000-0000-000000000001';
  d jsonb;
begin
  assert sancocore.email_do_pedido(p, 'confirmacao') is null, 'pendente não tem e-mail';
  perform sancocore.aplicar_status_checkout(jsonb_build_object('tipo','pedido','pedidoId',p,'status','confirmado',
            'valorComDesconto',5.80,'metodoPagamento','pix'), gen_random_uuid());

  d := sancocore.email_do_pedido(p, 'confirmacao');
  assert d ->> 'para' = 'e8@teste' and d ->> 'nome' = 'Edu' and (d ->> 'passes')::int = 2 and (d ->> 'valor')::numeric = 5.80, 'dados';
  assert d ->> 'metodo' = 'pix', 'método';
  assert exists (select 1 from sancocore.emails_pendentes() x where x.pedido_id = p and x.tipo = 'confirmacao'), 'pendente de envio';
  assert sancocore.email_do_pedido(p, 'estorno') is null, 'pago não tem e-mail de estorno';
  assert sancocore.email_do_pedido(p, 'qualquer') is null, 'tipo desconhecido';

  perform sancocore.marcar_email_enviado(p, 'confirmacao');
  assert sancocore.email_do_pedido(p, 'confirmacao') is null, 'não manda duas vezes';
  assert not exists (select 1 from sancocore.emails_pendentes() x where x.pedido_id = p), 'saiu da fila';

  perform sancocore.aplicar_status_checkout(jsonb_build_object('tipo','pedido','pedidoId',p,'status','estornado'), gen_random_uuid());
  assert sancocore.email_do_pedido(p, 'estorno') ->> 'tipo' = 'estorno', 'estorno tem e-mail';
  assert exists (select 1 from sancocore.emails_pendentes() x where x.pedido_id = p and x.tipo = 'estorno'), 'estorno na fila';
  perform sancocore.marcar_email_enviado(p, 'estorno');
  assert sancocore.email_do_pedido(p, 'estorno') is null, 'estorno uma vez';
  assert (select email_confirmacao_em is not null from sancocore.pedidos where id = p), 'marca da confirmação mantida';

  -- Conta anonimizada não recebe e-mail.
  update auth.users set email = 'excluido+x@sancocore.invalid' where id = 'eeeeeeee-0000-0000-0000-000000000008';
  update sancocore.pedidos set email_estorno_em = null where id = p;
  assert sancocore.email_do_pedido(p, 'estorno') is null, 'anonimizada';
end $$;
rollback;

-- O membro não alcança as funções de e-mail.
begin;
select set_config('request.jwt.claims', '{"sub":"eeeeeeee-0000-0000-0000-000000000008"}', true);
set local role authenticated;
do $$ begin
  begin
    perform sancocore.email_do_pedido(gen_random_uuid(), 'confirmacao');
    raise exception 'deveria ter falhado';
  exception when insufficient_privilege then null;
  end;
end $$;
rollback;
