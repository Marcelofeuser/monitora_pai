import { Router, type IRouter } from "express";
import { and, count, desc, eq, gt, gte, isNull, sql } from "drizzle-orm";
import { z } from "zod/v4";
import {
  ambassadorClicksTable, ambassadorCommissionsTable, ambassadorLoginTokensTable,
  ambassadorSessionsTable, ambassadorsTable, db, subscriptionsTable, usersTable, vouchersTable,
} from "@workspace/db";
import {
  SESSION_TTL_MS, hashToken, issueLoginLink, newToken, referralLink, requireAmbassador,
  type AmbassadorAuthedRequest,
} from "../lib/ambassadorAuth";

// Portal do Embaixador (/parceiro). Rotas públicas: /login, /session, /track.
// Rotas com sessão (X-Ambassador-Token): /me, /logout.
const router: IRouter = Router();

// Limite simples em memória (por IP), suficiente para um único processo da API.
const buckets = new Map<string, { count: number; resetAt: number }>();
function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    if (buckets.size > 10_000) for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
    return true;
  }
  bucket.count += 1;
  return bucket.count <= max;
}

// Limite "suave": sem TRUSTED_PROXY_CIDRS, req.ip é o IP do proxy da Railway,
// então usamos o primeiro X-Forwarded-For (o limite real de segurança é o token).
function clientIp(req: { header(name: string): string | undefined; ip?: string }): string {
  return req.header("x-forwarded-for")?.split(",")[0]?.trim() || req.ip || "unknown";
}

const loginSchema = z.object({ email: z.string().trim().toLowerCase().email().max(200) });
router.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_email" });
  if (!allow(`login:${clientIp(req)}`, 10, 15 * 60 * 1000)) return res.status(429).json({ error: "too_many_requests" });

  const [ambassador] = await db.select().from(ambassadorsTable)
    .where(and(sql`lower(${ambassadorsTable.email}) = ${parsed.data.email}`, eq(ambassadorsTable.active, true)))
    .orderBy(desc(ambassadorsTable.createdAt)).limit(1);
  if (ambassador) {
    const [recent] = await db.select({ id: ambassadorLoginTokensTable.id }).from(ambassadorLoginTokensTable)
      .where(and(eq(ambassadorLoginTokensTable.ambassadorId, ambassador.id), gt(ambassadorLoginTokensTable.createdAt, new Date(Date.now() - 60_000))))
      .limit(1);
    if (!recent) await issueLoginLink(ambassador);
  }
  // Mesma resposta sempre: não revela se o e-mail é de um embaixador.
  return res.json({ ok: true });
});

