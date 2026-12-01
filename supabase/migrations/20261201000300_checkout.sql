-- Etapa 2 — integração com o San Checkout (contrato v2, API.md do san_checkout).
--
-- Tudo o que mexe em dinheiro ou saldo roda aqui, numa transação por chamada:
--   criar_pedido            membro logado cria o pedido (UUID, mínimo/máximo, preço congelado)
--   pedido_para_checkout    o que o GET /pedido/{id} devolve ao Checkout
--   aplicar_status_checkout webhook e conciliação: muda o pedido e lança no ledger
--   registrar_arrependimento / concluir_arrependimento  direito de 7 dias (CDC art. 49)
--   pedidos_para_conciliar  o que a conciliação diária precisa reconsultar
--
-- As funções de dinheiro são `security definer` e só o `service_role` (a Edge
-- Function sancocore-checkout) executa; o membro só executa criar_pedido.
-- Só o schema `sancocore`.

-- ---------------------------------------------------------------------------
-- Pedido: estado `contestado` (chargeback) e o que o Checkout informou.
-- ---------------------------------------------------------------------------
alter table sancocore.pedidos drop constraint pedidos_status_check;
alter table sancocore.pedidos add constraint pedidos_status_check
  check (status in ('pendente', 'pago', 'cancelado', 'estornado', 'contestado'));
alter table sancocore.pedidos
  add column metodo_pagamento text,
  add column valor_cobrado    numeric(10,2),
  add column atualizado_em    timestamptz not null default now();

alter table sancocore.webhook_eventos add column resultado text;

-- Estorno também debita quando o pedido foi contestado (chargeback).
create or replace function sancocore.lancamento_confere_pedido()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_pedido sancocore.pedidos;
begin
  if new.tipo in ('compra', 'estorno') then
    select * into v_pedido from sancocore.pedidos where id = new.pedido_id;
    if v_pedido.user_id <> new.user_id then
      raise exception 'lançamento de outra conta: pedido %', new.pedido_id;
    end if;
    if abs(new.quantidade) <> v_pedido.passes then
      raise exception 'quantidade % não bate com os % passes do pedido %',
        new.quantidade, v_pedido.passes, new.pedido_id;
    end if;
    if new.tipo = 'compra' and v_pedido.status <> 'pago' then
      raise exception 'compra exige pedido pago: pedido % está %', new.pedido_id, v_pedido.status;
    end if;
    if new.tipo = 'estorno' and v_pedido.status not in ('estornado', 'contestado') then
      raise exception 'estorno exige pedido estornado: pedido % está %', new.pedido_id, v_pedido.status;
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Arrependimento (CDC art. 49): um por pedido, rastreável.
-- ---------------------------------------------------------------------------
create table sancocore.arrependimentos (
  id             uuid primary key default gen_random_uuid(),
  pedido_id      uuid not null unique references sancocore.pedidos (id),
  user_id        uuid not null references sancocore.profiles (id) on delete restrict,
  solicitado_em  timestamptz not null default now(),
  status         text not null default 'solicitado'
                 check (status in ('solicitado', 'concluido', 'aguardando_pagador', 'falhou')),
  resposta       jsonb,
  atualizado_em  timestamptz not null default now()
);
create index arrependimentos_user_idx on sancocore.arrependimentos (user_id);

alter table sancocore.arrependimentos enable row level security;
revoke all on sancocore.arrependimentos from anon, authenticated;
grant all on sancocore.arrependimentos to service_role;
grant select on sancocore.arrependimentos to authenticated;
create policy arrependimento_proprio on sancocore.arrependimentos for select
  using (user_id = (select auth.uid()) or sancocore.tem_papel('support') or sancocore.tem_papel('admin'));

