# Hybrid EMP storage (draft; do not deploy)
Feature flag EMP_STORAGE_OVERFLOW=true controls **writes only**. Legacy paths remain Supabase; s3:employees/... paths route to the configured permanent bucket on reads/deletes regardless of flag. Never roll back to a binary predating this reader once S3 references exist. No existing objects or references are migrated.
 
The capacity table starts empty. A row lock reserves actual processed buffer bytes before remote PUT; reservations are deliberately never refunded on failure or deletion. This bounds lifetime allocation conservatively across workers and crashes, not live occupancy. Once the first upload cannot fit, switch sticks. No fallback on provider errors. Use a fresh private Mumbai bucket (not DocFix staging), no expiry lifecycle, separate bucket-only credentials, default SSE-S3, block public access. Never put credentials into Git. 
 
Required variables: EMP_STORAGE_OVERFLOW=true, EMP_SUPABASE_LIMIT_BYTES=980000000, EMP_AWS_LIMIT_BYTES (explicit positive cap, e.g. 10000000000), EMP_AWS_REGION=ap-south-1, EMP_AWS_BUCKET, EMP_AWS_ACCESS_KEY_ID, EMP_AWS_SECRET_ACCESS_KEY. Keep the AWS configuration available even if disabling writes. Do not rotate bucket names or project identity without a migration.
 
Before enabling: establish client authorization, independent backups, residency of all processors, billing alerts, and dedicated production IAM. Quiesce ALL writers (including old replicas, direct clients and external jobs). Take a fresh organization-wide conservative baseline including all buckets/projects, orphan objects, and any applicable versions. Count AWS objects too (start empty). Verify current billing quota and margin; 980 MB is a chosen operational ceiling, not a billing guarantee. Run additive migration only after review. Seed singleton using an operator transaction with verified numeric totals and exact bucket/project values; never blindly reset existing counters:
 
```sql
INSERT INTO "EmpStorageCapacity" ("id","supabaseBytes","awsBytes","switched","bucket","projectUrl","supabaseBucket")
VALUES (1, :verified_supabase_bytes, :verified_aws_bytes, FALSE, :aws_bucket, :supabase_url, :supabase_bucket);
```
 
Placeholders above are illustrative, not runnable SQL. Do not seed using stale estimates. Disable writes / drain old replicas before switching the flag; verify no bypass writers. Deletions and failed writes do not restore headroom; reconciliation is a separate controlled operator activity. Failed DB writes can leave objects, conservatively counted; do not auto-delete an ambiguous committed reference. Existing orphan / missing-reference issues are not fixed here. The AWS byte ceiling does not cap request or egress costs.
 
Qualification gates: dependency lockfile, clean npm ci, Prisma generation/build, existing tests, policy tests, real disposable PostgreSQL concurrency tests, Node AWS signed download/privacy tests against synthetic bucket, mixed-provider endpoint/merge/update/selfie/delete tests, rollback drill and baseline verification. Do not merge or deploy before these pass.

## Deployment safety checklist
1. Keep this branch isolated until CI passes and synthetic mixed-provider tests are reviewed. No real data in test buckets.
2. Create a separate production bucket and scoped IAM identity; confirm no expiration rules, public access blocked, encryption and backups. Revoke the test key after final qualification.
3. Verify client authorization and residency for all services, not merely S3. Set an AWS budget alert and an independent storage allocation cap. Request and egress costs are not capped by allocation.
4. Use a planned maintenance window to block uploads and drain every old worker. Apply the additive migration using the normal reviewed migration workflow. Verify the singleton does not already exist. Measure organization-wide storage at quiescence, including orphaned objects and other buckets; seed only once.
5. Configure the new release with all EMP variables and enable overflow only after checking bucket identity, baseline, and the absence of bypass writers. Verify signed URLs and old records, then reopen uploads.
6. Rollback: before any AWS writes, the previous binary may be restored only after draining and checking no S3 references exist. After AWS writes, never revert to a Supabase-only reader. Freeze uploads instead; retain AWS credentials and bucket, use a compatible reader, and reconcile the ledger before resuming. Turning the flag off resumes unmetered legacy writes, so it is NOT a safe emergency write pause.
7. Do not delete existing objects as part of rollout. Existing orphan cleanup and missing paths are separate issues; upload failures may leave conservatively counted orphan objects.
 
The application regression suite uses mocked cloud and database calls with real application services and PDF merging. It complements, but does not substitute for, disposable PostgreSQL and live synthetic AWS testing or a staging HTTP/mobile/admin smoke test.

## Final code audit notes
- EMP_STORAGE_WRITE_PAUSE=true blocks new StorageService uploads in this binary regardless of overflow mode. Reads and deletes continue. It is not a distributed drain: stop old replicas and wait for admitted requests before baseline or rollback.
- Employee create/update/admin-update rejects client-owned storage metadata and nested document/update relations. Confirm staging clients do not send these fields (including id) on normal forms.
- Employee deletion collects selfie, current and update-document references before cascade, deduplicates, and checks surviving references before remote delete. Cleanup failures remain possible; no automatic quota refund. This is not a transactional remote deletion or durable cleanup queue. A concurrent upload during employee deletion can leave an orphan; existing replacement approval also leaves superseded files. Do not delete historical objects or reconcile automatically.
- AWS read routing remains independent of the write flag; AWS bucket identity must remain stable. No automatic rollback to legacy writer. Signed links are bearer credentials; avoid logging them. Actual organization usage, direct writers, client authorization, backup/restore, IAM isolation, budget alerts, staging client compatibility, and live operational cutover remain operator gates.
