-- Isolated development database only; not a migration. No production execution.
CREATE TABLE retro_maintenance.operator_owner (
 id integer PRIMARY KEY CHECK(id=1),
 token uuid NOT NULL UNIQUE,
 acquired_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Prevent reopening while an operator record exists, including direct gate updates.
CREATE FUNCTION retro_maintenance.prevent_owned_reopen() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.phase <> 'locked' AND EXISTS (SELECT 1 FROM retro_maintenance.operator_owner) THEN
  RAISE EXCEPTION 'Operator owns maintenance';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER prevent_owned_reopen BEFORE UPDATE OF phase ON retro_maintenance.gate
FOR EACH ROW EXECUTE FUNCTION retro_maintenance.prevent_owned_reopen();
