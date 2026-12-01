-- Compra só credita pedido pago; estorno só debita pedido estornado.
--
-- Achado da revisão do PR #1 (01/12/2026): a conferência entre lançamento e
-- pedido checava conta e quantidade, mas não o status. Um webhook com bug, ou
-- eventos fora de ordem, poderia lançar `compra` num pedido `pendente` ou
-- `cancelado` e promover a conta a Membro sem pagamento.
--
-- O fluxo esperado (Etapa 2) atualiza o status do pedido e lança no ledger na
-- mesma transação, nessa ordem; esta regra garante a ordem no banco.
-- Só o schema `sancocore`.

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
    if new.tipo = 'estorno' and v_pedido.status <> 'estornado' then
      raise exception 'estorno exige pedido estornado: pedido % está %', new.pedido_id, v_pedido.status;
    end if;
  end if;
  return new;
end;
$$;
