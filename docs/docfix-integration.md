# DocFix rollout (disabled by default)

Do not activate until the integration branch builds and passes CI, a synthetic test using the dedicated Render IAM identity succeeds, and the operator approves processing employee data in AWS Mumbai. Existing uploads, storage paths and database schema remain unchanged. The explicit update-request ownership check moves before processing/storage; this does not fix the pre-existing DB/storage reconciliation issue.

Render environment variables (never commit values of credentials):
- DOCFIX_ENABLED=false (omit or false for legacy behavior)
- DOCFIX_AWS_REGION=ap-south-1
- DOCFIX_STAGE_BUCKET=docfix-staging-rmp7439
- DOCFIX_FUNCTION_ARN: exact ARN from deployed function
- DOCFIX_AWS_ACCESS_KEY_ID: dedicated least-privilege caller
- DOCFIX_AWS_SECRET_ACCESS_KEY: dedicated least-privilege caller

Do not use root credentials or expose these variables to the mobile/admin app. Rotate credentials if exposed. One in-flight remote processing operation per Node process; excess requests return 503, not an unbounded queue. AWS SDK automatic retries disabled, 40-second overall transport deadline and separate five-second cleanup deadline. No automatic fallback: invalid files and outages must not silently store originals. Manual rollback: disable feature flag and redeploy; the old processing path remains. No new cloud resources or database migration required.

After a successful result the original application handles Supabase and Neon. Both temporary S3 keys are deleted on best-effort cleanup even on errors. A timeout may leave late Lambda output; the dedicated one-day lifecycle rule is backup. Do not log file contents or AWS error objects. Existing PDFs are validated and byte-preserved, not compressed. Stricter PDF/image acceptance and increased network latency must be approved before enabling. Verify mobile request deadlines, error handling, parallel upload behavior, update ownership, merged reports and rollback in staging. This branch must not be deployed automatically to production before review.
