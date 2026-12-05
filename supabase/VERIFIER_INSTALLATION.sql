-- ============================================================================
-- Vérifier que tout est installé dans Supabase
-- À coller dans Supabase > SQL Editor, puis « Run ». Ne modifie RIEN : il lit seulement.
-- Chaque ligne affiche OK ou MANQUANT. Pour chaque MANQUANT, la colonne « quel_fichier »
-- indique le fichier SQL à lancer.
-- ============================================================================
WITH attendu(type, nom, quel_fichier, nb_arguments) AS (
  VALUES
    ('table',    'platform_admins',            'APPLIQUER_DANS_SQL_EDITOR.sql (super admin de base)', NULL::int),
    ('table',    'admin_audit_log',            'APPLIQUER_DANS_SQL_EDITOR.sql (super admin de base)', NULL),
    ('table',    'shop_payments',              'les migrations de ton dépôt (registre des abonnements)', NULL),
    ('table',    'employee_credentials',       'APPLIQUER_DANS_SQL_EDITOR.sql (sécurité de base)', NULL),
    ('table',    'employee_login_attempts',    'APPLIQUER_DANS_SQL_EDITOR.sql (sécurité de base)', NULL),
    ('table',    'owner_extra_shops',          'APPLIQUER_LIMITES_FORMULES.sql', NULL),
    ('table',    'payment_intents',            'APPLIQUER_PAIEMENTS_EN_LIGNE.sql', NULL),
    ('table',    'payment_events',             'APPLIQUER_PAIEMENTS_EN_LIGNE.sql', NULL),
    ('table',    'subscription_reminders',     'APPLIQUER_EXPIRATION_ABONNEMENTS.sql', NULL),
    ('table',    'subscription_events',        'APPLIQUER_EXPIRATION_ABONNEMENTS.sql', NULL),
    ('fonction', 'is_super_admin',             'APPLIQUER_DANS_SQL_EDITOR.sql (super admin de base)', NULL),
    ('fonction', 'admin_dashboard',            'APPLIQUER_TABLEAU_DE_BORD_ADMIN.sql', NULL),
    ('fonction', 'admin_shop_detail',          'APPLIQUER_FICHE_BOUTIQUE_ADMIN.sql', NULL),
    ('fonction', 'plan_tier',                  'APPLIQUER_LIMITES_FORMULES.sql', NULL),
    ('fonction', 'plan_limit',                 'APPLIQUER_LIMITES_FORMULES.sql', NULL),
    ('fonction', 'admin_set_extra_shops',      'APPLIQUER_LIMITES_FORMULES.sql', NULL),
    ('fonction', 'employee_login',             'APPLIQUER_SECURITE_EMPLOYES.sql', 3),
    ('fonction', 'payment_create_intent',      'APPLIQUER_PAIEMENTS_EN_LIGNE.sql', NULL),
    ('fonction', 'payment_apply',              'APPLIQUER_PAIEMENTS_EN_LIGNE.sql', NULL),
    ('fonction', 'admin_list_payment_intents', 'APPLIQUER_PAIEMENTS_EN_LIGNE.sql', NULL),
    ('fonction', 'expire_subscriptions',       'APPLIQUER_EXPIRATION_ABONNEMENTS.sql', NULL),
    ('fonction', 'plan_reminders',             'APPLIQUER_EXPIRATION_ABONNEMENTS.sql', NULL),
    ('fonction', 'my_subscription',            'APPLIQUER_EXPIRATION_ABONNEMENTS.sql', NULL),
    ('fonction', 'admin_list_subscriptions',   'APPLIQUER_EXPIRATION_ABONNEMENTS.sql', NULL),
    ('declencheur', 'trg_products_plan_limit', 'APPLIQUER_LIMITES_FORMULES.sql', NULL),
    ('declencheur', 'zz_shops_enforce_limit',  'APPLIQUER_LIMITES_FORMULES.sql', NULL)
)
SELECT a.type AS type, a.nom,
       CASE
         WHEN a.type = 'table'       AND EXISTS (SELECT 1 FROM pg_tables  WHERE schemaname = 'public' AND tablename = a.nom) THEN 'OK'
         WHEN a.type = 'fonction'    AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.proname = a.nom AND (a.nb_arguments IS NULL OR p.pronargs = a.nb_arguments)) THEN 'OK'
         WHEN a.type = 'declencheur' AND EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgname = a.nom AND NOT t.tgisinternal) THEN 'OK'
         ELSE 'MANQUANT'
       END AS etat,
       a.quel_fichier
FROM attendu a
ORDER BY (CASE WHEN a.type = 'table' THEN 1 WHEN a.type = 'fonction' THEN 2 ELSE 3 END), a.nom;
