# Governed database migration and application release

## Authoritative execution paths

The legacy `scripts/deploy_production.py` orchestrator is disabled. It is not
called by an active GitHub Actions workflow, and its caller-controlled
`RYANAI_RELEASE_EXECUTION_AUTHORIZED` environment variable is not sufficient
authorization for database writes or application deployment. Direct calls to
its entrypoint or migration helper fail closed.

Use only these repository workflows:

- **Supabase production:** `.github/workflows/migrate-production.yml`.
- **Neon audiobook and MongoDB Atlas indexes:** `.github/workflows/database-sync.yml`.
- **Supabase U2EB staging:** `.github/workflows/supabase-agent-run-staging.yml`.
- **Application production:** `.github/workflows/deploy-platforms.yml` (Netlify only).

## Production database controls

Production migration workflows must be dispatched from the current `main`
commit and require the explicit `APPLY` input, successful exact-SHA
CI/security checks, the relevant migration allowlist or target-host allowlist,
and the `production-migrations` GitHub Environment.

The production environment must be configured in GitHub with at least one
independent required reviewer and self-review prevention. Those protection
settings are managed outside repository source; a workflow's `environment:`
declaration alone does not prove that reviewers are configured. Until an
administrator verifies those settings in GitHub, independent human approval
must be treated as unverified and production migration remains blocked.

Supabase production migrations additionally validate the protected connection
target, verified TLS, migration ledger, applied checksums, and the single
reviewed migration allowlist. The explicitly excluded coding-task migration
must remain excluded until its production data-impact evidence and separate
review are complete.

Neon audiobook and MongoDB jobs are separately scoped. MongoDB's migration
script is index-only, dry-run by default, requires `--apply`, checks an
explicit environment and host allowlist, refuses missing collections, and
verifies index and ledger read-back. These operations do not replicate
documents or synchronize environments.

## Application release

The only application production deployment workflow is the manual Netlify
release workflow. It requires the exact current `main` SHA, explicit
`PUSH DEPLOY`, successful exact-SHA release checks, and the production
release manifest. Application deployment does not run database migrations.

## CI and disposable databases

Pull-request, push, and regression workflows may apply migrations only to
ephemeral PostgreSQL, MongoDB, Redis, or local Supabase services created for
that job. They must not receive hosted production database credentials.
Local replay and synthetic fixtures are not evidence that a hosted production
database is safe to migrate.

## Operator boundaries

- Never run migrations from API startup.
- Never use `prisma db push`, destructive reset, or unreviewed hosted
  migration commands as production repairs.
- Netlify is the sole permitted application deployment provider. Reject every alternate hosting or deployment target.
- Do not dispatch production migration or release workflows until all
  required checks and independent environment protection are verified.
- Keep database credentials and provider secrets in protected runtime
  settings; never place them in source, logs, pull requests, or chat.
