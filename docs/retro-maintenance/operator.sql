-- REFERENCE ONLY: execute individual transactions on isolated test database.
-- Request drain:
BEGIN;
UPDATE retro_maintenance.gate SET phase='draining' WHERE id=1 AND phase='open';
COMMIT;
-- Inspect counts (repeat read-only until zero):
SELECT phase,(SELECT count(*) FROM retro_maintenance.active) AS active
FROM retro_maintenance.gate WHERE id=1;
-- Lock only after every writer is gated and external writers excluded.
BEGIN;
SELECT phase FROM retro_maintenance.gate WHERE id=1 FOR UPDATE;
UPDATE retro_maintenance.gate SET phase='locked'
WHERE id=1 AND phase='draining' AND NOT EXISTS (SELECT 1 FROM retro_maintenance.active)
RETURNING phase;
COMMIT;
-- IMPORTANT: require exactly one returned locked row; zero is failure.
-- Resume is deliberately NOT automated here. Verify journal, storage, Neon
-- consistency and recovery first. Only then use a separately reviewed
-- transaction to transition locked -> open. Never delete stale admissions
-- merely because a timeout elapsed.
