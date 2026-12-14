const {test}=require("node:test");
const assert=require("node:assert/strict");
const {signPermanent}=require("../dist/services/storage/s3-permanent");
test("offline signing uses regional host, SigV4, encoded key and bounded expiry",async()=>{
 Object.assign(process.env,{EMP_AWS_BUCKET:"synthetic-emp-bucket",EMP_AWS_REGION:"ap-south-1",EMP_AWS_ACCESS_KEY_ID:"FAKEACCESSKEY",EMP_AWS_SECRET_ACCESS_KEY:"fake-secret"});
 const url=new URL(await signPermanent("employees/a/A + # ?.pdf",60));
 assert.equal(url.hostname,"synthetic-emp-bucket.s3.ap-south-1.amazonaws.com");
 assert.equal(url.pathname,"/employees/a/A%20%2B%20%23%20%3F.pdf");
 assert.equal(url.searchParams.get("X-Amz-Algorithm"),"AWS4-HMAC-SHA256");
 assert.match(url.searchParams.get("X-Amz-Credential"),/\/ap-south-1\/s3\/aws4_request$/);
 assert.equal(url.searchParams.get("X-Amz-Expires"),"60");
 assert.match(url.searchParams.get("X-Amz-Signature"),/^[a-f0-9]{64}$/);
 await assert.rejects(signPermanent("employees/a/a.pdf",3601));
 process.env.DOCFIX_STAGE_BUCKET=process.env.EMP_AWS_BUCKET;
 await assert.rejects(signPermanent("employees/a/a.pdf",60));
});
