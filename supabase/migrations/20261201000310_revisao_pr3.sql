-- Achados da revisão do PR #3 (Codex, 01/12/2026), corrigidos sem editar a
-- migration já aplicada:
--  1) `confirmado` sem `valorComDesconto` pulava a conferência de valor e creditava.
--     Agora vai para a fila humana e não credita.
--  2) `criar_pedido` contava os pedidos abertos sem trava: chamadas simultâneas
--     da mesma conta passavam do limite de 5 por hora.
-- Só o schema `sancocore`. Os privilégios das duas funções não mudam
-- (create or replace preserva o ACL).

create or replace function sancocore.aplicar_status_checkout(p_evento jsonb, p_evento_id uuid default null, p_origem text default 'webhook')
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
        if v_valor is null then
          -- Sem valor não há o que conferir: não credita (revisão do PR #3).
          perform sancocore.escalonar('pagamento', v_pedido.id, v_pedido.user_id,
            'Confirmação recebida sem valorComDesconto. Nada foi creditado: conferir no painel do Checkout.');
          v_resultado := 'valor_ausente';
        elsif v_pedido.status in ('pendente', 'cancelado') then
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

  select * into v_preco from sancocore.precos_passe where ativo;
  if not found then
    raise exception 'a venda está indisponível no momento' using errcode = 'P0001';
  end if;

  if p_passes is null or p_passes < v_preco.minimo_por_pedido or p_passes > v_preco.maximo_por_pedido then
    raise exception 'escolha entre % e % Títulos de Membro', v_preco.minimo_por_pedido, v_preco.maximo_por_pedido
      using errcode = '22023';
  end if;

  -- Freio contra criação em massa (cada pedido aberto é um link de cobrança).
  -- Trava o perfil antes de contar: chamadas simultâneas da mesma conta esperam
  -- a anterior, e a contagem não é burlada (revisão do PR #3).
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
