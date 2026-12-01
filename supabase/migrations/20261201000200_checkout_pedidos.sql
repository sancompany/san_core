-- Etapa 2 — Checkout: pedido de Títulos (passes), webhook do San Checkout,
-- arrependimento de 7 dias e conciliação. Só o schema `sancocore`.
--
-- O dinheiro nunca é decidido pelo navegador:
--   · criar_pedido (cliente logado) congela preço, quantidade e valor;
--   · processar_evento_checkout (só service_role, chamado pela Edge Function
--     depois de conferir a assinatura HMAC) é a ÚNICA porta que credita ou
--     estorna Títulos — numa transação, idempotente pelo eventoId;
--   · registrar_arrependimento (só service_role) confere dono, status e prazo
--     antes de a Edge Function pedir o estorno ao Checkout.
-- O que foge da regra (valor que não bate, pagamento duplicado, estorno
-- parcial, contestação) vira `escalonamentos` para gente: o agente e o código
-- não decidem dinheiro (CONSTRAINTS §2).

-- Pedido estornado não volta a ser cobrado (o Checkout recusa `cancelado`).
alter table sancocore.pedidos add column estornado_em timestamptz;
alter table sancocore.pedidos add column metodo_pagamento text;

-- ---------------------------------------------------------------------------
-- Arrependimento (CDC art. 49): um pedido por linha, pedido pelo próprio dono.
-- ---------------------------------------------------------------------------
create table sancocore.arrependimentos (
  pedido_id      uuid primary key references sancocore.pedidos (id) on delete restrict,
  user_id        uuid not null references sancocore.profiles (id) on delete restrict,
  solicitado_em  timestamptz not null default now(),
  status         text not null default 'solicitado'
                 check (status in ('solicitado', 'estornado', 'falhou', 'em_analise')),
  resposta       jsonb,
  atualizado_em  timestamptz not null default now()
);
create index arrependimentos_user_idx on sancocore.arrependimentos (user_id);

alter table sancocore.arrependimentos enable row level security;
revoke all on sancocore.arrependimentos from anon, authenticated;
grant select on sancocore.arrependimentos to authenticated;
grant all on sancocore.arrependimentos to service_role;
create policy arrependimento_proprio on sancocore.arrependimentos for select
  using (user_id = (select auth.uid()) or sancocore.tem_papel('support') or sancocore.tem_papel('admin'));

