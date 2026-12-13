// Independent backup adapter contract. No credentials, no production provider.
// Exact opaque object identity and immutable create/readback required.
const {createHash}=require("node:crypto");
const {seal,unseal}=require("./retro-backup.cjs");
const sha=b=>createHash("sha256").update(b).digest("hex");
function validate(p,bytes){
 if(!p||typeof p.id!=="string"||!/^[a-zA-Z0-9_-]{1,80}$/.test(p.id)||!Buffer.isBuffer(bytes)||bytes.length!==p.originalBytes||sha(bytes)!==p.originalHash)throw Error("Original mismatch");
}
async function verify(store,p,key,receipt){
 if(!receipt||receipt.id!==p.id||receipt.destination!==store.identity||typeof receipt.version!=="string"||!receipt.version)throw Error("Backup receipt mismatch");
 const blob=await store.readVersion(p.id,receipt.version);
 if(!Buffer.isBuffer(blob)||sha(blob)!==receipt.encryptedHash)throw Error("Backup ciphertext mismatch");
 const data=JSON.parse(unseal(blob,key));
 if(data.id!==p.id||data.hash!==p.originalHash)throw Error("Backup identity mismatch");
 const original=Buffer.from(data.bytes,"base64");validate(p,original);
 return original;
}
async function create(store,p,bytes,key,sourceIdentity){
 validate(p,bytes);
 if(typeof store.identity!=="string"||!store.identity||!sourceIdentity||store.identity===sourceIdentity)throw Error("Independent destination required");
 // Current envelope cap is 4 MiB including base64. Larger input fails closed.
 const blob=seal(Buffer.from(JSON.stringify({id:p.id,hash:p.originalHash,bytes:bytes.toString("base64")})),key);
 const version=await store.createImmutable(p.id,blob);
 const receipt={id:p.id,destination:store.identity,version,encryptedHash:sha(blob)};
 await verify(store,p,key,receipt);
 return receipt;
}
module.exports={create,verify};
