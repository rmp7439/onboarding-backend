# Scenario 3: correction document replacement

The correction flow now uses the resumable staging transport from Scenario 1. The existing employee and document metadata stay unchanged (including returned/rejected status) until all selected replacement files are available and one transaction commits the correction. The existing correction notification behavior is retained.

## Document identity and cleanup
- The original mobile slot, not merely the document type or array position, identifies the replacement (e.g. Aadhaar front and back are distinct). New documents carry a nullable explicit slot ID; existing generated filenames are resolved only when the slot suffix is identifiable. Existing single-slot document types map to that single slot.
- Ambiguous multi-slot legacy records are kept. Their unverified slots cannot be replaced by guessing; a supervisor is shown an admin-review message. A complete legacy Aadhaar pair may remain unchanged during a details-only correction. No bulk historical deduplication is performed.
- On completion, the first existing record for the selected slot is updated in place (document ID and exported links remain valid), any other records proven to belong to that exact slot are removed, and all other slots are preserved. Missing optional slots may be added.
- Superseded storage paths are recorded transactionally. Only after commit, and only if Employee, Document, UpdateDocument and staged file references are absent, are old objects removed via the existing Supabase/S3 routing. A failed deletion remains in the staging cleanup receipt for retry/reconciliation. Ledger accounting is not decremented.
- Discard only deletes staged files and form data, not originals. A revision fingerprint prevents a stale correction from overwriting a changed employee or document set. Legacy old-client endpoints are unchanged for compatibility; the guarantee requires the updated mobile flow.
- Correction sessions are separate from new employee drafts: at most one active session per employee, restricted to the creator and their assigned unit. Reopening a returned/rejected application can resume its uploaded files after app restart; missing selections are picked again. Before the start request succeeds, correction form details remain in memory.

## Rollout and verification
Apply both Scenario 1 and Scenario 3 migrations to a disposable PostgreSQL instance, generate the native Prisma client, and test using the updated mobile binary against the staging backend before merging. In particular, replace one side of Aadhaar, one numbered document, the employee photo, and an optional missing slot; test abort, loss of response, stale revision, shared references, and failure of old-file deletion. Check exported links and merged PDF page ordering. Do not run a storage cleanup without including staging file references and incomplete/failed cleanup receipts in the inventory.

No production database or bucket mutation is part of this implementation. No automation or scheduled task was added.
