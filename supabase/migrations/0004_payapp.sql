-- Keep Paddle's primary key and all existing functions usable during rollback.
alter table public.products
  add column id text not null default gen_random_uuid()::text unique,
  add column amount int check (amount >= 1000);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id text not null references public.products(id),
  amount int not null check (amount >= 1000),
  credits int not null check (credits > 0),
  phone text,
  posthog_id text,
  mul_no text unique check (mul_no ~ '^[0-9]+$'),
  status text not null default 'requested'
    check (status in ('requested', 'paid', 'canceled', 'refunded')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index orders_user_created_idx on public.orders(user_id, created_at desc);
alter table public.orders enable row level security;
revoke all on public.orders from public, anon, authenticated;
grant all on public.orders to service_role;

create function public.complete_order(p_order uuid, p_mul_no text, p_amount int)
returns boolean language plpgsql set search_path = public as $$
declare
  payment orders%rowtype;
  applied boolean;
begin
  select * into payment from orders where id = p_order for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'ORDER_NOT_FOUND';
  end if;
  if p_amount is null or payment.amount <> p_amount
    or p_mul_no is null or p_mul_no !~ '^[0-9]+$'
    or (payment.mul_no is not null and payment.mul_no <> p_mul_no) then
    raise exception using errcode = 'P0001', message = 'ORDER_MISMATCH';
  end if;
  if payment.status <> 'requested' then return false; end if;
  -- The unique mul_no binding and the ledger grant commit in one transaction.
  update orders set mul_no = p_mul_no, status = 'paid', updated_at = now() where id = p_order;
  applied := grant_credits(payment.user_id, payment.credits, 'purchase', p_mul_no);
  return applied;
end;
$$;

create function public.settle_order(p_order uuid, p_mul_no text, p_amount int, p_status text)
returns boolean language plpgsql set search_path = public as $$
declare
  payment orders%rowtype;
  applied boolean := false;
begin
  if p_status is null or p_status not in ('canceled', 'refunded') then
    raise exception using errcode = 'P0001', message = 'ORDER_MISMATCH';
  end if;
  select * into payment from orders where id = p_order for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'ORDER_NOT_FOUND';
  end if;
  if p_amount is null or payment.amount <> p_amount
    or p_mul_no is null or p_mul_no !~ '^[0-9]+$'
    or (payment.mul_no is not null and payment.mul_no <> p_mul_no) then
    raise exception using errcode = 'P0001', message = 'ORDER_MISMATCH';
  end if;
  if payment.status = 'refunded' or payment.status = p_status then return false; end if;
  -- A request cancellation must not overwrite a completed payment.
  if p_status = 'canceled' and payment.status <> 'requested' then return false; end if;
  if p_status = 'refunded' and payment.status = 'paid' then
    applied := revoke_purchase(payment.user_id, p_mul_no, p_mul_no);
  end if;
  -- A refund delivered before completion still makes this order terminal.
  update orders set mul_no = p_mul_no, status = p_status, updated_at = now() where id = p_order;
  return applied;
end;
$$;

revoke execute on function public.complete_order(uuid, text, int),
  public.settle_order(uuid, text, int, text) from public, anon, authenticated;
grant execute on function public.complete_order(uuid, text, int),
  public.settle_order(uuid, text, int, text) to service_role;
