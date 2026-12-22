# Read-only Supabase document inventory

This is a manually run audit, not a job or deletion utility. It lists only the configured bucket's employees prefix; it never touches AWS or the overflow ledger. It compares storage objects with all Employee selfie, Document, UpdateDocument and RegistrationSubmissionFile references (all states) from a repeatable read-only PostgreSQL snapshot. Cleanup receipt paths are separately protected. Only old (at least seven days), unreferenced objects in known employee file shapes with valid metadata are candidates. Unknown or recent objects are excluded. Still-referenced duplicate documents are not classified as orphans.

Run on a trusted operator machine with the matching production Neon database and Supabase storage credentials already in environment variables. Do not paste credentials into chat or commit them. Use an output location outside the repository and any synced folder, e.g. a new file under the operator's private local directory. The manifest contains private object keys; share only aggregate counts. Example (PowerShell, after securely supplying env):
```powershell
node scripts/audit-supabase-documents.cjs --output "$env:LOCALAPPDATA\emp-storage-audit.json"
```
The output file must not exist. No write to remote systems occurs.

This is not proof an object is safe to delete: storage enumeration and database snapshot are not atomic, and external writers must be accounted for. Check missing-reference counts, confirm correct database/project/bucket, review each candidate and relevant legacy records, make an independently verified recoverable backup, quiesce every writer and drain in-flight requests, then regenerate and compare the manifest and recheck live references immediately before any separately authorized deletion. Use the Storage API, not SQL DELETE against storage.objects. Do not use broad prefix deletion. Never delete a referenced file just because two filenames/types look similar. Do not reset or refund capacity reservations automatically. A separate reviewed deletion procedure is required.
