const {test}=require("node:test");
const assert=require("node:assert/strict");
Object.assign(process.env,{SUPABASE_URL:"https://synthetic.invalid",SUPABASE_SERVICE_KEY:"synthetic-only",SUPABASE_BUCKET:"synthetic"});
const {prisma}=require("../dist/config/prisma");
const {RegistrationSubmissionService:service}=require("../dist/services/employee/registration-submission.service");
const {classifyDocuments,resolveDocumentSlot,sortDocumentSlots}=require("../dist/services/employee/document-slots");
const {StorageService}=require("../dist/services/storage/storage.service");
const {DocumentProcessorService}=require("../dist/services/processing/document-processor.service");
const {EmployeeService}=require("../dist/services/employee/employee.service");
const {EmailService}=require("../dist/services/email/email.service");
const owner={id:"owner",role:"SUPERVISOR"}, other={id:"other",role:"SUPERVISOR"};
const id="d28a8dde-e3a8-4315-9a55-76ffc0010101", id2="d28a8dde-e3a8-4315-9a55-76ffc0010102", empId="employee-synthetic";
const form=Object.fromEntries(["unit","firstName","surname","fatherName","mobile","permanentAddress","currentAddress","city","state","pinCode","permanentPoliceStation","currentCity","currentState","currentPinCode","emergencyName","emergencyRelation","emergencyPhone"].map(k=>[k,"synthetic"]));
Object.assign(form,{gender:"MALE",bloodGroup:"UNAVAILABLE",dateOfBirth:"1990-01-01T00:00:00Z",joiningDate:"2026-12-22T00:00:00Z"});
const file={mimetype:"image/jpeg",buffer:Buffer.from("synthetic")};
const doc=(id, type, slotId, path, time=1)=>({id,employeeId:empId,type,slotId,storedFilename:path,originalFilename:"legacy.pdf",mimeType:"application/pdf",fileSize:3,fileExtension:"pdf",uploadedAt:new Date(time)});
const initialDocs=()=>[
  doc("front","AADHAAR","aadhaar_front","old-front"),
  doc("back","AADHAAR","aadhaar_back","old-back",2),
  doc("pan","PAN","pan_main","old-pan",3),
  doc("front-duplicate","AADHAAR","aadhaar_front","old-duplicate",4),
  doc("other","OTHER","others_2","s3:old-other",5),
];
function mock(t,obj,key,value){const prev=obj[key];obj[key]=value;t.after(()=>{obj[key]=prev;});}
function fixture(t,docs=initialDocs()){
  let employee={id:empId,createdByUserId:owner.id,status:"RETURNED_FOR_CORRECTION",unit:"synthetic",selfieFilename:"old-selfie",updatedAt:new Date("2026-12-21"),documents:docs};
  let rows=new Map(), calls=[], objects=new Set([employee.selfieFilename,...docs.map(d=>d.storedFilename)]), shared=new Set(), failDelete=new Set(), failCommit=false;
  const clone=v=>v==null?v:structuredClone(v);
  const subs={
    findUnique:async({where})=>clone(rows.get(where.id))||null,
    findFirst:async({where})=>clone([...rows.values()].find(s=>(where.ownerId===undefined||where.ownerId===s.ownerId)&&(where.correctionEmployeeId===undefined||(s.correctionEmployeeId??null)===where.correctionEmployeeId)&&where.state.in.includes(s.state)))||null,
    create:async({data})=>{
      if(rows.has(data.id)||[...rows.values()].some(s=>s.correctionEmployeeId&&s.correctionEmployeeId===data.correctionEmployeeId&&["ACTIVE","DISCARDING"].includes(s.state)))throw Object.assign(Error("unique"),{code:"P2002"});
      const row={...data,state:data.state??"ACTIVE",files:[],cleanupPaths:[]};rows.set(data.id,row);return clone(row);
    },
    update:async({where,data})=>{Object.assign(rows.get(where.id),data);return clone(rows.get(where.id));}
  };
  const staged={
    create:async({data})=>{rows.get(data.submissionId).files.push(data);return data;},
    deleteMany:async({where})=>{const r=rows.get(where.submissionId);r.files=r.files.filter(d=>where.slot&&d.slot!==where.slot);},
    count:async({where})=>[...rows.values()].flatMap(s=>s.files).filter(f=>f.path===where.path).length
  };
  const emps={
    findUnique:async({where})=>where.id===empId?clone(employee):null,
    update:async({where,data})=>{assert.equal(where.id,empId);Object.assign(employee,data,{updatedAt:new Date("2026-12-22")});return clone(employee);},
    count:async({where})=>employee.selfieFilename===where.selfieFilename?1:0,
  };
  const documents={
    update:async({where,data})=>{Object.assign(employee.documents.find(d=>d.id===where.id),data);},
    deleteMany:async({where})=>{employee.documents=employee.documents.filter(d=>!where.id.in.includes(d.id));},
    create:async({data})=>{employee.documents.push({...data,id:"added-"+data.slotId,uploadedAt:new Date()});},
    count:async({where})=>employee.documents.filter(d=>d.storedFilename===where.storedFilename).length
  };
  for(const [key,value] of Object.entries(subs))mock(t,prisma.registrationSubmission,key,value);
  for(const [key,value] of Object.entries(staged))mock(t,prisma.registrationSubmissionFile,key,value);
  for(const [key,value] of Object.entries(emps))mock(t,prisma.employee,key,value);
  for(const [key,value] of Object.entries(documents))mock(t,prisma.document,key,value);
  mock(t,prisma.updateDocument,"count",async({where})=>shared.has(where.storedFilename)?1:0);
  mock(t,prisma.unit,"findUnique",async()=>({requiredFields:[]}));
  mock(t,prisma,"$transaction",async fn=>{
    const oldEmployee=clone(employee),oldRows=clone(rows);
    try {
      const result=await fn({registrationSubmission:subs,registrationSubmissionFile:staged,employee:emps,document:documents,$queryRaw:async()=>[]});
      if(failCommit)throw Error("simulated commit failure");
      calls.push("commit");return result;
    } catch(e){employee=oldEmployee;rows=oldRows;throw e;}
  });
  mock(t,EmployeeService,"assertSupervisorAccess",async()=>{});
  mock(t,DocumentProcessorService,"processSelfie",async()=>({buffer:Buffer.from("jpg"),size:3,mimeType:"image/jpeg"}));
  mock(t,DocumentProcessorService,"generateStandardizedPdf",async()=>({buffer:Buffer.from("pdf"),size:3,mimeType:"application/pdf",extension:"pdf"}));
  mock(t,StorageService,"upload",async(_b,path)=>{const key="s3:"+path;calls.push(["put",key]);objects.add(key);return key;});
  mock(t,StorageService,"delete",async path=>{if(failDelete.has(path))throw Error("temporary deletion failure");calls.push(["delete",path]);objects.delete(path);});
  mock(t,EmailService,"sendAdminNotification",async()=>assert.fail("Correction must preserve existing notification policy"));
  return {employee:()=>employee,rows:()=>rows,objects,calls,shared,failDelete,setFailCommit:v=>failCommit=v};
}
async function start(slots, sid=id){
  const info=await service.correctionInfo(owner,empId);
  return service.startCorrection(owner,empId,sid,info.revision,form,slots);
}
test("strict slot identity recognizes both generated filename formats; unknown multi-page stays unclassified",()=>{
  const uuid="d28a8dde-e3a8-4315-9a55-76ffc0010101";
  const back={...doc("b","AADHAAR",null,"x"),originalFilename:"REG_AADHAAR_BACK_"+uuid+".pdf"};
  const front={...doc("f","AADHAAR",null,"x"),originalFilename:"TEST_AADHAR_AADHAAR_FRONT_12345_"+uuid+".pdf"};
  assert.equal(resolveDocumentSlot(back),"aadhaar_back");
  assert.equal(resolveDocumentSlot(front),"aadhaar_front");
  assert.equal(resolveDocumentSlot({...front,originalFilename:"AADHAAR_FRONT_PERSON_LEGACY.pdf"}),null);
  assert.equal(resolveDocumentSlot({...front,type:"PAN",slotId:"aadhaar_front"}),null);
  assert.deepEqual(sortDocumentSlots([back,front]).map(d=>d.id),["f","b"]);
  assert.deepEqual(classifyDocuments([doc("unknown","AADHAAR",null,"x"),back]).blocked,["aadhaar_front"]);
});
test("correction stages files, replaces only chosen slot (including exact-slot duplicates), preserves document ID and sibling slots",async t=>{
  const f=fixture(t);
  const info=await service.correctionInfo(owner,empId);
  assert.deepEqual(info.existingSlots,["aadhaar_front","aadhaar_back","pan_main","others_2"]);
  await start(["aadhaar_front","pan_main"]);
  await service.upload(owner,id,"aadhaar_front",file);
  assert.equal(f.employee().status,"RETURNED_FOR_CORRECTION");
  assert.equal(f.employee().documents.length,5);
  assert.ok(f.objects.has("old-front"));
  await assert.rejects(service.complete(owner,id),{statusCode:409});
  await service.upload(owner,id,"pan_main",file);
  const puts=f.calls.filter(c=>c[0]==="put").length;
  await service.upload(owner,id,"pan_main",file);
  assert.equal(f.calls.filter(c=>c[0]==="put").length,puts);
  assert.equal((await service.complete(owner,id)).state,"COMPLETED");
  assert.equal(f.employee().status,"PENDING");
  assert.equal(f.employee().documents.length,4);
  assert.ok(f.employee().documents.find(d=>d.id==="front"&&d.slotId==="aadhaar_front"&&d.storedFilename.startsWith("s3:")));
  assert.equal(f.employee().documents.find(d=>d.id==="back").storedFilename,"old-back");
  assert.equal(f.employee().documents.find(d=>d.id==="other").storedFilename,"s3:old-other");
  assert.ok(f.objects.has("old-back"));
  assert.ok(!f.objects.has("old-front")&&!f.objects.has("old-pan")&&!f.objects.has("old-duplicate"));
  assert.ok(f.calls.findIndex(c=>c[0]==="delete")>f.calls.lastIndexOf("commit"));
  assert.equal((await service.complete(owner,id)).state,"COMPLETED");
});
test("failed transaction preserves all existing file references and objects; retry succeeds",async t=>{
  const f=fixture(t);await start(["aadhaar_back"]);await service.upload(owner,id,"aadhaar_back",file);
  f.setFailCommit(true);
  await assert.rejects(service.complete(owner,id),/commit failure/);
  assert.ok(f.objects.has("old-back"));
  assert.equal(f.employee().documents.find(d=>d.id==="back").storedFilename,"old-back");
  assert.equal(f.employee().status,"RETURNED_FOR_CORRECTION");
  f.setFailCommit(false);await service.complete(owner,id);
  assert.ok(!f.objects.has("old-back"));
});
test("shared storage references are preserved, failed old-object deletion recorded and retryable",async t=>{
  const f=fixture(t);f.shared.add("old-front");f.failDelete.add("old-pan");
  await start(["aadhaar_front","pan_main"]);
  await service.upload(owner,id,"aadhaar_front",file);await service.upload(owner,id,"pan_main",file);
  await service.complete(owner,id);
  assert.ok(f.objects.has("old-front"));assert.ok(f.objects.has("old-pan"));
  assert.deepEqual(f.rows().get(id).cleanupPaths,["old-pan"]);
  f.failDelete.clear();await service.complete(owner,id);
  assert.ok(!f.objects.has("old-pan"));assert.ok(f.objects.has("old-front"));
  assert.deepEqual(f.rows().get(id).cleanupPaths,[]);
});
test("discard removes staged replacement only; no change to original record; owner and stale revision checks",async t=>{
  const f=fixture(t);await assert.rejects(service.correctionInfo(other,empId),{statusCode:404});
  await start(["aadhaar_back"]);await service.upload(owner,id,"aadhaar_back",file);
  await assert.rejects(service.get(other,id),{statusCode:404});
  await assert.rejects(start(["pan_main"],id2),{statusCode:409});
  assert.equal((await service.correctionInfo(owner,empId)).current.id,id);
  f.employee().updatedAt=new Date("2026-12-23");
  await assert.rejects(service.complete(owner,id),{statusCode:409});
  await service.discard(owner,id);
  assert.equal(f.employee().status,"RETURNED_FOR_CORRECTION");
  assert.equal(f.employee().documents.length,5);
  assert.ok(f.objects.has("old-back"));
  assert.equal(f.objects.size,6);
});
test("ambiguous legacy document is never guessed or deleted; details-only correction keeps it unchanged",async t=>{
  const f=fixture(t,[doc("legacy-a","AADHAAR",null,"old-a"),doc("legacy-b","AADHAAR",null,"old-b")]);
  const info=await service.correctionInfo(owner,empId);
  assert.equal(info.legacyAadhaarComplete,true);assert.ok(info.blockedSlots.includes("aadhaar_front"));
  await assert.rejects(start(["aadhaar_front"]),{statusCode:409});
  await start([]);await service.complete(owner,id);
  assert.equal(f.employee().status,"PENDING");assert.equal(f.employee().documents.length,2);
  assert.ok(f.objects.has("old-a")&&f.objects.has("old-b"));
});
test("new photo and an absent optional slot can be added without modifying other documents",async t=>{
  const f=fixture(t);await start(["selfie","others_1"]);
  await service.upload(owner,id,"selfie",file);await service.upload(owner,id,"others_1",file);
  await service.complete(owner,id);
  assert.ok(f.employee().selfieFilename.startsWith("s3:"));
  assert.ok(!f.objects.has("old-selfie"));
  assert.ok(f.employee().documents.find(d=>d.slotId==="others_1"));
  assert.ok(f.employee().documents.find(d=>d.slotId==="others_2").storedFilename==="s3:old-other");
});
