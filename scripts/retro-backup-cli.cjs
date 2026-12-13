// Fixed synthetic backup drill. No database or network access.
const {createBackup,verifyBackup,restoreBackup}=require("./retro-backup.cjs");
const {resolve}=require("node:path");
async function main(){
 const [action,backup,root]=process.argv.slice(2);
 if(!["create","verify","restore"].includes(action)||!backup||(action!=="verify"&&!root))throw Error("Invalid arguments");
 const chunks=[];let len=0;
 for await(const c of process.stdin){const b=Buffer.from(c);len+=b.length;if(len>128)throw Error("Invalid key input");chunks.push(b)}
 const raw=Buffer.concat(chunks);
 let key;
 try{
  if(!/^[a-f0-9]{64}$/i.test(raw.toString("ascii")))throw Error("Invalid key input");
  key=Buffer.from(raw.toString("ascii"),"hex");
  const result=action==="create"?await createBackup(resolve(root),resolve(backup),key):action==="verify"?await verifyBackup(resolve(backup),key):await restoreBackup(resolve(backup),resolve(root),key);
  console.log(JSON.stringify(result,null,2));
 }finally{raw.fill(0);for(const c of chunks)c.fill(0);key?.fill(0)}
}
main().catch(e=>{const codes=["EEXIST","ENOENT","EACCES","EPERM"];console.error("Backup drill stopped: "+(codes.includes(e.code)?e.code:"validation or I/O failure"));process.exitCode=1});
