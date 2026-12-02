-- Fechamento da v1: vitrine (ex-Membro some, reprovação com motivo), Storage do
-- acervo, contato, convites de equipe e aceite dos Termos.

\set G   '''99999999-0000-0000-0000-00000000000a'''
\set MOD2 '''99999999-0000-0000-0000-00000000000b'''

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

-- G vira Membro com um pedido pago; MOD2 é moderador.
insert into auth.users (id, email, raw_user_meta_data) values (:G, 'g@teste', '{"nome":"Gil"}'), (:MOD2, 'mod2@teste', '{}');
insert into sancocore.user_roles (user_id, role) values (:MOD2, 'moderator');
insert into sancocore.pedidos (id, user_id, preco_id, passes, valor, isentar_taxa)
  select '94000000-0000-0000-0000-000000000001', :G, id, 2, 5.80, true from sancocore.precos_passe where ativo;
select sancocore.aplicar_status_checkout(jsonb_build_object('tipo','pedido','pedidoId','94000000-0000-0000-0000-000000000001',
         'status','confirmado','valorComDesconto',5.80), gen_random_uuid());

-- 1. Vitrine: cadastro, revisão, reprovação com motivo, edição volta para revisão.
begin;
select teste.como(:G);
set local role authenticated;
insert into sancocore.produtos_comunidade (membro_id, titulo, link_externo)
  values (auth.uid(), 'Mentoria do Gil', 'https://wa.me/5500000000000');
reset role;

select teste.como(:MOD2);
set local role authenticated;
select teste.espera_erro($$update sancocore.produtos_comunidade set status = 'reprovado' where titulo = 'Mentoria do Gil'$$,
                         'produtos_reprovado_tem_motivo');
update sancocore.produtos_comunidade set status = 'reprovado', motivo_reprovacao = 'Falta descrever o que é entregue.'
 where titulo = 'Mentoria do Gil';
do $$ begin
  assert (select revisado_por from sancocore.produtos_comunidade where titulo = 'Mentoria do Gil')
         = '99999999-0000-0000-0000-00000000000b', 'revisado_por é quem moderou';
  assert (select revisado_em is not null from sancocore.produtos_comunidade where titulo = 'Mentoria do Gil'), 'data da revisão';
end $$;
reset role;

select teste.como(:G);
set local role authenticated;
do $$ begin
  assert (select motivo_reprovacao from sancocore.produtos_comunidade) = 'Falta descrever o que é entregue.', 'dono vê o motivo';
end $$;
update sancocore.produtos_comunidade set descricao = 'Uma hora por vídeo, com material.';
do $$ begin
  assert (select status from sancocore.produtos_comunidade) = 'em_revisao', 'edição volta para revisão';
  assert (select motivo_reprovacao from sancocore.produtos_comunidade) is null, 'motivo antigo some';
end $$;
-- o dono não se aprova nem escreve motivo
update sancocore.produtos_comunidade set status = 'publicado', motivo_reprovacao = 'eu mesmo';
do $$ begin
  assert (select status from sancocore.produtos_comunidade) = 'em_revisao', 'dono não aprova';
  assert (select motivo_reprovacao from sancocore.produtos_comunidade) is null, 'dono não escreve motivo';
end $$;
reset role;

select teste.como(:MOD2);
set local role authenticated;
update sancocore.produtos_comunidade set status = 'publicado' where titulo = 'Mentoria do Gil';
reset role;

-- 2. Visitante vê o produto, sem o id do vendedor.
select set_config('request.jwt.claims', '', true);  -- visitante: sem sessão
set local role anon;
do $$ begin
  assert (select count(*) from sancocore.produtos_comunidade where status = 'publicado') = 1, 'publicado aparece';
end $$;
select teste.espera_erro($$select membro_id from sancocore.produtos_comunidade$$, 'permission');
reset role;

-- 3. G desiste (estorno) e volta a Gratuito: o produto some da vitrine pública, sem ser apagado.
update sancocore.pedidos set status = 'estornado' where id = '94000000-0000-0000-0000-000000000001';
insert into sancocore.passes_ledger (user_id, pedido_id, quantidade, tipo)
  values (:G, '94000000-0000-0000-0000-000000000001', -2, 'estorno');
