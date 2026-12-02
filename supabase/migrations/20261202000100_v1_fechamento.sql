-- Fechamento da v1 (decisões do dono, 02/12/2026; docs/mapa-telas.md).
--
--  1. Vitrine: produto reprovado tem motivo; produto de quem deixou de ser Membro
--     some da vitrine pública sem ser apagado, e volta se a pessoa voltar a ser Membro.
--  2. Storage: bucket privado `sancocore-acervo` (exceção aprovada, CONSTRAINTS §4),
--     com políticas presas a esse bucket — nada muda no bucket nem nas regras da Mostraí.
--  3. Contato: mensagens gravadas e enviadas à fila humana, com limite contra abuso.
--  4. Equipe: convites por e-mail e concessão de papel (o primeiro admin, sem SQL de id).
--  5. Compra: `criar_pedido` exige a versão vigente dos Termos, gravada no pedido.

-- ---------------------------------------------------------------------------
-- 1. Vitrine
-- ---------------------------------------------------------------------------
alter table sancocore.produtos_comunidade drop constraint produtos_comunidade_status_check;
alter table sancocore.produtos_comunidade
  add constraint produtos_comunidade_status_check
    check (status in ('em_revisao', 'publicado', 'reprovado', 'removido')),
  add column motivo_reprovacao text check (char_length(motivo_reprovacao) <= 500),
  add column revisado_em timestamptz,
  add constraint produtos_reprovado_tem_motivo
    check (status not in ('reprovado', 'removido') or motivo_reprovacao is not null);

-- O dono do produto ainda é Membro (e a conta não foi excluída)? Lido pela política
-- de leitura pública; security definer porque quem lê a vitrine não lê `profiles`.
create function sancocore.membro_ativo(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select p.nivel_atual >= 1 and p.excluido_em is null
                     from sancocore.profiles p where p.id = p_user), false);
$$;

alter policy vitrine_leitura on sancocore.produtos_comunidade
  using ((status = 'publicado' and sancocore.membro_ativo(membro_id))
         or membro_id = (select auth.uid())
         or sancocore.tem_papel('moderator') or sancocore.tem_papel('admin'));

-- Quem visita a vitrine não vê o id do vendedor (ele só serviria para sondar contas).
revoke select on sancocore.produtos_comunidade from anon;
grant select (id, titulo, descricao, preco_exibido, link_externo, status, created_at, updated_at)
  on sancocore.produtos_comunidade to anon;
grant update (motivo_reprovacao) on sancocore.produtos_comunidade to authenticated;

-- Dono editando volta para revisão e perde o motivo antigo; só equipe decide status.
create or replace function sancocore.produto_editado()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if current_user in ('anon', 'authenticated')
     and not (sancocore.tem_papel('moderator') or sancocore.tem_papel('admin')) then
    new.membro_id    := old.membro_id;
    new.revisado_por := old.revisado_por;
    new.revisado_em  := old.revisado_em;
    if old.status = 'removido' then
      new.status := 'removido';
      new.motivo_reprovacao := old.motivo_reprovacao;
    else
      new.status := 'em_revisao';
      new.motivo_reprovacao := null;
    end if;
  elsif new.status is distinct from old.status then
    new.revisado_em  := now();
    new.revisado_por := coalesce(auth.uid(), new.revisado_por);
    if new.status in ('em_revisao', 'publicado') then
      new.motivo_reprovacao := null;
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Storage do acervo
-- ---------------------------------------------------------------------------
-- Privado. O Membro não lê o bucket direto: o link de 5 minutos sai da Edge Function
-- sancocore-conta, que antes pergunta ao banco COM o token do Membro (RLS por nível).
-- A equipe (editor, admin) sobe e confere os arquivos pela tela do admin.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sancocore-acervo', 'sancocore-acervo', false, 52428800,
        array['application/pdf', 'application/epub+zip'])
on conflict (id) do nothing;

create policy sancocore_acervo_equipe_le on storage.objects for select to authenticated
  using (bucket_id = 'sancocore-acervo' and (sancocore.tem_papel('editor') or sancocore.tem_papel('admin')));
create policy sancocore_acervo_equipe_sobe on storage.objects for insert to authenticated
  with check (bucket_id = 'sancocore-acervo' and (sancocore.tem_papel('editor') or sancocore.tem_papel('admin')));
create policy sancocore_acervo_equipe_troca on storage.objects for update to authenticated
  using (bucket_id = 'sancocore-acervo' and (sancocore.tem_papel('editor') or sancocore.tem_papel('admin')))
  with check (bucket_id = 'sancocore-acervo');
