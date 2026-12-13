# Synthetic recovery coordinator

Development-only module, fixed synthetic path, no live adapters and no routes.
Ports are injected and tests use in-memory fake storage and metadata.
The previously tested live Supabase rehearsal and PostgreSQL integration remain
separate. This coordinator has not yet been tested against both real systems.

The journal is flushed before each mutation. On failure, stop and inspect;
explicit recovery can finish or restore known states after ensuring all
previous remote requests have settled and exclusive access persists. Never
automatically retry an ambiguous write or automatically reopen maintenance.
Unknown bytes or metadata block operations. The local operator lock protects
one workspace, not distributed writers. Crash leaves a lock requiring manual
investigation. Journal fsync is not a guarantee against all filesystem/power
failures; directory durability and encrypted independent backups remain gates.
The plan and workspace require trusted immutable operator-controlled storage.
Port implementations must enforce the exact target, verified metadata,
identity, independently established exclusivity and remote write settlement.
The module does not establish any of those properties by itself.

Run npm run build and node --test tests/coordinator.test.cjs
alongside existing maintenance and docfix unit tests. No Docker needed for
these tests. Do not deploy or wire to production credentials.
