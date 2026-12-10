import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { supabase, isConfigured } from './lib/supabase';
import { dateLabel, money, today } from './lib/format';
import type { Account, Contributor, Fund, Movement, Reconciliation } from './types';
import { LayoutDashboard, ArrowLeftRight, Wallet, Landmark, Users, ClipboardCheck, Settings, LogOut, Plus, Paperclip, Menu, X, RefreshCw } from 'lucide-react';

type Tab = 'dashboard'|'movements'|'funds'|'accounts'|'contributors'|'reconciliations'|'settings';
const tabs: { id: Tab; label: string; icon: typeof LayoutDashboard }[] = [
  { id:'dashboard',label:'Resumen',icon:LayoutDashboard }, { id:'movements',label:'Movimientos',icon:ArrowLeftRight },
  { id:'funds',label:'Fondos',icon:Wallet }, { id:'accounts',label:'Cuentas',icon:Landmark },
  { id:'contributors',label:'Aportantes',icon:Users }, { id:'reconciliations',label:'Conciliaciones',icon:ClipboardCheck },
  { id:'settings',label:'Configuración',icon:Settings }
];

export default function App() {
  const [session, setSession] = useState<any>(null);
  const [tab,setTab] = useState<Tab>('dashboard');
  const [mobileMenu,setMobileMenu] = useState(false);
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [funds,setFunds] = useState<Fund[]>([]);
  const [accounts,setAccounts] = useState<Account[]>([]);
  const [contributors,setContributors] = useState<Contributor[]>([]);
  const [movements,setMovements] = useState<Movement[]>([]);
  const [reconciliations,setReconciliations] = useState<Reconciliation[]>([]);
  const [orgName,setOrgName] = useState('Mi organización');

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({data}) => setSession(data.session));
    const {data:{subscription}} = supabase.auth.onAuthStateChange((_event,s) => setSession(s));
    return () => subscription.unsubscribe();
  }, []);

  async function loadAll() {
    if (!supabase || !session) return;
    setLoading(true); setError('');
    const [f,a,c,m,r,org] = await Promise.all([
      supabase.from('funds').select('id,name,description,active').order('created_at'),
      supabase.from('accounts').select('id,name,institution,last_four,active').order('created_at'),
      supabase.from('contributors').select('id,name,email,active').order('name'),
      supabase.from('movements').select('*, movement_allocations(id,fund_id,account_id,signed_amount)').order('movement_date',{ascending:false}).limit(100),
      supabase.from('reconciliations').select('*, accounts(name)').order('cutoff_date',{ascending:false}).limit(50),
      supabase.from('organizations').select('name').limit(1).maybeSingle()
    ]);
    const firstError = [f,a,c,m,r,org].find(x => x.error)?.error;
    if (firstError) setError(firstError.message);
    setFunds((f.data||[]) as Fund[]); setAccounts((a.data||[]) as Account[]);
    setContributors((c.data||[]) as Contributor[]); setMovements((m.data||[]) as Movement[]);
    setReconciliations((r.data||[]) as Reconciliation[]);
    if (org.data?.name) setOrgName(org.data.name);
    setLoading(false);
  }
  useEffect(() => { void loadAll(); }, [session]);

  async function signOut() { await supabase?.auth.signOut(); }
  if (!isConfigured) return <SetupScreen />;
  if (!session) return <AuthScreen />;
  const posted = movements.filter(m=>m.status==='POSTED');
  const totalIncome = posted.filter(m=>m.kind==='INCOME').reduce((s,m)=>s+Number(m.amount),0);
  const totalExpense = posted.filter(m=>m.kind==='EXPENSE').reduce((s,m)=>s+Number(m.amount),0);
  const balance = posted.reduce((sum,m)=>sum + (m.kind==='INCOME'||m.kind==='OPENING'?Number(m.amount):m.kind==='EXPENSE'?-Number(m.amount):0),0);

  return <div className="app-shell">
    <aside className={`sidebar ${mobileMenu?'open':''}`}>
      <div className="brand"><div className="brand-mark">T</div><div><b>Tesorería</b><small>Control de fondos</small></div><button className="icon-btn close-menu" onClick={()=>setMobileMenu(false)}><X size={19}/></button></div>
      <div className="org-switch"><span className="org-dot"/><div><small>ORGANIZACIÓN</small><b>{orgName}</b></div></div>
      <nav>{tabs.map(item=><button key={item.id} className={`nav-item ${tab===item.id?'active':''}`} onClick={()=>{setTab(item.id);setMobileMenu(false)}}><item.icon size={18}/>{item.label}</button>)}</nav>
      <div className="sidebar-bottom"><div className="user-card"><div className="avatar">{(session.user.email||'U').slice(0,1).toUpperCase()}</div><div className="user-meta"><b>{session.user.email}</b><small>Sesión activa</small></div></div><button className="nav-item" onClick={signOut}><LogOut size={18}/>Cerrar sesión</button></div>
    </aside>
    {mobileMenu && <div className="scrim" onClick={()=>setMobileMenu(false)}/>}
    <main className="main">
      <header className="topbar"><button className="icon-btn menu-btn" onClick={()=>setMobileMenu(true)}><Menu/></button><div><small>TESORERÍA / {tabs.find(t=>t.id===tab)?.label.toUpperCase()}</small><h1>{tabs.find(t=>t.id===tab)?.label}</h1></div><button className="button secondary refresh" onClick={loadAll}><RefreshCw size={16}/>Actualizar</button></header>
      <div className="content">
        {error && <div className="alert error">{error}</div>}{notice && <div className="alert success">{notice}<button onClick={()=>setNotice('')}>×</button></div>}
        {loading && <div className="loading-line">Actualizando información…</div>}
        {tab==='dashboard' && <Dashboard balance={balance} income={totalIncome} expense={totalExpense} funds={funds} accounts={accounts} movements={posted} setTab={setTab}/>}
        {tab==='movements' && <Movements movements={movements} funds={funds} accounts={accounts} contributors={contributors} reload={loadAll} notify={setNotice}/>}
        {tab==='funds' && <Catalog title="Fondos" description="Cada fondo representa un propósito o destino contable." table="funds" rows={funds} reload={loadAll} />}
        {tab==='accounts' && <Catalog title="Cuentas de custodia" description="Representan cuentas bancarias o lugares donde se mantiene el dinero. Una cuenta puede compartir fondos." table="accounts" rows={accounts} reload={loadAll}/>}
        {tab==='contributors' && <Contributors rows={contributors} reload={loadAll}/>}
        {tab==='reconciliations' && <Reconciliations rows={reconciliations} accounts={accounts} reload={loadAll}/>}
        {tab==='settings' && <SettingsPanel email={session.user.email} orgName={orgName} reload={loadAll}/>}
      </div>
      <footer>Los saldos son registros de control. Tesorería no consulta bancos ni ejecuta transferencias.</footer>
    </main>
  </div>;
}