router.post("/session", async (req, res) => {
  const parsed = z.object({ token: z.string().min(20).max(200) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_token" });
  if (!allow(`session:${clientIp(req)}`, 20, 15 * 60 * 1000)) return res.status(429).json({ error: "too_many_requests" });

  // Uso único e atômico: só um pedido consegue marcar o token como usado.
  const [used] = await db.update(ambassadorLoginTokensTable)
    .set({ usedAt: new Date() })
    .where(and(
      eq(ambassadorLoginTokensTable.tokenHash, hashToken(parsed.data.token)),
      isNull(ambassadorLoginTokensTable.usedAt),
      gt(ambassadorLoginTokensTable.expiresAt, new Date()),
    ))
    .returning({ ambassadorId: ambassadorLoginTokensTable.ambassadorId });
  if (!used) return res.status(401).json({ error: "login_link_invalid_or_expired" });

  const [ambassador] = await db.select({ active: ambassadorsTable.active }).from(ambassadorsTable).where(eq(ambassadorsTable.id, used.ambassadorId)).limit(1);
  if (!ambassador?.active) return res.status(403).json({ error: "ambassador_inactive" });

  const sessionToken = newToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(ambassadorSessionsTable).values({ ambassadorId: used.ambassadorId, tokenHash: hashToken(sessionToken), expiresAt });
  return res.json({ sessionToken, expiresAt: expiresAt.toISOString() });
});

const trackSchema = z.object({ code: z.string().trim().min(3).max(32).regex(/^[a-zA-Z0-9_-]+$/) });
router.post("/track", async (req, res) => {
  const parsed = trackSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_code" });
  // O site de vendas repassa o IP original do visitante neste header.
  const visitor = req.header("x-visitor-ip") ?? clientIp(req);
  if (!allow(`track:${visitor}`, 30, 60 * 60 * 1000)) return res.json({ ok: true });
  const [ambassador] = await db.select({ id: ambassadorsTable.id }).from(ambassadorsTable)
    .where(and(eq(ambassadorsTable.referralCode, parsed.data.code.toUpperCase()), eq(ambassadorsTable.active, true))).limit(1);
  if (!ambassador) return res.status(404).json({ error: "unknown_code" });
  await db.insert(ambassadorClicksTable).values({ ambassadorId: ambassador.id });
  return res.json({ ok: true });
});

/** Voucher padrão ativo e dentro da validade de um embaixador, se houver. */
async function activeDefaultVoucher(voucherId: string | null) {
  if (!voucherId) return null;
  const [voucher] = await db.select().from(vouchersTable).where(and(eq(vouchersTable.id, voucherId), eq(vouchersTable.active, true))).limit(1);
  if (!voucher || (voucher.expiresAt && voucher.expiresAt.getTime() <= Date.now())) return null;
  return { code: voucher.code, discountType: voucher.discountType, discountValue: voucher.discountValue };
}

// Público: o /billing consulta o código do link para mostrar e preencher o desconto.
router.get("/referral/:code", async (req, res) => {
  const parsed = trackSchema.safeParse({ code: req.params.code });
  if (!parsed.success) return res.status(400).json({ error: "invalid_code" });
  const [ambassador] = await db.select({ name: ambassadorsTable.name, defaultVoucherId: ambassadorsTable.defaultVoucherId }).from(ambassadorsTable)
    .where(and(eq(ambassadorsTable.referralCode, parsed.data.code.toUpperCase()), eq(ambassadorsTable.active, true))).limit(1);
  if (!ambassador) return res.status(404).json({ error: "unknown_code" });
  return res.json({ ambassadorFirstName: firstNameOnly(ambassador.name), voucher: await activeDefaultVoucher(ambassador.defaultVoucherId) });
});

function firstNameOnly(name: string | null): string {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  // E-mail usado como nome: mostra só a parte antes do @, abreviada (LGPD).
  if (first.includes("@")) return `${first.slice(0, 2)}***`;
  return first || "Cliente";
}

function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

router.get("/me", requireAmbassador, async (req: AmbassadorAuthedRequest, res) => {
  const ambassadorId = req.ambassadorId!;
  const since = new Date();
  since.setUTCDate(1); since.setUTCHours(0, 0, 0, 0); since.setUTCMonth(since.getUTCMonth() - 5);
  const last30 = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  const [[ambassador], [clicksTotal], [clicks30], clicksByMonth, subscriptions, commissions] = await Promise.all([
    db.select().from(ambassadorsTable).where(eq(ambassadorsTable.id, ambassadorId)).limit(1),
    db.select({ n: count() }).from(ambassadorClicksTable).where(eq(ambassadorClicksTable.ambassadorId, ambassadorId)),
    db.select({ n: count() }).from(ambassadorClicksTable).where(and(eq(ambassadorClicksTable.ambassadorId, ambassadorId), gte(ambassadorClicksTable.createdAt, last30))),
    db.select({ month: sql<string>`to_char(date_trunc('month', ${ambassadorClicksTable.createdAt}), 'YYYY-MM')`, n: count() })
      .from(ambassadorClicksTable)
      .where(and(eq(ambassadorClicksTable.ambassadorId, ambassadorId), gte(ambassadorClicksTable.createdAt, since)))
      .groupBy(sql`1`),
    db.select({ status: subscriptionsTable.status, createdAt: subscriptionsTable.createdAt })
      .from(subscriptionsTable).where(eq(subscriptionsTable.ambassadorId, ambassadorId)),
    db.select({
      id: ambassadorCommissionsTable.id, amountCents: ambassadorCommissionsTable.amountCents,
      invoiceAmountCents: ambassadorCommissionsTable.invoiceAmountCents, status: ambassadorCommissionsTable.status,
      createdAt: ambassadorCommissionsTable.createdAt, paidAt: ambassadorCommissionsTable.paidAt, clientName: usersTable.name,
    })
      .from(ambassadorCommissionsTable)
      .leftJoin(usersTable, eq(usersTable.id, ambassadorCommissionsTable.parentUserId))
      .where(eq(ambassadorCommissionsTable.ambassadorId, ambassadorId))
      .orderBy(desc(ambassadorCommissionsTable.createdAt)).limit(500),
  ]);
  if (!ambassador) return res.status(404).json({ error: "ambassador_not_found" });

  const sumBy = (status: string) => commissions.filter((c) => c.status === status).reduce((total, c) => total + c.amountCents, 0);

  const months: Array<{ month: string; clicks: number; newSubscribers: number; commissionCents: number }> = [];
  for (let i = 0; i < 6; i += 1) {
    const d = new Date(since); d.setUTCMonth(since.getUTCMonth() + i);
    months.push({ month: monthKey(d), clicks: 0, newSubscribers: 0, commissionCents: 0 });
  }
  const byMonth = new Map(months.map((m) => [m.month, m]));
  for (const row of clicksByMonth) { const m = byMonth.get(row.month); if (m) m.clicks = Number(row.n); }
  for (const s of subscriptions) { const m = byMonth.get(monthKey(s.createdAt)); if (m) m.newSubscribers += 1; }
  for (const c of commissions) { if (c.status === "reversed") continue; const m = byMonth.get(monthKey(c.createdAt)); if (m) m.commissionCents += c.amountCents; }

  return res.json({
    ambassador: {
      name: ambassador.name, email: ambassador.email, referralCode: ambassador.referralCode,
      commissionPercent: ambassador.commissionBps / 100, fixedBenefitCents: ambassador.fixedBenefitCents,
      benefitDescription: ambassador.benefitDescription, since: ambassador.createdAt,
    },
    referralLink: referralLink(ambassador.referralCode),
    customerDiscount: await activeDefaultVoucher(ambassador.defaultVoucherId),
    totals: {
      clicks: Number(clicksTotal?.n ?? 0),
      clicksLast30Days: Number(clicks30?.n ?? 0),
      subscribers: subscriptions.length,
      activeSubscribers: subscriptions.filter((s) => s.status === "active").length,
      paidInvoices: commissions.filter((c) => c.status !== "reversed").length,
      pendingCents: sumBy("accrued"),
      paidCents: sumBy("paid"),
      reversedCents: sumBy("reversed"),
    },
    months,
    commissions: commissions.slice(0, 100).map((c) => ({
      id: c.id, client: firstNameOnly(c.clientName), amountCents: c.amountCents,
      invoiceAmountCents: c.invoiceAmountCents, status: c.status, createdAt: c.createdAt, paidAt: c.paidAt,
    })),
  });
});

router.post("/logout", requireAmbassador, async (req: AmbassadorAuthedRequest, res) => {
  await db.update(ambassadorSessionsTable).set({ revokedAt: new Date() }).where(eq(ambassadorSessionsTable.id, req.ambassadorSessionId!));
  return res.json({ ok: true });
});

export default router;
