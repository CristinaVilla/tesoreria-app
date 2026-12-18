-- Tesorería: permite editar entradas y salidas activas.
-- Ejecutar UNA SOLA VEZ después de 0004_public_summary_links.sql.
-- No modifica ni elimina los comprobantes existentes.

begin;

create or replace function public.update_movement(
  p_movement_id uuid,
  p_description text,
  p_amount numeric,
  p_movement_date date,
  p_recipient text,
  p_contributor_name text,
  p_allocations jsonb
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_org uuid := public.my_org_id();
  v_kind public.movement_kind;
  v_status public.movement_status;
  v_sum numeric := 0;
  v_count integer := 0;
  v_alloc numeric;
  v_allocation jsonb;
  v_before jsonb;
  v_after_allocations jsonb;
begin
  if v_org is null or not public.can_manage(v_org) then
    raise exception 'Sin permisos';
  end if;

  if p_movement_id is null then
    raise exception 'Movimiento inválido';
  end if;

  -- Bloquea el registro mientras se valida y actualiza.
  select kind, status
    into v_kind, v_status
  from public.movements
  where id = p_movement_id
    and organization_id = v_org
  for update;

  if not found then
    raise exception 'Movimiento no encontrado';
  end if;

  if v_status <> 'POSTED' then
    raise exception 'No se pueden editar movimientos anulados';
  end if;

  if v_kind not in ('INCOME', 'EXPENSE') then
    raise exception 'Solo se pueden editar entradas y salidas';
  end if;

  if p_amount is null or p_amount <= 0
     or p_movement_date is null
     or length(trim(coalesce(p_description, ''))) = 0 then
    raise exception 'Monto, fecha y descripción son obligatorios';
  end if;

  if v_kind = 'EXPENSE'
     and nullif(trim(coalesce(p_recipient, '')), '') is null then
    raise exception 'Indica quién retira o recibe el dinero';
  end if;

  if v_kind = 'INCOME'
     and nullif(trim(coalesce(p_contributor_name, '')), '') is null then
    raise exception 'Indica el asociado o persona que deposita';
  end if;

  if p_allocations is null
     or jsonb_typeof(p_allocations) <> 'array' then
    raise exception 'La asignación no es válida';
  end if;

  if jsonb_array_length(p_allocations) <> 1 then
    raise exception 'Selecciona exactamente una actividad y una cuenta';
  end if;

  select jsonb_build_object(
    'description', m.description,
    'amount', m.amount,
    'movement_date', m.movement_date,
    'recipient', m.recipient,
    'contributor_name', m.contributor_name,
    'allocations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'fund_id', ma.fund_id,
        'account_id', ma.account_id,
        'signed_amount', ma.signed_amount
      ))
      from public.movement_allocations ma
      where ma.movement_id = m.id
        and ma.organization_id = v_org
    ), '[]'::jsonb)
  )
  into v_before
  from public.movements m
  where m.id = p_movement_id
    and m.organization_id = v_org;

  -- Actualiza únicamente los campos del formulario correspondiente.
  update public.movements
  set description = trim(p_description),
      amount = p_amount,
      movement_date = p_movement_date,
      recipient = case
        when v_kind = 'EXPENSE'
          then nullif(trim(coalesce(p_recipient, '')), '')
        else null
      end,
      contributor_name = case
        when v_kind = 'INCOME'
          then nullif(trim(coalesce(p_contributor_name, '')), '')
        else null
      end
  where id = p_movement_id
    and organization_id = v_org;

  -- La asignación se reemplaza dentro de la misma transacción.
  -- Si una cuenta o actividad no pertenece a la organización, la FK cancela todo.
  delete from public.movement_allocations
  where movement_id = p_movement_id
    and organization_id = v_org;

  for v_allocation in
    select value from jsonb_array_elements(p_allocations)
  loop
    v_alloc := nullif(v_allocation->>'amount', '')::numeric;

    if v_alloc is null or v_alloc <= 0 then
      raise exception 'El monto asignado debe ser positivo';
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
      p_movement_id,
      (v_allocation->>'fund_id')::uuid,
      (v_allocation->>'account_id')::uuid,
      case
        when v_kind = 'EXPENSE' then -v_alloc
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

  select coalesce(jsonb_agg(jsonb_build_object(
    'fund_id', fund_id,
    'account_id', account_id,
    'signed_amount', signed_amount
  )), '[]'::jsonb)
  into v_after_allocations
  from public.movement_allocations
  where movement_id = p_movement_id
    and organization_id = v_org;

  insert into public.audit_logs(
    organization_id,
    action,
    entity_type,
    entity_id,
    details
  )
  values (
    v_org,
    'UPDATE',
    'movement',
    p_movement_id,
    jsonb_build_object(
      'before', v_before,
      'after', jsonb_build_object(
        'description', trim(p_description),
        'amount', p_amount,
        'movement_date', p_movement_date,
        'recipient', case
          when v_kind = 'EXPENSE' then nullif(trim(coalesce(p_recipient, '')), '')
          else null
        end,
        'contributor_name', case
          when v_kind = 'INCOME' then nullif(trim(coalesce(p_contributor_name, '')), '')
          else null
        end,
        'allocations', v_after_allocations
      ),
      'allocation_count', v_count
    )
  );
end;
$$;

revoke all on function public.update_movement(
  uuid,
  text,
  numeric,
  date,
  text,
  text,
  jsonb
) from public;

revoke all on function public.update_movement(
  uuid,
  text,
  numeric,
  date,
  text,
  text,
  jsonb
) from anon;

grant execute on function public.update_movement(
  uuid,
  text,
  numeric,
  date,
  text,
  text,
  jsonb
) to authenticated;

commit;