-- ---------------------------------------------------------------------------
-- Fila humana: uma linha por fato (não duplica se o mesmo evento voltar).
-- ---------------------------------------------------------------------------
create function sancocore.escalonar(p_motivo text, p_pedido uuid, p_user uuid, p_resumo text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from sancocore.escalonamentos
                  where origem_tabela = 'pedidos' and origem_id = p_pedido::text
                    and resumo = p_resumo and status <> 'resolvido') then
    insert into sancocore.escalonamentos (motivo, origem_tabela, origem_id, user_id, fila, resumo)
    values (p_motivo, 'pedidos', p_pedido::text, p_user, 'support', p_resumo);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- criar_pedido: o único caminho para o membro criar pedido.
-- ---------------------------------------------------------------------------
create function sancocore.criar_pedido(p_passes integer)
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

  select * into v_preco from sancocore.precos_passe where ativo;
  if not found then
    raise exception 'a venda está indisponível no momento' using errcode = 'P0001';
  end if;

  if p_passes is null or p_passes < v_preco.minimo_por_pedido or p_passes > v_preco.maximo_por_pedido then
    raise exception 'escolha entre % e % Títulos de Membro', v_preco.minimo_por_pedido, v_preco.maximo_por_pedido
      using errcode = '22023';
  end if;

  -- Freio contra criação em massa (cada pedido aberto é um link de cobrança).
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