create policy sancocore_acervo_admin_remove on storage.objects for delete to authenticated
  using (bucket_id = 'sancocore-acervo' and sancocore.tem_papel('admin'));

-- ---------------------------------------------------------------------------
-- 3. Contato
-- ---------------------------------------------------------------------------
alter table sancocore.escalonamentos drop constraint escalonamentos_motivo_check;
alter table sancocore.escalonamentos add constraint escalonamentos_motivo_check
  check (motivo in ('pagamento', 'reembolso', 'conflito', 'bug', 'contato', 'outro'));

create table sancocore.mensagens_contato (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references sancocore.profiles (id) on delete set null,
  nome        text not null check (char_length(nome) between 1 and 120),
  email       text not null check (char_length(email) <= 200 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  assunto     text not null check (char_length(assunto) between 1 and 150),
  mensagem    text not null check (char_length(mensagem) between 1 and 4000),
  status      text not null default 'nova' check (status in ('nova', 'respondida', 'arquivada')),
  created_at  timestamptz not null default now()
);
create index mensagens_contato_email_idx on sancocore.mensagens_contato (lower(email), created_at);

alter table sancocore.mensagens_contato enable row level security;
revoke all on sancocore.mensagens_contato from anon, authenticated;
grant all on sancocore.mensagens_contato to service_role;
grant select on sancocore.mensagens_contato to authenticated;
grant update (status) on sancocore.mensagens_contato to authenticated;
-- A equipe de atendimento lê tudo; quem escreveu logado lê as próprias (exportação LGPD).
create policy contato_equipe_le on sancocore.mensagens_contato for select
  using (user_id = (select auth.uid()) or sancocore.tem_papel('support') or sancocore.tem_papel('admin'));
create policy contato_equipe_atende on sancocore.mensagens_contato for update
  using (sancocore.tem_papel('support') or sancocore.tem_papel('admin'));

-- Única porta de escrita. Limite: 3 por e-mail por hora e 100 no total por hora.
create function sancocore.enviar_contato(p_nome text, p_email text, p_assunto text, p_mensagem text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_id    uuid;
  v_email text := lower(trim(p_email));
begin
  if (select count(*) from sancocore.mensagens_contato
       where lower(email) = v_email and created_at > now() - interval '1 hour') >= 3
     or (select count(*) from sancocore.mensagens_contato where created_at > now() - interval '1 hour') >= 100 then
    raise exception 'muitas mensagens em pouco tempo; tente de novo mais tarde' using errcode = 'P0001';
  end if;

  insert into sancocore.mensagens_contato (user_id, nome, email, assunto, mensagem)
  values (auth.uid(), trim(p_nome), v_email, trim(p_assunto), trim(p_mensagem))
  returning id into v_id;

  insert into sancocore.escalonamentos (motivo, origem_tabela, origem_id, user_id, fila, resumo)
  values ('contato', 'mensagens_contato', v_id::text, auth.uid(), 'support',
          format('Contato: %s', left(trim(p_assunto), 120)));
  return jsonb_build_object('ok', true);
end;
$$;

-- Excluir a conta também apaga as mensagens de contato dela (logada ou pelo mesmo
-- e-mail) e os itens da fila humana que apontavam para elas.
create or replace function sancocore.anonimizar_conta(p_user uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_perfil sancocore.profiles;
  v_email  text;
begin
  select * into v_perfil from sancocore.profiles where id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'codigo', 'conta_nao_encontrada');
  end if;
  if v_perfil.excluido_em is not null then
    return jsonb_build_object('ok', true, 'repetido', true);
  end if;
  select lower(email) into v_email from auth.users where id = p_user;

  delete from sancocore.escalonamentos e
   where e.origem_tabela = 'mensagens_contato'
     and e.origem_id in (select m.id::text from sancocore.mensagens_contato m
                          where m.user_id = p_user or lower(m.email) = v_email);
  delete from sancocore.mensagens_contato where user_id = p_user or lower(email) = v_email;

  update sancocore.profiles set nome = null, excluido_em = now() where id = p_user;
  delete from sancocore.produtos_comunidade where membro_id = p_user;
  delete from sancocore.user_roles where user_id = p_user;
  delete from sancocore.convites_equipe where email = v_email;
  insert into sancocore.solicitacoes_titular (user_id, tipo, atendida_em) values (p_user, 'exclusao', now());
  return jsonb_build_object('ok', true, 'repetido', false);
end;
$$;
revoke execute on function sancocore.anonimizar_conta(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Equipe: convites e concessão por e-mail
-- ---------------------------------------------------------------------------
create table sancocore.convites_equipe (
  email      text not null check (email = lower(email)),
  papel      sancocore.papel not null,
  criado_em  timestamptz not null default now(),
  usado_em   timestamptz,
  primary key (email, papel)
);
alter table sancocore.convites_equipe enable row level security;
revoke all on sancocore.convites_equipe from anon, authenticated;
grant all on sancocore.convites_equipe to service_role;
grant select, insert, delete on sancocore.convites_equipe to authenticated;
create policy convites_admin on sancocore.convites_equipe for all
  using (sancocore.tem_papel('admin')) with check (sancocore.tem_papel('admin'));

-- Concede já, se a conta existe; senão deixa o convite, usado no primeiro login.
create function sancocore.conceder_papel_por_email(p_email text, p_papel sancocore.papel)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(trim(p_email));
  v_user  uuid;
begin
  select id into v_user from auth.users where lower(email) = v_email;
  if v_user is not null and exists (select 1 from sancocore.profiles where id = v_user) then
    insert into sancocore.user_roles (user_id, role) values (v_user, p_papel) on conflict do nothing;
    return 'concedido';
  end if;
  insert into sancocore.convites_equipe (email, papel) values (v_email, p_papel) on conflict do nothing;
  return 'convite_registrado';
end;
$$;

-- O perfil nasce com a conta e já recebe os papéis convidados para aquele e-mail.
create or replace function sancocore.criar_perfil()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into sancocore.profiles (id, nome)
  values (new.id, nullif(new.raw_user_meta_data ->> 'nome', ''));

  insert into sancocore.user_roles (user_id, role)
  select new.id, c.papel from sancocore.convites_equipe c
   where c.email = lower(new.email) and c.usado_em is null
  on conflict do nothing;
  update sancocore.convites_equipe set usado_em = now()
   where email = lower(new.email) and usado_em is null;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Aceite dos Termos na compra
-- ---------------------------------------------------------------------------
alter table sancocore.pedidos add column termos_versao text;

-- Versão vigente dos Termos de Uso e da Política (termos.html, privacidade.html).
-- Mudou o texto? Nova versão aqui, na página e em js/config.js, na mesma tarefa.
create function sancocore.versao_termos()
returns text language sql immutable set search_path = '' as $$ select '1.0' $$;

drop function sancocore.criar_pedido(integer);
create function sancocore.criar_pedido(p_passes integer, p_termos_versao text)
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
  if p_termos_versao is distinct from sancocore.versao_termos() then
    raise exception 'aceite a versão atual dos Termos de Uso e da Política de Privacidade (recarregue a página)'
      using errcode = '22023';
  end if;

  select * into v_preco from sancocore.precos_passe where ativo;
  if not found then
    raise exception 'a venda está indisponível no momento' using errcode = 'P0001';
  end if;

  if p_passes is null or p_passes < v_preco.minimo_por_pedido or p_passes > v_preco.maximo_por_pedido then
    raise exception 'escolha entre % e % Títulos de Membro', v_preco.minimo_por_pedido, v_preco.maximo_por_pedido
      using errcode = '22023';
  end if;

  -- Freio contra criação em massa; trava o perfil antes de contar (revisão do PR #3).
  perform 1 from sancocore.profiles where id = v_user for update;
  select count(*) into v_abertos from sancocore.pedidos
   where user_id = v_user and status = 'pendente' and created_at > now() - interval '1 hour';
  if v_abertos >= 5 then
    raise exception 'há pedidos demais em aberto; tente de novo em alguns minutos' using errcode = 'P0001';
  end if;

  v_valor := round(p_passes * v_preco.preco_unitario, 2);
  insert into sancocore.pedidos (user_id, preco_id, passes, valor, isentar_taxa, termos_versao)
  values (v_user, v_preco.id, p_passes, v_valor, v_preco.isentar_taxa, p_termos_versao)
  returning id into v_id;

  return jsonb_build_object('pedidoId', v_id, 'passes', p_passes, 'valor', v_valor);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privilégios
-- ---------------------------------------------------------------------------
revoke execute on function
  sancocore.membro_ativo(uuid), sancocore.enviar_contato(text, text, text, text),
  sancocore.conceder_papel_por_email(text, sancocore.papel), sancocore.versao_termos(),
  sancocore.criar_pedido(integer, text)
from public, anon, authenticated;
grant execute on function
  sancocore.membro_ativo(uuid), sancocore.enviar_contato(text, text, text, text),
  sancocore.conceder_papel_por_email(text, sancocore.papel), sancocore.versao_termos(),
  sancocore.criar_pedido(integer, text)
to service_role;
grant execute on function sancocore.membro_ativo(uuid), sancocore.versao_termos(),
  sancocore.enviar_contato(text, text, text, text) to anon, authenticated;
grant execute on function sancocore.criar_pedido(integer, text) to authenticated;
