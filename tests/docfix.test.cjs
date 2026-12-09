const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { PDFDocument } = require("pdf-lib");
const sharp = require("sharp");
const { processWithDocFix, docFixEnabled } = require("../dist/services/processing/docfix.service");
const digest = b => createHash("sha256").update(b).digest("hex");
const jpeg = () => sharp({create:{width:32,height:32,channels:3,background:"white"}}).jpeg().toBuffer();
async function fixture() {
  const pdf = await PDFDocument.create();
  pdf.addPage([595.28,841.89]);
  const output = Buffer.from(await pdf.save());
  const input = await jpeg();
  const calls = [];
  const transport = {
    async upload(key, data, mime) { calls.push(["upload",key]); assert.deepEqual(data,input); assert.equal(mime,"image/jpeg"); },
    async invoke(job) {
      calls.push(["invoke",job.job_id]);
      assert.equal(job.sha256,digest(input));
      assert.equal(job.input_bytes,input.length);
      return {version:1,status:200,job_id:job.job_id,input_bytes:input.length,
        output_bytes:output.length,mime_type:"application/pdf",sha256:digest(output),width:32,height:32};
    },
    async download(key) {
      calls.push(["download",key]);
      return {length:output.length,mime:"application/pdf",body:(async function*(){yield output;})(),
        close(){calls.push(["close"]);}};
    },
    async remove(key) { calls.push(["remove",key]); },
  };
  return {input,output,calls,transport};
}
test("flag defaults off",()=>{
  const saved=process.env.DOCFIX_ENABLED;
  delete process.env.DOCFIX_ENABLED;
  assert.equal(docFixEnabled(),false);
  if(saved!==undefined)process.env.DOCFIX_ENABLED=saved;
});
test("validated PDF result and both temporary keys removed",async()=>{
  const f=await fixture();
  const r=await processWithDocFix("document",f.input,"image/jpeg",f.transport);
  assert.deepEqual(r.buffer,f.output);
  assert.equal(r.size,f.output.length);
  assert.equal(r.extension,"pdf");
  const id=f.calls.find(c=>c[0]==="invoke")[1];
  assert.match(id,/^[0-9a-f]{32}$/);
  assert.deepEqual(f.calls.filter(c=>c[0]==="remove").map(c=>c[1]).sort(),["input/"+id,"output/"+id]);
});
test("invalid input never invokes AWS",async()=>{
  const f=await fixture();
  await assert.rejects(processWithDocFix("document",Buffer.from("bad"),"image/jpeg",f.transport),{statusCode:422});
  assert.equal(f.calls.length,0);
});
test("handler rejection does not download or bypass validation",async()=>{
  const f=await fixture();
  f.transport.invoke=async()=>({version:1,status:422});
  await assert.rejects(processWithDocFix("document",f.input,"image/jpeg",f.transport),{statusCode:422});
  assert.equal(f.calls.filter(c=>c[0]==="remove").length,2);
  assert.ok(!f.calls.some(c=>c[0]==="download"));
});
test("corrupt output is rejected and closed",async()=>{
  const f=await fixture();
  const original=f.transport.download;
  f.transport.download=async key=>({...await original(key),body:(async function*(){yield Buffer.alloc(f.output.length);})()});
  await assert.rejects(processWithDocFix("document",f.input,"image/jpeg",f.transport),{statusCode:503});
  assert.ok(f.calls.some(c=>c[0]==="close"));
  assert.equal(f.calls.filter(c=>c[0]==="remove").length,2);
});
test("upload failure still attempts cleanup and sanitizes error",async()=>{
  const f=await fixture();
  f.transport.upload=async()=>{throw new Error("private AWS error");};
  await assert.rejects(processWithDocFix("document",f.input,"image/jpeg",f.transport),e=>e.statusCode===503&&!e.message.includes("private AWS error"));
  assert.equal(f.calls.filter(c=>c[0]==="remove").length,2);
});
test("concurrent requests fail fast rather than accumulate",async()=>{
  const f=await fixture();
  let release;
  const gate=new Promise(r=>release=r);
  const upload=f.transport.upload;
  f.transport.upload=async(...args)=>{await gate;return upload(...args);};
  const first=processWithDocFix("document",f.input,"image/jpeg",f.transport);
  try {await assert.rejects(processWithDocFix("document",f.input,"image/jpeg",f.transport),{statusCode:503});}
  finally {release();await first;}
});

test("disabled flag preserves legacy processor without AWS credentials",async()=>{
  const { DocumentProcessorService }=require("../dist/services/processing/document-processor.service");
  const old=process.env.DOCFIX_ENABLED;
  process.env.DOCFIX_ENABLED="false";
  try{
    const input=await jpeg();
    const selfie=await DocumentProcessorService.processSelfie(input,"image/jpeg");
    assert.equal(selfie.mimeType,"image/jpeg");
    const doc=await DocumentProcessorService.generateStandardizedPdf(input,"image/jpeg");
    assert.equal((await PDFDocument.load(doc.buffer)).getPageCount(),1);
    const existing=await DocumentProcessorService.generateStandardizedPdf(doc.buffer,"application/pdf");
    assert.deepEqual(existing.buffer,doc.buffer);
  }finally{if(old===undefined)delete process.env.DOCFIX_ENABLED;else process.env.DOCFIX_ENABLED=old;}
});
test("truncated output is rejected and both keys cleaned",async()=>{
  const f=await fixture();
  const original=f.transport.download;
  f.transport.download=async key=>({...await original(key),body:(async function*(){yield f.output.subarray(0,-1);})()});
  await assert.rejects(processWithDocFix("document",f.input,"image/jpeg",f.transport),{statusCode:503});
  assert.equal(f.calls.filter(c=>c[0]==="remove").length,2);
});
test("selfie returns validated square JPEG",async()=>{
  const f=await fixture();
  f.transport.invoke=async job=>({version:1,status:200,job_id:job.job_id,input_bytes:f.input.length,output_bytes:f.input.length,mime_type:"image/jpeg",sha256:digest(f.input),width:32,height:32});
  f.transport.download=async()=>({length:f.input.length,mime:"image/jpeg",body:(async function*(){yield f.input;})(),close(){}});
  const result=await processWithDocFix("selfie",f.input,"image/jpeg",f.transport);
  assert.deepEqual(result.buffer,f.input);
  assert.equal(result.extension,"jpg");
});
