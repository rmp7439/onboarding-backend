// Opt-in live synthetic integration only. No service role, no production DB.
const {PrismaClient}=require("@prisma/client");
const {S3Client,GetObjectCommand,HeadObjectCommand,PutObjectCommand}=require("@aws-sdk/client-s3");
const {readFile}=require("node:fs/promises");
const {join,resolve}=require("node:path");
const {createHash}=require("node:crypto");
const {prepareSynthetic,executeSynthetic,inspectSynthetic}=require("../dist/maintenance/coordinator");
const {reconcileSize}=require("../dist/maintenance/metadata");
const assert=require("node:assert/strict");
const REF="sefiqazidtyupcybgzne", BUCKET="docfix-retro-test", KEY="sample_1.pdf";
const UID="eff1a1ef-fe18-42ba-b166-e17a87cd59c2";
const ORIGINAL="65c299534b2a5ac75f1f87da5734a049d821042ab08177c3a2581192a854105f";
const CANDIDATE="03d0ebd26a24657d3d7a366c1e41491f646018bd5ed1a56ce74788caf425f5d5";
const PATH="employees/synthetic/documents/sample.pdf";
const hash=b=>createHash("sha256").update(b).digest("hex");
const plan={path:PATH,mime:"application/pdf",originalBytes:786870,candidateBytes:629408,originalHash:ORIGINAL,candidateHash:CANDIDATE,references:[{kind:"document",id:"d"},{kind:"update_document",id:"u"}]};
function claims(t){return JSON.parse(Buffer.from(t.split(".")[1],"base64url").toString("utf8"))}
let stage="startup";
async function main(){
 const [action,workspace,fixture]=process.argv.slice(2);
 const {inject,points}=require("./retro-inject.cjs");
 const injection=action.startsWith("inject-")?action.slice(7):null;
 assert.ok(["preflight","prepare","verify","apply","rollback","recover-original","recover-candidate",...points.map(p=>"inject-"+p)].includes(action)&&workspace);
 assert.equal(process.env.RETRO_DISPOSABLE_DB,"yes");
 assert.equal(process.env.RETRO_EXCLUSIVE_SYNTHETIC,"yes");
 const url=process.env.RETRO_TEST_DATABASE_URL;
 const u=new URL(url);
 assert.ok(["localhost","127.0.0.1","[::1]"].includes(u.hostname)&&u.pathname==="/retro_maintenance_test"&&!u.search&&!u.hash);
 // Credentials passed over stdin by the operator wrapper, never via argv.
 stage="credential_input";
 const chunks=[];let n=0;
 for await(const chunk of process.stdin){const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk,"utf8");n+=bytes.length;if(n>32768)throw Error("credential input too large");chunks.push(bytes)}
 stage="credential_validation";
 const {anon,password}=require("./retro-credentials.cjs").parseCredentials(Buffer.concat(chunks),REF);
 stage="authentication";
 const login=await fetch("https://"+REF+".supabase.co/auth/v1/token?grant_type=password",{method:"POST",redirect:"error",signal:AbortSignal.timeout(20000),headers:{apikey:anon,"Content-Type":"application/json"},body:JSON.stringify({email:"docfix-retro@example.com",password})});
 if(!login.ok){const e=Error("test authentication failed");e.code="AUTH_HTTP_"+login.status;throw e;}
 const session=await login.json();
 const tc=claims(session.access_token);assert.ok(session.user.id===UID&&tc.sub===UID&&tc.role==="authenticated");
 stage="client_setup";
 const s3=new S3Client({region:"ap-south-1",endpoint:"https://"+REF+".storage.supabase.co/storage/v1/s3",forcePathStyle:true,maxAttempts:1,requestChecksumCalculation:"WHEN_REQUIRED",responseChecksumValidation:"WHEN_REQUIRED",credentials:{accessKeyId:REF,secretAccessKey:anon,sessionToken:session.access_token}});
 const db=new PrismaClient({datasourceUrl:url});
 const root=resolve(workspace);
 const target={Bucket:BUCKET,Key:KEY};
 let baseline;
 const request=cmd=>s3.send(cmd,{abortSignal:AbortSignal.timeout(90000)});
 function metadata(h){
   return JSON.stringify({ContentType:h.ContentType,CacheControl:h.CacheControl??null,ContentDisposition:h.ContentDisposition??null,ContentEncoding:h.ContentEncoding??null,ContentLanguage:h.ContentLanguage??null,Metadata:Object.fromEntries(Object.entries(h.Metadata||{}).sort()),Expires:h.Expires??null});
 }
 async function readStorage(){
   const h=await request(new HeadObjectCommand(target));
   assert.ok(h.ETag&&h.ContentType==="application/pdf"&&h.ContentLength>0&&h.ContentLength<=786870&&!h.Expires);
   const r=await request(new GetObjectCommand({...target,IfMatch:h.ETag}));
   const pieces=[];let total=0;
   for await(const part of r.Body){total+=part.length;if(total>786870){r.Body.destroy();throw Error("oversized body")}pieces.push(Buffer.from(part))}
   assert.ok(r.ETag===h.ETag&&total===h.ContentLength&&metadata(h)===metadata(r));
   if(baseline!==undefined)assert.equal(metadata(h),baseline);
   return Buffer.concat(pieces);
 }
 async function assertExclusive(){
   const rows=await db.$queryRaw`SELECT current_database() AS name, phase,(SELECT count(*) FROM retro_maintenance.active) AS active FROM retro_maintenance.gate WHERE id=1`;
   assert.ok(rows.length===1&&rows[0].name==="retro_maintenance_test"&&rows[0].phase==="locked"&&rows[0].active===0n,"local gate not locked");
 }
 async function readMetadata(){
   const rows=await db.$queryRaw`SELECT 'document' AS kind,id,"fileSize" AS bytes,"mimeType" AS mime FROM "Document" WHERE "storedFilename"=${PATH} UNION ALL SELECT 'update_document',id,"fileSize","mimeType" FROM "UpdateDocument" WHERE "storedFilename"=${PATH} UNION ALL SELECT 'employee_selfie',id,"selfieSize","selfieMimeType" FROM "Employee" WHERE "selfieFilename"=${PATH}`;
   if(rows.length!==2||!rows.some(r=>r.kind==="document"&&r.id==="d")||!rows.some(r=>r.kind==="update_document"&&r.id==="u")||rows.some(r=>r.mime!==plan.mime))return "unknown";
   return rows.every(r=>r.bytes===plan.originalBytes)?"original":rows.every(r=>r.bytes===plan.candidateBytes)?"candidate":"unknown";
 }
 const ports={assertExclusive,readStorage,readMetadata,
 async writeStorage(bytes){
   assert.ok([ORIGINAL,CANDIDATE].includes(hash(bytes)));
   const h=await request(new HeadObjectCommand(target));assert.equal(metadata(h),baseline);
   await request(new PutObjectCommand({...target,Body:bytes,ContentLength:bytes.length,ContentType:h.ContentType,CacheControl:h.CacheControl,ContentDisposition:h.ContentDisposition,ContentEncoding:h.ContentEncoding,ContentLanguage:h.ContentLanguage,Metadata:h.Metadata}));
 },
 async writeMetadata(state){await reconcileSize(db,plan,state==="original")}
 };
 try{
   if(action==="prepare"||action==="preflight"){
     stage="fixture_validation";
     assert.ok(fixture);
     const original=await readFile(join(resolve(fixture),"original.pdf")),candidate=await readFile(join(resolve(fixture),"candidate.pdf"));
     assert.ok(hash(original)===ORIGINAL&&hash(candidate)===CANDIDATE);
     stage="cloud_fixture_read";
     const h=await request(new HeadObjectCommand(target));baseline=metadata(h);
     assert.equal(hash(await readStorage()),ORIGINAL);
     if(action==="preflight"){
       stage="local_database_read";
       const rows=await db.$queryRaw`SELECT current_database() AS name,phase,(SELECT count(*) FROM retro_maintenance.active) AS active FROM retro_maintenance.gate WHERE id=1`;
       assert.ok(rows.length===1&&rows[0].name==="retro_maintenance_test"&&rows[0].phase==="open"&&rows[0].active===0n);
       console.log(JSON.stringify({preflight:"ok",storage:"original",localGate:"open"}));return;
     }
     // Reuse only the exact synthetic rows left by the prior integration test.
     stage="local_database_prepare";
     await db.$transaction(async tx=>{
       const gate=await tx.$queryRaw`SELECT phase FROM retro_maintenance.gate WHERE id=1 FOR UPDATE`;
       assert.ok(gate.length===1&&gate[0].phase==="open");
       const counts=await tx.$queryRaw`SELECT (SELECT count(*) FROM "Document") AS d,(SELECT count(*) FROM "UpdateDocument") AS u,(SELECT count(*) FROM "Employee") AS e,(SELECT count(*) FROM retro_maintenance.active) AS a`;
       assert.ok(counts[0].d===1n&&counts[0].u===1n&&counts[0].e===0n&&counts[0].a===0n);
       const d=await tx.$queryRaw`SELECT id,"fileSize","mimeType","storedFilename" FROM "Document"`;
       const v=await tx.$queryRaw`SELECT id,"fileSize","mimeType","storedFilename" FROM "UpdateDocument"`;
       assert.ok(d[0].id==="d"&&v[0].id==="u"&&[d[0],v[0]].every(r=>r.fileSize===100&&r.mimeType==="application/pdf"&&r.storedFilename===PATH));
       await tx.$executeRaw`UPDATE "Document" SET "fileSize"=${plan.originalBytes} WHERE id='d'`;
       await tx.$executeRaw`UPDATE "UpdateDocument" SET "fileSize"=${plan.originalBytes} WHERE id='u'`;
       await tx.$executeRaw`UPDATE retro_maintenance.gate SET phase='locked' WHERE id=1`;
     });
     stage="workspace_creation";
     await prepareSynthetic(root,plan,original,candidate);
     const {open}=require("node:fs/promises");const f=await open(join(root,"cloud-metadata.json"),"wx",0o600);try{await f.writeFile(baseline);await f.sync()}finally{await f.close()}
   }else { stage="workspace_read"; baseline=await readFile(join(root,"cloud-metadata.json"),"utf8"); }
   if(injection||["apply","rollback","recover-original","recover-candidate"].includes(action)){
     assert.equal(process.env.RETRO_APPROVED_HASH,CANDIDATE);
     stage="execution";
     if(injection){
       assert.equal(process.env.RETRO_ALLOW_INJECTION,"yes");
       const before=await inspectSynthetic(root,ports);
       assert.ok(before.storage==="original"&&before.metadata==="original"&&before.journal.stage==="verified"&&before.journal.target==="original");
       try{await executeSynthetic(root,inject(ports,injection),CANDIDATE,"candidate");throw Error("Injection did not interrupt")}
       catch(e){if(e.code!=="INJECTED_"+injection.toUpperCase().replaceAll("-","_"))throw e;}
       const check=await inspectSynthetic(root,ports);
       assert.equal(check.storage,"candidate");
       assert.equal(check.metadata,injection==="after-metadata"?"candidate":"original");
       assert.equal(check.journal.stage,injection==="after-storage"?"storage_pending":"metadata_pending");
       console.log(JSON.stringify({intentionalInterruption:injection,...check},null,2));return;
     }
     await executeSynthetic(root,ports,CANDIDATE,action==="apply"||action==="recover-candidate"?"candidate":"original",action.startsWith("recover-"));
   }
   stage="final_verification";
   console.log(JSON.stringify(await inspectSynthetic(root,ports),null,2));
 }finally{s3.destroy();await db.$disconnect()}
}
main().catch(err=>{const safe=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,64}$/.test(v)?v:undefined;console.log(JSON.stringify({stage,error_type:safe(err?.name),code:safe(err?.code),http_status:Number.isInteger(err?.$metadata?.httpStatusCode)?err.$metadata.httpStatusCode:undefined}));console.log("Synthetic integration stopped. Inspect journal and remote state before any retry. No secrets printed.");process.exitCode=1});
