# Resumable new registrations (Scenario 1)

The mobile app reserves a UUID in its encrypted form draft before submitting. The new API stages form details and selected file slots in a separate table, so incomplete registrations cannot enter Employee-based admin lists, reports, downloads, or pending reminders. Completion atomically creates the pending employee and all document references, erases the staging form, and attempts the existing admin notification once. Repeat completion returns the same terminal state.

## Rollout
- Apply the additive Prisma migration on a disposable/staging PostgreSQL instance first; generate the Prisma client and build the backend.
- Exercise the mobile branch on a real device against this staging backend. This mobile branch includes Scenario 2; the new native crypto module needs a fresh binary/runtime, not an OTA-only update.
- Deploy the compatible backend before the new mobile binary. Do not remove the legacy endpoints during rolling deployment; old clients can still create an Employee before the uploads complete, so the guarantee applies only to the updated new-registration path. The old correction/update flow is unchanged.
- No new registrations on the mobile web version until a secure equivalent is designed.
- Test lost responses after start, after an uploaded file, and after complete; airplane mode during uploads; app restart and account switch; mandatory and optional selected files; discard, repeated discard, and a competing start by the same supervisor.
- Keep storage cleanup read-only until all staging file paths are included in the reference inventory. Staging references must not be classified as orphaned objects.

## Failure boundaries
- Confirmed uploads are keyed by submission ID and slot. Concurrent attempts may temporarily write independent storage objects; a losing attempt deletes only its own object. A crash or ambiguous storage/database response can leave an unreferenced object. Do not automatically delete an ambiguously committed object; reconcile during the later storage audit.
- The one winner of database finalization attempts email dispatch. A crash between commit and email dispatch, or an email provider failure, can mean the immediate email is missed; retrying completion cannot duplicate it. Existing pending reminders still apply. Exactly-once email delivery would require additional durable provider-aware delivery infrastructure.
- Discard blocks further completion first, deletes tracked files, and retains a non-PII tombstone; repeat discard resumes failed deletion. A late uploaded file cannot become a live employee document.
- Terminal rows retain only identifiers, states, timestamps and non-sensitive slot names. Active registrations have no scheduled expiration.
