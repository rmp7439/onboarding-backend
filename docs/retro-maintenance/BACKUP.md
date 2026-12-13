# Backup and abrupt-exit prototype
Synthetic only. AES-256-GCM with fresh random nonce, externally supplied random
32-byte key, authenticated format header, exclusive destination creation and
file fsync. Verification decrypts in memory and checks pinned fixture hashes.
No production backup CLI, key management, independent storage or restore
procedure is authorized by this prototype. Plaintext rehearsal workspace
remains; do not use it for employee documents. Never store key next to backup.
A production design requires client-approved encrypted destination, access
controls, independent recovery key custody, retention, complete metadata and
restore drills. The backup helper requires a verified original journal but
does not itself check remote state or acquire an exclusive lock. Call only
after independent verification and with all workspace writers stopped.
The crash test exits a child after a file-backed fake storage write and fsync;
it checks persistent journal and stale lock, then manually removes the lock
only after the child is known dead. It is not a live cloud crash test or a
power-loss durability guarantee.
Run npm run build; node --test tests/retro-backup.test.cjs tests/retro-crash.test.cjs.
