import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useAuth } from '@clerk/react';
import { ArrowRight, BadgePercent, Copy, Handshake, KeyRound, LayoutDashboard, LoaderCircle, Pencil, Search, Users } from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL ?? '';
type AdminUser = { id: string; name: string; email: string | null; role: string; createdAt: string; plan: 'free' | 'paid' | null; subscriptionStatus: 'active' | 'past_due' | 'canceled' | null; childrenLimit: number | null };
type Voucher = { id: string; code: string; discountType: 'percent' | 'fixed'; discountValue: number; maxRedemptions: number | null; expiresAt: string | null; active: boolean };
type Ambassador = { id: string; name: string; email: string; referralCode: string; commissionBps: number; fixedBenefitCents: number; benefitDescription: string | null; active: boolean; referralLink?: string; defaultVoucherId?: string | null };
type Commission = { id: string; ambassadorId: string; stripeInvoiceId: string; amountCents: number; invoiceAmountCents?: number | null; status: 'accrued' | 'paid' | 'reversed'; createdAt: string; paidAt?: string | null };

// Mensagens da API em português (antes a tela mostrava o código cru, ex.: invalid_body).
const ERROR_MESSAGES: Record<string, string> = {
  invalid_body: 'Confira os campos: algum valor está fora do formato aceito.',
  voucher_code_exists: 'Já existe um voucher com esse código.',
  referral_code_exists: 'Já existe um embaixador com esse código de indicação.',
  parent_not_found: 'Só é possível mudar o plano de contas de responsável.',
  ambassador_inactive: 'Ative o embaixador antes de gerar o link de acesso.',
  not_found: 'Registro não encontrado.',
  user_not_found: 'Usuário não encontrado (talvez já tenha sido excluído).',
  cannot_delete_superadmin: 'A conta de superadmin não pode ser excluída por aqui.',
  confirmation_required: 'Digite APAGAR TUDO para confirmar.',
  stripe_cancel_failed: 'Não foi possível cancelar a assinatura no Stripe; nada foi apagado.',
};
const moneyBr = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace('.', ',')}`;
type Overview = { users: number; activeSubscriptions: number; activeVouchers: number; activeAmbassadors: number; accruedCommissionCents: number };

const panel = 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm';
const input = 'min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 outline-none focus:border-teal-700 focus:ring-2 focus:ring-teal-700/15';
const button = 'inline-flex min-h-10 items-center justify-center gap-2 rounded-xl bg-teal-800 px-4 text-sm font-bold text-white hover:bg-teal-700 disabled:opacity-50';

export function SuperadminPage() {
  const { getToken } = useAuth();
  const [tab, setTab] = useState<'overview' | 'users' | 'vouchers' | 'ambassadors'>('overview');
  const [overview, setOverview] = useState<Overview | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [vouchers, setVouchers] = useState<Voucher[]>([]);
  const [ambassadors, setAmbassadors] = useState<Ambassador[]>([]);
  const [commissions, setCommissions] = useState<Commission[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const request = useCallback(async <T,>(path: string, options: RequestInit = {}): Promise<T> => {
    const token = await getToken();
    const response = await fetch(`${API_URL}/api/admin${path}`, { ...options, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...options.headers } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(response.status === 403 ? 'Sua conta não tem acesso de superadmin.' : ERROR_MESSAGES[data.error] ?? 'Não foi possível completar a operação.');
    return data as T;
  }, [getToken]);

  const load = useCallback(async () => {
    setError('');
    try {
      if (tab === 'overview') setOverview(await request<Overview>('/overview'));
      if (tab === 'users') setUsers((await request<{ users: AdminUser[] }>(`/users${search ? `?search=${encodeURIComponent(search)}` : ''}`)).users);
      if (tab === 'vouchers') setVouchers((await request<{ vouchers: Voucher[] }>('/vouchers')).vouchers);
      if (tab === 'ambassadors') {
        const data = await request<{ ambassadors: Ambassador[]; commissions: Commission[] }>('/ambassadors');
        setAmbassadors(data.ambassadors); setCommissions(data.commissions);
        setVouchers((await request<{ vouchers: Voucher[] }>('/vouchers')).vouchers);
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Erro ao carregar o portal.'); }
  }, [request, search, tab]);

  useEffect(() => { void load(); }, [load]);

  async function submit(event: FormEvent<HTMLFormElement>, path: string, onSuccess: () => void) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const values = Object.fromEntries(form.entries()) as Record<string, string>;
    if (path === '/vouchers') {
      if (!values.maxRedemptions) delete values.maxRedemptions;
      if (values.expiresAt) values.expiresAt = new Date(values.expiresAt).toISOString();
      else delete values.expiresAt;
      if (values.discountType === 'fixed') values.discountValue = String(Math.round(Number(values.discountValue) * 100));
      else if (!Number.isInteger(Number(values.discountValue)) || Number(values.discountValue) > 100) { setBusy(false); setError('Percentual precisa ser um número inteiro de 1 a 100.'); return; }
      values.code = values.code.trim();
      if (!/^[a-zA-Z0-9_-]{3,32}$/.test(values.code)) { setBusy(false); setError('O código do voucher só aceita letras, números, - e _ (sem espaço).'); return; }
    }
    if (path === '/ambassadors') {
      values.fixedBenefitCents = String(Math.round(Number(values.fixedBenefitCents || 0) * 100));
      values.referralCode = values.referralCode.trim();
      if (!/^[a-zA-Z0-9_-]{3,32}$/.test(values.referralCode)) { setBusy(false); setError('O código de indicação só aceita letras, números, - e _ (sem espaço).'); return; }
      if (!values.defaultVoucherId) delete values.defaultVoucherId;
    }
    try {
      await request(path, { method: 'POST', body: JSON.stringify(values) });
      formElement.reset(); setNotice('Salvo com sucesso.'); onSuccess(); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao salvar.'); }
    finally { setBusy(false); }
  }

  async function updateUser(user: AdminUser, form: HTMLFormElement) {
    const values = new FormData(form);
    setBusy(true); setError('');
    try {
      await request(`/users/${encodeURIComponent(user.id)}/subscription`, { method: 'PATCH', body: JSON.stringify({ plan: values.get('plan'), status: values.get('status'), childrenLimit: Number(values.get('childrenLimit')) }) });
      setNotice(`Acesso de ${user.name} atualizado.`); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao atualizar usuário.'); }
    finally { setBusy(false); }
  }

  async function toggle(path: string, active: boolean) {
    setBusy(true); setError('');
    try { await request(path, { method: 'PATCH', body: JSON.stringify({ active: !active }) }); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao atualizar status.'); }
    finally { setBusy(false); }
  }

  async function updateCommission(commission: Commission) {
    const status = commission.status === 'accrued' ? 'paid' : commission.status === 'paid' ? 'reversed' : 'accrued';
    const question = status === 'paid' ? `Confirmar que ${moneyBr(commission.amountCents)} já foi pago ao embaixador?` : status === 'reversed' ? 'Reverter esta comissão? Ela deixa de contar como paga.' : 'Reabrir esta comissão como “a receber”?';
    if (!window.confirm(question)) return;
    setBusy(true); setError('');
    try { await request(`/commissions/${commission.id}`, { method: 'PATCH', body: JSON.stringify({ status }) }); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao atualizar comissão.'); }
    finally { setBusy(false); }
  }

  const [accessLink, setAccessLink] = useState<{ name: string; url: string; emailed: boolean } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);

  async function generateAccessLink(ambassador: Ambassador) {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await request<{ url: string; emailed: boolean }>(`/ambassadors/${ambassador.id}/access-link`, { method: 'POST' });
      setAccessLink({ name: ambassador.name, ...result });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao gerar link.'); }
    finally { setBusy(false); }
  }

  async function saveAmbassador(ambassador: Ambassador, form: HTMLFormElement) {
    const values = new FormData(form);
    setBusy(true); setError('');
    try {
      await request(`/ambassadors/${ambassador.id}`, { method: 'PATCH', body: JSON.stringify({
        name: String(values.get('name') ?? ''), email: String(values.get('email') ?? ''),
        commissionPercent: Number(values.get('commissionPercent')), fixedBenefitCents: Math.round(Number(values.get('fixedBenefit') || 0) * 100),
        defaultVoucherId: String(values.get('defaultVoucherId') ?? '') || null,
      }) });
      setEditing(null); setNotice(`${ambassador.name} atualizado.`); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao salvar.'); }
    finally { setBusy(false); }
  }

  async function deleteUser(user: AdminUser) {
    const kind = user.role === 'parent' ? 'responsável (e as crianças que só ele acompanha, a assinatura e o login)' : user.role === 'child' ? 'criança (conversas, fotos, localização)' : 'contato';
    if (!window.confirm(`Excluir DEFINITIVAMENTE ${user.name}?\n\nApaga a conta de ${kind}. Não dá para desfazer.`)) return;
    setBusy(true); setError(''); setNotice('');
    try { await request(`/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' }); setNotice(`${user.name} excluído.`); await load(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha ao excluir.'); }
    finally { setBusy(false); }
  }

  const [purgeText, setPurgeText] = useState('');
  async function purgeAll() {
    if (purgeText !== 'APAGAR TUDO') return;
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await request<{ kept: string[]; deletedParents: number; deletedChildren: number; deletedContacts: number; failed: Array<{ id: string; error: string }> }>('/purge', { method: 'POST', body: JSON.stringify({ confirm: purgeText }) });
      setPurgeText('');
      setNotice(`Limpeza concluída: ${r.deletedParents} responsáveis, ${r.deletedChildren} crianças e ${r.deletedContacts} contatos excluídos. Mantidas: ${r.kept.length} contas.${r.failed.length ? ` Falharam: ${r.failed.length}.` : ''}`);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Falha na limpeza.'); }
    finally { setBusy(false); }
  }

  const voucherLabel = (v: Voucher) => `${v.code} · ${v.discountType === 'percent' ? `${v.discountValue}%` : moneyBr(v.discountValue)}${v.active ? '' : ' (inativo)'}`;
  const voucherOptions = (selected?: string | null) => [<option key="none" value="">Sem desconto para o cliente</option>, ...vouchers.filter((v) => v.active || v.id === selected).map((v) => <option key={v.id} value={v.id}>{voucherLabel(v)}</option>)];
  const ambassadorDiscount = (a: Ambassador) => { const v = vouchers.find((x) => x.id === a.defaultVoucherId); return v ? ` · cliente ganha ${v.discountType === 'percent' ? `${v.discountValue}%` : moneyBr(v.discountValue)} (${v.code})` : ''; };

  const ambassadorName = (id: string) => ambassadors.find((a) => a.id === id)?.name ?? 'Embaixador';

  const tabs = [
    { id: 'overview', label: 'Visão geral', icon: LayoutDashboard },
    { id: 'users', label: 'Usuários', icon: Users },
    { id: 'vouchers', label: 'Vouchers', icon: BadgePercent },
    { id: 'ambassadors', label: 'Embaixadores', icon: Handshake },
  ] as const;
  const title = tabs.find((item) => item.id === tab)?.label;

  return <main className="min-h-screen bg-slate-50 text-slate-900">
    <header className="border-b border-slate-200 bg-white"><div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-4">
      <a href="/dashboard" className="flex items-center gap-3 font-extrabold"><span className="grid size-10 place-items-center rounded-xl bg-teal-800 text-white">A</span><span>Ampara <span className="font-medium text-slate-500">/ Superadmin</span></span></a>
      <a className="inline-flex items-center gap-2 text-sm font-semibold text-teal-800" href="/dashboard">Voltar ao app <ArrowRight size={16} /></a>
    </div></header>
    <div className="mx-auto grid max-w-7xl gap-6 px-5 py-8 md:grid-cols-[220px_1fr]">
      <aside className={`${panel} h-fit p-2`}><nav className="grid gap-1">{tabs.map(({ id, label, icon: Icon }) => <button key={id} onClick={() => setTab(id)} className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-left text-sm font-bold ${tab === id ? 'bg-teal-50 text-teal-900' : 'text-slate-600 hover:bg-slate-50'}`}><Icon size={18} />{label}</button>)}</nav></aside>
      <section className="min-w-0"><div className="mb-5 flex flex-wrap items-end justify-between gap-3"><div><p className="text-xs font-bold uppercase tracking-[.16em] text-teal-800">Painel de gestão</p><h1 className="mt-1 text-3xl font-extrabold tracking-tight">{title}</h1></div><button className="min-h-10 rounded-xl border border-slate-300 px-4 text-sm font-bold" onClick={() => void load()}>Atualizar</button></div>
        {error && <div role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{error}</div>}
        {notice && <div role="status" className="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
        {busy && <div className="mb-4 flex items-center gap-2 text-sm text-slate-500"><LoaderCircle className="animate-spin" size={16} /> Salvando…</div>}
        {tab === 'overview' && <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[
          ['Usuários cadastrados', overview?.users], ['Assinaturas ativas', overview?.activeSubscriptions], ['Vouchers ativos', overview?.activeVouchers], ['Embaixadores ativos', overview?.activeAmbassadors], ['Comissões a pagar', `R$ ${((overview?.accruedCommissionCents ?? 0) / 100).toFixed(2).replace('.', ',')}`],
        ].map(([label, value]) => <article className={panel} key={String(label)}><p className="text-sm font-semibold text-slate-500">{label}</p><p className="mt-3 text-3xl font-extrabold">{value ?? '—'}</p></article>)}
          <article className={`${panel} border-rose-200 sm:col-span-2 xl:col-span-3`}><h2 className="font-bold text-rose-800">Zona de perigo: apagar todos os cadastros</h2><p className="mt-2 text-sm leading-6 text-slate-600">Exclui definitivamente todos os responsáveis, crianças e contatos (conversas, fotos, localização, assinaturas e logins), além dos vouchers e dos cliques de embaixador. Ficam só a sua conta de superadmin e a conta de revisão das lojas. Embaixadores e comissões são mantidos.</p><div className="mt-3 flex flex-wrap gap-2"><input value={purgeText} onChange={(event) => setPurgeText(event.target.value)} placeholder="Digite APAGAR TUDO" className={`${input} max-w-xs`} /><button disabled={busy || purgeText !== 'APAGAR TUDO'} onClick={() => void purgeAll()} className="min-h-11 rounded-xl bg-rose-700 px-4 text-sm font-bold text-white disabled:opacity-40">Apagar todos os cadastros</button></div></article>
          <article className={`${panel} sm:col-span-2 xl:col-span-3`}><h2 className="font-bold">Integração de pagamentos</h2><p className="mt-2 text-sm leading-6 text-slate-600">As credenciais e os preços do Stripe são gerenciados com segurança no backend. A disponibilidade de pagamentos depende das configurações do ambiente atual.</p></article>
        </div>}
        {tab === 'users' && <div className={panel}><form onSubmit={(event) => { event.preventDefault(); void load(); }} className="mb-4 flex gap-2"><label className="relative flex-1"><Search size={16} className="absolute left-3 top-3.5 text-slate-400"/><input className={`${input} pl-9`} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por nome, e-mail ou ID" /></label><button className={button}>Buscar</button></form><div className="overflow-x-auto"><table className="w-full min-w-[680px] text-left text-sm"><thead><tr className="border-b text-xs uppercase text-slate-500"><th className="py-3">Usuário</th><th>Tipo</th><th>Plano e acesso</th><th></th></tr></thead><tbody>{users.map((user) => <tr key={user.id} className="border-b last:border-0"><td className="py-3"><strong>{user.name}</strong><div className="text-xs text-slate-500">{user.email || user.id}</div></td><td>{user.role}</td><td>{user.role === 'parent' ? <form id={`user-${user.id}`} className="flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); void updateUser(user, event.currentTarget); }}><select name="plan" defaultValue={user.plan ?? 'free'} className="rounded-lg border p-2"><option value="free">Gratuito</option><option value="paid">Pago</option></select><select name="status" defaultValue={user.subscriptionStatus ?? 'active'} className="rounded-lg border p-2"><option value="active">Ativo</option><option value="past_due">Em atraso</option><option value="canceled">Cancelado</option></select><input name="childrenLimit" defaultValue={user.childrenLimit ?? 1} type="number" min="1" max="50" aria-label="Limite de crianças" className="w-20 rounded-lg border p-2" /></form> : <span className="text-xs text-slate-400">Sem plano (conta de {user.role === 'child' ? 'criança' : 'contato'})</span>}</td><td><div className="flex justify-end gap-2">{user.role === 'parent' && <button form={`user-${user.id}`} className="rounded-lg bg-slate-900 px-3 py-2 font-bold text-white">Salvar</button>}<button type="button" disabled={busy} onClick={() => void deleteUser(user)} className="rounded-lg border border-rose-300 px-3 py-2 font-bold text-rose-700 hover:bg-rose-50 disabled:opacity-40">Excluir</button></div></td></tr>)}</tbody></table></div></div>}
        {tab === 'vouchers' && <div className="grid gap-4 xl:grid-cols-[340px_1fr]"><form className={panel} onSubmit={(event) => void submit(event, '/vouchers', () => setNotice('Voucher criado.'))}><h2 className="mb-4 font-bold">Criar voucher</h2><div className="grid gap-3"><label className="grid gap-1 text-sm font-semibold">Código<input name="code" required minLength={3} maxLength={32} className={input} placeholder="BEMVINDO20" /></label><label className="grid gap-1 text-sm font-semibold">Tipo de desconto<select name="discountType" className={input}><option value="percent">Percentual</option><option value="fixed">Valor fixo em reais</option></select></label><label className="grid gap-1 text-sm font-semibold">Valor<input name="discountValue" required type="number" min="1" max="100000000" step="0.01" className={input} placeholder="20 ou 10,00" /><small className="font-normal text-slate-500">Percentual: 1–100. Para valor fixo, informe em reais.</small></label><label className="grid gap-1 text-sm font-semibold">Limite de usos<input name="maxRedemptions" type="number" min="1" className={input} placeholder="Sem limite" /></label><label className="grid gap-1 text-sm font-semibold">Validade<input name="expiresAt" type="datetime-local" className={input} /></label><button disabled={busy} className={button}>Criar voucher</button></div></form><div className={panel}><h2 className="mb-4 font-bold">Vouchers</h2><div className="grid gap-2">{vouchers.map((voucher) => <div key={voucher.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3"><div><strong>{voucher.code}</strong><p className="text-sm text-slate-500">{voucher.discountType === 'percent' ? `${voucher.discountValue}%` : `R$ ${(voucher.discountValue / 100).toFixed(2).replace('.', ',')}`} · {voucher.maxRedemptions ?? 'Sem limite'} usos</p></div><button disabled={busy} onClick={() => void toggle(`/vouchers/${voucher.id}`, voucher.active)} className={`rounded-lg px-3 py-2 text-sm font-bold ${voucher.active ? 'bg-emerald-50 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>{voucher.active ? 'Ativo · desativar' : 'Inativo · ativar'}</button></div>)}</div></div></div>}
        {tab === 'ambassadors' && <div className="grid gap-4 xl:grid-cols-[360px_1fr]"><form className={panel} onSubmit={(event) => void submit(event, '/ambassadors', () => setNotice('Embaixador cadastrado.'))}><h2 className="mb-4 font-bold">Cadastrar embaixador</h2><div className="grid gap-3"><label className="grid gap-1 text-sm font-semibold">Nome<input name="name" required className={input} /></label><label className="grid gap-1 text-sm font-semibold">E-mail<input name="email" type="email" required className={input} /></label><label className="grid gap-1 text-sm font-semibold">Código de indicação<input name="referralCode" required minLength={3} className={input} /></label><label className="grid gap-1 text-sm font-semibold">Comissão por assinatura (%)<input name="commissionPercent" required type="number" min="0" max="100" step="0.1" defaultValue="10" className={input} /></label><label className="grid gap-1 text-sm font-semibold">Benefício fixo por pagamento (R$)<input name="fixedBenefitCents" type="number" min="0" step="0.01" defaultValue="0" className={input} /><small className="font-normal text-slate-500">Informe em reais; fica registrado para apuração.</small></label><label className="grid gap-1 text-sm font-semibold">Desconto para quem compra pelo link<select name="defaultVoucherId" className={input}>{voucherOptions()}</select><small className="font-normal text-slate-500">Crie o voucher na aba Vouchers. Vale no primeiro pagamento.</small></label><label className="grid gap-1 text-sm font-semibold">Outros benefícios<textarea name="benefitDescription" maxLength={500} className={input} /></label><button disabled={busy} className={button}>Cadastrar</button></div></form><div className="grid gap-4"><div className={panel}><h2 className="mb-3 font-bold">Embaixadores</h2><div className="grid gap-2">{accessLink && <div className="mb-3 rounded-xl border border-teal-200 bg-teal-50 p-3 text-sm"><p className="font-bold text-teal-900">Link de acesso de {accessLink.name} (vale 30 min, uso único)</p><p className="mt-1 text-teal-900">{accessLink.emailed ? 'Também foi enviado por e-mail.' : 'E-mail não enviado (Resend não configurado): copie e mande por WhatsApp.'}</p><div className="mt-2 break-all rounded-lg bg-white p-2 font-mono text-xs">{accessLink.url}</div><div className="mt-2 flex gap-2"><button onClick={() => void navigator.clipboard.writeText(accessLink.url)} className="inline-flex items-center gap-1 rounded-lg bg-teal-800 px-3 py-1.5 font-bold text-white"><Copy size={14}/> Copiar</button><a target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`Seu acesso ao Portal do Embaixador Ampara (vale 30 min): ${accessLink.url}`)}`} className="rounded-lg border px-3 py-1.5 font-bold">WhatsApp</a><button onClick={() => setAccessLink(null)} className="rounded-lg px-3 py-1.5 font-bold text-slate-500">Fechar</button></div></div>}
{ambassadors.map((ambassador) => <div className="rounded-xl border p-3" key={ambassador.id}>{editing === ambassador.id
  ? <form className="grid gap-2 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void saveAmbassador(ambassador, event.currentTarget); }}>
      <label className="grid gap-1 text-xs font-semibold">Nome<input name="name" defaultValue={ambassador.name} required className={input} /></label>
      <label className="grid gap-1 text-xs font-semibold">E-mail<input name="email" type="email" defaultValue={ambassador.email} required className={input} /></label>
      <label className="grid gap-1 text-xs font-semibold">Comissão (%)<input name="commissionPercent" type="number" min="0" max="100" step="0.1" defaultValue={ambassador.commissionBps / 100} className={input} /></label>
      <label className="grid gap-1 text-xs font-semibold">Benefício fixo (R$)<input name="fixedBenefit" type="number" min="0" step="0.01" defaultValue={ambassador.fixedBenefitCents / 100} className={input} /></label>
      <label className="grid gap-1 text-xs font-semibold sm:col-span-2">Desconto para quem compra pelo link<select name="defaultVoucherId" defaultValue={ambassador.defaultVoucherId ?? ''} className={input}>{voucherOptions(ambassador.defaultVoucherId)}</select></label>
      <div className="flex gap-2 sm:col-span-2"><button disabled={busy} className={button}>Salvar</button><button type="button" onClick={() => setEditing(null)} className="rounded-xl border px-4 text-sm font-bold">Cancelar</button></div>
      <p className="text-xs text-slate-500 sm:col-span-2">O código de indicação não muda (já pode estar em links e assinaturas).</p>
    </form>
  : <div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><strong>{ambassador.name}</strong><p className="text-sm text-slate-500">{ambassador.referralCode} · {ambassador.commissionBps / 100}% + {moneyBr(ambassador.fixedBenefitCents)}{ambassadorDiscount(ambassador)} · {ambassador.email}</p>{ambassador.referralLink && <p className="break-all text-xs text-teal-800">{ambassador.referralLink}</p>}{ambassador.benefitDescription && <p className="text-xs text-slate-500">{ambassador.benefitDescription}</p>}</div>
      <div className="flex flex-wrap gap-2"><button disabled={busy || !ambassador.active} onClick={() => void generateAccessLink(ambassador)} className="inline-flex items-center gap-1 rounded-lg bg-teal-800 px-3 py-2 text-sm font-bold text-white disabled:opacity-40"><KeyRound size={14}/> Link de acesso</button><button disabled={busy} onClick={() => setEditing(ambassador.id)} className="inline-flex items-center gap-1 rounded-lg border px-3 py-2 text-sm font-bold"><Pencil size={14}/> Editar</button><button disabled={busy} onClick={() => void toggle(`/ambassadors/${ambassador.id}`, ambassador.active)} className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-bold">{ambassador.active ? 'Ativo · desativar' : 'Inativo · ativar'}</button></div></div>}
</div>)}</div></div><div className={panel}><h2 className="mb-3 font-bold">Comissões registradas</h2><div className="grid gap-2">{commissions.map((commission) => <div key={commission.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-3 text-sm"><span><strong>{ambassadorName(commission.ambassadorId)}</strong> · {commission.status === 'accrued' ? 'a receber' : commission.status === 'paid' ? 'pago' : 'estornado'} · {new Date(commission.createdAt).toLocaleDateString('pt-BR')}{commission.invoiceAmountCents ? ` · venda ${moneyBr(commission.invoiceAmountCents)}` : ''}<span className="block text-xs text-slate-400">{commission.stripeInvoiceId}</span></span><strong>{moneyBr(commission.amountCents)}</strong><button disabled={busy} onClick={() => void updateCommission(commission)} className="rounded-lg border px-3 py-1.5 font-bold">{commission.status === 'accrued' ? 'Marcar como pago' : commission.status === 'paid' ? 'Reverter pagamento' : 'Reabrir comissão'}</button></div>)}{commissions.length === 0 && <p className="text-sm text-slate-500">As comissões aparecerão após pagamentos processados pelo Stripe.</p>}</div><p className="mt-3 text-xs text-slate-500">A marcação de pagamento é para conciliação manual; a transferência ao embaixador não é automática.</p></div></div></div>}
      </section>
    </div>
  </main>;
}
