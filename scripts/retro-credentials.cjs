const {TextDecoder}=require('node:util');
function fail(code){const e=new Error(code);e.code=code;throw e}
function parseCredentials(raw,ref){
 let obj;try{obj=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))}catch{fail('INVALID_CREDENTIAL_JSON')}
 if(!obj||typeof obj.anon!=='string'||typeof obj.password!=='string'||!obj.password.length)fail('MISSING_CREDENTIALS');
 const anon=obj.anon.trim();
 const parts=anon.split('.');if(parts.length!==3||parts.some(p=>!p||!/^[A-Za-z0-9_-]+$/.test(p)))fail('LEGACY_JWT_REQUIRED');
 let claims;try{claims=JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'))}catch{fail('INVALID_JWT_PAYLOAD')}
 if(claims?.role!=='anon')fail('ANON_ROLE_REQUIRED');
 if(claims.ref!==ref)fail('PROJECT_REF_MISMATCH');
 return {anon,password:obj.password};
}
module.exports={parseCredentials};
