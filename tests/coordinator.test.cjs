const {test}=require("node:test");
const assert=require("node:assert/strict");
const {mkdtemp,rm,writeFile}=require("node:fs/promises");
const {tmpdir}=require("node:os");
const {join}=require("node:path");
const {createHash}=require("node:crypto");
const {prepareSynthetic,executeSynthetic,inspectSynthetic}=require("../dist/maintenance/coordinator");
const original=Buffer.from("%PDF-original synthetic bytes");
const candidate=Buffer.from("%PDF-small");
const hash=b=>createHash("sha256").update(b).digest("hex");
const plan={path:"employees/synthetic/documents/sample.pdf",mime:"application/pdf",originalBytes:original.length,candidateBytes:candidate.length,originalHash:hash(original),candidateHash:hash(candidate),references:[{kind:"document",id:"synthetic"}]};
async function fixture(t){
 const parent=await mkdtemp(join(tmpdir(),"retro-coordinator-"));
 t.after(()=>rm(parent,{recursive:true,force:true}));
 const root=join(parent,"workspace");
 await prepareSynthetic(root,plan,original,candidate);
 const p={bytes:original,metadata:"original",writes:0,dbWrites:0,exclusive:true,
 async assertExclusive(){if(!this.exclusive)throw Error("not exclusive")},
 async readStorage(){return this.bytes},async writeStorage(b){this.writes++;this.bytes=b},
 async readMetadata(){return this.metadata},async writeMetadata(s){this.dbWrites++;this.metadata=s}};
 return {root,p,run:(target="candidate",recover=false)=>executeSynthetic(root,p,plan.candidateHash,target,recover)};
}
test("verified apply and rollback",async t=>{const f=await fixture(t);assert.deepEqual(await f.run(),{storage:"candidate",metadata:"candidate"});assert.deepEqual(await f.run("original"),{storage:"original",metadata:"original"});assert.deepEqual(f.p.bytes,original)});
test("storage committed then connection failed",async t=>{const f=await fixture(t);f.p.writeStorage=async b=>{f.p.bytes=b;throw Error("network")};await assert.rejects(f.run);assert.equal((await inspectSynthetic(f.root,f.p)).journal.stage,"storage_pending");await assert.rejects(f.run,/recovery/);assert.deepEqual(await f.run("candidate",true),{storage:"candidate",metadata:"candidate"})});
test("metadata fails before commit; explicit rollback",async t=>{const f=await fixture(t);f.p.writeMetadata=async()=>{throw Error("DB")};await assert.rejects(f.run);assert.equal((await inspectSynthetic(f.root,f.p)).journal.stage,"metadata_pending");assert.deepEqual(await f.run("original",true),{storage:"original",metadata:"original"})});
test("metadata committed but response lost",async t=>{const f=await fixture(t);f.p.writeMetadata=async s=>{f.p.metadata=s;throw Error("lost")};await assert.rejects(f.run);assert.deepEqual(await f.run("candidate",true),{storage:"candidate",metadata:"candidate"});assert.equal(f.p.writes,1)});
test("unknown bytes refuse writes",async t=>{const f=await fixture(t);f.p.bytes=Buffer.from("unrecognized");await assert.rejects(f.run,/Unknown/);assert.equal(f.p.writes,0)});
test("lost exclusivity blocks execution",async t=>{const f=await fixture(t);f.p.exclusive=false;await assert.rejects(f.run,/exclusive/);assert.equal(f.p.writes,0)});
test("corrupt backup refuses execution",async t=>{const f=await fixture(t);await writeFile(join(f.root,"original.pdf"),"corrupt");await assert.rejects(f.run,/integrity/);assert.equal(f.p.writes,0)});
test("stale operator lock blocks execution",async t=>{const f=await fixture(t);await writeFile(join(f.root,"operator.lock"),"");await assert.rejects(f.run,{code:"EEXIST"});assert.equal(f.p.writes,0)});
test("metadata conflict before any write",async t=>{const f=await fixture(t);f.p.metadata="candidate";await assert.rejects(f.run,/Source conflict/);assert.equal(f.p.writes,0)});
