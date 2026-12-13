const {test}=require("node:test"),assert=require("node:assert/strict"),{randomBytes}=require("node:crypto");
const {seal,unseal}=require("../scripts/retro-backup.cjs");
test("encrypted round trip",()=>{const k=randomBytes(32),b=Buffer.from("synthetic data");assert.deepEqual(unseal(seal(b,k),k),b)});
test("random nonce",()=>{const k=randomBytes(32),b=Buffer.from("same");assert.notDeepEqual(seal(b,k),seal(b,k))});
test("wrong key",()=>assert.throws(()=>unseal(seal(Buffer.from("data"),randomBytes(32)),randomBytes(32))));
test("tampering rejected",()=>{const k=randomBytes(32),b=seal(Buffer.from("data"),k);b[b.length-1]^=1;assert.throws(()=>unseal(b,k))});
test("truncated envelope rejected",()=>{const k=randomBytes(32);assert.throws(()=>unseal(seal(Buffer.from("data"),k).subarray(0,15),k))});
test("invalid key and excessive payload rejected",()=>{assert.throws(()=>seal(Buffer.alloc(1),Buffer.alloc(31)));assert.throws(()=>seal(Buffer.alloc(5*1024*1024),randomBytes(32)))});
