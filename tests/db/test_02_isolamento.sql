-- Isolamento no banco compartilhado (decisão do dono, 01/12/2026): o Core mora
-- só no schema `sancocore` e não altera nada da Mostraí (public) nem da TICK.

do $$ begin
  -- Nada do Core no public: tabelas, funções e o tipo papel.
  assert (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'mostrai_existente') = 0,
         'nenhuma tabela do Core no public';
  assert (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname <> 'mostrai_funcao') = 0,
         'nenhuma função do Core no public';
  assert not exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace
                      where n.nspname = 'public' and t.typname = 'papel'), 'tipo papel fora do public';
  -- As tabelas do Core estão no sancocore (12 da base + as das migrations
  -- seguintes), todas com RLS.
  assert (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'sancocore' and c.relkind = 'r') >= 12, 'tabelas no sancocore';
  assert (select bool_and(c.relrowsecurity) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'sancocore' and c.relkind = 'r'), 'RLS em todas';
  -- Os privilégios da Mostraí seguem como estavam.
  assert has_table_privilege('anon', 'public.mostrai_existente', 'select'), 'anon ainda lê a tabela da Mostraí';
  assert has_table_privilege('authenticated', 'public.mostrai_existente', 'select'), 'authenticated idem';
  assert has_function_privilege('anon', 'public.mostrai_funcao()', 'execute'), 'função da Mostraí ainda executável';
  -- service_role alcança o Core (webhook do Checkout e agente).
  assert has_table_privilege('service_role', 'sancocore.passes_ledger', 'insert'), 'service_role grava o ledger';
  assert has_schema_privilege('anon', 'sancocore', 'usage'), 'anon usa o schema (o RLS decide o resto)';
  -- O único objeto fora do schema é o trigger que cria o perfil em auth.users.
  assert (select count(*) from pg_trigger where tgrelid = 'auth.users'::regclass and not tgisinternal) = 1,
         'um trigger em auth.users';
end $$;
