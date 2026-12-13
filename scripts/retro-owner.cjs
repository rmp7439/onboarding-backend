// Durable single-owner coordination primitives. No automatic expiry or takeover.
// Development SQL only; caller must separately exclude app/external writers.
const {randomUUID}=require("node:crypto");
async function acquire(db){
 const token=randomUUID();
 await db.$transaction(async tx=>{
  const gate=await tx.$queryRaw`SELECT phase FROM retro_maintenance.gate WHERE id=1 FOR UPDATE`;
  const active=await tx.$queryRaw`SELECT count(*) AS n FROM retro_maintenance.active`;
  if(gate.length!==1||gate[0].phase!=="locked"||active[0]?.n!==0n)throw Error("Gate not drained");
  const n=await tx.$executeRaw`INSERT INTO retro_maintenance.operator_owner(id,token) VALUES (1,${token}::uuid) ON CONFLICT DO NOTHING`;
  if(n!==1)throw Error("Operator already owns maintenance");
 });
 return token;
}
async function assertOwner(db,token){
 const rows=await db.$queryRaw`SELECT g.phase,o.token::text AS token,(SELECT count(*) FROM retro_maintenance.active) AS n FROM retro_maintenance.gate g JOIN retro_maintenance.operator_owner o ON o.id=g.id WHERE g.id=1`;
 if(rows.length!==1||rows[0].phase!=="locked"||rows[0].token!==token||rows[0].n!==0n)throw Error("Operator ownership lost");
}
// Explicit release only after independently verified final state. No finally release.
async function release(db,token){
 await db.$transaction(async tx=>{
  const gate=await tx.$queryRaw`SELECT phase FROM retro_maintenance.gate WHERE id=1 FOR UPDATE`;
  if(gate.length!==1||gate[0].phase!=="locked")throw Error("Gate not locked");
  const n=await tx.$executeRaw`DELETE FROM retro_maintenance.operator_owner WHERE id=1 AND token=${token}::uuid`;
  if(n!==1)throw Error("Owner mismatch");
 });
}
module.exports={acquire,assertOwner,release};
