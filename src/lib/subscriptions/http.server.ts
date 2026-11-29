import { createHash, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Db } from "@/lib/payments/service.server";
import { readMailerEnv } from "./mailer.server";
import { runDailyJob } from "./service.server";

const HEADERS = { "content-type": "application/json", "cache-control": "no-store" };
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: HEADERS });

/** Comparaison à temps constant du jeton de la tâche planifiée. */
export function isAuthorizedCron(
  authorization: string | null,
  secret: string | undefined,
): boolean {
  if (!secret || !authorization?.startsWith("Bearer ")) return false;
  const given = createHash("sha256").update(authorization.slice(7).trim()).digest();
  const wanted = createHash("sha256").update(secret).digest();
  return timingSafeEqual(given, wanted);
}

async function buildDeps() {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return {
    db: supabaseAdmin as unknown as Db,
    mailer: readMailerEnv(),
    fetch,
    siteUrl: process.env.SITE_URL ? process.env.SITE_URL.replace(/\/$/, "") : null,
    log: (msg: string, extra?: unknown) => console.warn("[abonnements]", msg, extra ?? ""),
  };
}

/** Appelée chaque jour par Vercel Cron (GET, avec « Authorization: Bearer CRON_SECRET »). */
export async function handleCronRequest(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return json(503, { error: "disabled", message: "CRON_SECRET n'est pas configuré." });
  if (!isAuthorizedCron(request.headers.get("authorization"), secret))
    return json(401, { error: "unauthorized" });
  const deps = await buildDeps();
  if (!deps) return json(503, { error: "disabled" });
  const out = await runDailyJob(deps);
  return out.ok ? json(200, out) : json(500, out);
}

/** Bouton « Lancer maintenant » de Super admin : réservé aux super admins connectés. */
export async function handleAdminRunRequest(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!token || token.split(".").length !== 3 || !url || !key)
    return json(401, { message: "Connexion requise." });

  const asUser = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: isAdmin, error } = await asUser.rpc("is_super_admin");
  if (error || isAdmin !== true) return json(403, { message: "Réservé aux super admins." });

  const deps = await buildDeps();
  if (!deps)
    return json(503, { message: "Serveur non configuré (clé de service Supabase manquante)." });
  const out = await runDailyJob(deps);
  return out.ok ? json(200, out) : json(500, out);
}
