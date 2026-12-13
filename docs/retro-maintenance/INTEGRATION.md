# Development-only database and metadata integration

The metadata routine is not called by any application route or production
executor. It updates all explicitly approved references for an exact path in
one serializable transaction, only with a locked gate and zero admissions.
It refuses unexpected references, MIME or size changes and verifies readback.
It does not establish storage integrity, operator authorization, distributed
exclusivity or cross-system atomicity. A future durable orchestrator must
verify object bytes before each metadata operation, retain independent backups,
serialize maintenance operators and reconcile ambiguous outcomes without retrying
writes. Existing database rows are not touched by adding this code.

## Tests

Build and run the existing mock/regression tests first. For integration,
start a disposable local PostgreSQL instance with an EMPTY database named
retro_maintenance_test. Set RETRO_TEST_DATABASE_URL to its local connection
string and RETRO_DISPOSABLE_DB=yes. Run node --test tests/maintenance-postgres.test.cjs.
The test rejects remote URLs, requires empty schemas, creates only synthetic
minimal tables, leaves them for inspection, and never drops existing tables.
Use a fresh disposable database for every run. Do not use a tunnel/proxy to
a real database. The fixture validates SQL behavior, not the full Prisma schema
or deployment. Disconnect/reconnect tests persistence, not abrupt process death.
Real route integration, concurrent drain/admission stress, uncertain remote
storage outcomes, operational recovery and full schema validation remain gates.
