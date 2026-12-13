# Phase A code audit and release gates (2026-12-13)
Scope: development branch only; static review of employee/upload/update routes,
storage service, maintenance gate, coordinator, Prisma relations and relevant
unit/user/admin deletion services. No production inspection or deployment.

## Findings and changes
- Existing 13 guarded document-writing endpoints cover employee registration,
  edits, status/code/return/delete, update request creation/decisions and uploads.
  GET /employees also performs an employee unit normalization update; now guarded
  when maintenance enabled (503 during drain/lock). Normal disabled behavior unchanged.
- StorageService upload/delete previously trusted route coverage; now require
  an active AsyncLocalStorage admission when enabled. Scope expires when the
  awaited handler settles. This does not cancel an already issued remote request.
- Existing schema cascades employee deletion into documents/update requests;
  unit/user/admin deletions reviewed do not cascade into document rows.
- Existing upload/DB operations are not atomic. Remote errors may conceal
  committed writes; old selfie delete catches errors; update acceptance can
  leave obsolete objects. Do not delete potential orphans automatically.
- Read endpoints/signed URLs can observe temporary mismatches. No guarantee of
  read isolation; maintenance window must exclude readers or accept verified
  read behavior. Previously issued signed URLs cannot be recalled by this gate.
- Gate row serializes app admission only; service credentials, external writers,
  old deployments, DB consoles and privileged operators bypass it. No stale
  admission expiry. Conditional PUT was ignored in synthetic provider testing.
- Synthetic coordinator and backup format are NOT production adapters.
  Local lock is not distributed; no verified independent backup destination,
  operator fencing or proof of remote request settlement. Never reuse the
  synthetic workspace as a production runner.
- Prior 21 missing references / 21 possible orphan objects remain unresolved.
  No mutation until authoritative environment identity and fresh exact
  reconciliation are established.
- No proof of Windows parser memory isolation or legal retention policy.

## Release sequence (blocked until approved)
1. Obtain explicit scope and approved processing/backup environment.
2. Refresh inventories; verify environment identity and reconcile discrepancies.
3. Run read-only stratified assessment; lossless only initially; review results.
4. If worthwhile, qualify independent encrypted backup and restore, operator
   exclusivity and actual storage adapter against isolated infrastructure.
5. Deploy gate disabled, verify all instances, provision schema locked, validate
   gate and exclude other writers/readers. Never execute SQL wholesale.
6. Approve immutable exact plan, back up, drain/lock, process one object at a
   time, journal before mutation, verify storage and all refs, stop on uncertainty.
7. Independently verify restoration and app behavior before reopening.
No production execution CLI is supplied in this commit. Do not merge/deploy
based on synthetic results alone. No client authorization inferred.

## Regression
npm run build
node --test tests/docfix.test.cjs tests/maintenance.test.cjs tests/coordinator.test.cjs tests/retro-credentials.test.cjs tests/retro-inject.test.cjs tests/retro-backup.test.cjs tests/retro-crash.test.cjs tests/retro-restore.test.cjs tests/retro-context.test.cjs
Real PostgreSQL test requires a NEW empty disposable database; do not rerun
against the existing rehearsal database. Existing live fixture remains restored.
