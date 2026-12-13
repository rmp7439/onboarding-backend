import { AsyncLocalStorage } from "node:async_hooks";
const scope = new AsyncLocalStorage<{id:string;active:boolean}>();
export async function withDocumentAdmission<T>(id:string, fn:()=>T|Promise<T>):Promise<T>{
 const token={id,active:true};
 try{return await scope.run(token,fn)}finally{token.active=false}
}
export function assertDocumentAdmission(){
 if(!scope.getStore()?.active)throw Error("Document mutation requires active admission");
}
