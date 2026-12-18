import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { supabase, isConfigured } from './lib/supabase';
import { dateLabel, money, today } from './lib/format';
import type { Account, Fund, Movement } from './types';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  LayoutDashboard, ArrowDownLeft, ArrowUpRight, Landmark, LogOut,
  Plus, Paperclip, Menu, X, RefreshCw, Eye, Ban, FileDown, Search,
  FolderKanban, Settings, Copy, Link2, ShieldCheck, Pencil
} from 'lucide-react';

type Tab = 'dashboard' | 'income' | 'expense' | 'activities' | 'accounts' | 'settings';
type StatusFilter = 'POSTED' | 'VOID';
type AuthMode = 'in' | 'up' | 'forgot';

const tabs = [
  { id: 'dashboard' as const, label: 'Resumen', icon: LayoutDashboard },
  { id: 'income' as const, label: 'Entradas', icon: ArrowDownLeft },
  { id: 'expense' as const, label: 'Salidas', icon: ArrowUpRight },
  { id: 'activities' as const, label: 'Actividades', icon: FolderKanban },
  { id: 'accounts' as const, label: 'Cuentas', icon: Landmark },
  { id: 'settings' as const, label: 'Configuración', icon: Settings }
];

type Allocation = {
  id: string;
  fund_id: string;
  account_id: string;
  signed_amount: number;
  funds?: { name: string } | null;
  accounts?: { name: string; institution?: string | null } | null;
};

type Attachment = {
  id: string;
  storage_path: string;
  file_name: string;
  mime_type: string | null;
  size_bytes: number | null;
};

type FullMovement = Movement & {
  payment_method?: 'CASH' | 'SINPE' | null;
  void_reason?: string | null;
  recipient?: string | null;
  contributor_name?: string | null;
  contributors?: { name: string } | null;
  movement_allocations?: Allocation[];
  movement_attachments?: Attachment[];
};