function SetupScreen(){return <div className="center-screen"><div className="auth-card"><div className="brand-mark large">T</div><h1>Configura Tesorería</h1><p>Conecta tu proyecto de Supabase para comenzar.</p><ol><li>Copia <code>.env.example</code> como <code>.env</code>.</li><li>Agrega la URL y la clave publicable (anon) de Supabase.</li><li>Ejecuta la migración SQL incluida en <code>supabase/migrations</code>.</li><li>Reinicia el servidor con <code>npm run dev</code>.</li></ol><p className="muted">Nunca coloques la clave <code>service_role</code> en el frontend.</p></div></div>}

function AuthScreen(){
  const [mode,setMode]=useState<'in'|'up'>('in'); const [email,setEmail]=useState(''); const [password,setPassword]=useState(''); const [name,setName]=useState(''); const [org,setOrg]=useState(''); const [busy,setBusy]=useState(false); const [message,setMessage]=useState('');
  async function submit(e:FormEvent){e.preventDefault();if(!supabase)return;setBusy(true);setMessage('');
    if(mode==='in'){const {error}=await supabase.auth.signInWithPassword({email,password});if(error)setMessage(error.message);}
    else {const {data,error}=await supabase.auth.signUp({email,password,options:{data:{full_name:name,organization_name:org}}});if(error)setMessage(error.message);else if(!data.session)setMessage('Revisa tu correo para confirmar la cuenta. Luego inicia sesión.');else setMessage('Cuenta creada. Ejecuta la configuración inicial de organización descrita en el README.');}
    setBusy(false);
  }
  return <div className="center-screen"><form className="auth-card" onSubmit={submit}><div className="brand-mark large">T</div><h1>{mode==='in'?'Bienvenido de nuevo':'Crear acceso'}</h1><p>Control compartido y ordenado de los fondos.</p>{mode==='up'&&<><label>Tu nombre<input required value={name} onChange={e=>setName(e.target.value)} /></label><label>Nombre de la organización<input required value={org} onChange={e=>setOrg(e.target.value)}/></label></>}<label>Correo electrónico<input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Contraseña<input type="password" minLength={8} required value={password} onChange={e=>setPassword(e.target.value)}/></label>{message&&<div className="alert">{message}</div>}<button className="button primary full" disabled={busy}>{busy?'Procesando…':mode==='in'?'Iniciar sesión':'Crear cuenta'}</button><button type="button" className="text-button" onClick={()=>{setMode(mode==='in'?'up':'in');setMessage('')}}>{mode==='in'?'¿Primera vez? Crear cuenta':'Ya tengo cuenta. Iniciar sesión'}</button></form></div>;
}

