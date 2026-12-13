// Synthetic harness only. Throw after a settled write, never during a request.
const points=["after-storage","before-metadata","after-metadata"];
function inject(ports,point){
 if(!points.includes(point))throw Error("Invalid injection point");
 const stop=()=>{const e=Error("Intentional synthetic interruption");e.code="INJECTED_"+point.toUpperCase().replaceAll("-","_");throw e};
 return {...ports,
 async writeStorage(bytes){await ports.writeStorage(bytes);if(point==="after-storage")stop()},
 async writeMetadata(state){if(point==="before-metadata")stop();await ports.writeMetadata(state);if(point==="after-metadata")stop()}
 };
}
module.exports={inject,points};
