const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
test("durable concurrent reservations, sticky switch, cap and identity",async()=>{
  assert.equal(process.env.EMP_DISPOSABLE_TEST,"yes");
  const url=new URL(process.env.DATABASE_URL);
  assert.ok(["localhost","127.0.0.1"].includes(url.hostname));
  assert.equal(url.pathname,"/hybrid_test");
  assert.equal(url.username,"hybrid_test");
  const {prisma}=require("../dist/config/prisma");
  const {reserve}=require("../dist/services/storage/overflow-ledger");
  Object.assign(process.env,{EMP_SUPABASE_LIMIT_BYTES:"980",EMP_AWS_LIMIT_BYTES:"1000",SUPABASE_URL:"https://synthetic.invalid",SUPABASE_BUCKET:"synthetic"});
  try{
    await prisma.$executeRawUnsafe(fs.readFileSync("prisma/migrations/20261214120000_emp_storage_capacity/migration.sql","utf8"));
    await assert.rejects(reserve(1,"synthetic-aws"));
    await prisma.$executeRaw`INSERT INTO "EmpStorageCapacity" ("id","supabaseBytes","awsBytes","bucket","projectUrl","supabaseBucket") VALUES (1,900,0,'synthetic-aws','https://synthetic.invalid','synthetic')`;
    const results=await Promise.all(Array.from({length:10},()=>reserve(20,"synthetic-aws")));
    assert.equal(results.filter(x=>x==="supabase").length,4);
    assert.equal(results.filter(x=>x==="s3").length,6);
    const row=await prisma.empStorageCapacity.findUniqueOrThrow({where:{id:1}});
    assert.equal(row.supabaseBytes,980n);assert.equal(row.awsBytes,120n);assert.equal(row.switched,true);
    await assert.rejects(reserve(1,"wrong-bucket"));
    await assert.rejects(reserve(881,"synthetic-aws"));
    assert.equal(await reserve(880,"synthetic-aws"),"s3");
    await assert.rejects(reserve(1,"synthetic-aws"));
  }finally{await prisma.$disconnect();}
});
