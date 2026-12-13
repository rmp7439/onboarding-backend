# Offline backup/restore drill
Use only the completed synthetic integration workspace, with all writers
stopped and test write policies revoked. No network or database is used.
Generate a random 32-byte key in a trusted password manager, preserve it
separately from the backup, and enter its 64 hex characters in hidden prompts.
Do not send the key in chat or store it in the repository. The launcher
passes the key via stdin, not argv or environment. Memory erasure is best
effort; Python and JS immutable strings may persist in memory.
Commands: python scripts/retro-backup-cli.py create BACKUP WORKSPACE,
verify BACKUP, restore BACKUP NEW_DIRECTORY. Existing destinations refused.
Restore authenticates and checks pinned hashes before writing files,
then compares all five files byte-for-byte. Restored filenames end in
.restored so the directory cannot accidentally be used as a live workspace.
A partial restore has no RESTORE-VERIFIED.json marker; retain for investigation,
never resume into it. This does not restore remote storage or database state.
The local directory and key custody are trusted; no protection from hostile
concurrent filesystem modifications, Windows ACL inheritance, or power loss.
Do not use for actual employee documents. Independent backup location,
production metadata, key custody, retention, and live restoration remain
separate requirements. Run node --test tests/retro-backup.test.cjs tests/retro-restore.test.cjs.
The positive full fixture drill requires the existing exact local PDFs;
negative automated tests deliberately use fake or corrupted data.