select set_config('request.jwt.claims', '', true);  -- visitante: sem sessão
set local role anon;
do $$ begin
  assert (select count(*) from sancocore.produtos_comunidade) = 0, 'ex-Membro some da vitrine';
end $$;
reset role;
do $$ begin
  assert (select status from sancocore.produtos_comunidade where titulo = 'Mentoria do Gil') = 'publicado', 'registro intacto';
end $$;
select teste.como(:G);
set local role authenticated;
do $$ begin
  assert (select count(*) from sancocore.produtos_comunidade) = 1, 'o dono continua vendo o próprio produto';
end $$;
-- e, Gratuito, não cadastra produto novo
select teste.espera_erro($$insert into sancocore.produtos_comunidade (membro_id, titulo, link_externo)
  values (auth.uid(), 'Outro', 'https://g.example')$$, 'row-level security');
reset role;

-- volta a ser Membro: o produto aprovado volta a aparecer
insert into sancocore.pedidos (id, user_id, preco_id, passes, valor, isentar_taxa, status)
  select '94000000-0000-0000-0000-000000000002', :G, id, 2, 5.80, true, 'pago' from sancocore.precos_passe where ativo;
insert into sancocore.passes_ledger (user_id, pedido_id, quantidade, tipo)
  values (:G, '94000000-0000-0000-0000-000000000002', 2, 'compra');
select set_config('request.jwt.claims', '', true);  -- visitante: sem sessão
set local role anon;
do $$ begin
  assert (select count(*) from sancocore.produtos_comunidade) = 1, 'volta a aparecer quando volta a ser Membro';
end $$;
reset role;
rollback;

-- 4. Storage: bucket privado do Core; políticas só nele; a Mostraí não muda.
do $$ begin
  assert (select public from storage.buckets where id = 'sancocore-acervo') = false, 'bucket privado';
  assert (select allowed_mime_types from storage.buckets where id = 'sancocore-acervo') = array['application/pdf', 'application/epub+zip'],
         'só PDF e EPUB';
  assert (select public from storage.buckets where id = 'criativos'), 'bucket da Mostraí segue público';
  assert (select count(*) from pg_policies where schemaname = 'storage' and policyname not like 'sancocore_%') = 0,
         'nenhuma política nova fora do prefixo do Core';
  assert (select bool_and(qual like '%sancocore-acervo%' or with_check like '%sancocore-acervo%')
            from pg_policies where schemaname = 'storage'), 'toda política do Core se limita ao bucket do Core';
end $$;
begin;
insert into storage.objects (bucket_id, name) values ('sancocore-acervo', 'ebooks/guia.pdf');
select teste.como(:G);
set local role authenticated;
do $$ begin
  assert (select count(*) from storage.objects where bucket_id = 'sancocore-acervo') = 0, 'Membro não lê o bucket direto';
  assert (select count(*) from storage.objects where bucket_id = 'criativos') = 0, 'nem o da Mostraí (sem política para ele)';
end $$;
select teste.espera_erro($$insert into storage.objects (bucket_id, name) values ('sancocore-acervo', 'x.pdf')$$, 'row-level security');
reset role;
insert into sancocore.user_roles (user_id, role) values (:G, 'editor');
select teste.como(:G);
set local role authenticated;
insert into storage.objects (bucket_id, name) values ('sancocore-acervo', 'ebooks/novo.pdf');
do $$ begin
  assert (select count(*) from storage.objects where bucket_id = 'sancocore-acervo') = 2, 'editor vê e sobe';
  assert (select count(*) from storage.objects where bucket_id = 'criativos') = 0, 'editor do Core não vê a Mostraí';
end $$;
select teste.espera_erro($$insert into storage.objects (bucket_id, name) values ('criativos', 'invadido.png')$$, 'row-level security');
delete from storage.objects where name = 'ebooks/novo.pdf';   -- RLS: editor não apaga (0 linhas)
do $$ begin
  assert exists (select 1 from storage.objects where name = 'ebooks/novo.pdf'), 'só admin apaga arquivo do acervo';
end $$;
reset role;
rollback;

