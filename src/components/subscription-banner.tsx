import { Clock, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

/** État renvoyé par la fonction SQL my_subscription. */
export interface MySubscription {
  state: string;
  plan?: string;
  paid_until?: string | null;
  days_left?: number | null;
  grace_days?: number;
  ever_paid?: boolean;
}

const fmt = (iso: string) =>
  new Intl.DateTimeFormat("fr-FR", { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );

/**
 * Bandeau de renouvellement : s'affiche dans les 7 derniers jours d'un abonnement payé,
 * puis pendant les 3 jours de grâce. Rien ne s'affiche en dehors de ces deux périodes.
 */
export function SubscriptionBanner({
  sub,
  onRenew,
}: {
  sub: MySubscription | null | undefined;
  onRenew: (planId: "essentiel" | "pro") => void;
}) {
  if (!sub || sub.days_left == null || !sub.paid_until) return null;
  const planId = sub.plan === "pro" ? "pro" : "essentiel";
  const label = planId === "pro" ? "Pro" : "Essentiel";
  const end = fmt(sub.paid_until);

  if (sub.state === "expiring") {
    const when =
      sub.days_left === 0
        ? "aujourd'hui"
        : sub.days_left === 1
          ? "demain"
          : `dans ${sub.days_left} jours`;
    return (
      <div
        role="status"
        className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-sm"
      >
        <Clock className="h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
        <p className="min-w-0 flex-1">
          <strong className="font-semibold">
            Votre abonnement {label} se termine {when}
          </strong>{" "}
          (le {end}). Renouvelez-le pour ne pas être interrompu.
        </p>
        <Button size="sm" onClick={() => onRenew(planId)}>
          Renouveler
        </Button>
      </div>
    );
  }

  if (sub.state === "grace") {
    const left = (sub.grace_days ?? 3) + 1 + sub.days_left; // jours avant la suspension
    return (
      <div
        role="alert"
        className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 p-3 text-sm"
      >
        <TriangleAlert className="h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
        <p className="min-w-0 flex-1">
          <strong className="font-semibold">
            Votre abonnement {label} est arrivé à échéance le {end}.
          </strong>{" "}
          L&apos;accès sera suspendu {left <= 1 ? "demain" : `dans ${left} jours`} si vous ne le
          renouvelez pas.
        </p>
        <Button size="sm" onClick={() => onRenew(planId)}>
          Renouveler maintenant
        </Button>
      </div>
    );
  }
  return null;
}
