const {test}=require("node:test");
const assert=require("node:assert/strict");
const {guardDocumentWrite}=require("../dist/middleware/document-maintenance");
function response(){return {code:200,status(n){this.code=n;return this},json(v){this.body=v;return this}}}
function fake(){return {phase:"open",active:new Set(),calls:0,async acquire(){this.calls++;if(this.phase!=="open")return null;const id=String(this.calls);this.active.add(id);return id},async release(id){this.active.delete(id)}}}
test("disabled bypasses gate",async()=>{const g=fake();let calls=0;await guardDocumentWrite(async()=>{calls++},g,()=>false)({},response(),()=>{});assert.equal(calls,1);assert.equal(g.calls,0)});
test("draining rejects new writes",async()=>{const g=fake();g.phase="draining";const res=response();await guardDocumentWrite(async()=>assert.fail(),g,()=>true)({},res,()=>{});assert.equal(res.code,503)});
test("database failure fails closed",async()=>{const g=fake();g.acquire=async()=>{throw Error("offline")};const res=response();await guardDocumentWrite(async()=>assert.fail(),g,()=>true)({},res,()=>{});assert.equal(res.code,503)});
test("active handler remains admitted until settlement",async()=>{const g=fake();let finish;let started;const entered=new Promise(r=>started=r);const wait=new Promise(r=>finish=r);const run=guardDocumentWrite(async()=>{started();await wait},g,()=>true)({},response(),()=>{});await entered;g.phase="draining";assert.equal(g.active.size,1);const res=response();await guardDocumentWrite(async()=>assert.fail(),g,()=>true)({},res,()=>{});assert.equal(res.code,503);finish();await run;assert.equal(g.active.size,0)});
test("handler failure releases admission",async()=>{const g=fake();let error;await guardDocumentWrite(async()=>{throw Error("failure")},g,()=>true)({},response(),e=>error=e);assert.equal(error.message,"failure");assert.equal(g.active.size,0)});
test("invalid configuration fails closed",async()=>{const g=fake();const res=response();await guardDocumentWrite(async()=>assert.fail(),g,()=>{throw Error("bad flag")})({},res,()=>{});assert.equal(res.code,503);assert.equal(g.calls,0)});