-- 5. Contato: qualquer um envia; vira fila humana; limite por e-mail.
begin;
select set_config('request.jwt.claims', '', true);  -- visitante: sem sessão
set local role anon;
select sancocore.enviar_contato('Ana', 'Ana@Exemplo.com', 'Dúvida', 'Como funciona o Título de Membro?');
select teste.espera_erro($$select * from sancocore.mensagens_contato$$, 'permission');
select sancocore.enviar_contato('Ana', 'ana@exemplo.com', 'Dúvida 2', 'Outra.');
select sancocore.enviar_contato('Ana', 'ana@exemplo.com', 'Dúvida 3', 'Mais uma.');
select teste.espera_erro($$select sancocore.enviar_contato('Ana', 'ana@exemplo.com', 'Dúvida 4', 'Quarta.')$$, 'muitas mensagens');
select teste.espera_erro($$select sancocore.enviar_contato('B', 'sem-arroba', 'x', 'y')$$, 'check');
select teste.espera_erro($$select sancocore.enviar_contato('B', 'b@b.co', 'x', '')$$, 'check');
reset role;
do $$ begin
  assert (select count(*) from sancocore.mensagens_contato where email = 'ana@exemplo.com') = 3, 'gravou em minúsculas';
  assert (select count(*) from sancocore.escalonamentos where motivo = 'contato' and fila = 'support') = 3, 'fila humana';
end $$;
rollback;

-- 5b. Excluir a conta apaga as mensagens de contato dela (logada ou pelo e-mail) e a fila.
begin;
update auth.users set email = 'gil@teste.co' where id = :G;
select teste.como(:G);
set local role authenticated;
select sancocore.enviar_contato('Gil', 'outro@teste.co', 'Logado', 'Mensagem logada.');
do $$ begin
  assert (select count(*) from sancocore.mensagens_contato) = 1, 'quem escreveu logado lê a própria (exportação)';
end $$;
reset role;
select set_config('request.jwt.claims', '', true);
set local role anon;
select sancocore.enviar_contato('Gil', 'Gil@Teste.co', 'Sem login', 'Pelo mesmo e-mail da conta.');
select sancocore.enviar_contato('Ana', 'ana@exemplo.com', 'De outra pessoa', 'Fica.');
reset role;
do $$ begin
  assert (sancocore.anonimizar_conta('99999999-0000-0000-0000-00000000000a') ->> 'ok')::boolean, 'anonimizou';
  assert (select count(*) from sancocore.mensagens_contato) = 1, 'só a mensagem de outra pessoa fica';
  assert (select count(*) from sancocore.escalonamentos where motivo = 'contato') = 1, 'a fila acompanha';
end $$;
rollback;

-- 6. Convites: o primeiro admin, antes ou depois do primeiro login.
begin;
do $$ begin
  assert sancocore.conceder_papel_por_email('Dono@Exemplo.com', 'admin') = 'convite_registrado', 'conta ainda não existe';
  assert sancocore.conceder_papel_por_email('dono@exemplo.com', 'admin') = 'convite_registrado', 'idempotente';
end $$;
insert into auth.users (id, email) values ('99999999-0000-0000-0000-00000000000c', 'dono@exemplo.com');
do $$ begin
  assert exists (select 1 from sancocore.user_roles where user_id = '99999999-0000-0000-0000-00000000000c' and role = 'admin'),
         'papel concedido no primeiro login';
  assert (select usado_em is not null from sancocore.convites_equipe where email = 'dono@exemplo.com'), 'convite usado';
  assert sancocore.conceder_papel_por_email('dono@exemplo.com', 'editor') = 'concedido', 'conta existente recebe na hora';
end $$;
set local role authenticated;
select teste.espera_erro($$select sancocore.conceder_papel_por_email('x@x.co', 'admin')$$, 'permission');
reset role;
rollback;

-- 7. Compra exige a versão vigente dos Termos e a grava no pedido.
begin;
select teste.como(:G);
set local role authenticated;
select teste.espera_erro($$select sancocore.criar_pedido(2, null)$$, 'Termos');
select teste.espera_erro($$select sancocore.criar_pedido(2, '0.9')$$, 'Termos');
do $$
declare r jsonb;
begin
  r := sancocore.criar_pedido(2, '1.0');
  assert (select termos_versao from sancocore.pedidos where id = (r ->> 'pedidoId')::uuid) = '1.0', 'versão gravada no pedido';
end $$;
rollback;

drop schema teste cascade;
