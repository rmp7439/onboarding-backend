const {test}=require("node:test");
const assert=require("node:assert/strict");
const {spawnSync}=require("node:child_process");
const path=require("node:path");
const cwd=path.resolve(__dirname,"..");
const local={NODE_ENV:"development",DATABASE_URL:"postgresql://postgres:postgres@127.0.0.1:54322/postgres",SUPABASE_URL:"http://127.0.0.1:54321",SUPABASE_BUCKET:"emp-test-documents",SUPABASE_SERVICE_KEY:"synthetic",DOCFIX_ENABLED:"false",EMP_STORAGE_OVERFLOW:"false"};
const run=(body,overrides={})=>{
  // Synthetic data only; never inherit configured service credentials.
  const env={PATH:process.env.PATH,...local,...overrides};
  const p=spawnSync(process.execPath,["-e",body],{cwd,env,encoding:"utf8"});
  assert.equal(p.status,0,p.stderr||p.stdout);
};
test("isolated startup allows loopback only; late-loaded credentials are rejected",()=>{
  run(`const a=require('node:assert/strict'), g=require('./dist/config/runtimeIsolation');
  g.assertRuntimeIsolation(); a.equal(g.externalDeliveryAllowed(),false);
  for (const key of ['RESEND_API_KEY','ADMIN_NOTIFICATION_EMAIL','MAIL_FROM','QSTASH_CURRENT_SIGNING_KEY','QSTASH_NEXT_SIGNING_KEY']) {
    process.env[key]='synthetic'; a.throws(g.assertRuntimeIsolation,/Unsafe local/); delete process.env[key];
  }
  for (const [key,value] of Object.entries({DATABASE_URL:'postgres://user@production.invalid/db',SUPABASE_URL:'https://production.invalid',SUPABASE_BUCKET:'production',DOCFIX_ENABLED:'true',EMP_STORAGE_OVERFLOW:'true',NODE_ENV:'production'})) {
    const before=process.env[key]; process.env[key]=value; a.throws(g.assertRuntimeIsolation,/Unsafe local/); process.env[key]=before;
  }`);
});
test("local delivery remains blocked even if Prisma loads production email credentials later",()=>{
  run(`const a=require('node:assert/strict'); const g=require('./dist/config/runtimeIsolation');
  Object.assign(process.env,{RESEND_API_KEY:'synthetic',ADMIN_NOTIFICATION_EMAIL:'test@example.invalid',MAIL_FROM:'test@example.invalid'});
  global.fetch=async()=>{throw Error('network should never be called')};
  (async()=>{const {EmailService}=require('./dist/services/email/email.service');
    a.equal((await EmailService.sendAdminNotification('synthetic','synthetic')).id,'local-suppressed');
    const {ReminderService}=require('./dist/services/jobs/reminder.service');
    a.equal((await ReminderService.runDailyPendingReminder()).sent,false);
  })().catch(e=>{console.error(e);process.exitCode=1;});`);
});
test("explicit production launch preserves delivery policy for remote endpoints but rejects local ones",()=>{
  run(`const a=require('node:assert/strict'),g=require('./dist/config/runtimeIsolation'); g.assertRuntimeIsolation();
    a.equal(g.externalDeliveryAllowed(),true); process.env.SUPABASE_URL='http://127.0.0.1:54321';
    a.equal(g.externalDeliveryAllowed(),false); a.throws(g.assertRuntimeIsolation,/Production startup rejected/);`,
    {NODE_ENV:"production",DATABASE_URL:"postgres://user@production.invalid/db",SUPABASE_URL:"https://production.invalid"});
});
