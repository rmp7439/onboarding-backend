# Live synthetic interruption rehearsal
Only the already verified original/original workspace is accepted for injection.
Explicit RETRO_ALLOW_INJECTION=yes, candidate hash approval and existing
exclusive synthetic prerequisites required. Temporary exact-object write
policies must be enabled only during rehearsal, then revoked.
Actions: inject-after-storage, inject-before-metadata, inject-after-metadata.
Each intentionally leaves a pending journal, exits successfully ONLY if the
expected observed state matches, and performs no automatic recovery.
Use verify (read only) in a new process, then explicitly recover-original or
recover-candidate after confirming settled requests and exclusivity.
After recover-candidate, rollback before starting another injection.
These are controlled exceptions after settled operations, not actual network
timeouts or process kills. Do not treat them as proof of crash durability.
No production adapters, changes or credentials. Python launcher recommended.
