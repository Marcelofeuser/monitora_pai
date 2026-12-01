import { logger } from "./logger";

/**
 * Envio de e-mail transacional via Resend (https://resend.com).
 * Sem RESEND_API_KEY configurada, não envia e devolve false — quem chama
 * decide o que fazer (ex.: o superadmin copia o link e manda por WhatsApp).
 * Nunca lança erro.
 */
export async function sendEmail(input: { to: string; subject: string; html: string; text: string }): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return false;
  const from = process.env.EMAIL_FROM ?? "Ampara <parceiros@amparakids.com>";
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [input.to], subject: input.subject, html: input.html, text: input.text }),
    });
    if (!response.ok) {
      logger.warn({ status: response.status }, "resend: envio de e-mail falhou");
      return false;
    }
    return true;
  } catch (error) {
    logger.warn({ err: error instanceof Error ? error.message : String(error) }, "resend: erro de rede");
    return false;
  }
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
