/**
 * Envoi d'emails via Resend (https://resend.com), OPTIONNEL.
 * Sans RESEND_API_KEY et MAIL_FROM, aucun email n'est envoyé : l'expiration des abonnements
 * continue de fonctionner et les rappels restent visibles dans l'application et dans Super admin.
 *
 * Contrat (documentation Resend) : POST https://api.resend.com/emails, en-tête
 * « Authorization: Bearer re_... », corps JSON { from, to, subject, html, text, reply_to },
 * réponse { id }. L'adresse « from » doit appartenir à un domaine vérifié chez Resend.
 */

export interface MailerEnv {
  apiKey: string;
  from: string;
  replyTo: string | null;
}

export function readMailerEnv(
  src: Record<string, string | undefined> = process.env,
): MailerEnv | null {
  const apiKey = src.RESEND_API_KEY;
  const from = src.MAIL_FROM;
  if (!apiKey || !from) return null;
  return { apiKey, from, replyTo: src.MAIL_REPLY_TO || null };
}

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Une même clé = un seul envoi, même si on réessaie (Resend la retient 24 h). */
  idempotencyKey?: string;
}

export type SendResult =
  { ok: true; id: string | null } | { ok: false; error: string; retryable: boolean };

export async function sendEmail(
  fetchFn: typeof fetch,
  env: MailerEnv,
  mail: OutgoingEmail,
): Promise<SendResult> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 12_000);
  try {
    const res = await fetchFn("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.apiKey}`,
        "Content-Type": "application/json",
        ...(mail.idempotencyKey ? { "Idempotency-Key": mail.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: env.from,
        to: [mail.to],
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        ...(env.replyTo ? { reply_to: env.replyTo } : {}),
      }),
      signal: ctl.signal,
    });
    const json = (await res.json().catch(() => ({}))) as {
      id?: string;
      message?: string;
      name?: string;
    };
    if (res.ok) return { ok: true, id: json.id ?? null };
    return {
      ok: false,
      error: `HTTP ${res.status} ${json.name ?? ""} ${json.message ?? ""}`.trim().slice(0, 200),
      retryable: res.status === 429 || res.status >= 500,
    };
  } catch (e) {
    return {
      ok: false,
      error: e instanceof Error ? e.message.slice(0, 200) : "network",
      retryable: true,
    };
  } finally {
    clearTimeout(timer);
  }
}
