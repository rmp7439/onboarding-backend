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
