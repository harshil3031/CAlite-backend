-- Step 1: Enable RLS on every firm-scoped table
-- compliance_templates intentionally excluded
-- (global library — BUG-05 fix confirmed)

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users',
    'clients',
    'firm_compliance_subscriptions',
    'compliance_records',
    'timeline_events',
    'tasks',
    'task_comments',
    'documents',
    'document_share_tokens',
    'notes',
    'notifications',
    'firm_notification_config',
    'invoices',
    'invoice_line_items',
    'report_jobs',
    'user_device_tokens'
  ]
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    END IF;
  END LOOP;
END $$;

-- Step 2: Create tenant_isolation policy per table (idempotent)

DO $$
DECLARE
  t text;
BEGIN
  -- Tables with is_deleted flag
  FOREACH t IN ARRAY ARRAY[
    'users',
    'clients',
    'compliance_records',
    'tasks',
    'documents',
    'invoices'
  ]
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', t);
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON public.%I USING (firm_id = current_setting(''app.current_firm_id'')::UUID AND is_deleted = false)',
        t
      );
    END IF;
  END LOOP;

  -- Tables without is_deleted flag
  FOREACH t IN ARRAY ARRAY[
    'timeline_events',
    'task_comments',
    'notes',
    'firm_compliance_subscriptions',
    'document_share_tokens',
    'notifications',
    'firm_notification_config',
    'invoice_line_items',
    'report_jobs',
    'user_device_tokens'
  ]
  LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', t);
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON public.%I USING (firm_id = current_setting(''app.current_firm_id'')::UUID)',
        t
      );
    END IF;
  END LOOP;
END $$;

-- Step 3: Revoke UPDATE and DELETE on append-only tables
-- Application role can INSERT but cannot modify or remove entries
-- Guarded for environments where calite_app role does not exist yet.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'calite_app') THEN
    IF to_regclass('public.timeline_events') IS NOT NULL THEN
      EXECUTE 'REVOKE UPDATE, DELETE ON public.timeline_events FROM calite_app';
    END IF;

    IF to_regclass('public.task_comments') IS NOT NULL THEN
      EXECUTE 'REVOKE UPDATE, DELETE ON public.task_comments FROM calite_app';
    END IF;

    IF to_regclass('public.notes') IS NOT NULL THEN
      EXECUTE 'REVOKE UPDATE, DELETE ON public.notes FROM calite_app';
    END IF;
  END IF;
END $$;

-- Step 4: DB triggers — prevent any DELETE on append-only tables

CREATE OR REPLACE FUNCTION
  prevent_timeline_delete()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION
    'timeline_events is append-only. '
    'DELETE operations are not permitted. '
    'This event is logged.';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_timeline_delete ON timeline_events;

DO $$
BEGIN
  IF to_regclass('public.timeline_events') IS NOT NULL THEN
    CREATE TRIGGER trg_prevent_timeline_delete
      BEFORE DELETE ON timeline_events
      FOR EACH ROW
      EXECUTE FUNCTION prevent_timeline_delete();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION
  prevent_comments_delete()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION
    'task_comments is append-only. '
    'DELETE operations are not permitted.';
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_comments_delete ON task_comments;

DO $$
BEGIN
  IF to_regclass('public.task_comments') IS NOT NULL THEN
    CREATE TRIGGER trg_prevent_comments_delete
      BEFORE DELETE ON task_comments
      FOR EACH ROW
      EXECUTE FUNCTION prevent_comments_delete();
  END IF;
END $$;
