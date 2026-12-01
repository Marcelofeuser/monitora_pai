import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

// Fake DB: every select() resolves to the next queued result; inserts/updates are recorded.
const mocks = vi.hoisted(() => {
  const table = (name: string) => new Proxy({ __table: name }, { get: (t, p) => (p in t ? (t as any)[p] : { name: String(p) }) });
  const state = {
    userId: "admin-1" as string | null,
    selects: [] as unknown[][],
    inserts: [] as Array<{ table: string; values: any }>,
    updates: [] as Array<{ table: string; values: any }>,
  };
  function chain(result: () => unknown) {
    const c: any = new Proxy(function () {}, {
      get(_t, prop) {
        if (prop === "then") return (res: any, rej: any) => Promise.resolve().then(result).then(res, rej);
        return () => c;
      },
      apply() { return c; },
    });
    return c;
  }
  const db = {
    select: () => chain(() => state.selects.shift() ?? []),
    insert: (t: any) => ({
      values: (values: any) => {
        state.inserts.push({ table: t.__table, values });
        return chain(() => [{ id: "new-id", ...values }]);
      },
    }),
    update: (t: any) => ({
      set: (values: any) => {
        state.updates.push({ table: t.__table, values });
        return chain(() => [{ id: "upd-id", ...values }]);
      },
    }),
  };
  return {
    state, db,
    tables: {
      ambassadorsTable: table("ambassadors"), ambassadorCommissionsTable: table("ambassador_commissions"),
      subscriptionsTable: table("subscriptions"), usersTable: table("users"), vouchersTable: table("vouchers"),
      ambassadorLoginTokensTable: table("ambassador_login_tokens"), ambassadorSessionsTable: table("ambassador_sessions"),
      ambassadorClicksTable: table("ambassador_clicks"),
    },
  };
});

vi.mock("@clerk/express", () => ({
  getAuth: () => ({ userId: mocks.state.userId }),
  clerkClient: { users: { getUser: vi.fn(async () => ({ primaryEmailAddressId: "e1", emailAddresses: [{ id: "e1", emailAddress: "cliente@x.com" }] })) } },
}));
vi.mock("@workspace/db", () => ({ db: mocks.db, ...mocks.tables }));
vi.mock("../src/lib/parentUser", () => ({ ensureParentUser: vi.fn(async () => undefined) }));
const deletion = vi.hoisted(() => ({
  deleteAnyAccount: vi.fn(async () => ({ role: "child" })),
  purgeAllAccounts: vi.fn(async () => ({ kept: ["admin-1"], deletedParents: 2, deletedChildren: 3, deletedContacts: 1, failed: [] })),
}));
vi.mock("../src/lib/accountDeletion", () => ({ AccountDeletionBlockedError: class extends Error {}, ...deletion }));
vi.mock("../src/lib/email", () => ({ sendEmail: vi.fn(async () => false), escapeHtml: (v: string) => v }));

const { default: adminRouter } = await import("../src/routes/admin");
const { default: billingRouter } = await import("../src/routes/billing");
const { default: ambassadorRouter } = await import("../src/routes/ambassador");

const SECRET = "whsec_test";
function app() {
  const a = express();
  a.use("/api/billing/webhook", express.raw({ type: "application/json" }));
  a.use(express.json());
  a.use("/api/admin", adminRouter);
  a.use("/api/billing", billingRouter);
  a.use("/api/ambassador", ambassadorRouter);
  return a;
}
function signed(event: unknown, ts = Math.floor(Date.now() / 1000)) {
  const body = JSON.stringify(event);
  const sig = createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex");
  return { body, header: `t=${ts},v1=${sig}` };
}
const AMB = "11111111-2222-4333-8444-555555555555";
const ambassador = { id: AMB, name: "Leo Silva", email: "leo@x.com", referralCode: "LEO", commissionBps: 4000, fixedBenefitCents: 0, active: true };

beforeEach(() => {
  Object.assign(mocks.state, { userId: "admin-1", selects: [], inserts: [], updates: [] });
  process.env.SUPERADMIN_CLERK_USER_IDS = "admin-1";
  process.env.STRIPE_WEBHOOK_SECRET = SECRET;
  process.env.STRIPE_SECRET_KEY = "sk_test_x";
});
afterEach(() => vi.unstubAllGlobals());

