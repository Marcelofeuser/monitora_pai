import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import QRCode from 'qrcode';
import {
  Check, Copy, Download, LoaderCircle, LogOut, MousePointerClick, RefreshCw, Share2, Users, Wallet, BadgeCheck,
} from 'lucide-react';

// Portal do Embaixador (/parceiro). Não usa o Clerk: o embaixador entra por
// link mágico (e-mail ou link enviado pelo superadmin) e recebe uma sessão
// de 30 dias guardada neste navegador.
const API_URL = import.meta.env.VITE_API_URL ?? '';
const SESSION_KEY = 'ampara_ambassador_session';

type Portal = {
  ambassador: { name: string; email: string; referralCode: string; commissionPercent: number; fixedBenefitCents: number; benefitDescription: string | null; since: string };
  referralLink: string;
  customerDiscount: { code: string; discountType: string; discountValue: number } | null;
  totals: { clicks: number; clicksLast30Days: number; subscribers: number; activeSubscribers: number; paidInvoices: number; pendingCents: number; paidCents: number; reversedCents: number };
  months: Array<{ month: string; clicks: number; newSubscribers: number; commissionCents: number }>;
  commissions: Array<{ id: string; client: string; amountCents: number; invoiceAmountCents: number | null; status: 'accrued' | 'paid' | 'reversed'; createdAt: string; paidAt: string | null }>;
};

const money = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const monthLabel = (key: string) => {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, 15)).toLocaleDateString('pt-BR', { month: 'short', timeZone: 'UTC' }).replace('.', '');
};
const statusLabel = { accrued: 'A receber', paid: 'Pago', reversed: 'Estornado' } as const;
const statusClass = { accrued: 'bg-amber-50 text-amber-800', paid: 'bg-emerald-50 text-emerald-800', reversed: 'bg-slate-100 text-slate-500 line-through' } as const;

const panel = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-teal-800 px-4 text-sm font-bold text-white hover:bg-teal-700 disabled:opacity-50';
const ghost = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 text-sm font-bold text-slate-700 hover:bg-slate-50';

function readSession(): string | null {
  try { return localStorage.getItem(SESSION_KEY); } catch { return null; }
}
function writeSession(token: string | null) {
  try { if (token) localStorage.setItem(SESSION_KEY, token); else localStorage.removeItem(SESSION_KEY); } catch { /* sem storage */ }
}

export function AmbassadorPortal() {
  const [session, setSession] = useState<string | null>(() => readSession());
  const [data, setData] = useState<Portal | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Troca o token do link mágico (?token=) por uma sessão e limpa a URL.
  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('token');
    if (!token) return;
    window.history.replaceState(null, '', '/parceiro');
    setLoading(true);
    fetch(`${API_URL}/api/ambassador/session`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
      .then(async (response) => {
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error === 'ambassador_inactive' ? 'Seu cadastro de embaixador está inativo. Fale com a equipe Ampara.' : 'Este link de acesso expirou ou já foi usado. Peça um novo abaixo.');
        writeSession(body.sessionToken); setSession(body.sessionToken);
      })
      .catch((cause: Error) => setError(cause.message))
      .finally(() => setLoading(false));
  }, []);

  const load = useCallback(async () => {
    if (!session) return;
    setLoading(true); setError('');
    try {
      const response = await fetch(`${API_URL}/api/ambassador/me`, { headers: { 'X-Ambassador-Token': session } });
      if (response.status === 401 || response.status === 403) { writeSession(null); setSession(null); setData(null); setError(response.status === 403 ? 'Seu cadastro de embaixador está inativo.' : 'Sua sessão expirou. Peça um novo link de acesso.'); return; }
      if (!response.ok) throw new Error();
      setData(await response.json());
    } catch { setError('Não foi possível carregar seus números agora. Tente de novo.'); }
    finally { setLoading(false); }
  }, [session]);

  useEffect(() => { void load(); }, [load]);

  async function logout() {
    if (session) await fetch(`${API_URL}/api/ambassador/logout`, { method: 'POST', headers: { 'X-Ambassador-Token': session } }).catch(() => undefined);
    writeSession(null); setSession(null); setData(null);
  }

  return <main className="min-h-screen bg-slate-50 text-slate-900">
    <header className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-4">
      <a href="https://amparakids.com" className="flex items-center gap-3 font-extrabold"><span className="grid size-10 place-items-center rounded-xl bg-teal-800 text-white">A</span><span>Ampara <span className="font-medium text-slate-500">/ Embaixador</span></span></a>
      {data && <button onClick={() => void logout()} className="inline-flex items-center gap-2 text-sm font-semibold text-slate-600"><LogOut size={16} /> Sair</button>}
    </div></header>
    <div className="mx-auto max-w-5xl px-5 py-8">
      {error && <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}
      {!session && !loading && <LoginForm />}
      {session && !data && loading && <div className="flex items-center gap-2 text-slate-500"><LoaderCircle className="animate-spin" size={18} /> Carregando seus números…</div>}
      {data && <Dashboard data={data} loading={loading} onRefresh={() => void load()} />}
    </div>
  </main>;
}

