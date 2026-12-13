const {test}=require("node:test"),assert=require("node:assert/strict");
const {withDocumentAdmission,assertDocumentAdmission}=require("../dist/maintenance/context");
test("unguarded storage context rejected",()=>assert.throws(assertDocumentAdmission,/admission/));
test("active context available across await",async()=>{await withDocumentAdmission("id",async()=>{await Promise.resolve();assert.doesNotThrow(assertDocumentAdmission)});assert.throws(assertDocumentAdmission)});
test("detached callback cannot use expired admission",async()=>{let invoke;let result;await withDocumentAdmission("id",async()=>{result=new Promise(r=>{invoke=()=>r();});result=result.then(()=>assert.throws(assertDocumentAdmission))});invoke();await result});
test("failed handler expires admission",async()=>{await assert.rejects(withDocumentAdmission("id",async()=>{throw Error("failure")}));assert.throws(assertDocumentAdmission)});
