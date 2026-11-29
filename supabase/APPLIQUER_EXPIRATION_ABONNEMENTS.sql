-- ============================================================================
-- Fin d'abonnement : état, rappels et expiration automatique
--
-- Règles de sécurité :
--  * La date de fin d'un abonnement = la fin de la DERNIÈRE période payée (registre
--    shop_payments), quelle que soit la formule. Tant qu'une période payée couvre
--    aujourd'hui, la boutique n'est jamais rétrogradée.
--  * Une boutique SANS date de fin enregistrée (paiement saisi à la main sans « couvre
--    jusqu'au ») n'est JAMAIS rétrogradée automatiquement : elle apparaît dans Super admin
--    pour que la date soit renseignée.
--  * Délai de grâce : 3 jours après la date de fin avant la rétrogradation.
--  * Formule « sur mesure » et boutiques suspendues : jamais touchées automatiquement.
--  * Une boutique rétrogradée garde toutes ses données : elle retrouve l'écran de choix de
--    formule (comme après un essai) et se réactive dès le paiement.
--
-- À exécuter UNE FOIS dans Supabase > SQL Editor. Peut être relancé sans risque.
-- ============================================================================

-- 1. Tables ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.subscription_reminders (
  id         BIGSERIAL PRIMARY KEY,
  shop_id    UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  period_end DATE NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('d7', 'd3', 'd1', 'd0', 'grace', 'expired')),
  channel    TEXT NOT NULL DEFAULT 'email',
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempts   INT NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at    TIMESTAMPTZ,
  UNIQUE (shop_id, period_end, kind, channel)
);

