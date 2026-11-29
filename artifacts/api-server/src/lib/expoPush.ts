import { eq, inArray } from "drizzle-orm";
import { db, expoPushTokensTable } from "@workspace/db";
import { logger } from "./logger";

// Push dos apps nativos (Ampara e Ampara Kids) pelo serviço Expo Push.
// Não precisa de chave no servidor: o Expo entrega via APNs/FCM com as
// credenciais cadastradas no projeto EAS. Falha de push nunca derruba o
// envio da mensagem — só registra no log.
const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";

export type NativePushPayload = {
  title: string;
  body: string;
  data?: Record<string, string>;
};

type ExpoTicket = { status: "ok" | "error"; id?: string; message?: string; details?: { error?: string } };

async function sendToTokens(tokens: string[], payload: NativePushPayload): Promise<void> {
  if (tokens.length === 0) return;
  const messages = tokens.map((to) => ({
    to,
    title: payload.title,
    body: payload.body,
    sound: "default",
    priority: "high",
    data: payload.data ?? {},
  }));
  try {
    const response = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify(messages),
    });
    const json = (await response.json().catch(() => ({}))) as { data?: ExpoTicket[]; errors?: unknown };
    if (!response.ok) {
      logger.error({ status: response.status, errors: json.errors }, "expo_push_failed");
      return;
    }
    // Remove tokens de aparelhos que desinstalaram o app ou desligaram o push.
    const dead = (json.data ?? [])
      .map((ticket, index) => (ticket.status === "error" && ticket.details?.error === "DeviceNotRegistered" ? tokens[index] : null))
      .filter((token): token is string => Boolean(token));
    if (dead.length > 0) await db.delete(expoPushTokensTable).where(inArray(expoPushTokensTable.token, dead));
    const otherErrors = (json.data ?? []).filter((ticket) => ticket.status === "error" && ticket.details?.error !== "DeviceNotRegistered");
    if (otherErrors.length > 0) logger.warn({ otherErrors }, "expo_push_ticket_errors");
  } catch (err) {
    logger.error({ err }, "expo_push_request_failed");
  }
}

// Nunca lança: se a tabela ainda não existir ou o banco falhar, a mensagem já
// foi gravada e não pode virar erro 500 por causa da notificação.
export async function sendExpoToParent(parentUserId: string, payload: NativePushPayload): Promise<void> {
  try {
    const rows = await db.select({ token: expoPushTokensTable.token }).from(expoPushTokensTable).where(eq(expoPushTokensTable.parentUserId, parentUserId));
    await sendToTokens(rows.map((row) => row.token), payload);
  } catch (err) {
    logger.error({ err }, "expo_push_parent_failed");
  }
}

export async function sendExpoToChild(childId: string, payload: NativePushPayload): Promise<void> {
  try {
    const rows = await db.select({ token: expoPushTokensTable.token }).from(expoPushTokensTable).where(eq(expoPushTokensTable.childId, childId));
    await sendToTokens(rows.map((row) => row.token), payload);
  } catch (err) {
    logger.error({ err }, "expo_push_child_failed");
  }
}

/** Texto curto da mensagem para a notificação ("Mamãe: Já estou chegando", "📷 Foto"...). */
export function messagePreview(message: { type: string; textContent: string | null }): string {
  const text = message.textContent?.trim();
  if (message.type === "photo") return text ? `📷 ${text}` : "📷 Foto";
  if (message.type === "video") return text ? `🎥 ${text}` : "🎥 Vídeo";
  if (message.type === "audio") return "🎤 Áudio";
  if (!text) return "Nova mensagem";
  return text.length > 140 ? `${text.slice(0, 137)}…` : text;
}

export function isExpoPushToken(token: string): boolean {
  return /^Expo(nent)?PushToken\[[^\]]+\]$/.test(token);
}
