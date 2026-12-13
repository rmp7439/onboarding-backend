// Adapter-only offline development core. No network adapter or application imports.
const {createHash}=require("node:crypto");
const {open,readFile}=require("node:fs/promises");
const hash=b=>createHash("sha256").update(b).digest("hex");
function validate(items){
 if(!Array.isArray(items)||!items.length||items.length>1000)throw Error("Invalid batch");
 const seen=new Set();
 for(const p of items){
  if(!p||typeof p.id!=="string"||!/^[a-zA-Z0-9_-]{1,80}$/.test(p.id)||seen.has(p.id)||
   !/^[a-f0-9]{64}$/.test(p.originalHash)||!/^[a-f0-9]{64}$/.test(p.candidateHash)||p.originalHash===p.candidateHash||
   !Number.isSafeInteger(p.originalBytes)||!Number.isSafeInteger(p.candidateBytes)||p.originalBytes>5*1024*1024||
   p.candidateBytes<=0||p.candidateBytes>=p.originalBytes)throw Error("Invalid batch item");
  seen.add(p.id);
 }
}
function digest(items){validate(items);return hash(JSON.stringify(items.map(p=>[p.id,p.originalHash,p.candidateHash,p.originalBytes,p.candidateBytes])))}
async function append(path,event,create=false){const f=await open(path,create?"wx":"a",0o600);try{await f.writeFile(JSON.stringify(event)+"\n");await f.sync()}finally{await f.close()}}
async function prepare(path,items){await append(path,{type:"plan",digest:digest(items)},true)}
async function state(path,items){
 const raw=await readFile(path,"utf8");if(!raw.endsWith("\n")||raw.length>2_000_000)throw Error("Invalid journal");
 const events=raw.trimEnd().split("\n").map(JSON.parse);
 if(events[0]?.type!=="plan"||events[0].digest!==digest(items))throw Error("Plan mismatch");
 let index=0,pending=false;
 for(const e of events.slice(1)){
  if(!items[index]||e.id!==items[index].id)throw Error("Journal order conflict");
  if(e.type==="pending"&&!pending)pending=true;
  else if(e.type==="verified"&&pending){index++;pending=false}
  else throw Error("Invalid journal transition");
 }
 return {index,pending};
}
// Port contract: exclusive non-expiring owner, independently verified backup,
// exact original/candidate metadata and bytes, no unsettled prior remote writes.
// These properties MUST be established by qualified adapters, not booleans from UI.
async function run(path,items,ports,{approval,dryRun=true,recover=false}={}){
 const d=digest(items);
 if(dryRun)return {dryRun:true,objects:items.length,potentialSavedBytes:items.reduce((n,p)=>n+p.originalBytes-p.candidateBytes,0),planDigest:d};
 if(approval!==d)throw Error("Approval mismatch");
 // Acquire before reading journal. Adapter must serialize all runs across hosts.
 return ports.withExclusive(async owner=>{
  let {index,pending}=await state(path,items);
  if(pending!==recover)throw Error("Explicit pending recovery required");
  // Reverify completed items on resume, never silently skip drift.
  for(let i=0;i<index;i++){await ports.assertExclusive(owner);if(await ports.observe(items[i],owner)!=="candidate")throw Error("Completed object drift")}
  for(;index<items.length;index++){
   const p=items[index];await ports.assertExclusive(owner);
   const current=await ports.observe(p,owner);
   if(!pending&&current!=="original")throw Error("Source conflict");
   // mixed means exact known original/candidate states, never unknown.
   if(pending&&!["original","mixed","candidate"].includes(current))throw Error("Recovery conflict");
   await ports.verifyIndependentBackup(p,owner);
   if(!pending)await append(path,{type:"pending",id:p.id});
   await ports.assertExclusive(owner);
   // Adapter must reconcile exact known states, not blindly retry a write.
   if(current!=="candidate")await ports.reconcileCandidate(p,owner);
   await ports.assertExclusive(owner);
   if(await ports.observe(p,owner)!=="candidate")throw Error("Readback conflict");
   await append(path,{type:"verified",id:p.id});pending=false;
  }
  return {verified:index,planDigest:d};
 });
}
module.exports={digest,prepare,state,run};
