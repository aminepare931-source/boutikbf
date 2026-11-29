import { fmtPrice, PRICES, TIER_LABEL } from "@/lib/plan-catalog";

/** Textes des rappels d'abonnement (français, sans emoji). Fonction pure, testée. */

export type ReminderKind = "d7" | "d3" | "d1" | "d0" | "grace" | "expired";

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const longDate = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export const SUPPORT_WHATSAPP = "+226 55 30 08 68";
export const GRACE_DAYS = 3; // identique à subscription_grace_days() en base

export interface ReminderInput {
  kind: ReminderKind;
  shopName: string;
  ownerName?: string | null;
  plan: string; // pro | essentiel_paid | essentiel (déjà rétrogradé)
  periodEnd: string; // YYYY-MM-DD
  siteUrl: string | null;
}

export function reminderSubject(kind: ReminderKind, planLabel: string): string {
  switch (kind) {
    case "d7":
      return `Votre abonnement BoutikBF ${planLabel} se termine bientôt`;
    case "d3":
      return `Votre abonnement BoutikBF ${planLabel} se termine dans quelques jours`;
    case "d1":
      return `Votre abonnement BoutikBF ${planLabel} se termine demain`;
    case "d0":
      return `Votre abonnement BoutikBF ${planLabel} se termine aujourd'hui`;
    case "grace":
      return `Votre abonnement BoutikBF ${planLabel} est arrivé à échéance`;
    case "expired":
      return "Votre abonnement BoutikBF est terminé";
  }
}

export function buildReminderEmail(i: ReminderInput): {
  subject: string;
  text: string;
  html: string;
} {
  const planLabel = i.plan === "pro" ? TIER_LABEL.pro : TIER_LABEL.essentiel;
  const end = longDate(i.periodEnd);
  const accessEnd = longDate(addDays(i.periodEnd, GRACE_DAYS));
  const link = i.siteUrl ? `${i.siteUrl}/start` : null;
  const hello = i.ownerName ? `Bonjour ${i.ownerName},` : "Bonjour,";

  const lead: Record<ReminderKind, string> = {
    d7: `L'abonnement ${planLabel} de votre boutique ${i.shopName} se termine le ${end}.`,
    d3: `L'abonnement ${planLabel} de votre boutique ${i.shopName} se termine le ${end}.`,
    d1: `L'abonnement ${planLabel} de votre boutique ${i.shopName} se termine demain, le ${end}.`,
    d0: `L'abonnement ${planLabel} de votre boutique ${i.shopName} se termine aujourd'hui.`,
    grace: `L'abonnement ${planLabel} de votre boutique ${i.shopName} est arrivé à échéance le ${end}. Pour ne pas vous interrompre, l'accès reste ouvert jusqu'au ${accessEnd}.`,
    expired: `L'abonnement de votre boutique ${i.shopName} s'est terminé le ${end}. L'accès est suspendu. Toutes vos données (produits, ventes, clients) sont conservées.`,
  };
  const action =
    i.kind === "expired"
      ? "Pour retrouver votre boutique, choisissez une formule et réglez-la : l'accès revient dès la confirmation du paiement."
      : "Pour renouveler, ouvrez BoutikBF, puis Paramètres, puis choisissez votre formule. Le paiement par Orange Money ou Moov Money prend moins d'une minute.";
  const prices = `Tarifs : Essentiel ${fmtPrice(PRICES.essentiel.month)} par mois ou ${fmtPrice(PRICES.essentiel.year)} par an ; Pro ${fmtPrice(PRICES.pro.month)} par mois ou ${fmtPrice(PRICES.pro.year)} par an (2 mois offerts sur l'annuel).`;
  const help = `Une question ? Écrivez-nous sur WhatsApp au ${SUPPORT_WHATSAPP}.`;

  const subject = reminderSubject(i.kind, planLabel);
  const text = [
    hello,
    "",
    lead[i.kind],
    "",
    action,
    ...(link ? ["", `Ouvrir BoutikBF : ${link}`] : []),
    "",
    prices,
    "",
    help,
    "",
    "L'équipe BoutikBF",
  ].join("\n");
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:auto;color:#10201a;line-height:1.55">
<p>${esc(hello)}</p>
<p><strong>${esc(lead[i.kind])}</strong></p>
<p>${esc(action)}</p>
${link ? `<p><a href="${esc(link)}" style="display:inline-block;background:#0b7a42;color:#fff;text-decoration:none;padding:12px 22px;border-radius:999px;font-weight:bold">Ouvrir BoutikBF</a></p>` : ""}
<p style="color:#4a5a52;font-size:14px">${esc(prices)}</p>
<p style="color:#4a5a52;font-size:14px">${esc(help)}</p>
<p>L'équipe BoutikBF</p></div>`;
  return { subject, text, html };
}

/** Message WhatsApp que le super admin peut envoyer en un clic. */
export function whatsappReminderText(
  state: string,
  shopName: string,
  daysLeft: number | null,
  plan: string,
): string {
  const planLabel = plan === "pro" ? "Pro" : "Essentiel";
  if (state === "expiring")
    return `Bonjour, c'est BoutikBF. L'abonnement ${planLabel} de ${shopName} se termine ${
      daysLeft === 0 ? "aujourd'hui" : daysLeft === 1 ? "demain" : `dans ${daysLeft} jours`
    }. Voulez-vous le renouveler ? Vous pouvez payer en ligne depuis Paramètres, par Orange Money ou Moov Money.`;
  if (state === "grace" || state === "expired")
    return `Bonjour, c'est BoutikBF. L'abonnement ${planLabel} de ${shopName} est arrivé à échéance. Pour éviter que l'accès soit suspendu, renouvelez-le depuis Paramètres, ou répondez à ce message et nous vous aidons.`;
  if (state === "lapsed")
    return `Bonjour, c'est BoutikBF. L'abonnement de ${shopName} est terminé et vos données sont conservées. Souhaitez-vous le réactiver ? Nous pouvons vous aider tout de suite.`;
  return `Bonjour, c'est BoutikBF. Pouvons-nous vous aider avec votre abonnement pour ${shopName} ?`;
}