function LoginForm() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const response = await fetch(`${API_URL}/api/ambassador/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
      if (response.status === 429) throw new Error('Muitas tentativas. Espere alguns minutos e tente de novo.');
      if (!response.ok) throw new Error('Confira o e-mail digitado.');
      setSent(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível enviar agora.'); }
    finally { setBusy(false); }
  }

  return <div className={`${panel} mx-auto max-w-md`}>
    <p className="text-xs font-bold uppercase tracking-[.16em] text-teal-800">Portal do Embaixador</p>
    <h1 className="mt-1 text-2xl font-extrabold tracking-tight">Acompanhe suas indicações</h1>
    {sent
      ? <p className="mt-4 rounded-xl bg-emerald-50 p-4 text-sm text-emerald-900">Se <strong>{email}</strong> estiver cadastrado como embaixador, você vai receber um link de acesso em instantes. Ele vale por 30 minutos. Confira também a caixa de spam.</p>
      : <form onSubmit={(event) => void submit(event)} className="mt-5 grid gap-3">
        <label className="grid gap-1 text-sm font-semibold">E-mail cadastrado
          <input type="email" required value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15" placeholder="voce@email.com" />
        </label>
        {error && <p className="text-sm text-rose-700">{error}</p>}
        <button disabled={busy} className={button}>{busy ? <LoaderCircle className="animate-spin" size={16} /> : null} Receber link de acesso</button>
        <p className="text-xs text-slate-500">Não tem senha: enviamos um link de uso único para o seu e-mail.</p>
      </form>}
  </div>;
}

function Dashboard({ data, loading, onRefresh }: { data: Portal; loading: boolean; onRefresh: () => void }) {
  const { ambassador, totals } = data;
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => { void QRCode.toDataURL(data.referralLink, { width: 480, margin: 1, color: { dark: '#134e4a' } }).then(setQr); }, [data.referralLink]);

  const conversion = totals.clicks > 0 ? Math.round((totals.subscribers / totals.clicks) * 1000) / 10 : 0;
  const maxMonth = useMemo(() => Math.max(1, ...data.months.map((m) => m.commissionCents)), [data.months]);
  const firstName = ambassador.name.split(' ')[0];

  async function copy() {
    try { await navigator.clipboard.writeText(data.referralLink); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* sem clipboard */ }
  }
  async function share() {
    const text = `Conheça o Ampara, o app que deixa as crianças conversarem só com quem os pais aprovaram: ${data.referralLink}`;
    if (navigator.share) await navigator.share({ title: 'Ampara', text, url: data.referralLink }).catch(() => undefined);
    else window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  }

  const rule = `${ambassador.commissionPercent.toLocaleString('pt-BR')}% de cada pagamento${ambassador.fixedBenefitCents ? ` + ${money(ambassador.fixedBenefitCents)} por pagamento` : ''}, enquanto o cliente indicado continuar assinante.`;

  return <div className="grid gap-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><p className="text-xs font-bold uppercase tracking-[.16em] text-teal-800">Portal do Embaixador</p><h1 className="mt-1 text-3xl font-extrabold tracking-tight">Olá, {firstName}</h1></div>
      <button onClick={onRefresh} className={ghost}><RefreshCw size={16} className={loading ? 'animate-spin' : ''} /> Atualizar</button>
    </div>

    <section className={`${panel} grid gap-5 md:grid-cols-[1fr_auto]`}>
      <div className="min-w-0">
        <h2 className="font-bold">Seu link de indicação</h2>
        <p className="mt-1 text-sm text-slate-500">Quem assinar por este link conta para você. O código <strong className="text-slate-800">{ambassador.referralCode}</strong> também pode ser digitado na hora do pagamento.</p>
        {data.customerDiscount && <p className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">Quem compra pelo seu link ganha {data.customerDiscount.discountType === 'percent' ? `${data.customerDiscount.discountValue}%` : money(data.customerDiscount.discountValue)} de desconto no primeiro pagamento (cupom {data.customerDiscount.code}).</p>}
        <div className="mt-3 break-all rounded-xl bg-slate-50 p-3 font-mono text-sm text-teal-900">{data.referralLink}</div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={() => void copy()} className={button}>{copied ? <Check size={16} /> : <Copy size={16} />}{copied ? 'Copiado' : 'Copiar link'}</button>
          <button onClick={() => void share()} className={ghost}><Share2 size={16} /> Compartilhar</button>
          {qr && <a href={qr} download={`ampara-${ambassador.referralCode}.png`} className={ghost}><Download size={16} /> Baixar QR code</a>}
        </div>
      </div>
      {qr && <img src={qr} alt={`QR code do link ${ambassador.referralCode}`} className="mx-auto size-40 rounded-xl border border-slate-200 p-2" />}
    </section>

    <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Stat icon={MousePointerClick} label="Cliques no link" value={String(totals.clicks)} hint={`${totals.clicksLast30Days} nos últimos 30 dias`} />
      <Stat icon={Users} label="Assinantes ativos" value={String(totals.activeSubscribers)} hint={`${totals.subscribers} indicados no total · ${conversion.toLocaleString('pt-BR')}% dos cliques`} />
      <Stat icon={Wallet} label="A receber" value={money(totals.pendingCents)} hint={`${totals.paidInvoices} pagamentos de clientes`} tone="amber" />
      <Stat icon={BadgeCheck} label="Já recebido" value={money(totals.paidCents)} hint={totals.reversedCents ? `${money(totals.reversedCents)} estornado` : 'Repasse mensal por PIX'} tone="emerald" />
    </section>

    <section className={panel}>
      <h2 className="font-bold">Sua evolução nos últimos 6 meses</h2>
      <div className="mt-4 grid grid-cols-6 items-end gap-2" style={{ height: 160 }}>
        {data.months.map((m) => <div key={m.month} className="flex h-full flex-col items-center justify-end gap-1">
          <span className="text-[11px] font-semibold text-slate-600">{m.commissionCents ? money(m.commissionCents).replace('R$', '').trim() : ''}</span>
          <div className="w-full max-w-12 rounded-t-lg bg-teal-700" style={{ height: `${Math.max(2, (m.commissionCents / maxMonth) * 120)}px`, opacity: m.commissionCents ? 1 : 0.15 }} title={`${money(m.commissionCents)} em comissões`} />
        </div>)}
      </div>
      <div className="mt-2 grid grid-cols-6 gap-2 text-center text-xs text-slate-500">{data.months.map((m) => <div key={m.month}>
        <div className="font-bold capitalize text-slate-700">{monthLabel(m.month)}</div>
        <div>{m.clicks} cliques</div>
        <div>{m.newSubscribers} assin.</div>
      </div>)}</div>
      <p className="mt-3 text-xs text-slate-500">Barras: comissões geradas no mês.</p>
    </section>

    <section className={panel}>
      <h2 className="mb-3 font-bold">Comissões</h2>
      {data.commissions.length === 0
        ? <p className="text-sm text-slate-500">Assim que um cliente indicado pagar, a comissão aparece aqui.</p>
        : <div className="grid gap-2">{data.commissions.map((c) => <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 p-3 text-sm">
          <div><strong>{c.client}</strong><div className="text-xs text-slate-500">{new Date(c.createdAt).toLocaleDateString('pt-BR')}{c.invoiceAmountCents ? ` · pagamento de ${money(c.invoiceAmountCents)}` : ''}{c.paidAt ? ` · pago em ${new Date(c.paidAt).toLocaleDateString('pt-BR')}` : ''}</div></div>
          <div className="flex items-center gap-2"><span className={`rounded-full px-2 py-0.5 text-xs font-bold ${statusClass[c.status]}`}>{statusLabel[c.status]}</span><strong>{money(c.amountCents)}</strong></div>
        </div>)}</div>}
    </section>

    <section className="rounded-2xl bg-teal-50 p-5 text-sm leading-6 text-teal-950">
      <h2 className="font-bold">Como você ganha</h2>
      <p className="mt-1">{rule}</p>
      {ambassador.benefitDescription && <p className="mt-1">{ambassador.benefitDescription}</p>}
      <p className="mt-1">As comissões “a receber” são pagas por PIX pela equipe Ampara. Se um pagamento for reembolsado, a comissão dele é estornada.</p>
    </section>
  </div>;
}

function Stat({ icon: Icon, label, value, hint, tone }: { icon: typeof Users; label: string; value: string; hint: string; tone?: 'amber' | 'emerald' }) {
  const color = tone === 'amber' ? 'text-amber-700' : tone === 'emerald' ? 'text-emerald-700' : 'text-teal-800';
  return <article className={`${panel} p-4`}>
    <div className={`flex items-center gap-2 text-sm font-semibold text-slate-500`}><Icon size={16} className={color} />{label}</div>
    <p className="mt-2 text-2xl font-extrabold tracking-tight">{value}</p>
    <p className="mt-1 text-xs text-slate-500">{hint}</p>
  </article>;
}
