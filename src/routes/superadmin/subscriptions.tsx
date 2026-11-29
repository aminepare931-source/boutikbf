import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Loader2, MessageCircle, Play } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { supabase } from "@/integrations/supabase/client";
import { adminRpc, PLAN_LABELS, whatsappLink } from "@/lib/superadmin";
import { whatsappReminderText } from "@/lib/subscriptions/messages";

export const Route = createFileRoute("/superadmin/subscriptions")({ component: SubscriptionsPage });

type Row = {
  shop_id: string;
  shop_name: string;
  phone: string | null;
  owner_email: string | null;
  plan: string;
  paid_until: string | null;
  days_left: number | null;
  state: string;
  ever_paid: boolean;
  last_reminder: { kind: string; status: string; sent_at: string | null } | null;
};

const STATE: Record<
  string,
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  grace: { label: "En délai de grâce", variant: "destructive" },
  expiring: { label: "Se termine bientôt", variant: "outline" },
  expired: { label: "Terminé (à rétrograder)", variant: "destructive" },
  no_end_date: { label: "Date de fin manquante", variant: "outline" },
  lapsed: { label: "Abonnement terminé", variant: "secondary" },
  active: { label: "À jour", variant: "default" },
  trial: { label: "Essai", variant: "secondary" },
  custom: { label: "Sur mesure", variant: "secondary" },
  locked: { label: "Bloquée", variant: "secondary" },
};

const KIND: Record<string, string> = {
  d7: "J-7",
  d3: "J-3",
  d1: "J-1",
  d0: "Jour J",
  grace: "Grâce",
  expired: "Terminé",
};

const fmt = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: "UTC" }).format(
        new Date(`${iso}T00:00:00Z`),
      )
    : "—";

function SubscriptionsPage() {
  const qc = useQueryClient();
  const [running, setRunning] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ["sa-subscriptions"],
    queryFn: () => adminRpc<Row[]>("admin_list_subscriptions"),
  });

  const runNow = async () => {
    setRunning(true);
    try {
      const { data: s } = await supabase.auth.getSession();
      const res = await fetch("/api/subscriptions/run", {
        method: "POST",
        headers: { authorization: `Bearer ${s.session?.access_token ?? ""}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(json.message ?? "La vérification a échoué.");
      } else {
        const r = json.reminders ?? {};
        toast.success(
          `${json.expired ?? 0} boutique(s) rétrogradée(s). ${
            r.mailer === "disabled"
              ? "Envoi d'emails non configuré."
              : `${r.sent ?? 0} email(s) envoyé(s), ${r.failed ?? 0} échec(s).`
          }`,
        );
      }
    } catch {
      toast.error("Pas de connexion.");
    }
    setRunning(false);
    void qc.invalidateQueries({ queryKey: ["sa-subscriptions"] });
  };

  const rows = data ?? [];
  const count = (s: string) => rows.filter((r) => r.state === s).length;

  return (
    <>
      <PageHeader
        title="Abonnements"
        description="Qui doit renouveler, qui est en grâce, et les dates de fin manquantes."
        actions={
          <Button size="sm" variant="outline" onClick={() => void runNow()} disabled={running}>
            {running ? (
              <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />
            ) : (
              <Play className="mr-1.5 h-4 w-4" />
            )}
            Lancer la vérification maintenant
          </Button>
        }
      />
      <p className="mb-4 text-sm text-muted-foreground">
        Chaque jour à 7 h, les abonnements terminés depuis plus de 3 jours sont rétrogradés et les
        rappels sont envoyés. La date de fin est la fin de la dernière période payée du registre.
        Une boutique sans date de fin n&apos;est jamais rétrogradée automatiquement.
      </p>

      {isLoading && (
        <Loader2 className="mx-auto mt-10 h-6 w-6 animate-spin text-muted-foreground" />
      )}
      {error && (
        <p className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          {(error as Error).message}. Si la fonction est introuvable, exécute le fichier
          APPLIQUER_EXPIRATION_ABONNEMENTS.sql dans le SQL Editor de Supabase.
        </p>
      )}
      {data && (
        <>
          <div className="mb-4 flex flex-wrap gap-2 text-sm">
            <Badge variant="destructive">
              {count("grace") + count("expired")} en grâce ou à rétrograder
            </Badge>
            <Badge variant="outline">{count("expiring")} se terminent bientôt</Badge>
            <Badge variant="outline">{count("no_end_date")} sans date de fin</Badge>
            <Badge variant="secondary">{count("lapsed")} terminés</Badge>
          </div>
          {rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              Aucun abonnement payé pour le moment.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Boutique</TableHead>
                    <TableHead>Formule</TableHead>
                    <TableHead>Fin</TableHead>
                    <TableHead>État</TableHead>
                    <TableHead>Dernier rappel</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => {
                    const st = STATE[r.state] ?? { label: r.state, variant: "outline" as const };
                    const wa = whatsappLink(
                      r.phone,
                      whatsappReminderText(r.state, r.shop_name, r.days_left, r.plan),
                    );
                    return (
                      <TableRow key={r.shop_id}>
                        <TableCell>
                          <Link
                            to="/superadmin/shop/$shopId"
                            params={{ shopId: r.shop_id }}
                            className="font-medium text-primary hover:underline"
                          >
                            {r.shop_name}
                          </Link>
                          <div className="text-xs text-muted-foreground">
                            {r.owner_email ?? "—"}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm">{PLAN_LABELS[r.plan] ?? r.plan}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">
                          {fmt(r.paid_until)}
                          {r.days_left != null && (
                            <div
                              className={`text-xs ${r.days_left < 0 ? "text-destructive" : "text-muted-foreground"}`}
                            >
                              {r.days_left === 0
                                ? "aujourd'hui"
                                : r.days_left > 0
                                  ? `dans ${r.days_left} j`
                                  : `il y a ${-r.days_left} j`}
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <Badge variant={st.variant}>{st.label}</Badge>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground">
                          {r.last_reminder
                            ? `${KIND[r.last_reminder.kind] ?? r.last_reminder.kind} · ${
                                r.last_reminder.status === "sent"
                                  ? "envoyé"
                                  : r.last_reminder.status === "failed"
                                    ? "échec"
                                    : "en attente"
                              }`
                            : "—"}
                        </TableCell>
                        <TableCell className="text-right">
                          {r.state === "no_end_date" ? (
                            <Button asChild size="sm" variant="outline">
                              <Link to="/superadmin/shop/$shopId" params={{ shopId: r.shop_id }}>
                                Ajouter la date
                              </Link>
                            </Button>
                          ) : (
                            wa &&
                            ["expiring", "grace", "expired", "lapsed"].includes(r.state) && (
                              <Button asChild size="sm" variant="outline">
                                <a href={wa} target="_blank" rel="noreferrer">
                                  <MessageCircle className="mr-1.5 h-4 w-4 text-success" /> WhatsApp
                                </a>
                              </Button>
                            )
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </>
      )}
    </>
  );
}