describe("superadmin: acesso", () => {
  it("sem login → 401", async () => {
    mocks.state.userId = null;
    expect((await request(app()).get("/api/admin/overview")).status).toBe(401);
  });
  it("logado mas fora de SUPERADMIN_CLERK_USER_IDS → 403", async () => {
    mocks.state.userId = "user-x";
    expect((await request(app()).get("/api/admin/overview")).status).toBe(403);
  });
  it("superadmin → 200", async () => {
    mocks.state.selects = [[{ count: 3 }], [{ count: 0 }], [{ count: 0 }], [{ count: 1 }], [{ total: null }]];
    const res = await request(app()).get("/api/admin/overview");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ users: 3, activeAmbassadors: 1, accruedCommissionCents: 0 });
  });
});

describe("superadmin: cadastros", () => {
  it("embaixador: código vira maiúsculo e 40% vira 4000 bps", async () => {
    const res = await request(app()).post("/api/admin/ambassadors").send({ name: "Leo", email: "leo@x.com", referralCode: "leo", commissionPercent: "40", fixedBenefitCents: "0" });
    expect(res.status).toBe(201);
    expect(mocks.state.inserts[0].values).toMatchObject({ referralCode: "LEO", commissionBps: 4000 });
  });
  it("BUG voucher: percentual com decimal (12,5%) é recusado com 400 'invalid_body'", async () => {
    const res = await request(app()).post("/api/admin/vouchers").send({ code: "NATAL", discountType: "percent", discountValue: "12.5" });
    expect(res.status).toBe(400);
  });
  it("BUG voucher: código com espaço é recusado com 400 genérico", async () => {
    const res = await request(app()).post("/api/admin/vouchers").send({ code: "NATAL 20", discountType: "percent", discountValue: "20" });
    expect(res.status).toBe(400);
  });
  it("voucher válido → 201", async () => {
    const res = await request(app()).post("/api/admin/vouchers").send({ code: "natal20", discountType: "percent", discountValue: "20" });
    expect(res.status).toBe(201);
    expect(mocks.state.inserts[0].values.code).toBe("NATAL20");
  });
});

describe("webhook Stripe", () => {
  it("assinatura com timestamp velho → 400", async () => {
    const { body, header } = signed({ id: "evt", type: "x", data: { object: {} } }, Math.floor(Date.now() / 1000) - 600);
    const res = await request(app()).post("/api/billing/webhook").set("Content-Type", "application/json").set("stripe-signature", header).send(body);
    expect(res.status).toBe(400);
  });

  it("comissão: R$ 9,90 com 40% → 396 centavos", async () => {
    mocks.state.selects = [[ambassador], [{ parentUserId: "parent-1" }], [{ id: "parent-1" }]];
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ metadata: { ambassadorId: AMB } }), { status: 200 })));
    const { body, header } = signed({ id: "evt_1", type: "invoice.paid", data: { object: { id: "in_1", amount_paid: 990, parent: { subscription_details: { subscription: "sub_1" } } } } });
    const res = await request(app()).post("/api/billing/webhook").set("Content-Type", "application/json").set("stripe-signature", header).send(body);
    expect(res.status).toBe(200);
    expect(mocks.state.inserts).toHaveLength(1);
    expect(mocks.state.inserts[0].values).toMatchObject({ amountCents: 396, invoiceAmountCents: 990, parentUserId: "parent-1" });
  });

  it("CORRIGIDO: invoice.paid antes de customer.subscription.created ainda gera a comissão (usa o metadata do Stripe)", async () => {
    mocks.state.selects = [[ambassador], [], [{ id: "parent-1" }]]; // assinatura ainda não gravada
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ metadata: { ambassadorId: AMB, parentUserId: "parent-1" } }), { status: 200 })));
    const { body, header } = signed({ id: "evt_2", type: "invoice.paid", data: { object: { id: "in_2", amount_paid: 990, parent: { subscription_details: { subscription: "sub_2" } } } } });
    const res = await request(app()).post("/api/billing/webhook").set("Content-Type", "application/json").set("stripe-signature", header).send(body);
    expect(res.status).toBe(200);
    expect(mocks.state.inserts[0].values).toMatchObject({ ambassadorId: AMB, parentUserId: "parent-1", amountCents: 396 });
  });

  it("CORRIGIDO: falha ao consultar o Stripe → 500 para o Stripe reenviar", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    const { body, header } = signed({ id: "evt_3", type: "invoice.paid", data: { object: { id: "in_3", amount_paid: 990, parent: { subscription_details: { subscription: "sub_1" } } } } });
    const res = await request(app()).post("/api/billing/webhook").set("Content-Type", "application/json").set("stripe-signature", header).send(body);
    expect(res.status).toBe(500);
    expect(mocks.state.inserts).toHaveLength(0);
  });

  it("CORRIGIDO: payload clover (current_period_end nos items) grava o vencimento e o embaixador", async () => {
    mocks.state.selects = [[]];
    const { body, header } = signed({ id: "evt_4", type: "customer.subscription.created", data: { object: {
      id: "sub_4", status: "active", customer: "cus_1", metadata: { parentUserId: "parent-1", plan: "kids_solo", childrenLimit: "1", guardiansLimit: "2", ambassadorId: AMB },
      items: { data: [{ current_period_end: 1800000000 }] },
    } } });
    const res = await request(app()).post("/api/billing/webhook").set("Content-Type", "application/json").set("stripe-signature", header).send(body);
    expect(res.status).toBe(200);
    expect(mocks.state.inserts[0].values.currentPeriodEnd).toEqual(new Date(1800000000 * 1000));
    expect(mocks.state.inserts[0].values.ambassadorId).toBe(AMB);
  });

  it("CORRIGIDO: reembolso total (charge.refunded) estorna a comissão da fatura", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [{ invoice: "in_1" }] }), { status: 200 })));
    const { body, header } = signed({ id: "evt_5", type: "charge.refunded", data: { object: { id: "ch_1", refunded: true, payment_intent: "pi_1" } } });
    const res = await request(app()).post("/api/billing/webhook").set("Content-Type", "application/json").set("stripe-signature", header).send(body);
    expect(res.status).toBe(200);
    expect(mocks.state.updates).toEqual([{ table: "ambassador_commissions", values: { status: "reversed" } }]);
  });

  it("reembolso parcial não estorna", async () => {
    const { body, header } = signed({ id: "evt_6", type: "charge.refunded", data: { object: { id: "ch_2", refunded: false, invoice: "in_1" } } });
    const res = await request(app()).post("/api/billing/webhook").set("Content-Type", "application/json").set("stripe-signature", header).send(body);
    expect(res.status).toBe(200);
    expect(mocks.state.updates).toHaveLength(0);
  });
});

