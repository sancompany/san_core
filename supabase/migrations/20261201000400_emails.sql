-- E-mail transacional ao comprador (CDC art. 4º, III do Decreto 7.962/2013:
-- confirmação imediata da compra; e aviso do estorno). O envio é da Edge
-- Function (Resend); aqui fica o que mandar, para quem, e o que já foi mandado.
--
-- Cada pedido recebe no máximo um e-mail de cada tipo: a marca só é gravada
-- depois do envio aceito, e o Resend deduplica pela Idempotency-Key se a marca
-- falhar no meio. Só o schema `sancocore`.

alter table sancocore.pedidos
  add column email_confirmacao_em timestamptz,
  add column email_estorno_em     timestamptz;

-- Dados do e-mail, ou null quando não há o que mandar (já mandado, estado
-- errado, ou conta anonimizada).
create function sancocore.email_do_pedido(p_pedido uuid, p_tipo text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_pedido sancocore.pedidos;
  v_email  text;
  v_nome   text;
begin
  select * into v_pedido from sancocore.pedidos where id = p_pedido;
  if not found then
    return null;
  end if;
  if p_tipo = 'confirmacao' and (v_pedido.status <> 'pago' or v_pedido.email_confirmacao_em is not null) then
    return null;
  end if;
  if p_tipo = 'estorno' and (v_pedido.status <> 'estornado' or v_pedido.email_estorno_em is not null) then
    return null;
  end if;
  if p_tipo not in ('confirmacao', 'estorno') then
    return null;
  end if;

  select u.email, p.nome into v_email, v_nome
    from auth.users u join sancocore.profiles p on p.id = u.id
   where u.id = v_pedido.user_id;
  if v_email is null or v_email like '%@sancocore.invalid' then
    return null;
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'tipo', p_tipo, 'pedidoId', v_pedido.id, 'para', v_email, 'nome', v_nome,
    'passes', v_pedido.passes, 'valor', v_pedido.valor,
    'metodo', v_pedido.metodo_pagamento, 'pagoEm', v_pedido.pago_em));
end;
$$;

create function sancocore.marcar_email_enviado(p_pedido uuid, p_tipo text)
returns void language sql security definer set search_path = '' as $$
  update sancocore.pedidos
     set email_confirmacao_em = case when p_tipo = 'confirmacao' then coalesce(email_confirmacao_em, now()) else email_confirmacao_em end,
         email_estorno_em     = case when p_tipo = 'estorno'     then coalesce(email_estorno_em, now())     else email_estorno_em end
   where id = p_pedido;
$$;

-- O que a conciliação reenvia: e-mails que não saíram nos últimos 7 dias
-- (chave ausente, domínio ainda não verificado, Resend fora do ar).
create function sancocore.emails_pendentes()
returns table (pedido_id uuid, tipo text)
language sql stable security definer set search_path = '' as $$
  (select id, 'confirmacao' from sancocore.pedidos
    where status = 'pago' and email_confirmacao_em is null and pago_em > now() - interval '7 days'
    order by pago_em limit 50)
  union all
  (select id, 'estorno' from sancocore.pedidos
    where status = 'estornado' and email_estorno_em is null and atualizado_em > now() - interval '7 days'
    order by atualizado_em limit 50);
$$;

revoke execute on function
  sancocore.email_do_pedido(uuid, text),
  sancocore.marcar_email_enviado(uuid, text),
  sancocore.emails_pendentes()
from public, anon, authenticated;
grant execute on function
  sancocore.email_do_pedido(uuid, text),
  sancocore.marcar_email_enviado(uuid, text),
  sancocore.emails_pendentes()
to service_role;