-- ---------------------------------------------------------------------------
-- 1. Criar o pedido (cliente logado). Devolve o UUID que vai no link.
-- ---------------------------------------------------------------------------
create function sancocore.criar_pedido(p_quantidade integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user  uuid := auth.uid();
  v_preco sancocore.precos_passe;
  v_id    uuid;
begin
  if v_user is null then
    raise exception 'entre na sua conta para comprar' using errcode = '42501';
  end if;
  select * into v_preco from sancocore.precos_passe where ativo;
  if not found then
    raise exception 'venda indisponível no momento' using errcode = 'P0001';
  end if;
  if p_quantidade is null or p_quantidade < v_preco.minimo_por_pedido
     or p_quantidade > v_preco.maximo_por_pedido then
    raise exception 'quantidade entre % e % Títulos', v_preco.minimo_por_pedido, v_preco.maximo_por_pedido
      using errcode = '22023';
  end if;
  -- Freio contra pedido em massa: o pedido aberto não custa nada para quem cria.
  if (select count(*) from sancocore.pedidos
       where user_id = v_user and status = 'pendente' and created_at > now() - interval '24 hours') >= 10 then
    raise exception 'muitos pedidos em aberto — conclua ou espere um dos anteriores' using errcode = '54000';
  end if;
  insert into sancocore.pedidos (user_id, preco_id, passes, valor, isentar_taxa)
  values (v_user, v_preco.id, p_quantidade, p_quantidade * v_preco.preco_unitario, v_preco.isentar_taxa)
  returning id into v_id;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. O que o Checkout cobra (GET /pedido/{id}). Só service_role.
--    `cancelado` também para estornado: o Checkout recusa cobrar os dois.
-- ---------------------------------------------------------------------------
create function sancocore.pedido_para_checkout(p_pedido uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'pedidoId',  p.id,
    'status',    case p.status when 'pago' then 'pago' when 'pendente' then 'pendente' else 'cancelado' end,
    'passes',    p.passes,
    'valor',     p.valor,
    'valorUnitario', pr.preco_unitario,
    'isentarTaxa', p.isentar_taxa,
    'nome',      pf.nome,
    'email',     u.email
  )
  from sancocore.pedidos p
  join sancocore.precos_passe pr on pr.id = p.preco_id
  join sancocore.profiles pf on pf.id = p.user_id
  join auth.users u on u.id = p.user_id
  where p.id = p_pedido;
$$;

-- ---------------------------------------------------------------------------
-- 3. Webhook (ou conciliação) do Checkout. Só service_role, depois do HMAC.
--    Idempotente: o mesmo eventoId responde 'repetido'; um fato repetido com
--    outro eventoId não credita duas vezes (unique (pedido_id, tipo) no ledger).
-- ---------------------------------------------------------------------------
create function sancocore.processar_evento_checkout(p_evento jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_evento  uuid;
  v_status  text := p_evento ->> 'status';
  v_pedido  sancocore.pedidos;
  v_pid     uuid;
  v_quando  timestamptz := coalesce((p_evento ->> 'ocorridoEm')::timestamptz, now());
  v_acao    text;
begin
  begin
    v_evento := (p_evento ->> 'eventoId')::uuid;
  exception when invalid_text_representation then
    raise exception 'eventoId inválido' using errcode = '22023';
  end;
  if v_evento is null then
    raise exception 'eventoId ausente' using errcode = '22023';
  end if;

  insert into sancocore.webhook_eventos (evento_id, payload) values (v_evento, p_evento)
  on conflict (evento_id) do nothing;
  if not found then
    return 'repetido';
  end if;

  -- Assinatura não é vendida na v1; outro tipo de aviso fica só registrado.
  if coalesce(p_evento ->> 'tipo', 'pedido') <> 'pedido' then
    v_acao := 'ignorado_tipo';
  else
    begin
      v_pid := (p_evento ->> 'pedidoId')::uuid;
    exception when invalid_text_representation then
      v_pid := null;
    end;
    select * into v_pedido from sancocore.pedidos where id = v_pid for update;

    if not found then
      v_acao := 'pedido_desconhecido';
    elsif v_status = 'confirmado' then
      if (p_evento ->> 'valorComDesconto')::numeric is distinct from v_pedido.valor then
        -- O que a nossa API mandou cobrar e o que voltou não batem: ninguém credita no automático.
        insert into sancocore.escalonamentos (motivo, origem_tabela, origem_id, user_id, fila, resumo)
        values ('pagamento', 'pedidos', v_pedido.id::text, v_pedido.user_id, 'support',
                format('Confirmação com valor %s para um pedido de %s. Não creditado: conferir no Checkout.',
                       p_evento ->> 'valorComDesconto', v_pedido.valor));
        v_acao := 'escalonado_valor';
      else
        insert into sancocore.passes_ledger (user_id, pedido_id, quantidade, tipo, referencia_pagamento)
        values (v_pedido.user_id, v_pedido.id, v_pedido.passes, 'compra', p_evento ->> 'chargeId')
        on conflict (pedido_id, tipo) do nothing;
        update sancocore.pedidos
           set status = case when status = 'estornado' then status else 'pago' end,
               pago_em = coalesce(pago_em, v_quando),
               charge_id = coalesce(charge_id, p_evento ->> 'chargeId'),
               metodo_pagamento = coalesce(metodo_pagamento, p_evento ->> 'metodoPagamento')
         where id = v_pedido.id;
        v_acao := 'creditado';
        if coalesce((p_evento ->> 'pagamentoDuplicado')::boolean, false) then
          insert into sancocore.escalonamentos (motivo, origem_tabela, origem_id, user_id, fila, resumo)
          values ('reembolso', 'pedidos', v_pedido.id::text, v_pedido.user_id, 'support',
                  format('Pedido pago duas vezes (cobranças %s). Títulos creditados uma vez; devolver uma cobrança pelo /estornar.',
                         p_evento -> 'duplicadoCom'));
          v_acao := 'creditado_duplicado';
        end if;
      end if;
    elsif v_status in ('estornado', 'chargeback') then
      if exists (select 1 from sancocore.passes_ledger where pedido_id = v_pedido.id and tipo = 'compra') then
        begin
          insert into sancocore.passes_ledger (user_id, pedido_id, quantidade, tipo, referencia_pagamento)
          values (v_pedido.user_id, v_pedido.id, -v_pedido.passes, 'estorno', p_evento ->> 'chargeId')
          on conflict (pedido_id, tipo) do nothing;
          v_acao := 'estornado';
        exception when others then
          -- Saldo ficaria negativo (ou outra regra do ledger): gente decide.
          insert into sancocore.escalonamentos (motivo, origem_tabela, origem_id, user_id, fila, resumo)
          values ('reembolso', 'pedidos', v_pedido.id::text, v_pedido.user_id, 'support',
                  format('Estorno (%s) não pôde retirar os Títulos: %s', v_status, sqlerrm));
          v_acao := 'escalonado_estorno';
        end;
      else
        v_acao := 'estornado_sem_credito';
      end if;
      update sancocore.pedidos set status = 'estornado', estornado_em = coalesce(estornado_em, v_quando)
       where id = v_pedido.id;
      update sancocore.arrependimentos set status = 'estornado', atualizado_em = now()
       where pedido_id = v_pedido.id;
      if v_status = 'chargeback' then
        insert into sancocore.escalonamentos (motivo, origem_tabela, origem_id, user_id, fila, resumo)
        values ('pagamento', 'pedidos', v_pedido.id::text, v_pedido.user_id, 'support',
                'Contestação (chargeback) no banco do comprador: Títulos retirados; acompanhar a disputa.');
      end if;
    elsif v_status = 'estornado_parcialmente' then
      insert into sancocore.escalonamentos (motivo, origem_tabela, origem_id, user_id, fila, resumo)
      values ('reembolso', 'pedidos', v_pedido.id::text, v_pedido.user_id, 'support',
              format('Estorno parcial de %s: ajustar os Títulos à mão (lançamento de ajuste).', p_evento ->> 'valorEstornado'));
      v_acao := 'escalonado_parcial';
    elsif v_status = 'pendente' and v_pedido.status = 'pago' then
      insert into sancocore.escalonamentos (motivo, origem_tabela, origem_id, user_id, fila, resumo)
      values ('pagamento', 'pedidos', v_pedido.id::text, v_pedido.user_id, 'support',
              'Baixa desfeita na Asaas para um pedido já creditado: conferir antes de qualquer ajuste.');
      v_acao := 'escalonado_baixa_desfeita';
    else
      -- em_analise, recusado, vencido, estorno_solicitado, estorno_negado e
      -- qualquer status novo: registrado, sem efeito (contrato §10).
      v_acao := 'registrado';
    end if;
  end if;

  update sancocore.webhook_eventos set processado_em = now() where evento_id = v_evento;
  return v_acao;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Arrependimento: confere e registra antes do estorno. Só service_role
--    (a Edge Function passa o usuário do JWT conferido). Devolve o pedido.
-- ---------------------------------------------------------------------------
create function sancocore.registrar_arrependimento(p_pedido uuid, p_user uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_pedido sancocore.pedidos;
  v_arr    sancocore.arrependimentos;
begin
  select * into v_pedido from sancocore.pedidos where id = p_pedido for update;
  if not found or v_pedido.user_id <> p_user then
    raise exception 'pedido não encontrado' using errcode = 'P0002';
  end if;
  select * into v_arr from sancocore.arrependimentos where pedido_id = p_pedido;
  if found then
    -- Repetir é seguro: a Edge Function reenvia o estorno com a MESMA chave.
    return jsonb_build_object('pedidoId', p_pedido, 'repetido', true, 'status', v_arr.status);
  end if;
  if v_pedido.status <> 'pago' then
    raise exception 'só pedido pago pode ser desfeito' using errcode = '55000';
  end if;
  if v_pedido.pago_em < now() - interval '7 days' then
    raise exception 'o prazo de 7 dias para desistir já passou' using errcode = '55000';
  end if;
  insert into sancocore.arrependimentos (pedido_id, user_id) values (p_pedido, p_user);
  return jsonb_build_object('pedidoId', p_pedido, 'repetido', false, 'status', 'solicitado');
end;
$$;

create function sancocore.anotar_arrependimento(p_pedido uuid, p_status text, p_resposta jsonb)
returns void language sql security definer set search_path = '' as $$
  update sancocore.arrependimentos
     set status = case when status = 'estornado' then status else p_status end,
         resposta = p_resposta, atualizado_em = now()
   where pedido_id = p_pedido;
$$;

-- ---------------------------------------------------------------------------
-- 5. Conciliação diária: os pedidos que seguem pendentes do nosso lado.
-- ---------------------------------------------------------------------------
create function sancocore.pedidos_para_conciliar()
returns table (pedido_id uuid) language sql stable security definer set search_path = '' as $$
  select id from sancocore.pedidos
   where status = 'pendente'
     and created_at < now() - interval '15 minutes'
     and created_at > now() - interval '30 days'
   order by created_at
   limit 500;
$$;

-- Privilégios: o cliente só cria pedido; o resto é do servidor.
revoke execute on function sancocore.criar_pedido(integer), sancocore.pedido_para_checkout(uuid),
  sancocore.processar_evento_checkout(jsonb), sancocore.registrar_arrependimento(uuid, uuid),
  sancocore.anotar_arrependimento(uuid, text, jsonb), sancocore.pedidos_para_conciliar()
  from public, anon, authenticated;
grant execute on function sancocore.criar_pedido(integer) to authenticated;
grant execute on function sancocore.criar_pedido(integer), sancocore.pedido_para_checkout(uuid),
  sancocore.processar_evento_checkout(jsonb), sancocore.registrar_arrependimento(uuid, uuid),
  sancocore.anotar_arrependimento(uuid, text, jsonb), sancocore.pedidos_para_conciliar()
  to service_role;