describe("superadmin: embaixador", () => {
  it("edita nome e % (corrige 'Lro')", async () => {
    const res = await request(app()).patch(`/api/admin/ambassadors/${AMB}`).send({ name: "Leo", commissionPercent: 35 });
    expect(res.status).toBe(200);
    expect(mocks.state.updates[0].values).toEqual({ name: "Leo", commissionBps: 3500 });
  });
  it("ID que não é UUID → 404 (antes dava 500)", async () => {
    expect((await request(app()).patch("/api/admin/commissions/abc").send({ status: "paid" })).status).toBe(404);
  });
  it("marcar comissão como paga grava a data", async () => {
    const res = await request(app()).patch(`/api/admin/commissions/${AMB}`).send({ status: "paid" });
    expect(res.status).toBe(200);
    expect(mocks.state.updates[0].values.paidAt).toBeInstanceOf(Date);
  });
  it("gera link de acesso de uso único (token guardado só como hash)", async () => {
    mocks.state.selects = [[ambassador]];
    const res = await request(app()).post(`/api/admin/ambassadors/${AMB}/access-link`);
    expect(res.status).toBe(200);
    expect(res.body.url).toMatch(/\/parceiro\?token=[A-Za-z0-9_-]{40,}$/);
    expect(res.body.emailed).toBe(false);
    const token = decodeURIComponent(res.body.url.split("token=")[1]);
    expect(mocks.state.inserts[0].values.tokenHash).toHaveLength(64);
    expect(mocks.state.inserts[0].values.tokenHash).not.toContain(token);
  });
  it("embaixador inativo não recebe link", async () => {
    mocks.state.selects = [[{ ...ambassador, active: false }]];
    expect((await request(app()).post(`/api/admin/ambassadors/${AMB}/access-link`)).status).toBe(409);
  });
});