function Dashboard({balance,income,expense,funds,accounts,movements,setTab}:{balance:number;income:number;expense:number;funds:Fund[];accounts:Account[];movements:Movement[];setTab:(t:Tab)=>void}){
  return <><div className="welcome-row"><div><h2>Vista general</h2><p>Una lectura rápida de los movimientos registrados.</p></div><button className="button primary" onClick={()=>setTab('movements')}><Plus size={17}/>Nuevo movimiento</button></div>
    <div className="stats-grid"><Stat label="Saldo neto registrado" value={money(balance)} tone="teal" note="Ingresos + aperturas − gastos"/><Stat label="Ingresos registrados" value={money(income)} tone="green" note="Movimientos publicados"/><Stat label="Gastos registrados" value={money(expense)} tone="orange" note="Movimientos publicados"/><Stat label="Fondos activos" value={String(funds.filter(f=>f.active).length)} tone="blue" note={`${accounts.filter(a=>a.active).length} cuentas de custodia`}/></div>
    <div className="dashboard-grid"><section className="panel"><div className="panel-head"><div><h3>Movimientos recientes</h3><p>Últimos registros publicados</p></div><button className="text-button" onClick={()=>setTab('movements')}>Ver todos</button></div>{movements.slice(0,6).length?movements.slice(0,6).map(m=><MovementRow key={m.id} m={m}/>):<Empty text="Todavía no hay movimientos registrados."/>}</section>
    <section className="panel"><div className="panel-head"><div><h3>Fondos</h3><p>Destinos contables configurados</p></div><button className="text-button" onClick={()=>setTab('funds')}>Administrar</button></div>{funds.filter(f=>f.active).slice(0,6).map(f=><div className="simple-row" key={f.id}><span className="fund-dot"/><b>{f.name}</b><span className="muted">Activo</span></div>)}{!funds.length&&<Empty text="Crea el primer fondo para comenzar."/>}</section></div>
    <div className="info-note"><b>Importante:</b> el saldo mostrado se calcula con los movimientos registrados. No es una consulta bancaria ni sustituye una conciliación con el saldo informado por la persona custodio.</div>
  </>;
}
function Stat({label,value,tone,note}:{label:string;value:string;tone:string;note:string}){return <div className="stat-card"><div className={`stat-icon ${tone}`}><Wallet size={18}/></div><span>{label}</span><strong>{value}</strong><small>{note}</small></div>}
function MovementRow({m}:{m:Movement}){const positive=m.kind==='INCOME'||m.kind==='OPENING';return <div className="movement-row"><div className={`movement-symbol ${positive?'positive':'negative'}`}>{positive?'+':'−'}</div><div className="movement-info"><b>{m.description}</b><small>{dateLabel(m.movement_date)} · {kindLabel(m.kind)}</small></div><strong className={positive?'amount-positive':'amount-negative'}>{positive?'+':'−'}{money(m.amount)}</strong></div>}
function kindLabel(k:string){return ({INCOME:'Ingreso',EXPENSE:'Gasto',TRANSFER:'Traslado',OPENING:'Saldo inicial'} as Record<string,string>)[k]||k}
function Empty({text}:{text:string}){return <div className="empty-state">{text}</div>}

