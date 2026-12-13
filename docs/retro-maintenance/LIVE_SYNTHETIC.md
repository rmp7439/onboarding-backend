# Live synthetic integration harness (development only)

Fixed test bucket, fixture hashes, dedicated user and local disposable DB.
Never use service-role credentials. The existing production app is not involved.
The prepare command reads cloud bytes, then changes only the two exact synthetic
rows left by the previous PostgreSQL integration test and locks that local gate.
It requires that prior test's original 100-byte metadata and open gate.
It does not grant cloud write access. Use a NEW workspace outside Git.
A partial prepare must be investigated; do not reset the database blindly.
The PowerShell wrapper prompts for credentials and pipes them to Node, not
command-line arguments or persistent environment variables. Plaintext is
temporarily present in process memory. Do not enable shell transcript/debugging.
The operator must independently ensure exclusive access to the test object;
the local DB gate cannot enforce cloud exclusivity. No automatic reopen.

Set RETRO_TEST_DATABASE_URL and RETRO_DISPOSABLE_DB as in previous tests;
set RETRO_EXCLUSIVE_SYNTHETIC=yes only after confirming exclusivity. Prepare
with write policies revoked; provide the existing DocFix synthetic workspace
as Fixture. Verify original/original before any write permission grant.
Apply and rollback require RETRO_APPROVED_HASH equal to the known candidate.
Revoke temporary write policies after verification. Never automatically retry
after a timeout; inspect read-only and explicitly authorize recovery only
after prior requests settle. A stale workspace lock requires investigation.
The harness is intentionally not a production adapter. No live integration
results are claimed until executed. No employee documents are accessed.