describe("portal do embaixador", () => {
  it("/login responde igual para e-mail desconhecido (não revela cadastro)", async () => {
    mocks.state.selects = [[]];
    const res = await request(app()).post("/api/ambassador/login").send({ email: "ninguem@x.com" });
    expect(res.body).toEqual({ ok: true });
    expect(mocks.state.inserts).toHaveLength(0);
  });
  it("/login com e-mail de embaixador cria token", async () => {
    mocks.state.selects = [[ambassador], []];
    const res = await request(app()).post("/api/ambassador/login").set("x-forwarded-for", "10.0.0.2").send({ email: "LEO@x.com" });
    expect(res.body).toEqual({ ok: true });
    expect(mocks.state.inserts[0].table).toBe("ambassador_login_tokens");
  });
  it("/login não reenvia dentro de 60 s", async () => {
    mocks.state.selects = [[ambassador], [{ id: "t1" }]];
    await request(app()).post("/api/ambassador/login").set("x-forwarded-for", "10.0.0.3").send({ email: "leo@x.com" });
    expect(mocks.state.inserts).toHaveLength(0);
  });
  it("/session sem token válido → 401", async () => {
    // update(...).returning() do fake devolve uma linha; simulamos token inválido trocando o update
    const original = mocks.db.update;
    (mocks.db as any).update = () => ({ set: () => ({ where: () => ({ returning: async () => [] }) }) });
    const res = await request(app()).post("/api/ambassador/session").send({ token: "x".repeat(43) });
    (mocks.db as any).update = original;
    expect(res.status).toBe(401);
  });
  it("/session com token válido cria sessão de 30 dias", async () => {
    const original = mocks.db.update;
    (mocks.db as any).update = () => ({ set: () => ({ where: () => ({ returning: async () => [{ ambassadorId: AMB }] }) }) });
    mocks.state.selects = [[{ active: true }]];
    const res = await request(app()).post("/api/ambassador/session").set("x-forwarded-for", "10.0.0.4").send({ token: "y".repeat(43) });
    (mocks.db as any).update = original;
    expect(res.status).toBe(200);
    expect(res.body.sessionToken).toMatch(/^[A-Za-z0-9_-]{40,}$/);
    expect(mocks.state.inserts[0].table).toBe("ambassador_sessions");
  });
  it("/me sem sessão → 401", async () => {
    expect((await request(app()).get("/api/ambassador/me")).status).toBe(401);
  });
  it("/me com sessão devolve números consolidados", async () => {
    const now = new Date();
    mocks.state.selects = [
      [{ id: "s1", ambassadorId: AMB, active: true }], // sessão
      [{ ...ambassador, commissionBps: 4000, fixedBenefitCents: 0, benefitDescription: null, createdAt: now }],
      [{ n: 12 }], [{ n: 5 }],
      [{ month: `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`, n: 5 }],
      [{ status: "active", createdAt: now }, { status: "canceled", createdAt: now }],
      [
        { id: "c1", amountCents: 396, invoiceAmountCents: 990, status: "accrued", createdAt: now, paidAt: null, clientName: "Maria Souza" },
        { id: "c2", amountCents: 396, invoiceAmountCents: 990, status: "paid", createdAt: now, paidAt: now, clientName: "joao@email.com" },
        { id: "c3", amountCents: 396, invoiceAmountCents: 990, status: "reversed", createdAt: now, paidAt: null, clientName: null },
      ],
    ];
    const res = await request(app()).get("/api/ambassador/me").set("X-Ambassador-Token", "z".repeat(43));
    expect(res.status).toBe(200);
    expect(res.body.referralLink).toBe("https://amparakids.com/?ref=LEO");
    expect(res.body.totals).toMatchObject({ clicks: 12, clicksLast30Days: 5, subscribers: 2, activeSubscribers: 1, pendingCents: 396, paidCents: 396, reversedCents: 396, paidInvoices: 2 });
    expect(res.body.months).toHaveLength(6);
    expect(res.body.months[5]).toMatchObject({ clicks: 5, newSubscribers: 2, commissionCents: 792 });
    expect(res.body.commissions.map((c: any) => c.client)).toEqual(["Maria", "jo***", "Cliente"]);
  });
  it("/track conta clique de código ativo e recusa código inexistente", async () => {
    mocks.state.selects = [[{ id: AMB }]];
    expect((await request(app()).post("/api/ambassador/track").set("x-visitor-ip", "1.1.1.1").send({ code: "leo" })).status).toBe(200);
    expect(mocks.state.inserts[0].table).toBe("ambassador_clicks");
    mocks.state.selects = [[]];
    expect((await request(app()).post("/api/ambassador/track").set("x-visitor-ip", "1.1.1.2").send({ code: "NAOEXISTE" })).status).toBe(404);
  });
});