function Movements({movements,funds,accounts,contributors,reload,notify}:{movements:Movement[];funds:Fund[];accounts:Account[];contributors:Contributor[];reload:()=>void;notify:(s:string)=>void}){
 const [open,setOpen]=useState(false); const [kind,setKind]=useState<'INCOME'|'EXPENSE'|'TRANSFER'|'OPENING'>('INCOME'); const [desc,setDesc]=useState(''); const [amount,setAmount]=useState(''); const [date,setDate]=useState(today()); const [recipient,setRecipient]=useState(''); const [contributor,setContributor]=useState(''); const [allocs,setAllocs]=useState([{fund_id:'',account_id:'',amount:''}]); const [file,setFile]=useState<File|null>(null); const [busy,setBusy]=useState(false); const [filter,setFilter]=useState('ALL');
 const visible=movements.filter(m=>filter==='ALL'||m.kind===filter);
 function updateAlloc(i:number,key:string,value:string){setAllocs(old=>old.map((a,n)=>n===i?{...a,[key]:value}:a))}
 function addAlloc(){setAllocs(old=>[...old,{fund_id:'',account_id:'',amount:''}])}
 async function save(e:FormEvent){e.preventDefault();if(!supabase)return;setBusy(true);
   const parsed=allocs.map(a=>({...a,amount:Number(a.amount)}));
   if(parsed.some(a=>!a.fund_id||!a.account_id||!Number.isFinite(a.amount)||a.amount<=0)){notify('Completa cada asignación con fondo, cuenta y monto positivo.');setBusy(false);return;}
   const total=parsed.reduce((s,a)=>s+a.amount,0);if(Math.abs(total-Number(amount))>0.005){notify('La suma de las asignaciones debe coincidir con el monto total.');setBusy(false);return;}
   if(kind==='EXPENSE'&&!recipient.trim()){notify('Indica quién recibió o realizó el pago.');setBusy(false);return;}
   const payload={p_kind:kind,p_description:desc,p_amount:Number(amount),p_movement_date:date,p_recipient:recipient||null,p_contributor_id:contributor||null,p_allocations:parsed.map(a=>({fund_id:a.fund_id,account_id:a.account_id,amount:a.amount}))};
   const {data,error}=await supabase.rpc('create_movement',payload);
   if(error){notify(error.message);setBusy(false);return;}
   if(file&&data){const path=`${data}/${crypto.randomUUID()}-${file.name.replace(/[^a-zA-Z0-9._-]/g,'_')}`;const up=await supabase.storage.from('movement-proofs').upload(path,file,{upsert:false});if(up.error)notify(`Movimiento guardado, pero falló el comprobante: ${up.error.message}`);else {const meta=await supabase.rpc('register_movement_attachment',{p_movement_id:data,p_path:path,p_file_name:file.name,p_mime_type:file.type,p_size:file.size});if(meta.error)notify(`Movimiento guardado, pero no se registró el comprobante: ${meta.error.message}`);}}
   setBusy(false);setOpen(false);setDesc('');setAmount('');setRecipient('');setFile(null);setAllocs([{fund_id:'',account_id:'',amount:''}]);notify('Movimiento registrado.');reload();
 }
 async function voidMovement(id:string){const reason=prompt('Motivo de la anulación (obligatorio):');if(!reason?.trim()||!supabase)return;const {error}=await supabase.rpc('void_movement',{p_movement_id:id,p_reason:reason});notify(error?.message||'Movimiento anulado mediante registro de auditoría.');reload();}
 return <><div className="section-intro"><div><h2>Libro de movimientos</h2><p>Registra ingresos, gastos, saldos iniciales y traslados con distribución por fondo.</p></div><button className="button primary" onClick={()=>setOpen(!open)}><Plus size={17}/>Registrar</button></div>
 {open&&<form className="panel form-panel" onSubmit={save}><div className="panel-head"><div><h3>Nuevo movimiento</h3><p>La suma de las asignaciones debe ser igual al total.</p></div><button type="button" className="icon-btn" onClick={()=>setOpen(false)}>×</button></div>
 <div className="form-grid"><label>Tipo<select value={kind} onChange={e=>setKind(e.target.value as any)}><option value="INCOME">Ingreso</option><option value="EXPENSE">Gasto</option><option value="OPENING">Saldo inicial</option></select></label><label>Fecha<input type="date" required value={date} onChange={e=>setDate(e.target.value)}/></label><label className="span-2">Descripción<input required value={desc} onChange={e=>setDesc(e.target.value)} placeholder="Ej. Aporte mensual / compra de materiales"/></label><label>Monto total (CRC)<input type="number" min="0.01" step="0.01" required value={amount} onChange={e=>setAmount(e.target.value)}/></label>{kind==='EXPENSE'&&<label>Persona que recibió el pago<input required value={recipient} onChange={e=>setRecipient(e.target.value)} placeholder="Nombre del destinatario"/></label>}{kind==='INCOME'&&<label>Aportante<select value={contributor} onChange={e=>setContributor(e.target.value)}><option value="">No especificado</option>{contributors.map(c=><option value={c.id} key={c.id}>{c.name}</option>)}</select></label>}</div>
 <div className="allocation-head"><b>Distribución del movimiento</b><button type="button" className="text-button" onClick={addAlloc}>+ Agregar asignación</button></div>
 {allocs.map((a,i)=><div className="allocation-row" key={i}><label>Fondo<select required value={a.fund_id} onChange={e=>updateAlloc(i,'fund_id',e.target.value)}><option value="">Selecciona</option>{funds.filter(f=>f.active).map(f=><option key={f.id} value={f.id}>{f.name}</option>)}</select></label><label>Cuenta<select required value={a.account_id} onChange={e=>updateAlloc(i,'account_id',e.target.value)}><option value="">Selecciona</option>{accounts.filter(x=>x.active).map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label><label>Monto<input type="number" min="0.01" step="0.01" required value={a.amount} onChange={e=>updateAlloc(i,'amount',e.target.value)}/></label>{allocs.length>1&&<button type="button" className="icon-btn" onClick={()=>setAllocs(old=>old.filter((_,n)=>n!==i))}>×</button>}</div>)}
 <label className="file-field"><Paperclip size={16}/> Comprobante (opcional)<input type="file" accept="image/*,.pdf" onChange={e=>setFile(e.target.files?.[0]||null)}/>{file&&<small>{file.name}</small>}</label>
 <div className="form-actions"><span className="muted">Asignado: {money(allocs.reduce((s,a)=>s+Number(a.amount||0),0))} / {money(amount)}</span><button className="button primary" disabled={busy}>{busy?'Guardando…':'Guardar movimiento'}</button></div></form>}
 <div className="filter-row"><select value={filter} onChange={e=>setFilter(e.target.value)}><option value="ALL">Todos los tipos</option><option value="INCOME">Ingresos</option><option value="EXPENSE">Gastos</option><option value="TRANSFER">Traslados</option><option value="OPENING">Saldos iniciales</option></select><span>{visible.length} registros</span></div>
 <div className="panel table-panel"><div className="table-wrap"><table><thead><tr><th>Fecha</th><th>Movimiento</th><th>Tipo</th><th>Persona</th><th className="right">Monto</th><th>Estado</th><th></th></tr></thead><tbody>{visible.map(m=><tr key={m.id}><td>{dateLabel(m.movement_date)}</td><td><b>{m.description}</b></td><td>{kindLabel(m.kind)}</td><td>{m.recipient||m.contributor_name||'—'}</td><td className="right"><b>{money(m.amount)}</b></td><td><span className={`status ${m.status==='POSTED'?'posted':'void'}`}>{m.status==='POSTED'?'Publicado':'Anulado'}</span></td><td>{m.status==='POSTED'&&<button className="text-button danger-text" onClick={()=>voidMovement(m.id)}>Anular</button>}</td></tr>)}</tbody></table>{!visible.length&&<Empty text="No hay movimientos para mostrar."/>}</div></div>
 </>;
}

function Catalog({title,description,table,rows,reload}:{title:string;description:string;table:'funds'|'accounts';rows:any[];reload:()=>void}){
 const [name,setName]=useState('');const [extra,setExtra]=useState('');const [busy,setBusy]=useState(false);
 async function add(e:FormEvent){e.preventDefault();if(!supabase)return;setBusy(true);const {error}=await supabase.rpc(table==='funds'?'create_fund':'create_account',table==='funds'?{p_name:name,p_description:extra||null}:{p_name:name,p_institution:extra||null,p_last_four:null});if(error)alert(error.message);else{setName('');setExtra('');reload()}setBusy(false)}
 async function toggle(id:string,active:boolean){if(!supabase)return;const {error}=await supabase.from(table).update({active:!active}).eq('id',id);if(error)alert(error.message);reload()}
 return <><div className="section-intro"><div><h2>{title}</h2><p>{description}</p></div></div><form className="panel inline-form" onSubmit={add}><label>Nombre<input required value={name} onChange={e=>setName(e.target.value)} placeholder={table==='funds'?'Ej. Actividades':'Ej. Cuenta principal'}/></label><label>{table==='funds'?'Descripción':'Banco / institución'}<input value={extra} onChange={e=>setExtra(e.target.value)}/></label><button className="button primary" disabled={busy}><Plus size={16}/>Agregar</button></form><div className="panel list-panel">{rows.map(r=><div className="catalog-row" key={r.id}><div><b>{r.name}</b><small>{r.description||r.institution||'Sin detalle adicional'}</small></div><span className={`status ${r.active?'posted':'void'}`}>{r.active?'Activo':'Inactivo'}</span><button className="text-button" onClick={()=>toggle(r.id,r.active)}>{r.active?'Desactivar':'Activar'}</button></div>)}{!rows.length&&<Empty text="Aún no hay registros. Agrega el primero arriba."/>}</div></>;
}
function Contributors({rows,reload}:{rows:Contributor[];reload:()=>void}){const [name,setName]=useState('');const [email,setEmail]=useState('');async function add(e:FormEvent){e.preventDefault();if(!supabase)return;const {error}=await supabase.rpc('create_contributor',{p_name:name,p_email:email||null});if(error)alert(error.message);else{name&&setName('');setEmail('');reload()}}return <><div className="section-intro"><div><h2>Aportantes</h2><p>Personas que realizan contribuciones. Un aportante puede contribuir a distintos fondos.</p></div></div><form className="panel inline-form" onSubmit={add}><label>Nombre<input required value={name} onChange={e=>setName(e.target.value)}/></label><label>Correo (opcional)<input type="email" value={email} onChange={e=>setEmail(e.target.value)}/></label><button className="button primary"><Plus size={16}/>Agregar</button></form><div className="panel list-panel">{rows.map(c=><div className="catalog-row" key={c.id}><div><b>{c.name}</b><small>{c.email||'Sin correo registrado'}</small></div><span className="status posted">Activo</span></div>)}{!rows.length&&<Empty text="Aún no hay aportantes registrados."/>}</div></>}
function Reconciliations({rows,accounts,reload}:{rows:Reconciliation[];accounts:Account[];reload:()=>void}){const [account,setAccount]=useState('');const [date,setDate]=useState(today());const [reported,setReported]=useState('');const [notes,setNotes]=useState('');const [busy,setBusy]=useState(false);async function save(e:FormEvent){e.preventDefault();if(!supabase)return;setBusy(true);const {error}=await supabase.rpc('create_reconciliation',{p_account_id:account,p_cutoff_date:date,p_reported_balance:Number(reported),p_notes:notes||null});if(error)alert(error.message);else{setReported('');setNotes('');reload()}setBusy(false)}return <><div className="section-intro"><div><h2>Conciliación de saldos</h2><p>Compara el saldo esperado en el libro con el saldo informado por la persona custodio.</p></div></div><form className="panel form-panel" onSubmit={save}><div className="form-grid"><label>Cuenta<select required value={account} onChange={e=>setAccount(e.target.value)}><option value="">Selecciona una cuenta</option>{accounts.filter(a=>a.active).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label>Fecha de corte<input type="date" required value={date} onChange={e=>setDate(e.target.value)}/></label><label>Saldo informado (CRC)<input type="number" step="0.01" required value={reported} onChange={e=>setReported(e.target.value)}/></label><label>Notas<input value={notes} onChange={e=>setNotes(e.target.value)} placeholder="Observaciones o diferencias explicadas"/></label></div><p className="muted">El sistema calcula el saldo esperado con movimientos publicados hasta la fecha de corte. La conciliación nunca modifica los movimientos.</p><button className="button primary" disabled={busy}>{busy?'Guardando…':'Guardar conciliación'}</button></form><div className="panel table-panel"><div className="table-wrap"><table><thead><tr><th>Fecha de corte</th><th>Cuenta</th><th className="right">Esperado</th><th className="right">Informado</th><th className="right">Diferencia</th></tr></thead><tbody>{rows.map(r=><tr key={r.id}><td>{dateLabel(r.cutoff_date)}</td><td>{r.accounts?.name||'Cuenta'}</td><td className="right">{money(r.expected_balance)}</td><td className="right">{money(r.reported_balance)}</td><td className={`right ${Number(r.difference)===0?'amount-positive':'amount-negative'}`}>{money(r.difference)}</td></tr>)}</tbody></table>{!rows.length&&<Empty text="Todavía no hay conciliaciones."/>}</div></div></>}
function SettingsPanel({email,orgName,reload}:{email:string;orgName:string;reload:()=>void}){const [name,setName]=useState(orgName);async function update(e:FormEvent){e.preventDefault();if(!supabase)return;const {error}=await supabase.rpc('rename_organization',{p_name:name});alert(error?.message||'Nombre actualizado.');reload()}return <><div className="section-intro"><div><h2>Configuración</h2><p>Información de la organización y acceso.</p></div></div><form className="panel form-panel narrow" onSubmit={update}><label>Nombre de la organización<input value={name} onChange={e=>setName(e.target.value)} required/></label><label>Usuario conectado<input value={email} disabled/></label><button className="button primary">Guardar cambios</button></form><div className="info-note">Para agregar otra persona tesorera, utiliza la invitación de usuarios de Supabase Auth y después asigna su perfil como miembro de la organización. Consulta la sección de administración de miembros en el README.</div></>}
