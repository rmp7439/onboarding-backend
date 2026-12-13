// Opt-in disposable LOCAL database only. Never reads application DATABASE_URL.
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {PrismaClient}=require("@prisma/client");
const url=process.env.RETRO_TEST_DATABASE_URL;
if(!url) throw Error("Explicit RETRO_TEST_DATABASE_URL required");
const parsed=new URL(url);
if(!["localhost","127.0.0.1","[::1]"].includes(parsed.hostname)
   || parsed.pathname!=="/retro_maintenance_test" || parsed.search || parsed.hash
   || process.env.RETRO_DISPOSABLE_DB!=="yes") throw Error("Disposable local test database required");
process.env.DATABASE_URL=url;
const {admission}=require("../dist/maintenance/gate");
const {prisma}=require("../dist/config/prisma");
const {reconcileSize}=require("../dist/maintenance/metadata");
const fs=require("node:fs");
const path=require("node:path");

test("real PostgreSQL admission, drain, restart persistence and metadata rollback",async()=>{
  const db=new PrismaClient({datasourceUrl:url});
  const second=new PrismaClient({datasourceUrl:url});
  try {
    const check=await db.$queryRaw`SELECT current_database() AS name`;
    assert.equal(check[0].name,"retro_maintenance_test");
    // Refuse nonempty schemas instead of dropping any prior data.
    const tables=await db.$queryRaw`SELECT table_schema,table_name FROM information_schema.tables WHERE table_schema IN ('public','retro_maintenance')`;
    assert.equal(tables.length,0,"Use a newly created empty disposable database");
    const bootstrap=fs.readFileSync(path.join(__dirname,"../docs/retro-maintenance/bootstrap.sql"),"utf8").replace(/^--.*$/gm,"");
    for(const sql of bootstrap.split(";").map(s=>s.trim()).filter(s=>s && !["BEGIN","COMMIT"].includes(s))) await db.$executeRawUnsafe(sql);
    await db.$executeRaw`CREATE TABLE "Document" (id text PRIMARY KEY,"storedFilename" text NOT NULL,"fileSize" integer NOT NULL,"mimeType" text NOT NULL)`;
    await db.$executeRaw`CREATE TABLE "UpdateDocument" (id text PRIMARY KEY,"storedFilename" text NOT NULL,"fileSize" integer NOT NULL,"mimeType" text NOT NULL)`;
    await db.$executeRaw`CREATE TABLE "Employee" (id text PRIMARY KEY,"selfieFilename" text,"selfieSize" integer,"selfieMimeType" text)`;
    assert.equal(await admission.acquire(),null);
    await db.$executeRaw`UPDATE retro_maintenance.gate SET phase='open' WHERE id=1`;
    const ids=await Promise.all(Array.from({length:8},()=>admission.acquire()));
    assert.ok(ids.every(Boolean));
    assert.equal(new Set(ids).size,8);
    await second.$executeRaw`UPDATE retro_maintenance.gate SET phase='draining' WHERE id=1`;
    assert.equal(await admission.acquire(),null);
    const lock=()=>second.$executeRaw`UPDATE retro_maintenance.gate SET phase='locked' WHERE id=1 AND phase='draining' AND NOT EXISTS (SELECT 1 FROM retro_maintenance.active)`;
    assert.equal(await lock(),0);
    // Disconnect and reconnect the app client: durable admissions survive.
    await prisma.$disconnect();
    assert.equal(await lock(),0);
    assert.equal(await admission.acquire(),null);
    for(const id of ids) await admission.release(id);
    assert.equal(await lock(),1);
    const p="employees/synthetic/documents/sample.pdf";
    await db.$executeRaw`INSERT INTO "Document" VALUES ('d',${p},100,'application/pdf')`;
    await db.$executeRaw`INSERT INTO "UpdateDocument" VALUES ('u',${p},100,'application/pdf')`;
    const plan={path:p,mime:"application/pdf",originalBytes:100,candidateBytes:80,references:[{kind:"document",id:"d"},{kind:"update_document",id:"u"}]};
    await assert.rejects(()=>reconcileSize(db,{...plan,references:[plan.references[0]]}),/conflict/);
    assert.deepEqual(await reconcileSize(db,plan),{updatedReferences:2,sizeBytes:80});
    await assert.rejects(()=>reconcileSize(db,plan),/conflict/);
    assert.deepEqual(await reconcileSize(db,plan,true),{updatedReferences:2,sizeBytes:100});
    await db.$executeRaw`UPDATE retro_maintenance.gate SET phase='open' WHERE id=1`;
    await assert.rejects(()=>reconcileSize(db,plan),/not locked/);
  } finally {await Promise.all([db.$disconnect(),second.$disconnect(),prisma.$disconnect()]);}
});
