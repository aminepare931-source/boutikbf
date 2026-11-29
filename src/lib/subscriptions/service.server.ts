import { buildReminderEmail, type ReminderKind } from "./messages";
import { sendEmail, type MailerEnv } from "./mailer.server";
import type { Db } from "@/lib/payments/service.server";

/**
 * Tâche quotidienne des abonnements :
 *  1. rétrograde les boutiques dont l'abonnement est terminé depuis plus de 3 jours
 *     (jamais si la date de fin est inconnue : voir la migration SQL) ;
 *  2. envoie les rappels par email, si l'envoi est configuré (RESEND_API_KEY + MAIL_FROM).
 * Toute la logique de décision est dans la base de données (testée à part) ; ce fichier ne
 * fait qu'orchestrer et n'envoie un rappel qu'une seule fois.
 */

export interface JobDeps {
  db: Db;
  mailer: MailerEnv | null;
  fetch: typeof fetch;
  siteUrl: string | null;
  /** AAAA-MM-JJ ; par défaut aujourd'hui (UTC). Sert aux tests. */
  today?: string;
  /** Temps maximum consacré à l'envoi, pour tenir dans la limite de la fonction serverless. */
  budgetMs?: number;
  now?: () => number;
  log?: (msg: string, extra?: unknown) => void;
}

export interface JobSummary {
  expired: number;
  reminders: {
    planned: number;
    sent: number;
    failed: number;
    leftForLater: number;
    mailer: "configured" | "disabled";
  };
}

interface ReminderRow {
  id: number;
  kind: ReminderKind;
  period_end: string;
  shop_name: string;
  plan: string;
  email: string;
  owner_name: string | null;
}

const BATCH = 5;

export async function runDailyJob(
  deps: JobDeps,
): Promise<({ ok: true } & JobSummary) | { ok: false; message: string }> {
  const today = deps.today ?? new Date().toISOString().slice(0, 10);
  const now = deps.now ?? Date.now;
  const started = now();
  const budget = deps.budgetMs ?? 7_000;

  const exp = await deps.db.rpc("expire_subscriptions", { p_today: today });
  if (exp.error) {
    deps.log?.("abonnements: expiration impossible", exp.error.message);
    return { ok: false, message: "Expiration impossible : la migration SQL est-elle appliquée ?" };
  }
  const expired = Number(exp.data?.expired ?? 0);
  const summary: JobSummary = {
    expired,
    reminders: {
      planned: 0,
      sent: 0,
      failed: 0,
      leftForLater: 0,
      mailer: deps.mailer ? "configured" : "disabled",
    },
  };
  if (!deps.mailer) return { ok: true, ...summary };

  const plan = await deps.db.rpc("plan_reminders", { p_today: today, p_max_attempts: 3 });
  if (plan.error) {
    deps.log?.("abonnements: préparation des rappels impossible", plan.error.message);
    return { ok: false, message: "Préparation des rappels impossible." };
  }
  const rows: ReminderRow[] = Array.isArray(plan.data) ? plan.data : [];
  summary.reminders.planned = rows.length;

  for (let i = 0; i < rows.length; i += BATCH) {
    if (now() - started > budget) {
      summary.reminders.leftForLater = rows.length - i;
      break;
    }
    await Promise.all(
      rows.slice(i, i + BATCH).map(async (r) => {
        const mail = buildReminderEmail({
          kind: r.kind,
          shopName: r.shop_name,
          ownerName: r.owner_name,
          plan: r.plan,
          periodEnd: r.period_end,
          siteUrl: deps.siteUrl,
        });
        const res = await sendEmail(deps.fetch, deps.mailer!, {
          to: r.email,
          ...mail,
          idempotencyKey: `bf-reminder-${r.id}`,
        });
        if (res.ok) {
          summary.reminders.sent += 1;
          await deps.db.rpc("mark_reminder", { p_id: r.id, p_status: "sent" });
        } else {
          summary.reminders.failed += 1;
          deps.log?.("abonnements: envoi échoué", { id: r.id, error: res.error });
          await deps.db.rpc("mark_reminder", {
            p_id: r.id,
            p_status: "failed",
            p_error: res.error,
          });
        }
      }),
    );
  }
  return { ok: true, ...summary };
}
