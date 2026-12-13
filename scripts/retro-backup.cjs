// Development-only encrypted backup of the fixed synthetic rehearsal fixture.
const {randomBytes,createCipheriv,createDecipheriv,createHash}=require("node:crypto");
const {open,readFile,lstat,mkdir}=require("node:fs/promises");
const {join}=require("node:path");
const MAGIC=Buffer.from("RETRO-SYNTHETIC-BACKUP-1\0");
const MAX=4*1024*1024;
const names=["plan.json","original.pdf","candidate.pdf","cloud-metadata.json","journal.jsonl"];
const hash=b=>createHash("sha256").update(b).digest("hex");
function keyCheck(key){if(!Buffer.isBuffer(key)||key.length!==32)throw Error("Expected 32-byte random backup key")}
function seal(data,key){
 keyCheck(key);if(!Buffer.isBuffer(data)||data.length>MAX)throw Error("Backup size limit");
 const nonce=randomBytes(12),c=createCipheriv("aes-256-gcm",key,nonce);c.setAAD(MAGIC);
 const encrypted=Buffer.concat([c.update(data),c.final()]);
 return Buffer.concat([MAGIC,nonce,c.getAuthTag(),encrypted]);
}
function unseal(blob,key){
 keyCheck(key);if(blob.length>MAX+MAGIC.length+28||blob.length<MAGIC.length+28||!blob.subarray(0,MAGIC.length).equals(MAGIC))throw Error("Invalid backup envelope");
 const i=MAGIC.length,d=createDecipheriv("aes-256-gcm",key,blob.subarray(i,i+12));d.setAAD(MAGIC);d.setAuthTag(blob.subarray(i+12,i+28));
 return Buffer.concat([d.update(blob.subarray(i+28)),d.final()]);
}
async function readBounded(path,limit=MAX){const s=await lstat(path);if(!s.isFile()||s.size>limit)throw Error("Invalid backup input");const b=await readFile(path);if(b.length>limit)throw Error("Invalid backup input");return b}
async function readWorkspace(root){
 const st=await lstat(root);if(!st.isDirectory()||st.isSymbolicLink())throw Error("Invalid workspace");
 const files={};for(const n of names)files[n]=await readBounded(join(root,n));return files;
}
async function writeNew(path,bytes){const fd=await open(path,"wx",0o600);try{await fd.writeFile(bytes);await fd.sync()}finally{await fd.close()}}

function validate(files){
 if(Object.keys(files).length!==names.length||names.some(n=>!Buffer.isBuffer(files[n])))throw Error("Missing fixture files");
 const p=JSON.parse(files["plan.json"]);
 if(p.path!=="employees/synthetic/documents/sample.pdf"||p.mime!=="application/pdf"||p.originalHash!=="65c299534b2a5ac75f1f87da5734a049d821042ab08177c3a2581192a854105f"||p.candidateHash!=="03d0ebd26a24657d3d7a366c1e41491f646018bd5ed1a56ce74788caf425f5d5"||p.originalBytes!==786870||p.candidateBytes!==629408)throw Error("Not approved synthetic fixture");
 for(const [name,size,digest] of [["original.pdf",p.originalBytes,p.originalHash],["candidate.pdf",p.candidateBytes,p.candidateHash]])if(files[name].length!==size||hash(files[name])!==digest)throw Error("Fixture integrity mismatch");
 const j=files["journal.jsonl"].toString("utf8");if(!j.endsWith("\n"))throw Error("Incomplete journal");
 const last=JSON.parse(j.trimEnd().split("\n").at(-1));if(last.stage!=="verified"||last.target!=="original")throw Error("Backup requires verified original journal");
 JSON.parse(files["cloud-metadata.json"]);
}
async function createBackup(root,dest,key){
 const files=await readWorkspace(root);
 validate(files);
 const payload=Buffer.from(JSON.stringify(Object.fromEntries(names.map(n=>[n,files[n].toString("base64")]))));
 const blob=seal(payload,key);
 await writeNew(dest,blob);
 return verifyBackup(dest,key);
}
async function decodeBackup(dest,key){
 const decoded=JSON.parse(unseal(await readBounded(dest,MAX+MAGIC.length+28),key));
 if(!decoded||Object.keys(decoded).length!==names.length||names.some(n=>typeof decoded[n]!=="string"))throw Error("Invalid backup contents");
 const files=Object.fromEntries(names.map(n=>[n,Buffer.from(decoded[n],"base64")]));
 validate(files);return files;
}
function report(files){return {verified:true,originalBytes:files["original.pdf"].length,candidateBytes:files["candidate.pdf"].length,originalHash:hash(files["original.pdf"])}}
async function verifyBackup(dest,key){return report(await decodeBackup(dest,key))}
async function restoreBackup(dest,root,key){
 const files=await decodeBackup(dest,key); // authenticate and validate before creating anything
 await mkdir(root,{mode:0o700}); // exclusive, no overwrite
 // This directory is an offline drill only. The coordinator requires a live
 // baseline and operator approval; deliberately omit its executable filenames.
 for(const n of names)await writeNew(join(root,n+".restored"),files[n]);
 for(const n of names){const b=await readBounded(join(root,n+".restored"));if(!b.equals(files[n]))throw Error("Restore readback mismatch")}
 await writeNew(join(root,"RESTORE-VERIFIED.json"),JSON.stringify({offlineOnly:true,...report(files)}));
 return {restored:true,offlineOnly:true,files:names.length,...report(files)};
}
module.exports={seal,unseal,createBackup,verifyBackup,restoreBackup};
