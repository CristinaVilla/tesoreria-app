-- Datos de demostración opcionales: se crean desde la interfaz después de iniciar sesión.
-- No insertar movimientos ficticios en producción.

begin;

do $$
declare
  v_org uuid;
  v_owner uuid;

  v_fondo_operativo uuid;
  v_fondo_actividades uuid;
  v_fondo_reserva uuid;

  v_cuenta_bancaria uuid;
  v_caja_chica uuid;

  v_aportante_ana uuid;
  v_aportante_carlos uuid;
  v_aportante_comunidad uuid;

  v_mov uuid;
  v_expected numeric;
  v_org_count integer;
begin
  -- 1. Localizar la organización y su propietario.
  select count(*)
    into v_org_count
  from public.organizations o
  join public.organization_members om
    on om.organization_id = o.id
   and om.user_id = o.created_by
   and om.role = 'owner'
  where o.name = 'Tesorería Demo';

  if v_org_count <> 1 then
    raise exception
      'Se esperaba exactamente una organización Tesorería Demo con propietario. Encontradas: %',
      v_org_count;
  end if;

  select o.id, o.created_by
    into v_org, v_owner
  from public.organizations o
  join public.organization_members om
    on om.organization_id = o.id
   and om.user_id = o.created_by
   and om.role = 'owner'
  where o.name = 'Tesorería Demo';

  -- 2. Evitar duplicar los datos de demostración.
  if exists (
    select 1
    from public.funds
    where organization_id = v_org
      and name in (
        '[DEMO] Operación',
        '[DEMO] Actividades',
        '[DEMO] Reserva'
      )
  ) then
    raise exception
      'Los datos DEMO ya parecen estar cargados. No se insertó nada.';
  end if;

  -- 3. Fondos.
  insert into public.funds
    (organization_id, name, description, created_by)
  values
    (v_org, '[DEMO] Operación',
     'Gastos y recursos generales de operación.', v_owner),
    (v_org, '[DEMO] Actividades',
     'Recursos destinados a actividades y eventos.', v_owner),
    (v_org, '[DEMO] Reserva',
     'Fondo de reserva para necesidades futuras.', v_owner);

  select id into v_fondo_operativo
  from public.funds
  where organization_id = v_org and name = '[DEMO] Operación';

  select id into v_fondo_actividades
  from public.funds
  where organization_id = v_org and name = '[DEMO] Actividades';

  select id into v_fondo_reserva
  from public.funds
  where organization_id = v_org and name = '[DEMO] Reserva';

  -- 4. Cuentas.
  insert into public.accounts
    (organization_id, name, institution, last_four, created_by)
  values
    (v_org, '[DEMO] Cuenta principal',
     'Entidad financiera ficticia', '4821', v_owner),
    (v_org, '[DEMO] Caja chica',
     'Efectivo', null, v_owner);

  select id into v_cuenta_bancaria
  from public.accounts
  where organization_id = v_org
    and name = '[DEMO] Cuenta principal';

  select id into v_caja_chica
  from public.accounts
  where organization_id = v_org
    and name = '[DEMO] Caja chica';

  -- 5. Aportantes.
  insert into public.contributors
    (organization_id, name, email, created_by)
  values
    (v_org, '[DEMO] Ana Rodríguez',
     'ana.demo@example.com', v_owner),
    (v_org, '[DEMO] Carlos Méndez',
     'carlos.demo@example.com', v_owner),
    (v_org, '[DEMO] Comunidad',
     'comunidad.demo@example.com', v_owner);

  select id into v_aportante_ana
  from public.contributors
  where organization_id = v_org
    and name = '[DEMO] Ana Rodríguez';

  select id into v_aportante_carlos
  from public.contributors
  where organization_id = v_org
    and name = '[DEMO] Carlos Méndez';

  select id into v_aportante_comunidad
  from public.contributors
  where organization_id = v_org
    and name = '[DEMO] Comunidad';

  -- 6. Apertura de la cuenta principal: ₡100.000.
  insert into public.movements
    (organization_id, kind, description, amount,
     movement_date, created_by)
  values
    (v_org, 'OPENING', '[DEMO] Saldo inicial cuenta principal',
     100000, current_date - 30, v_owner)
  returning id into v_mov;

  insert into public.movement_allocations
    (organization_id, movement_id, fund_id, account_id, signed_amount)
  values
    (v_org, v_mov, v_fondo_operativo, v_cuenta_bancaria, 100000);

  -- 7. Ingreso de Ana: ₡120.000.
  insert into public.movements
    (organization_id, kind, description, amount,
     movement_date, contributor_id, created_by)
  values
    (v_org, 'INCOME', '[DEMO] Aporte de Ana Rodríguez',
     120000, current_date - 20, v_aportante_ana, v_owner)
  returning id into v_mov;

  insert into public.movement_allocations
    (organization_id, movement_id, fund_id, account_id, signed_amount)
  values
    (v_org, v_mov, v_fondo_operativo, v_cuenta_bancaria, 120000);

  -- 8. Ingreso de Carlos: ₡80.000.
  insert into public.movements
    (organization_id, kind, description, amount,
     movement_date, contributor_id, created_by)
  values
    (v_org, 'INCOME', '[DEMO] Aporte de Carlos Méndez',
     80000, current_date - 15, v_aportante_carlos, v_owner)
  returning id into v_mov;

  insert into public.movement_allocations
    (organization_id, movement_id, fund_id, account_id, signed_amount)
  values
    (v_org, v_mov, v_fondo_actividades, v_cuenta_bancaria, 80000);

  -- 9. Apertura de caja chica: ₡20.000.
  insert into public.movements
    (organization_id, kind, description, amount,
     movement_date, created_by)
  values
    (v_org, 'OPENING', '[DEMO] Saldo inicial caja chica',
     20000, current_date - 30, v_owner)
  returning id into v_mov;

  insert into public.movement_allocations
    (organization_id, movement_id, fund_id, account_id, signed_amount)
  values
    (v_org, v_mov, v_fondo_actividades, v_caja_chica, 20000);

  -- 10. Gasto operativo: ₡35.000.
  insert into public.movements
    (organization_id, kind, description, amount,
     movement_date, recipient, created_by)
  values
    (v_org, 'EXPENSE', '[DEMO] Compra de materiales',
     35000, current_date - 10, 'Proveedor de materiales', v_owner)
  returning id into v_mov;

  insert into public.movement_allocations
    (organization_id, movement_id, fund_id, account_id, signed_amount)
  values
    (v_org, v_mov, v_fondo_operativo, v_cuenta_bancaria, -35000);

  -- 11. Gasto distribuido entre dos fondos y cuentas: ₡10.000.
  insert into public.movements
    (organization_id, kind, description, amount,
     movement_date, recipient, created_by)
  values
    (v_org, 'EXPENSE', '[DEMO] Compra compartida de suministros',
     10000, current_date - 5, 'Comercio de suministros', v_owner)
  returning id into v_mov;

  insert into public.movement_allocations
    (organization_id, movement_id, fund_id, account_id, signed_amount)
  values
    (v_org, v_mov, v_fondo_operativo, v_cuenta_bancaria, -6000),
    (v_org, v_mov, v_fondo_actividades, v_caja_chica, -4000);

  -- 12. Gasto de caja chica: ₡12.000.
  insert into public.movements
    (organization_id, kind, description, amount,
     movement_date, recipient, created_by)
  values
    (v_org, 'EXPENSE', '[DEMO] Refrigerios para reunión',
     12000, current_date - 3, 'Servicio de alimentación', v_owner)
  returning id into v_mov;

  insert into public.movement_allocations
    (organization_id, movement_id, fund_id, account_id, signed_amount)
  values
    (v_org, v_mov, v_fondo_actividades, v_caja_chica, -12000);

  -- 13. Conciliación de cuenta principal.
  select coalesce(sum(ma.signed_amount), 0)
    into v_expected
  from public.movement_allocations ma
  join public.movements m on m.id = ma.movement_id
  where ma.organization_id = v_org
    and ma.account_id = v_cuenta_bancaria
    and m.status = 'POSTED'
    and m.movement_date <= current_date;

  insert into public.reconciliations
    (organization_id, account_id, cutoff_date,
     expected_balance, reported_balance, notes, created_by)
  values
    (v_org, v_cuenta_bancaria, current_date,
     v_expected, v_expected - 500,
     '[DEMO] Diferencia ficticia de ₡500 para probar conciliación.',
     v_owner);

  -- 14. Conciliación de caja chica.
  select coalesce(sum(ma.signed_amount), 0)
    into v_expected
  from public.movement_allocations ma
  join public.movements m on m.id = ma.movement_id
  where ma.organization_id = v_org
    and ma.account_id = v_caja_chica
    and m.status = 'POSTED'
    and m.movement_date <= current_date;

  insert into public.reconciliations
    (organization_id, account_id, cutoff_date,
     expected_balance, reported_balance, notes, created_by)
  values
    (v_org, v_caja_chica, current_date,
     v_expected, v_expected,
     '[DEMO] Conciliación sin diferencias.',
     v_owner);

  -- 15. Auditoría de carga.
  insert into public.audit_logs
    (organization_id, actor_id, action, entity_type, details)
  values
    (v_org, v_owner, 'SEED_DEMO', 'organization',
     jsonb_build_object(
       'description', 'Carga inicial de datos ficticios',
       'funds', 3,
       'accounts', 2,
       'contributors', 3,
       'movements', 6,
       'reconciliations', 2
     ));

  raise notice 'Datos DEMO cargados correctamente en Tesorería Demo.';
end $$;

commit;