export default function App() {
  const [session, setSession] = useState<any>(null);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [tab, setTab] = useState<Tab>('dashboard');
  const [mobileMenu, setMobileMenu] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [funds, setFunds] = useState<Fund[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [movements, setMovements] = useState<FullMovement[]>([]);
  const [orgName, setOrgName] = useState('Mi organización');
  const [detail, setDetail] = useState<FullMovement | null>(null);
  const [voidTarget, setVoidTarget] = useState<FullMovement | null>(null);
  const [voidReason, setVoidReason] = useState('');

  const [userRole, setUserRole] = useState<string | null>(null);
  const [hasPublicLink, setHasPublicLink] = useState(false);
  const [publicLink, setPublicLink] = useState('');
  const [linkBusy, setLinkBusy] = useState(false);

  // Detecta si la URL corresponde a un Resumen público.
  const publicToken = useMemo(() => {
    const match = window.location.pathname.match(/^\/public\/([^/]+)\/?$/);
    return match?.[1] || null;
  }, []);

  useEffect(() => {
    if (!supabase) return;

    const recoveryUrl =
      window.location.hash.includes('type=recovery') ||
      window.location.search.includes('type=recovery');

    if (recoveryUrl) setRecoveryMode(true);

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
    });

    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((event, value) => {
      setSession(value);

      if (event === 'PASSWORD_RECOVERY') setRecoveryMode(true);
      if (event === 'SIGNED_OUT') setRecoveryMode(false);
    });

    return () => subscription.unsubscribe();
  }, []);

  async function loadAll() {
    if (!supabase || !session) return;

    setLoading(true);
    setError('');

    const [f, a, m, org, member] = await Promise.all([
      supabase.from('funds')
        .select('id,name,description,active')
        .order('created_at'),

      supabase.from('accounts')
        .select('id,name,institution,last_four,active')
        .order('created_at'),

      supabase.from('movements')
        .select(`
          *,
          movement_allocations(
            id,
            fund_id,
            account_id,
            signed_amount,
            funds(name),
            accounts(name,institution)
          ),
          movement_attachments(
            id,
            storage_path,
            file_name,
            mime_type,
            size_bytes
          ),
          contributors(name)
        `)
        .order('movement_date', { ascending: false })
        .limit(1000),

      supabase.from('organizations')
        .select('name')
        .limit(1)
        .maybeSingle(),

      supabase.from('organization_members')
        .select('role')
        .eq('user_id', session.user.id)
        .limit(1)
        .maybeSingle()
    ]);

    const firstError = [f, a, m, org, member]
      .find((result) => result.error)?.error;

    if (firstError) setError(firstError.message);

    setFunds((f.data || []) as Fund[]);
    setAccounts((a.data || []) as Account[]);
    setMovements((m.data || []) as FullMovement[]);

    if (org.data?.name) setOrgName(org.data.name);

    const role = member.data?.role || null;
    setUserRole(role);

    if (role === 'owner' || role === 'admin') {
      const { data: linkStatus, error: statusError } =
        await supabase.rpc('get_public_summary_link_status');

      if (statusError) {
        setError(statusError.message);
      } else {
        setHasPublicLink(Boolean(linkStatus?.[0]?.has_active_link));
      }
    } else {
      setHasPublicLink(false);
    }

    setLoading(false);
  }

  useEffect(() => {
    void loadAll();
  }, [session]);

  async function signOut() {
    await supabase?.auth.signOut();
  }

  async function generatePublicLink() {
    if (!supabase) return;

    setLinkBusy(true);
    setError('');
    setNotice('');

    const { data, error: rpcError } =
      await supabase.rpc('create_public_summary_link');

    if (rpcError || !data) {
      setError(rpcError?.message || 'No se pudo generar el enlace.');
      setLinkBusy(false);
      return;
    }

    const url = `${window.location.origin}/public/${data}`;

    setPublicLink(url);
    setHasPublicLink(true);
    setNotice('El enlace público se generó correctamente. Cópialo y compártelo.');
    setLinkBusy(false);
  }

  async function revokePublicLink() {
    if (!supabase) return;

    const confirmed = window.confirm(
      '¿Deseas revocar el enlace público? Las personas que lo tengan ya no podrán consultar el Resumen.'
    );

    if (!confirmed) return;

    setLinkBusy(true);
    setError('');
    setNotice('');

    const { error: rpcError } =
      await supabase.rpc('revoke_public_summary_link');

    if (rpcError) {
      setError(rpcError.message);
    } else {
      setHasPublicLink(false);
      setPublicLink('');
      setNotice('El enlace público fue revocado correctamente.');
    }

    setLinkBusy(false);
  }

  async function copyPublicLink() {
    if (!publicLink) return;

    try {
      await navigator.clipboard.writeText(publicLink);
      setNotice('Enlace copiado correctamente.');
      setError('');
    } catch {
      setError('No se pudo copiar el enlace. Puedes seleccionarlo manualmente.');
    }
  }

  if (!isConfigured) return <SetupScreen />;

  // La ruta pública no requiere sesión.
  if (publicToken) {
    return <PublicSummaryScreen token={publicToken} />;
  }

  if (recoveryMode) {
    return (
      <PasswordUpdateScreen
        onCancel={() => {
          setRecoveryMode(false);
          void supabase?.auth.signOut();
        }}
      />
    );
  }

  if (!session) return <AuthScreen />;

  async function openDetail(movement: FullMovement) {
    setDetail(movement);
  }

  async function confirmVoid(e: FormEvent) {
    e.preventDefault();

    if (!supabase || !voidTarget) return;

    const { error: rpcError } = await supabase.rpc('void_movement', {
      p_movement_id: voidTarget.id,
      p_reason: voidReason
    });

    if (rpcError) {
      setNotice(rpcError.message);
      return;
    }

    setVoidTarget(null);
    setVoidReason('');
    setNotice('El registro fue anulado. Se conservó en el historial.');

    await loadAll();
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenu ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">T</div>
          <div>
            <b>Tesorería</b>
            <small>Control de fondos</small>
          </div>
          <button
            className="icon-btn close-menu"
            onClick={() => setMobileMenu(false)}
            aria-label="Cerrar menú"
          >
            <X size={19} />
          </button>
        </div>

        <div className="org-switch">
          <span className="org-dot" />
          <div>
            <small>ORGANIZACIÓN</small>
            <b>{orgName}</b>
          </div>
        </div>

        <nav>
          {tabs.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${tab === item.id ? 'active' : ''}`}
              onClick={() => {
                setTab(item.id);
                setMobileMenu(false);
              }}
            >
              <item.icon size={18} />
              {item.label}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="user-card">
            <div className="avatar">
              {(session.user.email || 'U').slice(0, 1).toUpperCase()}
            </div>
            <div className="user-meta">
              <b>{session.user.email}</b>
              <small>Sesión activa</small>
            </div>
          </div>

          <button className="nav-item" onClick={signOut}>
            <LogOut size={18} />
            Cerrar sesión
          </button>
        </div>
      </aside>

      {mobileMenu && (
        <div className="scrim" onClick={() => setMobileMenu(false)} />
      )}

      <main className="main">
        <header className="topbar">
          <button
            className="icon-btn menu-btn"
            onClick={() => setMobileMenu(true)}
            aria-label="Abrir menú"
          >
            <Menu />
          </button>

          <div>
            <small>
              TESORERÍA / {tabs.find((item) => item.id === tab)?.label.toUpperCase()}
            </small>
            <h1>{tabs.find((item) => item.id === tab)?.label}</h1>
          </div>

          <button className="button secondary refresh" onClick={loadAll}>
            <RefreshCw size={16} />
            Actualizar
          </button>
        </header>

        <div className="content">
          {error && <div className="alert error">{error}</div>}

          {notice && (
            <div className="alert success">
              {notice}
              <button onClick={() => setNotice('')}>×</button>
            </div>
          )}

          {loading && (
            <div className="loading-line">Actualizando información…</div>
          )}

          {tab === 'dashboard' && (
            <Dashboard
              funds={funds}
              accounts={accounts}
              movements={movements}
              setTab={setTab}
            />
          )}

          {tab === 'income' && (
            <MovementPage
              kind="INCOME"
              funds={funds}
              accounts={accounts}
              movements={movements}
              reload={loadAll}
              notify={setNotice}
              onView={openDetail}
              onVoid={setVoidTarget}
            />
          )}

          {tab === 'expense' && (
            <MovementPage
              kind="EXPENSE"
              funds={funds}
              accounts={accounts}
              movements={movements}
              reload={loadAll}
              notify={setNotice}
              onView={openDetail}
              onVoid={setVoidTarget}
            />
          )}

          {tab === 'activities' && (
            <ActivitiesPanel rows={funds} reload={loadAll} />
          )}

          {tab === 'accounts' && (
            <AccountsPanel rows={accounts} reload={loadAll} />
          )}

          {tab === 'settings' && (
            <SettingsPanel
              userRole={userRole}
              hasPublicLink={hasPublicLink}
              publicLink={publicLink}
              busy={linkBusy}
              onGenerate={generatePublicLink}
              onCopy={copyPublicLink}
              onRevoke={revokePublicLink}
            />
          )}
        </div>

        <footer>
          Los saldos son registros de control. Tesorería no consulta bancos ni ejecuta transferencias.
        </footer>
      </main>

      {detail && (
        <MovementDetail
          movement={detail}
          onClose={() => setDetail(null)}
        />
      )}

      {voidTarget && (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setVoidTarget(null);
          }}
        >
          <form className="modal-card" onSubmit={confirmVoid}>
            <div className="modal-head">
              <div>
                <h2>Anular registro</h2>
                <p>El registro se conservará en el historial.</p>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => setVoidTarget(null)}
              >
                <X />
              </button>
            </div>

            <div className="alert">
              Vas a anular <b>{voidTarget.description}</b> por{' '}
              {money(voidTarget.amount)}.
            </div>

            <label>
              Motivo de anulación
              <textarea
                required
                minLength={4}
                value={voidReason}
                onChange={(event) => setVoidReason(event.target.value)}
                placeholder="Explica por qué se anula este registro."
              />
            </label>

            <div className="form-actions">
              <button
                type="button"
                className="button secondary"
                onClick={() => setVoidTarget(null)}
              >
                Cancelar
              </button>
              <button className="button danger-button">
                Confirmar anulación
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function SetupScreen() {
  return (
    <div className="center-screen">
      <div className="auth-card">
        <div className="brand-mark large">T</div>
        <h1>Configura Tesorería</h1>
        <p>Conecta tu proyecto de Supabase para comenzar.</p>
        <ol>
          <li>Copia <code>.env.example</code> como <code>.env</code>.</li>
          <li>Agrega la URL y la clave publicable (anon) de Supabase.</li>
          <li>Ejecuta las migraciones SQL nuevas en orden.</li>
          <li>Reinicia el servidor con <code>npm run dev</code>.</li>
        </ol>
        <p className="muted">
          Nunca coloques la clave <code>service_role</code> en el frontend.
        </p>
      </div>
    </div>
  );
}

function AuthScreen() {
  const [mode, setMode] = useState<AuthMode>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [org, setOrg] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState<'success' | 'error'>('success');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;

    setBusy(true);
    setMessage('');

    const cleanEmail = email.trim().toLowerCase();

    try {
      if (mode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(
          cleanEmail,
          { redirectTo: window.location.origin }
        );

        if (error) {
          setMessage(error.message);
          setMessageType('error');
        } else {
          setMessage(
            'Si existe una cuenta asociada a este correo, recibirás un enlace para restablecer tu contraseña. Revisa también la carpeta de spam.'
          );
          setMessageType('success');
        }
        return;
      }

      if (mode === 'in') {
        const { error } = await supabase.auth.signInWithPassword({
          email: cleanEmail,
          password
        });

        if (error) {
          setMessage('No se pudo iniciar sesión. Verifica tu correo y contraseña.');
          setMessageType('error');
        }
        return;
      }

      const { data, error } = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          data: {
            full_name: name.trim(),
            organization_name: org.trim()
          }
        }
      });

      if (error) {
        setMessage(error.message);
        setMessageType('error');
      } else if (!data.session) {
        setMessage('Revisa tu correo para confirmar la cuenta. Luego inicia sesión.');
        setMessageType('success');
      } else {
        setMessage('Cuenta creada. Ya puedes iniciar sesión.');
        setMessageType('success');
      }
    } finally {
      setBusy(false);
    }
  }

  const title =
    mode === 'in'
      ? 'Bienvenido de nuevo'
      : mode === 'up'
        ? 'Crear acceso'
        : 'Recuperar contraseña';

  return (
    <div className="center-screen">
      <form className="auth-card" onSubmit={submit}>
        <div className="brand-mark large">T</div>
        <h1>{title}</h1>
        <p>
          {mode === 'forgot'
            ? 'Ingresa tu correo y te enviaremos un enlace para restablecer tu contraseña.'
            : 'Control compartido y ordenado de los fondos.'}
        </p>

        {mode === 'up' && (
          <>
            <label>
              Tu nombre
              <input
                required
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoComplete="name"
              />
            </label>

            <label>
              Nombre de la organización
              <input
                required
                value={org}
                onChange={(event) => setOrg(event.target.value)}
              />
            </label>
          </>
        )}

        <label>
          Correo electrónico
          <input
            type="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
          />
        </label>

        {mode !== 'forgot' && (
          <label>
            Contraseña
            <input
              type="password"
              minLength={8}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
            />
          </label>
        )}

        {message && (
          <div className={`alert ${messageType === 'error' ? 'error' : 'success'}`}>
            {message}
          </div>
        )}

        <button className="button primary full" disabled={busy}>
          {busy
            ? 'Procesando…'
            : mode === 'in'
              ? 'Iniciar sesión'
              : mode === 'up'
                ? 'Crear cuenta'
                : 'Enviar enlace de recuperación'}
        </button>

        {mode === 'in' && (
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setMode('forgot');
              setMessage('');
            }}
          >
            ¿Olvidaste tu contraseña?
          </button>
        )}

        <button
          type="button"
          className="text-button"
          onClick={() => {
            setMode(mode === 'in' || mode === 'forgot' ? 'up' : 'in');
            setMessage('');
            setPassword('');
          }}
        >
          {mode === 'up'
            ? 'Ya tengo cuenta. Iniciar sesión'
            : '¿Primera vez? Crear cuenta'}
        </button>

        {mode === 'forgot' && (
          <button
            type="button"
            className="text-button"
            onClick={() => {
              setMode('in');
              setMessage('');
            }}
          >
            Volver al inicio de sesión
          </button>
        )}
      </form>
    </div>
  );
}

function PasswordUpdateScreen({ onCancel }: { onCancel: () => void }) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;

    setMessage('');

    if (password.length < 8) {
      setMessage('La contraseña debe tener al menos 8 caracteres.');
      return;
    }

    if (password !== confirmPassword) {
      setMessage('Las contraseñas no coinciden.');
      return;
    }

    setBusy(true);

    try {
      const { error } = await supabase.auth.updateUser({ password });

      if (error) {
        setMessage(error.message);
        return;
      }

      setSuccess(true);
      setMessage('Tu contraseña se actualizó correctamente.');
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    await supabase?.auth.signOut();
    onCancel();
  }

  return (
    <div className="center-screen">
      <form className="auth-card" onSubmit={submit}>
        <div className="brand-mark large">T</div>
        <h1>Nueva contraseña</h1>
        <p>
          {success
            ? 'Tu contraseña ya fue actualizada. Puedes volver al inicio de sesión.'
            : 'Establece una nueva contraseña para tu cuenta.'}
        </p>

        {!success && (
          <>
            <label>
              Nueva contraseña
              <input
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Mínimo 8 caracteres"
              />
            </label>

            <label>
              Confirmar nueva contraseña
              <input
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="Repite la nueva contraseña"
              />
            </label>
          </>
        )}

        {message && (
          <div className={`alert ${success ? 'success' : 'error'}`}>
            {message}
          </div>
        )}

        {success ? (
          <button type="button" className="button primary full" onClick={finish}>
            Volver al inicio de sesión
          </button>
        ) : (
          <>
            <button className="button primary full" disabled={busy}>
              {busy ? 'Actualizando…' : 'Guardar nueva contraseña'}
            </button>
            <button type="button" className="text-button" onClick={onCancel}>
              Cancelar y volver
            </button>
          </>
        )}
      </form>
    </div>
  );
}

function SettingsPanel({
  userRole,
  hasPublicLink,
  publicLink,
  busy,
  onGenerate,
  onCopy,
  onRevoke
}: {
  userRole: string | null;
  hasPublicLink: boolean;
  publicLink: string;
  busy: boolean;
  onGenerate: () => void;
  onCopy: () => void;
  onRevoke: () => void;
}) {
  const canManage = userRole === 'owner' || userRole === 'admin';

  return (
    <>
      <div className="section-intro">
        <div>
          <h2>Configuración</h2>
          <p>Administra las opciones de acceso y consulta de tu organización.</p>
        </div>
      </div>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h3>
              <Link2 size={18} /> Enlace público del Resumen
            </h3>
            <p>
              Comparte una vista de solo consulta con las tarjetas del Resumen y
              la descarga de sus reportes PDF.
            </p>
          </div>
          <ShieldCheck size={25} />
        </div>

        {!canManage ? (
          <div className="alert">
            Solo las personas con rol de propietario o administrador pueden
            administrar el enlace público.
          </div>
        ) : (
          <>
            <div className="info-note">
              <b>Acceso permitido:</b> consultar las tarjetas del Resumen y
              descargar los reportes PDF. El enlace no permite registrar,
              modificar ni anular movimientos, ni entrar a otras secciones.
            </div>

            <div className="catalog-row">
              <div>
                <b>Estado del enlace</b>
                <small>
                  {hasPublicLink
                    ? 'Hay un enlace público activo.'
                    : 'No hay un enlace público activo.'}
                </small>
              </div>

              <span className={`status ${hasPublicLink ? 'posted' : 'void'}`}>
                {hasPublicLink ? 'Activo' : 'Inactivo'}
              </span>
            </div>

            {publicLink && (
              <label className="public-link-field">
                Enlace público generado
                <input
                  readOnly
                  value={publicLink}
                  onFocus={(event) => event.currentTarget.select()}
                />
              </label>
            )}

            {hasPublicLink && !publicLink && (
              <div className="alert">
                El enlace está activo, pero por seguridad no se puede recuperar
                el token después de salir de esta pantalla. Si no guardaste la
                dirección, genera uno nuevo; el anterior quedará invalidado.
              </div>
            )}

            <div className="form-actions">
              {publicLink && (
                <button
                  className="button secondary"
                  onClick={onCopy}
                  disabled={busy}
                >
                  <Copy size={16} />
                  Copiar enlace
                </button>
              )}

              <button
                className="button primary"
                onClick={onGenerate}
                disabled={busy}
              >
                <Link2 size={16} />
                {busy
                  ? 'Procesando…'
                  : hasPublicLink
                    ? 'Generar nuevo enlace'
                    : 'Generar enlace público'}
              </button>

              {hasPublicLink && (
                <button
                  className="button danger-button"
                  onClick={onRevoke}
                  disabled={busy}
                >
                  Revocar enlace
                </button>
              )}
            </div>
          </>
        )}
      </section>
    </>
  );
}

function PublicSummaryScreen({ token }: { token: string }) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [orgName, setOrgName] = useState('Resumen público');
  const [funds, setFunds] = useState<Fund[]>([]);
  const [movements, setMovements] = useState<FullMovement[]>([]);

  useEffect(() => {
    let cancelled = false;

    async function loadPublicSummary() {
      if (!supabase) {
        setError('No se pudo conectar con el servicio.');
        setLoading(false);
        return;
      }

      const { data, error: rpcError } = await supabase.rpc(
        'get_public_summary',
        { p_token: token }
      );

      if (cancelled) return;

      if (rpcError || !data) {
        setError(
          'Este enlace no está disponible. Puede haber sido revocado o ya no ser válido.'
        );
        setLoading(false);
        return;
      }

      setOrgName(data.organization_name || 'Resumen público');

      setFunds(
        (data.funds || []).map((fund: any) => ({
          id: fund.id,
          name: fund.name,
          description: null,
          active: true
        })) as Fund[]
      );

      setMovements((data.movements || []) as FullMovement[]);
      setLoading(false);
    }

    void loadPublicSummary();

    return () => {
      cancelled = true;
    };
  }, [token]);

  if (loading) {
    return (
      <div className="center-screen">
        <div className="auth-card">
          <div className="brand-mark large">T</div>
          <h1>Abriendo Resumen</h1>
          <p>Estamos cargando la información disponible.</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="center-screen">
        <div className="auth-card">
          <div className="brand-mark large">T</div>
          <h1>Enlace no disponible</h1>
          <p>{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="public-summary-shell">
    

      <main className="public-summary-content">

        <Dashboard
          funds={funds}
          accounts={[]}
          movements={movements}
          setTab={() => {}}
          readOnly
        />

      </main>
    </div>
  );
}

function Dashboard({
  funds,
  accounts,
  movements,
  setTab,
  readOnly = false
}: {
  funds: Fund[];
  accounts: Account[];
  movements: FullMovement[];
  setTab: (tab: Tab) => void;
  readOnly?: boolean;
}) {
  const cards = useMemo(
    () =>
      funds
        .filter((fund) => fund.active)
        .map((fund) => {
          const allocations = movements
            .filter((movement) => movement.status === 'POSTED')
            .flatMap((movement) =>
              (movement.movement_allocations || [])
                .filter((allocation) => allocation.fund_id === fund.id)
                .map((allocation) => ({ movement, allocation }))
            );

          const income = allocations
            .filter(
              ({ movement, allocation }) =>
                movement.kind === 'INCOME' ||
                (movement.kind === 'OPENING' &&
                  Number(allocation.signed_amount) > 0)
            )
            .reduce(
              (sum, item) =>
                sum + Math.max(0, Number(item.allocation.signed_amount)),
              0
            );

          const expense = allocations
            .filter(({ movement }) => movement.kind === 'EXPENSE')
            .reduce(
              (sum, item) =>
                sum + Math.abs(
                  Math.min(0, Number(item.allocation.signed_amount))
                ),
              0
            );

          return {
            fund,
            income,
            expense,
            balance: income - expense
          };
        }),
    [funds, movements]
  );

  function downloadActivityPdf(fund: Fund) {
    const doc = new jsPDF({
      orientation: 'landscape',
      unit: 'mm',
      format: 'a4'
    });

    const activityMovements = movements.flatMap((movement) =>
      (movement.movement_allocations || [])
        .filter((allocation) => allocation.fund_id === fund.id)
        .map((allocation) => ({ movement, allocation }))
    );

    const incomeRows = activityMovements.filter(
      ({ movement }) => movement.kind === 'INCOME'
    );

    const expenseRows = activityMovements.filter(
      ({ movement }) => movement.kind === 'EXPENSE'
    );

    const postedIncome = incomeRows
      .filter(({ movement }) => movement.status === 'POSTED')
      .reduce(
        (sum, item) =>
          sum + Math.abs(Number(item.allocation.signed_amount)),
        0
      );

    const postedExpense = expenseRows
      .filter(({ movement }) => movement.status === 'POSTED')
      .reduce(
        (sum, item) =>
          sum + Math.abs(Number(item.allocation.signed_amount)),
        0
      );

    const postedCount = activityMovements.filter(
      ({ movement }) => movement.status === 'POSTED'
    ).length;

    const voidCount = activityMovements.filter(
      ({ movement }) => movement.status === 'VOID'
    ).length;

    const generatedAt = new Date().toLocaleString('es-CR');

    const formatAmount = (value: number) =>
      `CRC ${Math.abs(value).toLocaleString('es-CR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      })}`;

    function getAccountName(allocation: Allocation) {
      const account = accounts.find(
        (item) => item.id === allocation.account_id
      );

      const name =
        allocation.accounts?.name ||
        account?.name ||
        'Cuenta no disponible';

      const method =
        allocation.accounts?.institution ||
        account?.institution;

      return method ? `${name} - ${method}` : name;
    }

    function getPerson(movement: FullMovement) {
      if (movement.kind === 'INCOME') {
        return (
          movement.contributor_name ||
          movement.contributors?.name ||
          'No especificado'
        );
      }

      return movement.recipient || 'No especificado';
    }

    function buildRows(rows: typeof activityMovements) {
      return rows.map(({ movement, allocation }) => [
        dateLabel(movement.movement_date),
        getPerson(movement),
        movement.description || '—',
        getAccountName(allocation),
        formatAmount(Number(allocation.signed_amount)),
        movement.status === 'POSTED' ? 'Activo' : 'Anulado',
        movement.status === 'VOID'
          ? movement.void_reason || 'Sin motivo registrado'
          : '—'
      ]);
    }

    doc.setFontSize(19);
    doc.setFont('helvetica', 'bold');
    doc.text('Reporte de actividad', 14, 18);

    doc.setFontSize(13);
    doc.setFont('helvetica', 'normal');
    doc.text(fund.name, 14, 27);

    doc.setFontSize(9);
    doc.setTextColor(100);
    doc.text(`Generado: ${generatedAt}`, 14, 34);

    autoTable(doc, {
      startY: 42,
      head: [[
        'Total de entradas activas',
        'Total de salidas activas',
        'Saldo',
        'Registros activos',
        'Registros anulados'
      ]],
      body: [[
        formatAmount(postedIncome),
        formatAmount(postedExpense),
        formatAmount(postedIncome - postedExpense),
        String(postedCount),
        String(voidCount)
      ]],
      theme: 'grid',
      styles: {
        fontSize: 9,
        cellPadding: 4,
        halign: 'center'
      },
      headStyles: {
        fillColor: [0, 105, 95],
        textColor: 255,
        fontStyle: 'bold'
      }
    });

    let currentY = (doc as any).lastAutoTable.finalY + 12;

    doc.setFontSize(13);
    doc.setTextColor(0);
    doc.setFont('helvetica', 'bold');
    doc.text('Entradas', 14, currentY);

    autoTable(doc, {
      startY: currentY + 4,
      head: [[
        'Fecha',
        'Asociado / persona',
        'Descripción',
        'Cuenta / método',
        'Monto',
        'Estado',
        'Motivo de anulación'
      ]],
      body: incomeRows.length
        ? buildRows(incomeRows)
        : [['—', '—', 'Sin entradas registradas', '—', '—', '—', '—']],
      theme: 'grid',
      styles: {
        fontSize: 8,
        cellPadding: 3,
        overflow: 'linebreak'
      },
      headStyles: {
        fillColor: [0, 105, 95],
        textColor: 255,
        fontStyle: 'bold'
      },
      columnStyles: {
        0: { cellWidth: 22 },
        1: { cellWidth: 35 },
        2: { cellWidth: 48 },
        3: { cellWidth: 40 },
        4: { cellWidth: 28, halign: 'right' },
        5: { cellWidth: 20 },
        6: { cellWidth: 55 }
      },
      didParseCell: (data) => {
        if (
          data.section === 'body' &&
          data.row.index < incomeRows.length &&
          data.column.index === 5 &&
          data.cell.raw === 'Anulado'
        ) {
          data.cell.styles.textColor = [180, 50, 50];
          data.cell.styles.fontStyle = 'bold';
        }
      }
    });

    currentY = (doc as any).lastAutoTable.finalY + 12;

    if (currentY > 175) {
      doc.addPage();
      currentY = 20;
    }

    doc.setFontSize(13);
    doc.setTextColor(0);
    doc.setFont('helvetica', 'bold');
    doc.text('Salidas', 14, currentY);

    autoTable(doc, {
      startY: currentY + 4,
      head: [[
        'Fecha',
        'Quién recibe',
        'Motivo / descripción',
        'Cuenta / método',
        'Monto',
        'Estado',
        'Motivo de anulación'
      ]],
      body: expenseRows.length
        ? buildRows(expenseRows)
        : [['—', '—', 'Sin salidas registradas', '—', '—', '—', '—']],
      theme: 'grid',
      styles: {
        fontSize: 8,
        cellPadding: 3,
        overflow: 'linebreak'
      },
      headStyles: {
        fillColor: [0, 105, 95],
        textColor: 255,
        fontStyle: 'bold'
      },
      columnStyles: {
        0: { cellWidth: 22 },
        1: { cellWidth: 35 },
        2: { cellWidth: 48 },
        3: { cellWidth: 40 },
        4: { cellWidth: 28, halign: 'right' },
        5: { cellWidth: 20 },
        6: { cellWidth: 55 }
      },
      didParseCell: (data) => {
        if (
          data.section === 'body' &&
          data.row.index < expenseRows.length &&
          data.column.index === 5 &&
          data.cell.raw === 'Anulado'
        ) {
          data.cell.styles.textColor = [180, 50, 50];
          data.cell.styles.fontStyle = 'bold';
        }
      }
    });

    const pageCount = doc.getNumberOfPages();

    for (let page = 1; page <= pageCount; page++) {
      doc.setPage(page);
      doc.setFontSize(8);
      doc.setTextColor(120);
      doc.text(
        `Tesorería · ${fund.name} · Página ${page} de ${pageCount}`,
        14,
        200
      );
    }

    const safeName = fund.name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .replace(/_+/g, '_');

    doc.save(`Reporte_${safeName}.pdf`);
  }

  return (
    <>
      <div className="welcome-row">
        <div>
          <h2>Resumen por actividad</h2>
          <p>Entradas, salidas y saldo de cada actividad.</p>
        </div>
      </div>

      <div className="activity-grid">
        {cards.map(({ fund, income, expense, balance }) => (
          <section className="activity-card" key={fund.id}>
            <div className="activity-card-head">
              <span className="fund-dot" />
              <h3>{fund.name}</h3>
            </div>

            <div className="activity-metrics">
              <div>
                <small>Entradas</small>
                <b className="amount-positive">{money(income)}</b>
              </div>
              <div>
                <small>Salidas</small>
                <b className="amount-negative">{money(expense)}</b>
              </div>
            </div>

            <div className="activity-balance">
              <span>Saldo</span>
              <strong className={balance >= 0 ? 'amount-positive' : 'amount-negative'}>
                {money(balance)}
              </strong>
            </div>

            <div className="activity-card-actions">
              <button
                className="button secondary"
                onClick={() => downloadActivityPdf(fund)}
              >
                <FileDown size={16} />
                Descargar PDF
              </button>
            </div>
          </section>
        ))}

        {!cards.length && (
          <div className="panel">
            <Empty text="Todavía no hay actividades activas." />
            {!readOnly && (
              <button
                className="button primary"
                onClick={() => setTab('activities')}
              >
                <Plus size={16} />
                Administrar actividades
              </button>
            )}
          </div>
        )}
      </div>

    </>
  );
}

function MovementPage({
  kind,
  funds,
  accounts,
  movements,
  reload,
  notify,
  onView,
  onVoid
}: {
  kind: 'INCOME' | 'EXPENSE';
  funds: Fund[];
  accounts: Account[];
  movements: FullMovement[];
  reload: () => Promise<void>;
  notify: (message: string) => void;
  onView: (movement: FullMovement) => void;
  onVoid: (movement: FullMovement) => void;
}) {
  const isIncome = kind === 'INCOME';

  const [showForm, setShowForm] = useState(false);
  const [editTarget, setEditTarget] = useState<FullMovement | null>(null);
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today());
  const [person, setPerson] = useState('');
  const [fundId, setFundId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [activityFilter, setActivityFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('POSTED');

  const visible = movements.filter(
    (movement) =>
      movement.kind === kind &&
      movement.status === statusFilter &&
      (activityFilter === 'ALL' ||
        (movement.movement_allocations || []).some(
          (allocation) => allocation.fund_id === activityFilter
        ))
  );

  function resetForm() {
    setDescription('');
    setAmount('');
    setDate(today());
    setPerson('');
    setFundId('');
    setAccountId('');
    setFile(null);
    setEditTarget(null);
    setShowForm(false);
  }

  function startEdit(movement: FullMovement) {
    if (movement.status !== 'POSTED') return;

    const allocation = movement.movement_allocations?.[0];
    if (!allocation) {
      notify('No se encontró la actividad y cuenta asociadas al registro.');
      return;
    }

    setEditTarget(movement);
    setDescription(movement.description || '');
    setAmount(String(Number(movement.amount)));
    setDate(movement.movement_date);
    setPerson(
      isIncome
        ? movement.contributor_name || movement.contributors?.name || ''
        : movement.recipient || ''
    );
    setFundId(allocation.fund_id);
    setAccountId(allocation.account_id);
    setFile(null);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;

    if (!fundId || !accountId) {
      notify('Selecciona una actividad y una cuenta.');
      return;
    }

    if (!isIncome && !person.trim()) {
      notify('Indica quién retira o recibe el dinero.');
      return;
    }

    if (isIncome && !person.trim()) {
      notify('Indica el asociado o persona que deposita.');
      return;
    }

    if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) {
      notify('Ingresa un monto válido mayor que cero.');
      return;
    }

    if (file && file.size > 10 * 1024 * 1024) {
      notify('El archivo no puede superar 10 MB.');
      return;
    }

    setBusy(true);

    const cleanDescription = description.trim() ||
      (isIncome ? `Entrada de ${person.trim()}` : '');
    const allocations = [{
      fund_id: fundId,
      account_id: accountId,
      amount: Number(amount)
    }];

    let movementId: string;
    let saveError: { message: string } | null = null;

    if (editTarget) {
      const { error } = await supabase.rpc('update_movement', {
        p_movement_id: editTarget.id,
        p_description: cleanDescription,
        p_amount: Number(amount),
        p_movement_date: date,
        p_recipient: isIncome ? null : person.trim(),
        p_contributor_name: isIncome ? person.trim() : null,
        p_allocations: allocations
      });
      saveError = error;
      movementId = editTarget.id;
    } else {
      const { data, error } = await supabase.rpc('create_movement', {
        p_kind: kind,
        p_description: cleanDescription,
        p_amount: Number(amount),
        p_movement_date: date,
        p_recipient: isIncome ? null : person.trim(),
        p_contributor_id: null,
        p_contributor_name: isIncome ? person.trim() : null,
        p_payment_method: null,
        p_allocations: allocations
      });
      saveError = error;
      movementId = data;
      if (!error && !data) {
        saveError = { message: 'No se recibió el identificador del registro.' };
      }
    }

    if (saveError) {
      notify(saveError.message || 'No se pudo guardar el registro.');
      setBusy(false);
      return;
    }

    let attachmentWarning = '';

    // Si se selecciona un archivo durante la edición, se agrega como nuevo
    // comprobante. Los comprobantes anteriores se conservan.
    if (file) {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      const path = `${movementId}/${crypto.randomUUID()}-${safeName}`;

      const upload = await supabase.storage
        .from('movement-proofs')
        .upload(path, file, { upsert: false });

      if (upload.error) {
        attachmentWarning = ` No se pudo subir el comprobante: ${upload.error.message}`;
      } else {
        const metadata = await supabase.rpc('register_movement_attachment', {
          p_movement_id: movementId,
          p_path: path,
          p_file_name: file.name,
          p_mime_type: file.type || null,
          p_size: file.size
        });

        if (metadata.error) {
          await supabase.storage.from('movement-proofs').remove([path]);
          attachmentWarning = ` El archivo se subió, pero no se pudo registrar su referencia: ${metadata.error.message}`;
        }
      }
    }

    const wasEditing = Boolean(editTarget);
    resetForm();
    setBusy(false);

    notify(`${wasEditing ? 'Registro actualizado' : 'Registro guardado'} correctamente.${attachmentWarning}`);
    await reload();
  }

  return (
    <>
      <div className="section-intro">
        <div>
          <h2>{isIncome ? 'Registrar entradas' : 'Registrar salidas'}</h2>
          <p>
            {isIncome
              ? 'Registra el dinero recibido, su actividad y cuenta de destino.'
              : 'Registra el motivo, quién retira y la cuenta de origen.'}
          </p>
        </div>

        <button
          className="button primary"
          onClick={() => {
            if (showForm) resetForm();
            else setShowForm(true);
          }}
        >
          <Plus size={17} />
          {showForm
            ? 'Cerrar formulario'
            : isIncome
              ? 'Nueva entrada'
              : 'Nueva salida'}
        </button>
      </div>

      {showForm && (
        <form className="panel form-panel" onSubmit={save}>
          <div className="panel-head">
            <div>
              <h3>{editTarget ? (isIncome ? 'Editar entrada' : 'Editar salida') : (isIncome ? 'Nueva entrada' : 'Nueva salida')}</h3>
              <p>{editTarget ? 'Actualiza los datos o agrega el comprobante que faltaba.' : 'Completa la información del registro.'}</p>
            </div>
            <button
              type="button"
              className="icon-btn"
              onClick={resetForm}
            >
              <X />
            </button>
          </div>

          <div className="form-grid">
            <label>
              {isIncome
                ? 'Asociado / persona que deposita'
                : 'Motivo de la salida'}
              <input
                required
                value={isIncome ? person : description}
                onChange={(event) =>
                  isIncome
                    ? setPerson(event.target.value)
                    : setDescription(event.target.value)
                }
                placeholder={
                  isIncome
                    ? 'Nombre de quien deposita'
                    : 'Ej. Compra de materiales'
                }
              />
            </label>

            {isIncome && (
              <label>
                Descripción (opcional)
                <input
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Detalle de la entrada"
                />
              </label>
            )}

            {!isIncome && (
              <label>
                Quién retira / recibe el dinero
                <input
                  required
                  value={person}
                  onChange={(event) => setPerson(event.target.value)}
                  placeholder="Nombre de la persona"
                />
              </label>
            )}

            <label>
              Monto (CRC)
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>

            <label>
              Fecha
              <input
                type="date"
                required
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>

            <label>
              Actividad
              <select
                required
                value={fundId}
                onChange={(event) => setFundId(event.target.value)}
              >
                <option value="">Selecciona una actividad</option>
                {funds.filter((fund) => fund.active || fund.id === fundId).map((fund) => (
                  <option key={fund.id} value={fund.id}>{fund.name}</option>
                ))}
              </select>
            </label>

            <label>
              Cuenta {isIncome ? 'receptora' : 'de origen'}
              <select
                required
                value={accountId}
                onChange={(event) => setAccountId(event.target.value)}
              >
                <option value="">Selecciona una cuenta</option>
                {accounts.filter((account) => account.active || account.id === accountId).map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.name} - {account.institution || 'Método no definido'}
                  </option>
                ))}
              </select>
            </label>

            <label className="file-field span-2">
              <Paperclip size={16} />
              Comprobante (opcional)
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={(event) => setFile(event.target.files?.[0] || null)}
              />
              {file && <small>Nuevo archivo: {file.name}</small>}
              {editTarget && (editTarget.movement_attachments || []).length > 0 && (
                <small>
                  Comprobante(s) actual(es): {(editTarget.movement_attachments || []).map((item) => item.file_name).join(', ')}. Se conservarán.
                </small>
              )}
              {editTarget && !(editTarget.movement_attachments || []).length && (
                <small>Este registro todavía no tiene comprobante.</small>
              )}
            </label>
          </div>

          <div className="form-actions">
            <span className="muted">
              El comprobante es opcional. Máximo 10 MB. Si agregas uno nuevo, los anteriores se conservan.
            </span>
            <button className="button primary" disabled={busy}>
              {busy ? 'Guardando…' : editTarget ? 'Guardar cambios' : 'Guardar registro'}
            </button>
          </div>
        </form>
      )}

      <div className="filter-row filter-row-wrap">
        <label className="filter-control">
          <Search size={15} />
          Actividad
          <select
            value={activityFilter}
            onChange={(event) => setActivityFilter(event.target.value)}
          >
            <option value="ALL">Todas las actividades</option>
            {funds.map((fund) => (
              <option key={fund.id} value={fund.id}>{fund.name}</option>
            ))}
          </select>
        </label>

        <label className="filter-control">
          Estado
          <select
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(event.target.value as StatusFilter)
            }
          >
            <option value="POSTED">Activos</option>
            <option value="VOID">Anulados</option>
          </select>
        </label>

        <span>{visible.length} registros</span>
      </div>

      <div className="panel table-panel">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Fecha</th>
                <th>{isIncome ? 'Asociado' : 'Motivo'}</th>
                <th>Actividad</th>
                <th>Cuenta</th>
                <th className="right">Monto</th>
                <th>Estado</th>
                <th>Acciones</th>
              </tr>
            </thead>

            <tbody>
              {visible.map((movement) => {
                const allocations = movement.movement_allocations || [];

                const activityNames = [
                  ...new Set(
                    allocations.map(
                      (allocation) =>
                        allocation.funds?.name ||
                        funds.find((fund) => fund.id === allocation.fund_id)?.name ||
                        '—'
                    )
                  )
                ].join(', ');

                const accountNames = [
                  ...new Set(
                    allocations.map((allocation) => {
                      const account = accounts.find(
                        (item) => item.id === allocation.account_id
                      );

                      const name =
                        allocation.accounts?.name || account?.name || '—';

                      const institution =
                        allocation.accounts?.institution || account?.institution;

                      return institution ? `${name} - ${institution}` : name;
                    })
                  )
                ].join(', ');

                return (
                  <tr key={movement.id}>
                    <td>{dateLabel(movement.movement_date)}</td>
                    <td>
                      <b>
                        {isIncome
                          ? movement.contributor_name ||
                            movement.contributors?.name ||
                            'No especificado'
                          : movement.description}
                      </b>
                    </td>
                    <td>{activityNames || '—'}</td>
                    <td>{accountNames || '—'}</td>
                    <td className="right"><b>{money(movement.amount)}</b></td>
                    <td>
                      <span className={`status ${movement.status === 'POSTED' ? 'posted' : 'void'}`}>
                        {movement.status === 'POSTED' ? 'Activo' : 'Anulado'}
                      </span>
                    </td>
                    <td className="actions-cell">
                      <button className="text-button" onClick={() => onView(movement)}>
                        <Eye size={14} />
                        Ver
                      </button>

                      {movement.status === 'POSTED' && (
                        <button
                          className="text-button"
                          onClick={() => startEdit(movement)}
                        >
                          <Pencil size={14} />
                          Editar
                        </button>
                      )}

                      {movement.status === 'POSTED' && (
                        <button
                          className="text-button danger-text"
                          onClick={() => onVoid(movement)}
                        >
                          <Ban size={14} />
                          Anular
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {!visible.length && (
            <Empty
              text={
                statusFilter === 'POSTED'
                  ? 'No hay registros activos para este filtro.'
                  : 'No hay registros anulados para este filtro.'
              }
            />
          )}
        </div>
      </div>
    </>
  );
}

function MovementDetail({
  movement,
  onClose
}: {
  movement: FullMovement;
  onClose: () => void;
}) {
  const [proofs, setProofs] = useState<{ fileName: string; url: string }[]>([]);
  const [loadingProofs, setLoadingProofs] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadProofs() {
      if (!supabase) return;

      setLoadingProofs(true);
      const attachments = movement.movement_attachments || [];

      const values = await Promise.all(
        attachments.map(async (attachment) => {
          const { data, error } = await supabase!
            .storage
            .from('movement-proofs')
            .createSignedUrl(attachment.storage_path, 60 * 10);

          return error || !data
            ? null
            : { fileName: attachment.file_name, url: data.signedUrl };
        })
      );

      if (!cancelled) {
        setProofs(
          values.filter(
            (value): value is { fileName: string; url: string } =>
              value !== null
          )
        );
        setLoadingProofs(false);
      }
    }

    void loadProofs();
    return () => { cancelled = true; };
  }, [movement]);

  const allocations = movement.movement_allocations || [];

  const allocationDetails = allocations.map((allocation) => {
    const fundName = allocation.funds?.name || 'Actividad';
    const accountName = allocation.accounts?.name || 'Cuenta';
    const institution = allocation.accounts?.institution;
    const fullAccountName = institution
      ? `${accountName} - ${institution}`
      : accountName;

    return `${fundName} · ${fullAccountName}: ${money(
      Math.abs(Number(allocation.signed_amount))
    )}`;
  });

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section className="modal-card detail-modal">
        <div className="modal-head">
          <div>
            <h2>Detalle del registro</h2>
            <p>{movement.status === 'VOID' ? 'Registro anulado' : 'Registro activo'}</p>
          </div>
          <button className="icon-btn" onClick={onClose}><X /></button>
        </div>

        <div className="detail-grid">
          <DetailField
            label="Tipo"
            value={movement.kind === 'INCOME' ? 'Entrada' : 'Salida'}
          />
          <DetailField label="Monto" value={money(movement.amount)} />
          <DetailField label="Fecha" value={dateLabel(movement.movement_date)} />
          <DetailField
            label="Distribución (actividad · cuenta · monto)"
            value={allocationDetails.join(' | ') || '—'}
          />
          <DetailField
            label={movement.kind === 'INCOME' ? 'Asociado' : 'Quién retira / recibe'}
            value={
              movement.kind === 'INCOME'
                ? movement.contributor_name || movement.contributors?.name || '—'
                : movement.recipient || '—'
            }
          />
          <DetailField label="Descripción / motivo" value={movement.description} />

          {movement.status === 'VOID' && (
            <DetailField
              label="Motivo de anulación"
              value={movement.void_reason || '—'}
            />
          )}
        </div>

        <div className="proof-section">
          <h3>Comprobante</h3>

          {loadingProofs && <p className="muted">Cargando comprobante…</p>}

          {!loadingProofs && !proofs.length && (
            <p className="muted">Este registro no tiene comprobante adjunto.</p>
          )}

          {proofs.map((proof) => (
            <div className="proof-link" key={proof.url}>
              <Paperclip size={16} />
              <span>{proof.fileName}</span>
              <a href={proof.url} target="_blank" rel="noreferrer">
                Ver / descargar
              </a>
            </div>
          ))}
        </div>

        <div className="form-actions">
          <span className={`status ${movement.status === 'POSTED' ? 'posted' : 'void'}`}>
            {movement.status === 'POSTED' ? 'Activo' : 'Anulado'}
          </span>
          <button className="button secondary" onClick={onClose}>Cerrar</button>
        </div>
      </section>
    </div>
  );
}

function DetailField({
  label,
  value
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="detail-field">
      <small>{label}</small>
      <b>{value}</b>
    </div>
  );
}

function ActivitiesPanel({
  rows,
  reload
}: {
  rows: Fund[];
  reload: () => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !name.trim()) return;

    setBusy(true);

    const { error } = await supabase.rpc('create_fund', {
      p_name: name.trim(),
      p_description: description.trim() || null
    });

    if (error) {
      alert(error.message);
    } else {
      setName('');
      setDescription('');
      await reload();
    }

    setBusy(false);
  }

  async function toggle(id: string, active: boolean) {
    if (!supabase) return;

    const { error } = await supabase
      .from('funds')
      .update({ active: !active })
      .eq('id', id);

    if (error) {
      alert(error.message);
      return;
    }

    await reload();
  }

  return (
    <>
      <div className="section-intro">
        <div>
          <h2>Actividades</h2>
          <p>Administra las actividades a las que se asignan las entradas y salidas.</p>
        </div>
      </div>

      <form className="panel inline-form" onSubmit={add}>
        <label>
          Nombre de la actividad
          <input
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Ej. Operación, Eventos, Reserva"
          />
        </label>

        <label>
          Descripción (opcional)
          <input
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Detalle de la actividad"
          />
        </label>

        <button className="button primary" disabled={busy}>
          <Plus size={16} />
          {busy ? 'Agregando…' : 'Agregar actividad'}
        </button>
      </form>

      <div className="panel list-panel">
        {rows.map((row) => (
          <div className="catalog-row" key={row.id}>
            <div>
              <b>{row.name}</b>
              <small>{row.description || 'Sin descripción'}</small>
            </div>

            <span className={`status ${row.active ? 'posted' : 'void'}`}>
              {row.active ? 'Activa' : 'Inactiva'}
            </span>

            <button className="text-button" onClick={() => toggle(row.id, row.active)}>
              {row.active ? 'Desactivar' : 'Activar'}
            </button>
          </div>
        ))}

        {!rows.length && <Empty text="Aún no hay actividades. Agrega la primera arriba." />}
      </div>
    </>
  );
}

