# Decisiones funcionales

1. **Cuenta no es fondo.** La cuenta identifica la custodia física; el fondo identifica el destino o propiedad contable. Una cuenta puede contener dinero asignado a varios fondos.
2. **Libro inmutable en la práctica.** Los movimientos publicados no se borran; se anulan con motivo y quedan en auditoría.
3. **Asignaciones firmadas.** Ingresos y saldos iniciales suman positivo; gastos restan; los traslados registran una salida y una entrada por igual monto.
4. **Conciliación no corrige.** El saldo informado se compara con el esperado, pero nunca se modifica automáticamente el libro.
5. **Multiusuario.** Cada tesorero usa su propio usuario Supabase Auth; los miembros de una organización comparten datos mediante RLS.
6. **Privacidad documental.** Los comprobantes se guardan en un bucket privado; no usar enlaces públicos.
