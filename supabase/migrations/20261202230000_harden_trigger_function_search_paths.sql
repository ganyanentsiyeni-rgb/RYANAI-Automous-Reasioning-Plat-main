-- Pin trigger-function name resolution to trusted built-ins only.
-- All application relations referenced by these functions are schema-qualified.
-- Keep SECURITY INVOKER and existing trigger attachments unchanged.
-- Trigger execution is performed by PostgreSQL through the attached trigger;
-- browser roles do not need direct EXECUTE privileges on these trigger functions.

BEGIN;

ALTER FUNCTION public.reject_jarvis_audit_event_mutation()
  SET search_path = pg_catalog;
ALTER FUNCTION public.reject_agent_run_evidence_mutation()
  SET search_path = pg_catalog;
ALTER FUNCTION public.quant_paper_order_fill_defaults()
  SET search_path = pg_catalog;
ALTER FUNCTION public.quant_paper_trade_fill_id()
  SET search_path = pg_catalog;
ALTER FUNCTION public.consume_security_scan_approval()
  SET search_path = pg_catalog;
ALTER FUNCTION public.reject_security_evidence_mutation()
  SET search_path = pg_catalog;
ALTER FUNCTION public.reject_plugin_authorization_event_mutation()
  SET search_path = pg_catalog;

REVOKE EXECUTE ON FUNCTION public.reject_jarvis_audit_event_mutation()
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reject_agent_run_evidence_mutation()
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.quant_paper_order_fill_defaults()
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.quant_paper_trade_fill_id()
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.consume_security_scan_approval()
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reject_security_evidence_mutation()
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.reject_plugin_authorization_event_mutation()
  FROM PUBLIC, anon, authenticated;

COMMIT;
