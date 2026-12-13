# Phase A adapter development handoff
New modules are isolated, never imported by app routes. No production CLI or
provider adapter. Batch core provides ordered durable per-item checkpoints,
dry-run, plan hash approval, explicit resume and completed-state rechecks.
It relies on trusted adapter implementations for exact path/ref binding,
immutable full plan and metadata, settled remote requests, and exclusive
ownership; opaque IDs alone do not establish those properties.
Owner SQL and primitives provide non-expiring single operator ownership in
PostgreSQL, with a reopen trigger. Not a distributed storage fencing token:
privileged writers and old deployments can bypass it. No automatic takeover.
Operator release requires external proof of safe final state; no auto-release.
Independent backup interface verifies authenticated encrypted original bytes
and immutable version receipt. Store identity is an adapter assertion, not
proof of separate provider/account or retention. Current envelope limits
reject larger documents; full production metadata preservation, key custody
and restore qualification still required. No real data or credentials used.
Existing synthetic backup and live coordinator unchanged.
Run npm run build and node --test tests/retro-phase-a.test.cjs plus previous
suite. Owner SQL requires separate disposable PostgreSQL qualification.
The batch and backup adapters are NOT production-ready. Phase A code-only
handoff is complete for these primitives; release gates remain open pending
authorized environment selection, real sample, provider adapter integration,
full schema/concurrency tests and pilot. Do not merge or deploy.
