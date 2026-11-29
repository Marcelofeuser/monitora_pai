import { Router, type IRouter } from "express";
import { getAuth } from "@clerk/express";
import { eq, and } from "drizzle-orm";
import { db, pushSubscriptionsTable, fcmTokensTable, expoPushTokensTable } from "@workspace/db";
import { isExpoPushToken } from "../lib/expoPush";
import { z } from "zod/v4";
import { requireChildAuth, type ChildAuthedRequest } from "../middlewares/childAuth";
import { requireContactAuth, type ContactAuthedRequest } from "../middlewares/contactAuth";

const router: IRouter = Router();

const subscribeSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

/**
 * POST /api/notifications/subscribe
 * Guarda (ou atualiza) a assinatura de push do navegador do Responsável —
 * chamado depois que ele liga o toggle "Notificações" e o navegador
 * confirma a assinatura (Push API). Se o mesmo endpoint já existia (ex:
 * ele desligou e ligou de novo no mesmo navegador), atualiza em vez de
 * duplicar.
 */
router.post("/notifications/subscribe", async (req, res) => {
  const auth = getAuth(req);
  if (!auth.userId) return res.status(401).json({ error: "not_authenticated" });

  const parsed = subscribeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid_body", details: parsed.error.flatten() });
  }

  await db
    .insert(pushSubscriptionsTable)
    .values({
      parentUserId: auth.userId,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
    })
    .onConflictDoUpdate({
      target: pushSubscriptionsTable.endpoint,
      set: {
        parentUserId: auth.userId,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
      },
    });

  return res.status(201).json({ ok: true });
});

const unsubscribeSchema = z.object({ endpoint: z.string().url() });

/**
 * POST /api/notifications/unsubscribe
 * Chamado quando o Responsável desliga o toggle — remove só a assinatura
 * daquele navegador (não mexe nos outros aparelhos dele).
 */
router.post("/notifications/unsubscribe", async (req, res) => {
  const auth = getAuth(req);
  if (!auth.userId) return res.status(401).json({ error: "not_authenticated" });

  const parsed = unsubscribeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid_body", details: parsed.error.flatten() });
  }

  await db
    .delete(pushSubscriptionsTable)
    .where(
      and(
        eq(pushSubscriptionsTable.parentUserId, auth.userId),
        eq(pushSubscriptionsTable.endpoint, parsed.data.endpoint),
      ),
    );

  return res.json({ ok: true });
});

/**
 * POST /api/child/notifications/subscribe
 * Mesma coisa que /notifications/subscribe, só que pro lado da Criança —
 * autenticada por token de dispositivo (ela não tem conta Clerk). Guarda a
 * assinatura com childId em vez de parentUserId (ver schema/notifications.ts).
 */
router.post("/child/notifications/subscribe", requireChildAuth, async (req: ChildAuthedRequest, res) => {
  const childId = req.childId;
  if (!childId) return res.status(401).json({ error: "not_authenticated" });

  const parsed = subscribeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid_body", details: parsed.error.flatten() });
  }

  await db
    .insert(pushSubscriptionsTable)
    .values({
      childId,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
    })
    .onConflictDoUpdate({
      target: pushSubscriptionsTable.endpoint,
      set: {
        childId,
        parentUserId: null,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
      },
    });

  return res.status(201).json({ ok: true });
});

/**
 * POST /api/child/notifications/unsubscribe
 */
router.post("/child/notifications/unsubscribe", requireChildAuth, async (req: ChildAuthedRequest, res) => {
  const childId = req.childId;
  if (!childId) return res.status(401).json({ error: "not_authenticated" });

  const parsed = unsubscribeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid_body", details: parsed.error.flatten() });
  }

  await db
    .delete(pushSubscriptionsTable)
    .where(and(eq(pushSubscriptionsTable.childId, childId), eq(pushSubscriptionsTable.endpoint, parsed.data.endpoint)));

  return res.json({ ok: true });
});

/**
 * POST /api/contact/notifications/subscribe
 * Mesma coisa que /notifications/subscribe e /child/notifications/subscribe,
 * pro lado do Contato -- autenticado por token de dispositivo (mesmo padrão
 * de requireContactAuth). Item novo pra chamada de voz/vídeo (09/09): sem
 * isso, o Contato nunca sabe que está sendo chamado se a aba não estiver
 * aberta.
 */
router.post("/contact/notifications/subscribe", requireContactAuth, async (req: ContactAuthedRequest, res) => {
  const contactUserId = req.contactUserId;
  if (!contactUserId) return res.status(401).json({ error: "not_authenticated" });

  const parsed = subscribeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid_body", details: parsed.error.flatten() });
  }

  await db
    .insert(pushSubscriptionsTable)
    .values({
      contactUserId,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
    })
    .onConflictDoUpdate({
      target: pushSubscriptionsTable.endpoint,
      set: {
        contactUserId,
        parentUserId: null,
        childId: null,
        p256dh: parsed.data.keys.p256dh,
        auth: parsed.data.keys.auth,
      },
    });

  return res.status(201).json({ ok: true });
});

