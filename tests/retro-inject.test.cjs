const {test}=require("node:test");const assert=require("node:assert/strict");const {inject}=require("../scripts/retro-inject.cjs");
for(const point of ["after-storage","before-metadata","after-metadata"])test(point,async()=>{
 const calls=[];const p={async writeStorage(){calls.push("storage")},async writeMetadata(){calls.push("metadata")}};
 const wrapped=inject(p,point);const code="INJECTED_"+point.toUpperCase().replaceAll("-","_");
 if(point==="after-storage")await assert.rejects(wrapped.writeStorage(Buffer.alloc(1)),{code});
 else{await wrapped.writeStorage(Buffer.alloc(1));await assert.rejects(wrapped.writeMetadata("candidate"),{code})}
 assert.deepEqual(calls,point==="after-metadata"?["storage","metadata"]:["storage"]);
});
test("invalid injection rejected",()=>assert.throws(()=>inject({},"other")));
test("underlying errors not masked",async()=>{const e=Error("underlying");const p=inject({async writeStorage(){throw e}},"after-storage");await assert.rejects(p.writeStorage(),err=>err===e)});
