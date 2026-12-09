// Explicitly invoked live synthetic test. No database, Supabase or employee data.
require("dotenv").config();
const sharp=require("sharp");
const { PDFDocument }=require("pdf-lib");
const { processWithDocFix }=require("../dist/services/processing/docfix.service");
async function main(){
  if(process.env.DOCFIX_SMOKE_CONFIRM!=="synthetic-only")throw new Error("Set DOCFIX_SMOKE_CONFIRM=synthetic-only to authorize AWS requests.");
  const image=await sharp({create:{width:1200,height:1600,channels:3,background:"white"}}).jpeg().toBuffer();
  const start=Date.now();
  for(const kind of ["document","selfie"]){
    const output=await processWithDocFix(kind,image,"image/jpeg");
    console.log(JSON.stringify({kind,inputBytes:image.length,outputBytes:output.size,mime:output.mimeType}));
  }
  const pdf=await PDFDocument.create();
  pdf.addPage([595.28,841.89]);
  const bytes=Buffer.from(await pdf.save());
  const output=await processWithDocFix("document",bytes,"application/pdf");
  if(!output.buffer.equals(bytes))throw new Error("PDF passthrough mismatch");
  console.log(JSON.stringify({kind:"existing-pdf",inputBytes:bytes.length,outputBytes:output.size,elapsedMs:Date.now()-start}));
  console.log("DocFix synthetic smoke passed; verify staging bucket has no leftover objects.");
}
main().catch(()=>{console.error("DocFix smoke failed; check configuration and AWS permissions without exposing secrets.");process.exitCode=1;});