/**
 * POST /api/contact/notifications/unsubscribe
 */
router.post("/contact/notifications/unsubscribe", requireContactAuth, async (req: ContactAuthedRequest, res) => {
  const contactUserId = req.contactUserId;
  if (!contactUserId) return res.status(401).json({ error: "not_authenticated" });

  const parsed = unsubscribeSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid_body", details: parsed.error.flatten() });
  }

  await db
    .delete(pushSubscriptionsTable)
    .where(and(eq(pushSubscriptionsTable.contactUserId, contactUserId), eq(pushSubscriptionsTable.endpoint, parsed.data.endpoint)));

  return res.json({ ok: true });
});

const fcmTokenSchema = z.object({ token: z.string().min(1) });

/**
 * POST /api/notifications/register-fcm-token
 * Guarda (ou atualiza) o token de push NATIVO (Firebase Cloud Messaging)
 * do app iOS "Amparo" -- caminho separado do /subscribe porque o
 * WKWebView do app nativo nao tem acesso a Web Push API do navegador (ver
 * comentario em schema/notifications.ts). Chamado pelo lado web depois
 * que a ponte nativa (PushNotifications.swift) devolve o token via o
 * evento "push-token".
 */
router.post("/notifications/register-fcm-token", async (req, res) => {
  const auth = getAuth(req);
  if (!auth.userId) return res.status(401).json({ error: "not_authenticated" });

  const parsed = fcmTokenSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid_body", details: parsed.error.flatten() });
  }

  await db
    .insert(fcmTokensTable)
    .values({ parentUserId: auth.userId, token: parsed.data.token })
    .onConflictDoUpdate({
      target: fcmTokensTable.token,
      set: { parentUserId: auth.userId },
    });

  return res.status(201).json({ ok: true });
});

/**
 * POST /api/notifications/unregister-fcm-token
 */
router.post("/notifications/unregister-fcm-token", async (req, res) => {
  const auth = getAuth(req);
  if (!auth.userId) return res.status(401).json({ error: "not_authenticated" });

  const parsed = fcmTokenSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "invalid_body", details: parsed.error.flatten() });
  }

  await db
    .delete(fcmTokensTable)
    .where(and(eq(fcmTokensTable.parentUserId, auth.userId), eq(fcmTokensTable.token, parsed.data.token)));

  return res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Expo Push — apps nativos Ampara (responsável) e Ampara Kids (29/11/2026).
// O mesmo aparelho pode trocar de dono (ex.: criança desconecta e outra entra),
// então o upsert sempre reatribui o token ao dono atual.
// ---------------------------------------------------------------------------
const expoTokenSchema = z.object({
  token: z.string().min(1).max(200).refine(isExpoPushToken, "invalid_expo_token"),
  platform: z.enum(["ios", "android"]).optional(),
});

router.post("/notifications/expo-token", async (req, res) => {
  const auth = getAuth(req);
  if (!auth.userId) return res.status(401).json({ error: "not_authenticated" });
  const parsed = expoTokenSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_body" });
  await db
    .insert(expoPushTokensTable)
    .values({ token: parsed.data.token, parentUserId: auth.userId, childId: null, platform: parsed.data.platform ?? null })
    .onConflictDoUpdate({ target: expoPushTokensTable.token, set: { parentUserId: auth.userId, childId: null, platform: parsed.data.platform ?? null, updatedAt: new Date() } });
  return res.status(201).json({ ok: true });
});

router.post("/notifications/expo-token/remove", async (req, res) => {
  const auth = getAuth(req);
  if (!auth.userId) return res.status(401).json({ error: "not_authenticated" });
  const parsed = expoTokenSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_body" });
  await db.delete(expoPushTokensTable).where(and(eq(expoPushTokensTable.parentUserId, auth.userId), eq(expoPushTokensTable.token, parsed.data.token)));
  return res.json({ ok: true });
});

router.post("/child/notifications/expo-token", requireChildAuth, async (req: ChildAuthedRequest, res) => {
  const childId = req.childId;
  if (!childId) return res.status(401).json({ error: "not_authenticated" });
  const parsed = expoTokenSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_body" });
  await db
    .insert(expoPushTokensTable)
    .values({ token: parsed.data.token, childId, parentUserId: null, platform: parsed.data.platform ?? null })
    .onConflictDoUpdate({ target: expoPushTokensTable.token, set: { childId, parentUserId: null, platform: parsed.data.platform ?? null, updatedAt: new Date() } });
  return res.status(201).json({ ok: true });
});

router.post("/child/notifications/expo-token/remove", requireChildAuth, async (req: ChildAuthedRequest, res) => {
  const childId = req.childId;
  if (!childId) return res.status(401).json({ error: "not_authenticated" });
  const parsed = expoTokenSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "invalid_body" });
  await db.delete(expoPushTokensTable).where(and(eq(expoPushTokensTable.childId, childId), eq(expoPushTokensTable.token, parsed.data.token)));
  return res.json({ ok: true });
});

export default router;
