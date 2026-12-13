const {test}=require("node:test"),assert=require("node:assert/strict");
const {mkdtemp,rm,readFile,writeFile}=require("node:fs/promises");
const {tmpdir}=require("node:os"),{join,resolve}=require("node:path"),{spawnSync}=require("node:child_process"),{createHash}=require("node:crypto");
const {prepareSynthetic,executeSynthetic,inspectSynthetic}=require("../dist/maintenance/coordinator");
const original=Buffer.from("%PDF-original synthetic bytes"),candidate=Buffer.from("%PDF-small");
const hash=b=>createHash("sha256").update(b).digest("hex");
test("abrupt child exit after persisted storage write leaves pending journal and stale lock",async t=>{
 const parent=await mkdtemp(join(tmpdir(),"retro-crash-"));t.after(()=>rm(parent,{recursive:true,force:true}));
 const root=join(parent,"work"),remote=join(parent,"remote"),meta=join(parent,"meta");
 const plan={path:"employees/synthetic/documents/sample.pdf",mime:"application/pdf",originalBytes:original.length,candidateBytes:candidate.length,originalHash:hash(original),candidateHash:hash(candidate),references:[{kind:"document",id:"synthetic"}]};
 await prepareSynthetic(root,plan,original,candidate);await writeFile(remote,original);await writeFile(meta,"original");
 const modulePath=resolve(__dirname,"../dist/maintenance/coordinator");
 const child=spawnSync(process.execPath,["-e",`const fs=require("node:fs");const {executeSynthetic}=require(${JSON.stringify(modulePath)});const [root,remote,meta,hash]=process.argv.slice(1);executeSynthetic(root,{async assertExclusive(){},async readStorage(){return fs.readFileSync(remote)},async readMetadata(){return fs.readFileSync(meta,"utf8")},async writeStorage(b){const fd=fs.openSync(remote,"w");fs.writeFileSync(fd,b);fs.fsyncSync(fd);fs.closeSync(fd);process.exit(73)},async writeMetadata(){throw Error("unexpected")}},hash,"candidate").catch(()=>process.exit(74))`,root,remote,meta,plan.candidateHash],{timeout:10000});
 assert.equal(child.status,73);
 const ports={async assertExclusive(){},async readStorage(){return readFile(remote)},async readMetadata(){return readFile(meta,"utf8")},async writeStorage(b){await writeFile(remote,b)},async writeMetadata(s){await writeFile(meta,s)}};
 assert.deepEqual(await inspectSynthetic(root,ports),{storage:"candidate",metadata:"original",journal:{stage:"storage_pending",target:"candidate"}});
 await assert.rejects(executeSynthetic(root,ports,plan.candidateHash,"candidate",true),{code:"EEXIST"});
 // Only this test owns the child and knows it has exited. No production stale lock remover.
 await rm(join(root,"operator.lock"));
 assert.deepEqual(await executeSynthetic(root,ports,plan.candidateHash,"candidate",true),{storage:"candidate",metadata:"candidate"});
 assert.deepEqual(await executeSynthetic(root,ports,plan.candidateHash,"original"),{storage:"original",metadata:"original"});
});