CREATE TABLE IF NOT EXISTS public.subscription_events (
  id         BIGSERIAL PRIMARY KEY,
  shop_id    UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,
  details    JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS subscription_events_shop_idx ON public.subscription_events (shop_id, created_at DESC);

ALTER TABLE public.subscription_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_events    ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_reminders, public.subscription_events FROM anon, authenticated;
GRANT ALL ON public.subscription_reminders, public.subscription_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.subscription_reminders_id_seq, public.subscription_events_id_seq TO service_role;

-- 2. Fonctions de base -----------------------------------------------------------
CREATE OR REPLACE FUNCTION public.subscription_grace_days()
RETURNS INT LANGUAGE sql IMMUTABLE AS $$ SELECT 3 $$;

-- Fin de la dernière période payée (NULL = inconnue)
CREATE OR REPLACE FUNCTION public.shop_paid_until(p_shop UUID)
RETURNS DATE LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT max(period_end) FROM public.shop_payments WHERE shop_id = p_shop AND period_end IS NOT NULL
$$;

-- État d'un abonnement (fonction pure : testable sans données)
--   custom | trial | locked | lapsed | no_end_date | active | expiring | grace | expired
CREATE OR REPLACE FUNCTION public.subscription_state_of(
  p_plan TEXT, p_trial_ends TIMESTAMPTZ, p_created TIMESTAMPTZ,
  p_paid_until DATE, p_ever_paid BOOLEAN, p_today DATE DEFAULT current_date
) RETURNS JSON LANGUAGE plpgsql STABLE AS $$
DECLARE
  v_days INT; v_trial_end DATE; v_grace INT := public.subscription_grace_days();
BEGIN
  IF p_plan = 'sur-mesure' THEN
    RETURN json_build_object('state', 'custom', 'plan', p_plan);
  END IF;

  IF p_plan IN ('essentiel_paid', 'pro') THEN
    IF p_paid_until IS NULL THEN
      RETURN json_build_object('state', 'no_end_date', 'plan', p_plan, 'paid_until', NULL, 'days_left', NULL);
    END IF;
    v_days := p_paid_until - p_today;
    RETURN json_build_object(
      'state', CASE WHEN v_days > 7 THEN 'active'
                    WHEN v_days >= 0 THEN 'expiring'
                    WHEN v_days >= -v_grace THEN 'grace'
                    ELSE 'expired' END,
      'plan', p_plan, 'paid_until', p_paid_until, 'days_left', v_days, 'grace_days', v_grace);
  END IF;

  -- plan « essentiel » (ou absent) : essai gratuit, ou accès bloqué
  v_trial_end := coalesce(p_trial_ends, p_created + interval '15 days')::date;
  IF v_trial_end >= p_today THEN
    RETURN json_build_object('state', 'trial', 'plan', coalesce(p_plan, 'essentiel'),
                             'paid_until', NULL, 'days_left', v_trial_end - p_today);
  END IF;
  RETURN json_build_object('state', CASE WHEN p_ever_paid THEN 'lapsed' ELSE 'locked' END,
                           'plan', coalesce(p_plan, 'essentiel'), 'paid_until', p_paid_until,
                           'days_left', CASE WHEN p_paid_until IS NULL THEN NULL ELSE p_paid_until - p_today END);
END; $$;

-- 3. Pour le propriétaire : mon abonnement ----------------------------------------
CREATE OR REPLACE FUNCTION public.my_subscription(p_shop UUID)
RETURNS JSON LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE s public.shops%ROWTYPE; v_ever BOOLEAN;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Accès refusé'; END IF;
  SELECT * INTO s FROM public.shops WHERE id = p_shop;
  IF NOT FOUND THEN RAISE EXCEPTION 'Boutique introuvable'; END IF;
  IF s.owner_id <> auth.uid() AND NOT public.is_shop_member(p_shop, auth.uid()) THEN
    RAISE EXCEPTION 'Accès refusé';
  END IF;
  v_ever := EXISTS (SELECT 1 FROM public.shop_payments WHERE shop_id = p_shop);
  RETURN (public.subscription_state_of(s.plan, s.trial_ends_at, s.created_at,
                                       public.shop_paid_until(p_shop), v_ever)::jsonb
          || jsonb_build_object('ever_paid', v_ever))::json;
END; $$;

-- 4. Expiration automatique (appelée chaque jour par le serveur) -------------------
CREATE OR REPLACE FUNCTION public.expire_subscriptions(p_today DATE DEFAULT current_date)
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r RECORD; v_ids UUID[] := '{}';
BEGIN
  FOR r IN
    SELECT s.id, s.plan, public.shop_paid_until(s.id) AS pu
      FROM public.shops s
     WHERE s.plan IN ('essentiel_paid', 'pro') AND NOT s.is_suspended
     FOR UPDATE OF s SKIP LOCKED
  LOOP
    CONTINUE WHEN r.pu IS NULL;                                         -- date inconnue : jamais
    CONTINUE WHEN r.pu + public.subscription_grace_days() >= p_today;   -- encore couvert (ou en grâce)

    UPDATE public.shops
       SET plan = 'essentiel', trial_ends_at = now() - interval '1 minute', updated_at = now()
     WHERE id = r.id;
    INSERT INTO public.subscription_events (shop_id, kind, details)
    VALUES (r.id, 'expired', jsonb_build_object('from_plan', r.plan, 'paid_until', r.pu, 'on', p_today));
    INSERT INTO public.subscription_reminders (shop_id, period_end, kind)
    VALUES (r.id, r.pu, 'expired') ON CONFLICT DO NOTHING;
    v_ids := v_ids || r.id;
  END LOOP;
  RETURN json_build_object('expired', coalesce(array_length(v_ids, 1), 0), 'shop_ids', to_json(v_ids));
END; $$;

-- 5. Rappels : préparer ce qu'il faut envoyer --------------------------------------
-- Un rappel par étape et par période, jamais en double. Si le serveur a manqué des jours,
-- seul le rappel LE PLUS URGENT est envoyé (pas trois emails d'un coup).
CREATE OR REPLACE FUNCTION public.plan_reminders(p_today DATE DEFAULT current_date, p_max_attempts INT DEFAULT 3)
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth AS $$
DECLARE r RECORD; v_dl INT; v_kind TEXT; v_grace INT := public.subscription_grace_days();
BEGIN
  FOR r IN
    SELECT s.id, public.shop_paid_until(s.id) AS pu
      FROM public.shops s
     WHERE s.plan IN ('essentiel_paid', 'pro') AND NOT s.is_suspended
  LOOP
    CONTINUE WHEN r.pu IS NULL;
    v_dl := r.pu - p_today;
    v_kind := CASE WHEN v_dl > 7 THEN NULL
                   WHEN v_dl = 0 THEN 'd0'
                   WHEN v_dl = 1 THEN 'd1'
                   WHEN v_dl BETWEEN 2 AND 3 THEN 'd3'
                   WHEN v_dl BETWEEN 4 AND 7 THEN 'd7'
                   WHEN v_dl >= -v_grace THEN 'grace'
                   ELSE NULL END;
    CONTINUE WHEN v_kind IS NULL;
    INSERT INTO public.subscription_reminders (shop_id, period_end, kind)
    VALUES (r.id, r.pu, v_kind) ON CONFLICT DO NOTHING;
  END LOOP;

  RETURN (SELECT coalesce(json_agg(t), '[]'::json) FROM (
    SELECT q.id, q.kind, q.period_end, q.attempts, s.id AS shop_id, s.name AS shop_name, s.plan,
           u.email::TEXT AS email, p.full_name AS owner_name
      FROM public.subscription_reminders q
      JOIN public.shops s ON s.id = q.shop_id
      JOIN auth.users u   ON u.id = s.owner_id
      LEFT JOIN public.profiles p ON p.id = s.owner_id
     WHERE q.channel = 'email' AND q.status IN ('pending', 'failed') AND q.attempts < p_max_attempts
       AND q.created_at > now() - interval '14 days'   -- un rappel périmé ne part jamais
       AND u.email IS NOT NULL
     ORDER BY q.created_at
     LIMIT 200
  ) t);
END; $$;

CREATE OR REPLACE FUNCTION public.mark_reminder(p_id BIGINT, p_status TEXT, p_error TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF p_status = 'sent' THEN
    UPDATE public.subscription_reminders
       SET status = 'sent', sent_at = now(), attempts = attempts + 1, last_error = NULL WHERE id = p_id;
  ELSE
    UPDATE public.subscription_reminders
       SET status = 'failed', attempts = attempts + 1, last_error = left(coalesce(p_error, 'error'), 300)
     WHERE id = p_id;
  END IF;
END; $$;

-- 6. Super admin : suivi de tous les abonnements -----------------------------------
CREATE OR REPLACE FUNCTION public.admin_list_subscriptions()
RETURNS JSON LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, auth AS $$
BEGIN
  IF NOT public.is_super_admin() THEN RAISE EXCEPTION 'Accès refusé'; END IF;
  RETURN (SELECT coalesce(json_agg(t ORDER BY t.rank, t.days_left NULLS LAST), '[]'::json) FROM (
    SELECT s.id AS shop_id, s.name AS shop_name, s.phone, u.email::TEXT AS owner_email, s.plan,
           x.pu AS paid_until, (x.pu - current_date) AS days_left,
           st->>'state' AS state, x.ever AS ever_paid,
           (SELECT json_build_object('kind', q.kind, 'status', q.status, 'sent_at', q.sent_at)
              FROM public.subscription_reminders q WHERE q.shop_id = s.id
             ORDER BY q.created_at DESC LIMIT 1) AS last_reminder,
           CASE st->>'state' WHEN 'grace' THEN 1 WHEN 'expiring' THEN 2 WHEN 'expired' THEN 3
                             WHEN 'no_end_date' THEN 4 WHEN 'lapsed' THEN 5 ELSE 6 END AS rank
      FROM public.shops s
      LEFT JOIN auth.users u ON u.id = s.owner_id
      CROSS JOIN LATERAL (SELECT public.shop_paid_until(s.id) AS pu,
                                 EXISTS (SELECT 1 FROM public.shop_payments WHERE shop_id = s.id) AS ever) x
      CROSS JOIN LATERAL (SELECT public.subscription_state_of(s.plan, s.trial_ends_at, s.created_at, x.pu, x.ever)::jsonb AS st) y
     WHERE s.plan IN ('essentiel_paid', 'pro') OR x.ever
  ) t);
END; $$;

-- 7. Droits : serveur seul, sauf les deux lectures protégées ----------------------
REVOKE EXECUTE ON FUNCTION public.shop_paid_until(UUID) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.expire_subscriptions(DATE) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.plan_reminders(DATE, INT) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.mark_reminder(BIGINT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.shop_paid_until(UUID) TO service_role;
GRANT EXECUTE ON FUNCTION public.expire_subscriptions(DATE) TO service_role;
GRANT EXECUTE ON FUNCTION public.plan_reminders(DATE, INT) TO service_role;
GRANT EXECUTE ON FUNCTION public.mark_reminder(BIGINT, TEXT, TEXT) TO service_role;
REVOKE EXECUTE ON FUNCTION public.my_subscription(UUID) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.my_subscription(UUID) TO authenticated;
REVOKE EXECUTE ON FUNCTION public.admin_list_subscriptions() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION public.admin_list_subscriptions() TO authenticated;
