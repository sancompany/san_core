-- Direitos do titular: exportação registrada e exclusão por anonimização.

\set F  '''ffffffff-0000-0000-0000-000000000009'''

insert into auth.users (id, email, raw_user_meta_data) values (:F, 'f9@teste', '{"nome":"Fábio"}');

begin;
-- F é Membro, tem produto na vitrine e um papel de equipe.
insert into sancocore.pedidos (id, user_id, preco_id, passes, valor, isentar_taxa)
  select '93000000-0000-0000-0000-000000000001', :F, id, 2, 5.80, true from sancocore.precos_passe where ativo;
select sancocore.aplicar_status_checkout(jsonb_build_object('tipo','pedido','pedidoId','93000000-0000-0000-0000-000000000001',
         'status','confirmado','valorComDesconto',5.80), gen_random_uuid());
insert into sancocore.produtos_comunidade (membro_id, titulo, link_externo) values (:F, 'Produto F', 'https://f.example');
insert into sancocore.user_roles (user_id, role) values (:F, 'support');

-- Exportação: o próprio membro registra; visitante não.
select set_config('request.jwt.claims', '{"sub":"ffffffff-0000-0000-0000-000000000009"}', true);
set local role authenticated;
select sancocore.registrar_exportacao();
do $$ begin
  assert (select count(*) from sancocore.solicitacoes_titular where tipo = 'exportacao') = 1, 'exportação registrada e visível ao dono';
  begin
    perform sancocore.anonimizar_conta(auth.uid());
    raise exception 'membro não deveria chamar anonimizar_conta direto';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

do $$
declare
  f uuid := 'ffffffff-0000-0000-0000-000000000009';
  r jsonb;
begin
  r := sancocore.anonimizar_conta(f);
  assert (r ->> 'ok')::boolean and not (r ->> 'repetido')::boolean, 'anonimizou';
  assert (select nome is null and excluido_em is not null from sancocore.profiles where id = f), 'perfil sem nome';
  assert not exists (select 1 from sancocore.produtos_comunidade where membro_id = f), 'vitrine apagada';
  assert not exists (select 1 from sancocore.user_roles where user_id = f), 'papéis apagados';
  assert (select count(*) from sancocore.pedidos where user_id = f) = 1, 'pedido fica (fiscal)';
  assert (select count(*) from sancocore.passes_ledger where user_id = f) = 1, 'extrato fica (fiscal)';
  assert (select count(*) from sancocore.solicitacoes_titular where user_id = f and tipo = 'exclusao' and atendida_em is not null) = 1,
         'exclusão registrada';

  r := sancocore.anonimizar_conta(f);
  assert (r ->> 'repetido')::boolean, 'repetir é idempotente';
  assert (select count(*) from sancocore.solicitacoes_titular where user_id = f and tipo = 'exclusao') = 1, 'sem registro duplicado';
  assert (sancocore.anonimizar_conta(gen_random_uuid()) ->> 'codigo') = 'conta_nao_encontrada', 'conta inexistente';
end $$;

-- Conta excluída não compra mais, mesmo com o token ainda válido.
select set_config('request.jwt.claims', '{"sub":"ffffffff-0000-0000-0000-000000000009"}', true);
set local role authenticated;
do $$ begin
  begin
    perform sancocore.criar_pedido(2, '1.0');
    raise exception 'conta excluída não deveria comprar';
  exception when sqlstate '28000' then null;
  end;
end $$;
rollback;