-- ---------------------------------------------------------------------------
-- pedido_para_checkout: corpo do GET /pedido/{id} (API.md §4.1). null = 404.
-- ---------------------------------------------------------------------------
create function sancocore.pedido_para_checkout(p_pedido uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_pedido  sancocore.pedidos;
  v_nome    text;
  v_email   text;
  v_pagador jsonb;
begin
  select * into v_pedido from sancocore.pedidos where id = p_pedido;
  if not found then
    return null;
  end if;
  select p.nome, u.email into v_nome, v_email
    from sancocore.profiles p join auth.users u on u.id = p.id
   where p.id = v_pedido.user_id;

  v_pagador := jsonb_strip_nulls(jsonb_build_object('nome', v_nome, 'email', v_email));

  return jsonb_build_object(
    'pedidoId',         v_pedido.id,
    'tipo',             'compra_unica',
    -- pago e cancelado fazem o Checkout recusar cobrar (409); estornado e
    -- contestado também não podem ser cobrados de novo.
    'status',           case v_pedido.status when 'pendente' then 'pendente'
                                             when 'pago' then 'pago'
                                             else 'cancelado' end,
    'descricao',        'San & Co. Core — Títulos de Membro',
    'itens',            jsonb_build_array(jsonb_build_object(
                          'nome', 'Título de Membro',
                          'quantidade', v_pedido.passes,
                          -- do próprio pedido (congelado), não da tabela de preços
                          'valorUnitario', round(v_pedido.valor / v_pedido.passes, 2))),
    'valorCheio',       v_pedido.valor,
    'desconto',         0,
    'valorComDesconto', v_pedido.valor,
    'frete',            0,
    'taxaDoProjeto',    0,
    'isentarTaxa',      v_pedido.isentar_taxa,
    'contratanteLogoUrl', 'https://sancocore.com.br/assets/logo/logo-sanco.png'
  ) || case when v_pagador = '{}'::jsonb then '{}'::jsonb else jsonb_build_object('pagador', v_pagador) end;
end;
$$;

-- ---------------------------------------------------------------------------
-- aplicar_status_checkout: webhook (com eventoId) e conciliação (sem).
--
-- Idempotente em dois níveis: o mesmo eventoId não é processado duas vezes
-- (webhook_eventos), e cada transição só acontece a partir do estado certo —
-- a conciliação e o webhook podem trazer o mesmo fato sem duplicar nada.
-- Devolve uma palavra que diz o que aconteceu (vai para o log e para o teste).
-- ---------------------------------------------------------------------------
create function sancocore.aplicar_status_checkout(p_evento jsonb, p_evento_id uuid default null, p_origem text default 'webhook')
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_pedido     sancocore.pedidos;
  v_id         uuid;
  v_status     text := p_evento ->> 'status';
  v_charge     text := p_evento ->> 'chargeId';
  v_quando     timestamptz := coalesce((p_evento ->> 'ocorridoEm')::timestamptz, now());
  v_valor      numeric := (p_evento ->> 'valorComDesconto')::numeric;
  v_resultado  text;
begin
  if p_evento_id is not null then
    insert into sancocore.webhook_eventos (evento_id, payload)
    values (p_evento_id, p_evento)
    on conflict (evento_id) do nothing;
    if not found then
      return 'duplicado';
    end if;
  end if;

  -- Só pedido avulso: este projeto não vende assinatura.
  if coalesce(p_evento ->> 'tipo', 'pedido') <> 'pedido' then
    v_resultado := 'ignorado_tipo';
  else
    begin
      v_id := (p_evento ->> 'pedidoId')::uuid;
    exception when invalid_text_representation then
      v_id := null;
    end;
    select * into v_pedido from sancocore.pedidos where id = v_id for update;

    if not found then
      v_resultado := 'pedido_desconhecido';
    elsif v_valor is not null and v_valor <> v_pedido.valor then
      -- O Checkout cobra o que o GET /pedido devolveu; divergência é bug ou adulteração.
      perform sancocore.escalonar('pagamento', v_pedido.id, v_pedido.user_id,
        format('Valor divergente no evento %s: Checkout %s, pedido %s. Nada foi creditado.', v_status, v_valor, v_pedido.valor));
      v_resultado := 'valor_divergente';
    else
      case v_status
      when 'confirmado' then
        if v_pedido.status in ('pendente', 'cancelado') then
          -- cancelado → pago: o dinheiro entrou depois (ex.: Pix pago após um
          -- "vencido" de outra cobrança). Quem pagou recebe.
          update sancocore.pedidos
             set status = 'pago', pago_em = v_quando, charge_id = coalesce(v_charge, charge_id),
                 metodo_pagamento = p_evento ->> 'metodoPagamento',
                 valor_cobrado = (p_evento ->> 'valorCobrado')::numeric, atualizado_em = now()
           where id = v_pedido.id;
          insert into sancocore.passes_ledger (user_id, pedido_id, quantidade, tipo, referencia_pagamento)
          values (v_pedido.user_id, v_pedido.id, v_pedido.passes, 'compra', v_charge);
          v_resultado := 'creditado';
        elsif v_pedido.status = 'pago' then
          v_resultado := 'ja_pago';
        else
          perform sancocore.escalonar('pagamento', v_pedido.id, v_pedido.user_id,
            format('Confirmação recebida com o pedido %s. Nada foi creditado.', v_pedido.status));
          v_resultado := 'escalonado';
        end if;
        if coalesce((p_evento ->> 'pagamentoDuplicado')::boolean, false) then
          perform sancocore.escalonar('reembolso', v_pedido.id, v_pedido.user_id,
            format('Pagamento em duplicidade (%s). Os Títulos foram creditados uma vez; devolver a cobrança que sobra.',
                   p_evento -> 'duplicadoCom'));
        end if;

      when 'estornado', 'chargeback' then
        if v_pedido.status = 'pago' then
          update sancocore.pedidos
             set status = case v_status when 'estornado' then 'estornado' else 'contestado' end,
                 atualizado_em = now()
           where id = v_pedido.id;
          insert into sancocore.passes_ledger (user_id, pedido_id, quantidade, tipo, referencia_pagamento)
          values (v_pedido.user_id, v_pedido.id, -v_pedido.passes, 'estorno', v_charge);
          v_resultado := 'debitado';
        elsif v_pedido.status in ('pendente', 'cancelado') then
          update sancocore.pedidos set status = 'estornado', atualizado_em = now() where id = v_pedido.id;
          v_resultado := 'encerrado_sem_credito';
        else
          v_resultado := 'ja_revertido';
        end if;
        if v_status = 'chargeback' then
          perform sancocore.escalonar('pagamento', v_pedido.id, v_pedido.user_id,
            'Chargeback: o portador contestou a compra. Acesso revertido; a disputa corre fora do Checkout.');
        end if;
        update sancocore.arrependimentos set status = 'concluido', atualizado_em = now()
         where pedido_id = v_pedido.id and v_status = 'estornado';

      when 'recusado', 'vencido' then
        if v_pedido.status = 'pendente' then
          update sancocore.pedidos set status = 'cancelado', atualizado_em = now() where id = v_pedido.id;
          v_resultado := 'cancelado';
        else
          v_resultado := 'sem_efeito';
        end if;

      when 'estornado_parcialmente' then
        perform sancocore.escalonar('reembolso', v_pedido.id, v_pedido.user_id,
          format('Estorno parcial de %s. Os Títulos não foram ajustados: decidir à mão.', p_evento ->> 'valorEstornado'));
        v_resultado := 'escalonado';

      when 'pendente' then
        if v_pedido.status = 'pago' then
          perform sancocore.escalonar('pagamento', v_pedido.id, v_pedido.user_id,
            'Baixa desfeita na Asaas: o pagamento voltou a pendente com os Títulos já creditados.');
          v_resultado := 'escalonado';
        else
          v_resultado := 'sem_efeito';
        end if;

      when 'estorno_solicitado' then
        update sancocore.arrependimentos set status = 'aguardando_pagador', atualizado_em = now()
         where pedido_id = v_pedido.id and status = 'solicitado';
        v_resultado := 'sem_efeito';

      else
        -- em_analise, estorno_negado e qualquer status novo: não muda nada (API.md §10).
        v_resultado := 'sem_efeito';
      end case;
    end if;
  end if;

  if p_evento_id is not null then
    update sancocore.webhook_eventos set processado_em = now(), resultado = p_origem || ':' || v_resultado
     where evento_id = p_evento_id;
  end if;
  return v_resultado;
end;
$$;

-- ---------------------------------------------------------------------------
-- Arrependimento: registrar (antes de pedir o estorno) e concluir (depois).
-- ---------------------------------------------------------------------------
create function sancocore.registrar_arrependimento(p_user uuid, p_pedido uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_pedido  sancocore.pedidos;
  v_arr     sancocore.arrependimentos;
begin
  select * into v_pedido from sancocore.pedidos where id = p_pedido and user_id = p_user for update;
  if not found then
    return jsonb_build_object('ok', false, 'codigo', 'pedido_nao_encontrado');
  end if;

  select * into v_arr from sancocore.arrependimentos where pedido_id = p_pedido;
  if found then
    -- Repetição: devolve o que já existe (o estorno usa a mesma chave de idempotência).
    return jsonb_build_object('ok', true, 'id', v_arr.id, 'status', v_arr.status, 'repetido', true);
  end if;

  if v_pedido.status <> 'pago' then
    return jsonb_build_object('ok', false, 'codigo', 'pedido_nao_pago', 'status', v_pedido.status);
  end if;
  if v_pedido.pago_em < now() - interval '7 days' then
    return jsonb_build_object('ok', false, 'codigo', 'fora_do_prazo', 'pagoEm', v_pedido.pago_em);
  end if;

  insert into sancocore.arrependimentos (pedido_id, user_id) values (p_pedido, p_user)
  returning * into v_arr;
  return jsonb_build_object('ok', true, 'id', v_arr.id, 'status', v_arr.status, 'repetido', false);
end;
$$;

create function sancocore.concluir_arrependimento(p_id uuid, p_status text, p_resposta jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_arr sancocore.arrependimentos;
begin
  update sancocore.arrependimentos
     set status = p_status, resposta = p_resposta, atualizado_em = now()
   where id = p_id and status <> 'concluido'
  returning * into v_arr;
  if found and p_status = 'falhou' then
    -- O direito de arrependimento não espera: o estorno passa a ser humano.
    perform sancocore.escalonar('reembolso', v_arr.pedido_id, v_arr.user_id,
      format('Arrependimento (CDC art. 49) pedido em %s e o estorno automático falhou: %s. Estornar pelo painel e responder ao membro.',
             to_char(v_arr.solicitado_em at time zone 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI'),
             coalesce(p_resposta ->> 'erro', p_resposta::text)));
  end if;
end;
$$;

-- Arrependimentos cujo estorno ficou no meio (Checkout fora do ar, 5xx, 429):
-- a conciliação repete com a mesma chave de idempotência. Depois de 24 h sem
-- concluir, vai também para a fila humana (o prazo legal de devolução corre).
create function sancocore.arrependimentos_para_reprocessar()
returns table (id uuid, pedido_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
  v_arr sancocore.arrependimentos;
begin
  for v_arr in
    select * from sancocore.arrependimentos a
     where a.status = 'solicitado' and a.solicitado_em < now() - interval '24 hours'
  loop
    perform sancocore.escalonar('reembolso', v_arr.pedido_id, v_arr.user_id,
      'Arrependimento (CDC art. 49) sem estorno concluído há mais de 24 h. Conferir no painel do Checkout.');
  end loop;
  return query
    select a.id, a.pedido_id from sancocore.arrependimentos a
     where a.status = 'solicitado' and a.atualizado_em < now() - interval '5 minutes'
     order by a.solicitado_em
     limit 20;
end;
$$;

-- ---------------------------------------------------------------------------
-- Conciliação diária: pedidos ainda pendentes (o webhook pode ter se perdido).
-- ---------------------------------------------------------------------------
create function sancocore.pedidos_para_conciliar(p_limite integer default 50)
returns table (pedido_id uuid, criado_em timestamptz)
language sql stable security definer set search_path = '' as $$
  select id, created_at from sancocore.pedidos
   where status = 'pendente' and created_at < now() - interval '15 minutes'
   order by created_at
   limit least(greatest(p_limite, 1), 200);
$$;

-- Pendente há mais de 2 dias e sem nenhuma cobrança gerada: ninguém pagou.
create function sancocore.encerrar_pedido_abandonado(p_pedido uuid)
returns boolean language sql security definer set search_path = '' as $$
  update sancocore.pedidos set status = 'cancelado', atualizado_em = now()
   where id = p_pedido and status = 'pendente' and created_at < now() - interval '2 days'
  returning true;
$$;

-- ---------------------------------------------------------------------------
-- Privilégios: só criar_pedido é do membro; o resto é do service_role.
-- ---------------------------------------------------------------------------
revoke execute on function
  sancocore.escalonar(text, uuid, uuid, text),
  sancocore.criar_pedido(integer),
  sancocore.pedido_para_checkout(uuid),
  sancocore.aplicar_status_checkout(jsonb, uuid, text),
  sancocore.registrar_arrependimento(uuid, uuid),
  sancocore.concluir_arrependimento(uuid, text, jsonb),
  sancocore.pedidos_para_conciliar(integer),
  sancocore.encerrar_pedido_abandonado(uuid),
  sancocore.arrependimentos_para_reprocessar()
from public, anon, authenticated;

grant execute on function
  sancocore.escalonar(text, uuid, uuid, text),
  sancocore.criar_pedido(integer),
  sancocore.pedido_para_checkout(uuid),
  sancocore.aplicar_status_checkout(jsonb, uuid, text),
  sancocore.registrar_arrependimento(uuid, uuid),
  sancocore.concluir_arrependimento(uuid, text, jsonb),
  sancocore.pedidos_para_conciliar(integer),
  sancocore.encerrar_pedido_abandonado(uuid),
  sancocore.arrependimentos_para_reprocessar()
to service_role;

grant execute on function sancocore.criar_pedido(integer) to authenticated;
