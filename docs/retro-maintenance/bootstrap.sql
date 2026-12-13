-- DEVELOPMENT DATABASE ONLY. Not a Prisma migration. Never run on production yet.
BEGIN;
CREATE SCHEMA retro_maintenance;
CREATE TABLE retro_maintenance.gate (
  id integer PRIMARY KEY CHECK (id=1),
  phase text NOT NULL CHECK (phase IN ('open','draining','locked'))
);
-- Start CLOSED. Operator opens only after verifying deployment and prerequisites.
INSERT INTO retro_maintenance.gate VALUES (1,'locked');
CREATE TABLE retro_maintenance.active (
  id uuid PRIMARY KEY,
  admitted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
COMMIT;