function AccountsPanel({
  rows,
  reload
}: {
  rows: Account[];
  reload: () => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [institution, setInstitution] = useState('');
  const [busy, setBusy] = useState(false);

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;

    setBusy(true);

    const { error } = await supabase.rpc('create_account', {
      p_name: name.trim(),
      p_institution: institution.trim(),
      p_last_four: null
    });

    if (error) {
      alert(error.message);
    } else {
      setName('');
      setInstitution('');
      await reload();
    }

    setBusy(false);
  }

  async function toggle(id: string, active: boolean) {
    if (!supabase) return;

    const { error } = await supabase
      .from('accounts')
      .update({ active: !active })
      .eq('id', id);

    if (error) {
      alert(error.message);
      return;
    }

    await reload();
  }

  return (
    <>
      <div className="section-intro">
        <div>
          <h2>Cuentas</h2>
          <p>Administra las cuentas o medios donde se mantiene el dinero.</p>
        </div>
      </div>

      <form className="panel inline-form" onSubmit={add}>
        <label>
          Nombre
          <input
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Ej. Cuenta principal"
          />
        </label>

        <label>
          Método de pago
          <input
            required
            value={institution}
            onChange={(event) => setInstitution(event.target.value)}
            placeholder="Ej. Efectivo, SINPE o Transferencia"
          />
        </label>

        <button className="button primary" disabled={busy}>
          <Plus size={16} />
          {busy ? 'Agregando…' : 'Agregar cuenta'}
        </button>
      </form>

      <div className="panel list-panel">
        {rows.map((row) => (
          <div className="catalog-row" key={row.id}>
            <div>
              <b>{row.name}</b>
              <small>Método de pago: {row.institution || 'No definido'}</small>
            </div>

            <span className={`status ${row.active ? 'posted' : 'void'}`}>
              {row.active ? 'Activa' : 'Inactiva'}
            </span>

            <button className="text-button" onClick={() => toggle(row.id, row.active)}>
              {row.active ? 'Desactivar' : 'Activar'}
            </button>
          </div>
        ))}

        {!rows.length && <Empty text="Aún no hay cuentas. Agrega la primera arriba." />}
      </div>
    </>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="empty-state">{text}</div>;
}