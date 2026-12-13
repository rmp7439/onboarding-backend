# Retro maintenance gate — development only

Default unset/false bypasses the gate and preserves existing selfie cleanup
behavior. true requires the isolated PostgreSQL schema; invalid values or
unavailable gate reject guarded writes with 503. Do not toggle at runtime.
All 13 audited employee/upload/update-request mutation controllers are wrapped
after authentication/validation (uploads may buffer before admission).
Read endpoints remain unchanged. Enabled selfie cleanup is awaited. Admissions
are durable until controller settlement, independent of HTTP disconnects.
Crash or ambiguous admission/release can strand a row: fail closed; investigate
and reconcile manually, never expire rows. Database restoration or external
deletion of admissions invalidates the safety guarantee.

This is an initial implementation, NOT proof of exclusive production access.
Every running instance must use this code with gate enabled before maintenance.
Old deployments, direct DB/storage writers, scripts, privileged identities and
jobs must be independently excluded. Audit any additional routes/service calls
before release. A network failure on remote storage can have uncertain outcome
even after a handler settles; reconcile before optimization. No automated
resume, no production migration, no Retro writer or metadata update provided.
Reads may observe temporary cross-system inconsistency; plan client-visible
maintenance and block reads if needed. Retention, approved independent backup,
live infrastructure and real compression assessment remain separate gates.

Build and unit test with npm ci, npx prisma generate, npm run build,
node --test tests/maintenance.test.cjs tests/docfix.test.cjs.
Unit tests mock the admission store; real PostgreSQL multi-instance,
crash/restart, upload cleanup and route regression tests are outstanding.
Do not run bootstrap.sql outside an isolated disposable test database.
