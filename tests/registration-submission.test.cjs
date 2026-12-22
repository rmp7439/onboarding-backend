const {test}=require("node:test");
const assert=require("node:assert/strict");
Object.assign(process.env,{SUPABASE_URL:"https://synthetic.invalid",SUPABASE_SERVICE_KEY:"synthetic-only",SUPABASE_BUCKET:"synthetic"});
const {prisma}=require("../dist/config/prisma");
const {RegistrationSubmissionService:service, validateSlots, validateForm}=require("../dist/services/employee/registration-submission.service");
const {StorageService}=require("../dist/services/storage/storage.service");
const {DocumentProcessorService}=require("../dist/services/processing/document-processor.service");
const {EmployeeService}=require("../dist/services/employee/employee.service");
const {EmailService}=require("../dist/services/email/email.service");
const id="d28a8dde-e3a8-4315-9a55-76ffc0010101", id2="d28a8dde-e3a8-4315-9a55-76ffc0010102";
const owner={id:"owner",role:"SUPERVISOR"}, other={id:"other",role:"SUPERVISOR"};
const slots=["selfie","aadhaar_front","aadhaar_back","pan_main"];
const form=Object.fromEntries(["unit","firstName","surname","fatherName","mobile","permanentAddress","currentAddress","city","state","pinCode","permanentPoliceStation","currentCity","currentState","currentPinCode","emergencyName","emergencyRelation","emergencyPhone"].map(k=>[k,"synthetic"]));
Object.assign(form,{gender:"MALE",bloodGroup:"UNAVAILABLE",dateOfBirth:"1990-01-01T00:00:00Z",joiningDate:"2026-12-22T00:00:00Z"});
const file={mimetype:"image/jpeg",buffer:Buffer.from("synthetic")};
function mock(t,obj,key,value){const prev=obj[key];obj[key]=value;t.after(()=>{obj[key]=prev;});}
function fixture(t){
  const rows=new Map(), employees=new Map(), objects=new Set(), emails=[];
  let pushes=0;
  const copy=row=>row?structuredClone(row):null;
  const submissions={
    findUnique:async({where})=>copy(rows.get(where.id)),
    findFirst:async({where})=>copy([...rows.values()].find(s=>s.ownerId===where.ownerId&&where.state.in.includes(s.state))),
    create:async({data})=>{
      if(rows.has(data.id)||((data.state??"ACTIVE")==="ACTIVE"&&[...rows.values()].some(s=>s.ownerId===data.ownerId&&["ACTIVE","DISCARDING"].includes(s.state)))) throw Object.assign(new Error("unique"),{code:"P2002"});
      const row={...data,state:data.state??"ACTIVE",files:[]};rows.set(data.id,row);return copy(row);
    },
    update:async({where,data})=>{Object.assign(rows.get(where.id),data);return copy(rows.get(where.id));}
  };
  const files={
    create:async({data})=>{rows.get(data.submissionId).files.push(data);return data;},
    deleteMany:async({where})=>{const r=rows.get(where.submissionId);r.files=r.files.filter(f=>where.slot&&f.slot!==where.slot);}
  };
  const employee={create:async({data})=>{assert.ok(!employees.has(data.id));employees.set(data.id,data);return data;}};
  for(const [k,v] of Object.entries(submissions))mock(t,prisma.registrationSubmission,k,v);
  mock(t,prisma,"$transaction",async fn=>fn({registrationSubmission:submissions,registrationSubmissionFile:files,employee,$queryRaw:async()=>[]}));
  mock(t,prisma.registrationSubmissionFile,"deleteMany",files.deleteMany);
  mock(t,prisma.unit,"findUnique",async()=>({requiredFields:[]}));
  mock(t,EmployeeService,"assertSupervisorAccess",async()=>{});
  mock(t,DocumentProcessorService,"processSelfie",async()=>({buffer:Buffer.from("jpg"),size:3,mimeType:"image/jpeg"}));
  mock(t,DocumentProcessorService,"generateStandardizedPdf",async()=>({buffer:Buffer.from("pdf"),size:3,mimeType:"application/pdf",extension:"pdf"}));
  mock(t,StorageService,"upload",async(_b,path)=>{pushes++;const key="s3:"+path;objects.add(key);return key;});
  mock(t,StorageService,"delete",async key=>{objects.delete(key);});
  mock(t,EmailService,"sendAdminNotification",async(...args)=>{emails.push(args);});
  return {rows,employees,objects,emails,pushes:()=>pushes};
}
test("manifest requires all mandatory slots and rejects unknown/duplicate slots",()=>{
  assert.throws(()=>validateSlots(["selfie","aadhaar_front"]),{statusCode:400});
  assert.throws(()=>validateSlots([...slots,"pan_main"]),{statusCode:400});
  assert.throws(()=>validateSlots([...slots,"__proto__"]),{statusCode:400});
  assert.deepEqual(validateSlots([...slots].reverse()),slots);
  assert.throws(()=>validateForm({...form, status:"APPROVED"}),{statusCode:400});
  assert.throws(()=>validateForm({...form,gender:""}),{statusCode:400});
});
test("lost responses, partial uploads, and retries preserve one employee and one notification",async t=>{
  const f=fixture(t);
  await service.start(owner,id,form,slots);
  await service.start(owner,id,form,slots);
  assert.equal(f.employees.size,0);
  await service.upload(owner,id,"selfie",file);
  await service.upload(owner,id,"selfie",file);
  const resumed=await service.get(owner,id);
  assert.deepEqual(resumed.received,["selfie"]);
  assert.equal(f.pushes(),1);
  assert.equal(f.emails.length,0);
  await assert.rejects(service.complete(owner,id),{statusCode:409});
  await service.upload(owner,id,"aadhaar_front",file);
  await service.upload(owner,id,"aadhaar_back",file);
  await assert.rejects(service.complete(owner,id),{statusCode:409}); // optional but selected PAN must be uploaded
  await service.upload(owner,id,"pan_main",file);
  assert.equal((await service.complete(owner,id)).state,"COMPLETED");
  assert.equal((await service.complete(owner,id)).state,"COMPLETED");
  assert.equal((await service.start(owner,id,form,slots)).state,"COMPLETED");
  assert.equal(f.employees.size,1);assert.equal(f.emails.length,1);
  assert.equal(f.employees.get(id).status,"PENDING");
  assert.equal(f.employees.get(id).documents.create.length,3);
  assert.equal(f.pushes(),4);assert.equal(await service.current(owner),null);
  await assert.rejects(service.discard(owner,id),{statusCode:409});
  assert.equal(f.objects.size,4);
});
test("one unfinished submission per supervisor, owner isolation, and unselected upload rejection",async t=>{
  fixture(t);
  await service.start(owner,id,form,slots);
  await assert.rejects(service.start(owner,id2,form,slots),{statusCode:409});
  await assert.rejects(service.get(other,id),{statusCode:404});
  await assert.rejects(service.upload(other,id,"selfie",file),{statusCode:404});
  await assert.rejects(service.complete(other,id),{statusCode:404});
  await assert.rejects(service.discard(other,id),{statusCode:404});
  await assert.rejects(service.upload(owner,id,"bank_main",file),{statusCode:400});
  assert.equal((await service.start(other,id2,form,slots)).state,"ACTIVE");
});
test("discard deletes only staged paths; interrupted deletion can resume; tombstone prevents replay",async t=>{
  const f=fixture(t);
  await service.start(owner,id,form,slots);
  await service.upload(owner,id,"selfie",file);
  const actualDelete=StorageService.delete;
  StorageService.delete=async()=>{throw Error("temporary failure");};
  await assert.rejects(service.discard(owner,id),/temporary failure/);
  assert.equal((await service.get(owner,id)).state,"DISCARDING");
  assert.equal(f.objects.size,1);
  StorageService.delete=actualDelete;
  assert.equal((await service.discard(owner,id)).state,"DISCARDED");
  assert.equal(f.objects.size,0);assert.equal(f.employees.size,0);assert.equal(f.emails.length,0);
  assert.equal((await service.start(owner,id,form,slots)).state,"DISCARDED");
  assert.equal((await service.discard(owner,id2)).state,"DISCARDED");
  assert.equal((await service.start(owner,id2,form,slots)).state,"DISCARDED");
});