describe("superadmin: excluir", () => {
  it("exclui um usuário pelo papel", async () => {
    const res = await request(app()).delete("/api/admin/users/child-9");
    expect(res.status).toBe(200);
    expect(deletion.deleteAnyAccount).toHaveBeenCalledWith("child-9");
  });
  it("não exclui a conta de superadmin", async () => {
    expect((await request(app()).delete("/api/admin/users/admin-1")).status).toBe(409);
  });
  it("limpeza geral exige a frase de confirmação", async () => {
    expect((await request(app()).post("/api/admin/purge").send({ confirm: "apagar" })).status).toBe(400);
    expect(deletion.purgeAllAccounts).not.toHaveBeenCalled();
  });
  it("limpeza geral mantém superadmin e a conta de revisão", async () => {
    const res = await request(app()).post("/api/admin/purge").send({ confirm: "APAGAR TUDO" });
    expect(res.status).toBe(200);
    expect(deletion.purgeAllAccounts).toHaveBeenCalledWith(["admin-1"], ["revisao@amparakids.com"]);
  });
  it("não-superadmin não exclui nada", async () => {
    mocks.state.userId = "user-x";
    expect((await request(app()).post("/api/admin/purge").send({ confirm: "APAGAR TUDO" })).status).toBe(403);
  });
});

describe("voucher padrão do embaixador", () => {
  it("link do embaixador aplica o voucher padrão no checkout e mantém a comissão", async () => {
    process.env.STRIPE_PRICE_KIDS_SOLO_MONTHLY = "price_test";
    mocks.state.selects = [
      [{ ...ambassador, defaultVoucherId: "v-1" }], // embaixador pelo código
      [{ code: "LEO10", expiresAt: null }],         // voucher padrão
      [{ id: "v-1", code: "LEO10", active: true, expiresAt: null, stripeCouponId: "ampara-LEO10", discountType: "percent", discountValue: 10 }],
    ];
    const bodies: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => { bodies.push(String(init.body)); return new Response(JSON.stringify({ url: "https://checkout.stripe.com/x" }), { status: 200 }); }));
    const res = await request(app()).post("/api/billing/checkout").send({ plan: "kids_solo", referralCode: "leo" });
    expect(res.status).toBe(200);
    const form = new URLSearchParams(bodies[0]);
    expect(form.get("subscription_data[metadata][ambassadorId]")).toBe(AMB);
    expect(form.get("discounts[0][coupon]")).toBe("ampara-LEO10");
  });
  it("voucher digitado pelo cliente tem prioridade", async () => {
    process.env.STRIPE_PRICE_KIDS_SOLO_MONTHLY = "price_test";
    mocks.state.selects = [
      [{ ...ambassador, defaultVoucherId: "v-1" }],
      [{ id: "v-2", code: "OUTRO", active: true, expiresAt: null, stripeCouponId: "ampara-OUTRO", discountType: "percent", discountValue: 5 }],
    ];
    const bodies: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => { bodies.push(String(init.body)); return new Response(JSON.stringify({ url: "https://checkout.stripe.com/x" }), { status: 200 }); }));
    const res = await request(app()).post("/api/billing/checkout").send({ plan: "kids_solo", referralCode: "leo", voucherCode: "outro" });
    expect(res.status).toBe(200);
    expect(new URLSearchParams(bodies[0]).get("discounts[0][coupon]")).toBe("ampara-OUTRO");
  });
  it("voucher padrão vencido não bloqueia a venda", async () => {
    process.env.STRIPE_PRICE_KIDS_SOLO_MONTHLY = "price_test";
    mocks.state.selects = [[{ ...ambassador, defaultVoucherId: "v-1" }], [{ code: "LEO10", expiresAt: new Date(Date.now() - 1000) }]];
    const bodies: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => { bodies.push(String(init.body)); return new Response(JSON.stringify({ url: "https://checkout.stripe.com/x" }), { status: 200 }); }));
    const res = await request(app()).post("/api/billing/checkout").send({ plan: "kids_solo", referralCode: "leo" });
    expect(res.status).toBe(200);
    expect(new URLSearchParams(bodies[0]).get("discounts[0][coupon]")).toBeNull();
  });
  it("/referral/:code devolve o desconto do link", async () => {
    mocks.state.selects = [[{ name: "Leo Silva", defaultVoucherId: "v-1" }], [{ code: "LEO10", discountType: "percent", discountValue: 10, active: true, expiresAt: null }]];
    const res = await request(app()).get("/api/ambassador/referral/leo");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ambassadorFirstName: "Leo", voucher: { code: "LEO10", discountType: "percent", discountValue: 10 } });
  });
});
