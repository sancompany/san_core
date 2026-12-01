-- Etapa 3 — direitos do titular (LGPD art. 18): exportar e excluir a conta.
--
-- Excluir = anonimizar. Pedido, extrato, arrependimento e eventos de pagamento
-- ficam 5 anos (obrigação fiscal; inventário de dados), ligados só ao id, sem
-- nome nem e-mail: o nome sai do perfil e a Edge Function sancocore-conta troca o
-- e-mail do Auth por um endereço inválido e bloqueia o login. O resto
-- (produtos da vitrine, papéis) é apagado.
--
-- Todo pedido do titular fica registrado com data (o "registro de requerimentos").
-- Só o schema `sancocore`.

alter table sancocore.profiles add column excluido_em timestamptz;

create table sancocore.solicitacoes_titular (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references sancocore.profiles (id) on delete restrict,
  tipo          text not null check (tipo in ('exportacao', 'exclusao')),
  solicitada_em timestamptz not null default now(),
  atendida_em   timestamptz
);
create index solicitacoes_titular_user_idx on sancocore.solicitacoes_titular (user_id);

alter table sancocore.solicitacoes_titular enable row level security;
revoke all on sancocore.solicitacoes_titular from anon, authenticated;
grant all on sancocore.solicitacoes_titular to service_role;
grant select on sancocore.solicitacoes_titular to authenticated;
create policy solicitacao_propria on sancocore.solicitacoes_titular for select
  using (user_id = (select auth.uid()) or sancocore.tem_papel('support') or sancocore.tem_papel('admin'));

-- O membro registra a própria exportação (o arquivo é montado no navegador,
-- só com o que o RLS já deixa ele ler).
create function sancocore.registrar_exportacao()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'faça login' using errcode = '28000';
  end if;
  insert into sancocore.solicitacoes_titular (user_id, tipo, atendida_em) values (auth.uid(), 'exportacao', now());
end;
$$;

-- Anonimiza o que é do Core. Idempotente: repetir não muda nada nem duplica registro.
create function sancocore.anonimizar_conta(p_user uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_perfil sancocore.profiles;
begin
  select * into v_perfil from sancocore.profiles where id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'codigo', 'conta_nao_encontrada');
  end if;
  if v_perfil.excluido_em is not null then
    return jsonb_build_object('ok', true, 'repetido', true);
  end if;

  update sancocore.profiles set nome = null, excluido_em = now() where id = p_user;
  delete from sancocore.produtos_comunidade where membro_id = p_user;
  delete from sancocore.user_roles where user_id = p_user;
  insert into sancocore.solicitacoes_titular (user_id, tipo, atendida_em) values (p_user, 'exclusao', now());
  return jsonb_build_object('ok', true, 'repetido', false);
end;
$$;

-- Conta excluída não compra mais (a sessão é bloqueada no Auth; isto fecha a janela
-- até o token expirar).
create or replace function sancocore.criar_pedido(p_passes integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user      uuid := auth.uid();
  v_preco     sancocore.precos_passe;
  v_id        uuid;
  v_valor     numeric(10,2);
  v_abertos   integer;
begin
  if v_user is null then
    raise exception 'faça login para comprar' using errcode = '28000';
  end if;
  if exists (select 1 from sancocore.profiles where id = v_user and excluido_em is not null) then
    raise exception 'esta conta foi excluída' using errcode = '28000';
  end if;

  select * into v_preco from sancocore.precos_passe where ativo;
  if not found then
    raise exception 'a venda está indisponível no momento' using errcode = 'P0001';
  end if;

  if p_passes is null or p_passes < v_preco.minimo_por_pedido or p_passes > v_preco.maximo_por_pedido then
    raise exception 'escolha entre % e % Títulos de Membro', v_preco.minimo_por_pedido, v_preco.maximo_por_pedido
      using errcode = '22023';
  end if;

  -- Freio contra criação em massa (cada pedido aberto é um link de cobrança).
  -- Trava o perfil antes de contar (revisão do PR #3: chamadas simultâneas).
  perform 1 from sancocore.profiles where id = v_user for update;
  select count(*) into v_abertos from sancocore.pedidos
   where user_id = v_user and status = 'pendente' and created_at > now() - interval '1 hour';
  if v_abertos >= 5 then
    raise exception 'há pedidos demais em aberto; tente de novo em alguns minutos' using errcode = 'P0001';
  end if;

  v_valor := round(p_passes * v_preco.preco_unitario, 2);
  insert into sancocore.pedidos (user_id, preco_id, passes, valor, isentar_taxa)
  values (v_user, v_preco.id, p_passes, v_valor, v_preco.isentar_taxa)
  returning id into v_id;

  return jsonb_build_object('pedidoId', v_id, 'passes', p_passes, 'valor', v_valor);
end;
$$;

revoke execute on function sancocore.registrar_exportacao(), sancocore.anonimizar_conta(uuid)
  from public, anon, authenticated;
grant execute on function sancocore.registrar_exportacao(), sancocore.anonimizar_conta(uuid) to service_role;
grant execute on function sancocore.registrar_exportacao() to authenticated;
