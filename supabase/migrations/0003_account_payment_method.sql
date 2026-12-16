-- Tesorería: el método de pago pertenece a la cuenta.
-- Ejecutar UNA SOLA VEZ después de 0002_income_expense_workflow.sql.

begin;

create or replace function public.create_movement(
  p_kind public.movement_kind,
  p_description text,
  p_amount numeric,
  p_movement_date date,
  p_recipient text default null,
  p_contributor_id uuid default null,
  p_contributor_name text default null,
  p_payment_method text default null,
  p_allocations jsonb default '[]'::jsonb
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.my_org_id();
  v_id uuid := gen_random_uuid();
  v_sum numeric := 0;
  v_count integer := 0;
  a jsonb;
  v_alloc numeric;
begin
  if v_org is null or not public.can_manage(v_org) then
    raise exception 'Sin permisos';
  end if;

  if p_kind not in ('INCOME', 'EXPENSE') then
    raise exception 'Solo se permiten entradas y salidas desde este formulario';
  end if;

  if p_amount is null or p_amount <= 0
     or length(trim(coalesce(p_description, ''))) = 0 then
    raise exception 'Monto y descripción son obligatorios';
  end if;

  if p_kind = 'EXPENSE'
     and nullif(trim(coalesce(p_recipient, '')), '') is null then
    raise exception 'Indica quién retira o recibe el dinero';
  end if;

  if p_allocations is null
     or jsonb_typeof(p_allocations) <> 'array' then
    raise exception 'La asignación no es válida';
  end if;

  if jsonb_array_length(p_allocations) <> 1 then
    raise exception 'Selecciona exactamente una actividad y una cuenta';
  end if;

  insert into public.movements(
    id,
    organization_id,
    kind,
    description,
    amount,
    movement_date,
    recipient,
    contributor_id,
    contributor_name,
    payment_method
  )
  values (
    v_id,
    v_org,
    p_kind,
    trim(p_description),
    p_amount,
    p_movement_date,
    nullif(trim(coalesce(p_recipient, '')), ''),
    case
      when p_kind = 'INCOME' then null
      else p_contributor_id
    end,
    case
      when p_kind = 'INCOME'
        then nullif(trim(coalesce(p_contributor_name, '')), '')
      else null
    end,
    null
  );

  for a in
    select * from jsonb_array_elements(p_allocations)
  loop
    v_alloc := (a->>'amount')::numeric;

    if v_alloc is null or v_alloc <= 0 then
      raise exception 'El monto debe ser positivo';
    end if;

    insert into public.movement_allocations(
      organization_id,
      movement_id,
      fund_id,
      account_id,
      signed_amount
    )
    values (
      v_org,
      v_id,
      (a->>'fund_id')::uuid,
      (a->>'account_id')::uuid,
      case
        when p_kind = 'EXPENSE' then -v_alloc
        else v_alloc
      end
    );

    v_sum := v_sum + v_alloc;
    v_count := v_count + 1;
  end loop;

  if abs(v_sum - p_amount) > 0.005 then
    raise exception
      'La asignación (%) debe coincidir con el monto total (%)',
      v_sum,
      p_amount;
  end if;

  insert into public.audit_logs(
    organization_id,
    action,
    entity_type,
    entity_id,
    details
  )
  values (
    v_org,
    'CREATE',
    'movement',
    v_id,
    jsonb_build_object(
      'kind', p_kind,
      'allocations', v_count
    )
  );

  return v_id;
end;
$$;

revoke all on function public.create_movement(
  public.movement_kind,
  text,
  numeric,
  date,
  text,
  uuid,
  text,
  text,
  jsonb
) from public;

grant execute on function public.create_movement(
  public.movement_kind,
  text,
  numeric,
  date,
  text,
  uuid,
  text,
  text,
  jsonb
) to authenticated;

commit;