const {test}=require("node:test"),assert=require("node:assert/strict"),{randomBytes}=require("node:crypto");
const {mkdtemp,rm,writeFile,access}=require("node:fs/promises"),{tmpdir}=require("node:os"),{join}=require("node:path");
const {seal,restoreBackup,createBackup,verifyBackup}=require("../scripts/retro-backup.cjs");
async function fixture(t){const dir=await mkdtemp(join(tmpdir(),"retro-backup-drill-"));t.after(()=>rm(dir,{recursive:true,force:true}));return dir}
test("wrong key cannot create restore workspace",async t=>{const d=await fixture(t),b=join(d,"backup"),r=join(d,"restore");await writeFile(b,seal(Buffer.from("{}"),randomBytes(32)));await assert.rejects(restoreBackup(b,r,randomBytes(32)));await assert.rejects(access(r),{code:"ENOENT"})});
test("authenticated nonfixture cannot create restore workspace",async t=>{const d=await fixture(t),b=join(d,"backup"),r=join(d,"restore"),k=randomBytes(32);await writeFile(b,seal(Buffer.from(JSON.stringify({"../../outside":"YQ=="})),k));await assert.rejects(restoreBackup(b,r,k));await assert.rejects(access(r),{code:"ENOENT"})});
test("incomplete workspace cannot create backup",async t=>{const d=await fixture(t),b=join(d,"backup");await assert.rejects(createBackup(d,b,randomBytes(32)));await assert.rejects(access(b),{code:"ENOENT"})});
test("tampered envelope fails verification",async t=>{const d=await fixture(t),b=join(d,"backup"),k=randomBytes(32),blob=seal(Buffer.from("{}"),k);blob[blob.length-1]^=1;await writeFile(b,blob);await assert.rejects(verifyBackup(b,k))});
