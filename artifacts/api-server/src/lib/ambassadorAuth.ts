import { createHash, randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { and, eq, gt, isNull } from "drizzle-orm";
import {
  ambassadorLoginTokensTable, ambassadorSessionsTable, ambassadorsTable, db,
} from "@workspace/db";
import { escapeHtml, sendEmail } from "./email";

export const LOGIN_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutos
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 dias

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Endereço do app onde fica a página /parceiro. */
export function portalBaseUrl(): string {
  return (process.env.AMPARA_APP_URL ?? process.env.APP_URL ?? "https://responsavel.amparakids.com").replace(/\/$/, "");
}

/** Link público de indicação do embaixador (site de vendas). */
export function referralLink(referralCode: string): string {
  const site = (process.env.SALES_SITE_URL ?? "https://amparakids.com").replace(/\/$/, "");
  return `${site}/?ref=${encodeURIComponent(referralCode)}`;
}

/**
 * Cria um link mágico de uso único (30 min) e tenta mandar por e-mail.
 * Devolve a URL para o superadmin poder copiar e enviar por outro canal.
 */
export async function issueLoginLink(ambassador: { id: string; name: string; email: string }): Promise<{ url: string; emailed: boolean }> {
  const token = newToken();
  await db.insert(ambassadorLoginTokensTable).values({
    ambassadorId: ambassador.id,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + LOGIN_TOKEN_TTL_MS),
  });
  const url = `${portalBaseUrl()}/parceiro?token=${encodeURIComponent(token)}`;
  const firstName = escapeHtml(ambassador.name.split(" ")[0] || ambassador.name);
  const emailed = await sendEmail({
    to: ambassador.email,
    subject: "Seu acesso ao Portal do Embaixador Ampara",
    text: `Olá, ${ambassador.name}!\n\nEntre no seu Portal do Embaixador Ampara por este link (vale por 30 minutos e só pode ser usado uma vez):\n${url}\n\nSe você não pediu este acesso, ignore este e-mail.`,
    html: `<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#0f172a">
<h2 style="color:#115e59">Portal do Embaixador Ampara</h2>
<p>Olá, ${firstName}!</p>
<p>Toque no botão para ver suas indicações, assinantes e comissões.</p>
<p><a href="${escapeHtml(url)}" style="display:inline-block;background:#115e59;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:bold">Entrar no portal</a></p>
<p style="font-size:12px;color:#64748b">O link vale por 30 minutos e só pode ser usado uma vez. Se você não pediu este acesso, ignore este e-mail.</p>
</div>`,
  });
  return { url, emailed };
}

export type AmbassadorAuthedRequest = Request<Record<string, string>> & { ambassadorId?: string; ambassadorSessionId?: string };

/** Valida o header X-Ambassador-Token (sessão de 30 dias criada pelo link mágico). */
export async function requireAmbassador(req: AmbassadorAuthedRequest, res: Response, next: NextFunction) {
  const token = req.header("x-ambassador-token");
  if (!token || token.length > 200) return res.status(401).json({ error: "ambassador_session_required" });
  const [session] = await db
    .select({ id: ambassadorSessionsTable.id, ambassadorId: ambassadorSessionsTable.ambassadorId, active: ambassadorsTable.active })
    .from(ambassadorSessionsTable)
    .innerJoin(ambassadorsTable, eq(ambassadorsTable.id, ambassadorSessionsTable.ambassadorId))
    .where(and(
      eq(ambassadorSessionsTable.tokenHash, hashToken(token)),
      isNull(ambassadorSessionsTable.revokedAt),
      gt(ambassadorSessionsTable.expiresAt, new Date()),
    ))
    .limit(1);
  if (!session) return res.status(401).json({ error: "ambassador_session_invalid" });
  if (!session.active) return res.status(403).json({ error: "ambassador_inactive" });
  req.ambassadorId = session.ambassadorId;
  req.ambassadorSessionId = session.id;
  return next();
}
