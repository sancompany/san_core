-- Advisors de performance do Supabase depois da migration base (01/12/2026):
-- 1) `auth.uid()` nas políticas era reavaliado por linha (auth_rls_initplan):
--    `(select auth.uid())` vira um initplan avaliado uma vez por consulta. Mesma
--    regra, mesmo resultado.
-- 2) Chaves estrangeiras sem índice (unindexed_foreign_keys).
-- Só o schema `sancocore`.

alter policy perfil_proprio on sancocore.profiles
  using (id = (select auth.uid()) or sancocore.tem_papel('support') or sancocore.tem_papel('admin'));
alter policy perfil_edita_nome on sancocore.profiles
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

alter policy papeis_leitura on sancocore.user_roles
  using (user_id = (select auth.uid()) or sancocore.tem_papel('admin'));

alter policy pedidos_proprios on sancocore.pedidos
  using (user_id = (select auth.uid()) or sancocore.tem_papel('support') or sancocore.tem_papel('admin'));

alter policy extrato_proprio on sancocore.passes_ledger
  using (user_id = (select auth.uid()) or sancocore.tem_papel('support') or sancocore.tem_papel('admin'));

alter policy conteudo_equipe_insere on sancocore.conteudos
  with check ((sancocore.tem_papel('editor') or sancocore.tem_papel('admin'))
              and author_type = 'human' and author_id = (select auth.uid()));

alter policy vitrine_leitura on sancocore.produtos_comunidade
  using (status = 'publicado' or membro_id = (select auth.uid())
         or sancocore.tem_papel('moderator') or sancocore.tem_papel('admin'));
alter policy vitrine_membro_publica on sancocore.produtos_comunidade
  with check (
    membro_id = (select auth.uid())
    and exists (select 1 from sancocore.niveis_config n
                 where n.nivel_id = sancocore.nivel_do_usuario()
                   and (n.permissoes ->> 'vitrine_publicar')::boolean)
  );
alter policy vitrine_edita on sancocore.produtos_comunidade
  using (membro_id = (select auth.uid()) or sancocore.tem_papel('moderator') or sancocore.tem_papel('admin'));
alter policy vitrine_remove on sancocore.produtos_comunidade
  using (membro_id = (select auth.uid()) or sancocore.tem_papel('admin'));

create index conteudos_author_idx            on sancocore.conteudos (author_id);
create index conteudos_nivel_idx             on sancocore.conteudos (nivel_minimo_exigido);
create index escalonamentos_atribuido_idx    on sancocore.escalonamentos (atribuido_a);
create index escalonamentos_user_idx         on sancocore.escalonamentos (user_id);
create index passes_ledger_criado_por_idx    on sancocore.passes_ledger (criado_por);
create index pedidos_preco_idx               on sancocore.pedidos (preco_id);
create index produtos_revisado_por_idx       on sancocore.produtos_comunidade (revisado_por);
create index profiles_nivel_idx              on sancocore.profiles (nivel_atual);
create index user_roles_granted_by_idx       on sancocore.user_roles (granted_by);
