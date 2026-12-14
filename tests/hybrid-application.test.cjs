const {test}=require("node:test");
const assert=require("node:assert/strict");
const {PDFDocument}=require("pdf-lib");
const sharp=require("sharp");
Object.assign(process.env,{SUPABASE_URL:"https://synthetic.invalid",SUPABASE_SERVICE_KEY:"synthetic-only",SUPABASE_BUCKET:"synthetic",EMP_AWS_BUCKET:"synthetic-aws",EMP_AWS_REGION:"ap-south-1",EMP_AWS_ACCESS_KEY_ID:"fake-key",EMP_AWS_SECRET_ACCESS_KEY:"fake-secret"});
const {prisma}=require("../dist/config/prisma");
const {supabase}=require("../dist/config/supabase");
const {StorageService}=require("../dist/services/storage/storage.service");
const ledger=require("../dist/services/storage/overflow-ledger");
const aws=require("../dist/services/storage/s3-permanent");
const {UploadService}=require("../dist/services/employee/upload.service");
const {DocumentProcessorService}=require("../dist/services/processing/document-processor.service");
const {mergeEmployeeDocumentsHelper,downloadDocument,downloadSelfie}=require("../dist/controllers/download.controller");
const axios=require("axios").default;
const old="employees/synthetic/old.pdf", fresh="s3:employees/synthetic/new.pdf";
function mock(t,obj,key,value){const previous=obj[key];obj[key]=value;t.after(()=>{obj[key]=previous;});}
function flag(t,value){const old=process.env.EMP_STORAGE_OVERFLOW;process.env.EMP_STORAGE_OVERFLOW=value;t.after(()=>{if(old===undefined)delete process.env.EMP_STORAGE_OVERFLOW;else process.env.EMP_STORAGE_OVERFLOW=old;});}
function store(t){
 const calls=[], objects=new Map();
 mock(t,supabase.storage,"from",bucket=>{
   assert.equal(bucket,"synthetic");
   return {upload:async(k,b,o)=>{calls.push(["supabase-put",k,o.upsert]);objects.set(k,b);return {error:null};},
     remove:async keys=>{for(const k of keys){calls.push(["supabase-delete",k]);objects.delete(k);}return {error:null};},
     createSignedUrl:async(k)=>{calls.push(["supabase-sign",k]);return {data:{signedUrl:"https://supabase.invalid/"+k},error:null};}};
 });
 mock(t,aws,"putPermanent",async(k,b)=>{calls.push(["s3-put",k]);objects.set("s3:"+k,b);});
 mock(t,aws,"deletePermanent",async k=>{calls.push(["s3-delete",k]);objects.delete("s3:"+k);});
 mock(t,aws,"signPermanent",async k=>{calls.push(["s3-sign",k]);return "https://aws.invalid/"+k;});
 return {calls,objects};
}
test("legacy flag off uses original Supabase behavior without reserving",async t=>{
 flag(t,"false");const {calls}=store(t);
 mock(t,ledger,"reserve",async()=>{throw Error("must not reserve");});
 assert.equal(await StorageService.upload(Buffer.from("x"),old,"application/pdf"),old);
 assert.deepEqual(calls,[["supabase-put",old,true]]);
 assert.equal(await StorageService.getSignedUrl(fresh),"https://aws.invalid/employees/synthetic/new.pdf");
 await StorageService.delete(fresh);
 assert.deepEqual(calls.slice(1),[["s3-sign","employees/synthetic/new.pdf"],["s3-delete","employees/synthetic/new.pdf"]]);
});
test("overflow routes processed bytes, signs and deletes both providers",async t=>{
 flag(t,"true");const {calls}=store(t);let next="supabase";
 mock(t,ledger,"reserve",async(n,b)=>{assert.equal(n,3);assert.equal(b,"synthetic-aws");return next;});
 assert.equal(await StorageService.upload(Buffer.from("abc"),old,"application/pdf"),old);
 next="s3";assert.equal(await StorageService.upload(Buffer.from("abc"),fresh.slice(3),"application/pdf"),fresh);
 assert.match(await StorageService.getSignedUrl(old),/^https:\/\/supabase.invalid/);
 assert.match(await StorageService.getSignedUrl(fresh),/^https:\/\/aws.invalid/);
 await StorageService.delete(old);await StorageService.delete(fresh);
 assert.deepEqual(calls.map(x=>x[0]),["supabase-put","s3-put","supabase-sign","s3-sign","supabase-delete","s3-delete"]);
 assert.equal(calls[0][2],false);
});
test("provider errors never cause a second provider write",async t=>{
 flag(t,"true");const {calls}=store(t);
 mock(t,ledger,"reserve",async()=>"s3");
 mock(t,aws,"putPermanent",async()=>{throw Error("private failure");});
 await assert.rejects(StorageService.upload(Buffer.from("x"),old,"application/pdf"),{statusCode:503});
 assert.deepEqual(calls,[]);
});
test("document and explicit update upload persist returned provider reference",async t=>{
 const employee={id:"synthetic",firstName:"Test",surname:"Employee"};
 mock(t,prisma.employee,"findUnique",async()=>employee);
 mock(t,prisma.updateRequest,"findUnique",async()=>({employeeId:"synthetic"}));
 mock(t,prisma.updateRequest,"findFirst",async()=>null);
 mock(t,DocumentProcessorService,"generateStandardizedPdf",async()=>({buffer:Buffer.from("pdf"),size:3,mimeType:"application/pdf",extension:"pdf"}));
 mock(t,StorageService,"upload",async(_b,k)=>"s3:"+k);
 mock(t,prisma.document,"create",async({data})=>data);
 mock(t,prisma.updateDocument,"create",async({data})=>data);
 const file={buffer:Buffer.from("x"),mimetype:"image/jpeg"};
 const doc=await UploadService.saveDocument("synthetic","PAN",file);
 assert.match(doc.storedFilename,/^s3:employees\/synthetic\/documents\/.*\.pdf$/);
 const update=await UploadService.saveDocument("synthetic","PAN",file,"slot","request");
 assert.equal(update.updateRequestId,"request");assert.match(update.storedFilename,/^s3:employees\//);
 mock(t,prisma.updateRequest,"findFirst",async()=>({id:"pending"}));
 const pending=await UploadService.saveDocument("synthetic","PAN",file);
 assert.equal(pending.updateRequestId,"pending");assert.match(pending.storedFilename,/^s3:employees\//);
});
test("selfie replacement stores S3 reference and deletes old Supabase reference",async t=>{
 mock(t,prisma.employee,"findUnique",async()=>({id:"synthetic",selfieFilename:"employees/synthetic/old.jpg"}));
 mock(t,prisma.employee,"update",async({data})=>data);
 mock(t,DocumentProcessorService,"processSelfie",async()=>({buffer:Buffer.from("jpg"),size:3,mimeType:"image/jpeg"}));
 mock(t,StorageService,"upload",async(_b,k)=>"s3:"+k);
 const deleted=[];mock(t,StorageService,"delete",async k=>deleted.push(k));
 const result=await UploadService.saveSelfie("synthetic",{buffer:Buffer.from("x"),mimetype:"image/jpeg"});
 assert.match(result.selfieFilename,/^s3:employees\/synthetic\/selfie_.*\.jpg$/);
 assert.deepEqual(deleted,["employees/synthetic/old.jpg"]);
});
test("mixed-provider PDF and JPEG merge preserves pages",async t=>{
 const pdf=await PDFDocument.create();pdf.addPage([100,200]);const bytes=Buffer.from(await pdf.save());
 const jpeg=await sharp({create:{width:32,height:32,channels:3,background:"white"}}).jpeg().toBuffer();
 const {calls}=store(t);
 mock(t,axios,"get",async url=>({data:url.endsWith(".jpg")?jpeg:bytes}));
 const merged=await mergeEmployeeDocumentsHelper([{id:"a",storedFilename:old,mimeType:"application/pdf"},{id:"b",storedFilename:fresh,mimeType:"application/pdf"},{id:"c",storedFilename:"s3:employees/synthetic/photo.jpg",mimeType:"image/jpeg"}]);
 const out=await PDFDocument.load(merged);assert.equal(out.getPageCount(),3);
 assert.deepEqual(out.getPage(0).getSize(),{width:100,height:200});
 assert.deepEqual(calls.map(c=>c[0]),["supabase-sign","s3-sign","s3-sign"]);
});
test("individual document and selfie redirects route by saved reference",async t=>{
 store(t);mock(t,prisma.document,"findUnique",async()=>({storedFilename:old}));
 mock(t,prisma.employee,"findUnique",async()=>({selfieFilename:"s3:employees/synthetic/photo.jpg"}));
 const urls=[];const res={redirect:url=>urls.push(url),status(){throw Error("unexpected error");}};
 await downloadDocument({params:{id:"a"}},res);await downloadSelfie({params:{id:"a"}},res);
 assert.deepEqual(urls,["https://supabase.invalid/"+old,"https://aws.invalid/employees/synthetic/photo.jpg"]);
});
