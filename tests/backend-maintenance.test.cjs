const { test } = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
const { PDFDocument } = require("pdf-lib");
const axios = require("axios").default;

Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic",
  SUPABASE_URL: "https://synthetic.invalid",
  SUPABASE_SERVICE_KEY: "synthetic-only",
  SUPABASE_BUCKET: "emp-test-maintenance",
});
const { prisma } = require("../dist/config/prisma");
const { EmployeeService } = require("../dist/services/employee/employee.service");
const { UserService } = require("../dist/services/user/user.service");
const { DashboardService } = require("../dist/services/dashboard/dashboard.service");
const { ReportService } = require("../dist/services/reporting/report.service");
const { StorageService } = require("../dist/services/storage/storage.service");
const controller = require("../dist/controllers/report.controller");

function mock(t, obj, key, value) {
  const old = obj[key];
  obj[key] = value;
  t.after(() => { obj[key] = old; });
}
function response() {
  return {
    statusCode: 200, headers: {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
    send(body) { this.body = body; return this; },
    setHeader(key, value) { this.headers[key] = value; },
    redirect(url) { this.statusCode = 302; this.location = url; },
  };
}
const employee = { id: "e", firstName: "Rajesh", surname: "Kumar", unit: "Site A", mobile: "9876543210", employeeCode: "EMP-1050", aadhaar: "123456789012", joiningDate: new Date("2026-12-22T00:00:00Z"), documents: [] };
const admin = { id: "admin", role: "ADMIN" };
const supervisor = { id: "sup", role: "SUPERVISOR" };

test("report document links merge canonical front/back order and retain unit authorization", async t => {
  const front = { id: "front", type: "AADHAAR", slotId: "aadhaar_front", employeeId: "e", employee, storedFilename: "front.pdf", mimeType: "application/pdf", uploadedAt: new Date(200) };
  const back = { ...front, id: "back", slotId: "aadhaar_back", storedFilename: "back.pdf", uploadedAt: new Date(100) };
  const pdfs = {};
  for (const [doc, width] of [[front, 100], [back, 200]]) {
    const pdf = await PDFDocument.create(); pdf.addPage([width, 300]);
    pdfs[doc.storedFilename] = await pdf.save();
  }
  const calls = [];
  mock(t, prisma.document, "findUnique", async () => back);
  mock(t, prisma.document, "findMany", async () => [back, front]);
  mock(t, UserService, "getUserUnitNames", async () => ["Site A"]);
  mock(t, StorageService, "getSignedUrl", async path => { calls.push(path); return path; });
  mock(t, axios, "get", async path => ({ data: pdfs[path] }));
  const req = { params: { docId: "back" }, user: supervisor };
  const res = response();
  await controller.downloadReportDocument(req, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, ["front.pdf", "back.pdf"]);
  const pdf = await PDFDocument.load(res.body);
  assert.deepEqual(pdf.getPages().map(p => p.getWidth()), [100, 200]);

  UserService.getUserUnitNames = async () => ["Site B"];
  const denied = response();
  await controller.downloadReportDocument(req, denied);
  assert.equal(denied.statusCode, 403);
  assert.equal(calls.length, 2);
});

test("FORM and OTHER remain individual redirects; empty result returns 404", async t => {
  let anchor = { id: "one", type: "FORM", employeeId: "e", employee, storedFilename: "one.pdf" };
  let found = true;
  mock(t, prisma.document, "findUnique", async () => anchor);
  mock(t, prisma.document, "findMany", async ({ where }) => {
    assert.equal(where.id, anchor.id); assert.equal(where.type, anchor.type);
    return found ? [anchor] : [];
  });
  mock(t, StorageService, "getSignedUrl", async () => "https://synthetic.invalid/file");
  for (const type of ["FORM", "OTHER"]) {
    anchor = { ...anchor, type };
    const res = response();
    await controller.downloadReportDocument({ params: { docId: "one" }, user: admin }, res);
    assert.equal(res.statusCode, 302);
    assert.equal(res.location, "https://synthetic.invalid/file");
  }
  found = false;
  const res = response();
  await controller.downloadReportDocument({ params: { docId: "one" }, user: admin }, res);
  assert.equal(res.statusCode, 404);
});

// Evaluate the Prisma predicate against synthetic rows to check actual matching semantics.
function matches(row, where) {
  return Object.entries(where).every(([key, condition]) => {
    if (key === "OR") return condition.some(part => matches(row, part));
    if (key === "AND") return condition.every(part => matches(row, part));
    if (condition.in) return condition.in.includes(row[key]);
    if ("contains" in condition) {
      const value = row[key] ?? "";
      return condition.mode === "insensitive"
        ? value.toLowerCase().includes(condition.contains.toLowerCase())
        : value.includes(condition.contains);
    }
    return row[key] === condition;
  });
}
test("name search works across fields, trims spaces, retains exact existing search scopes", async t => {
  const others = [{ ...employee, id: "other", unit: "Site B" }, { ...employee, id: "wrong", surname: "Shah", aadhaar: null, employeeCode: "OTHER", mobile: "000" }];
  const rows = [employee, ...others];
  mock(t, prisma.unit, "findUnique", async () => ({ name: "Development" }));
  mock(t, prisma.employee, "updateMany", async () => assert.fail("Employee listing must be read-only"));
  mock(t, prisma.employee, "findMany", async ({ where }) => rows.filter(row => matches(row, where)));
  mock(t, UserService, "getUserUnitNames", async () => ["Site A"]);
  for (const search of ["Rajesh Kumar", "  rajesh   KUMAR ", "EMP-1050", "9876543210"]) {
    assert.deepEqual((await EmployeeService.getAllEmployees(search)).map(e => e.id), ["e", "other"]);
    assert.deepEqual((await EmployeeService.searchEmployees(search, supervisor)).map(e => e.id), ["e"]);
  }
  assert.deepEqual((await EmployeeService.searchEmployees("123456789012", supervisor)).map(e => e.id), ["e"]);
  assert.deepEqual(await EmployeeService.getAllEmployees("123456789012"), []);
  assert.deepEqual(await EmployeeService.searchEmployees("  ", supervisor), []);
  assert.equal((await EmployeeService.getAllEmployees("  ")).length, 3);
  assert.equal((await EmployeeService.getAllEmployees("Rajesh")).length, 3);
  assert.deepEqual(await EmployeeService.getAllEmployees("Rajesh Missing"), []);
});
test("valid report dates preserve year/month/day semantics for both report types", async t => {
  let empWhere, updateWhere;
  mock(t, prisma.employee, "findMany", async ({ where }) => { empWhere = where; return []; });
  mock(t, prisma.updateRequest, "findMany", async ({ where }) => { updateWhere = where; return []; });
  for (const [filter, expected] of [
    [{ year: "2024", month: "02", day: "29" }, { gte: new Date(Date.UTC(2024,1,29)), lt: new Date(Date.UTC(2024,2,1)) }],
    [{ year: "2026", month: "12" }, { gte: new Date(Date.UTC(2026,11,1)), lt: new Date(Date.UTC(2027,0,1)) }],
    [{ year: "2026" }, { gte: new Date(Date.UTC(2026,0,1)), lt: new Date(Date.UTC(2027,0,1)) }],
    [{ year: "", month: "", day: "" }, undefined],
  ]) {
    await ReportService.getFilteredEmployees(filter);
    await ReportService.getFilteredUpdateRequests(filter);
    assert.deepEqual(empWhere.joiningDate, expected);
    assert.deepEqual(updateWhere.createdAt, expected && { gte: new Date(expected.gte.getTime() - 19800000), lt: new Date(expected.lt.getTime() - 19800000) });
  }
});
test("invalid calendar filters return 400 from all report controllers without querying", async t => {
  mock(t, prisma.employee, "findMany", async () => assert.fail("unexpected employee query"));
  mock(t, prisma.updateRequest, "findMany", async () => assert.fail("unexpected update query"));
  const endpoints = ["exportExcel", "exportMobileExcel", "getReportEmployees", "downloadBulkPdf", "exportUpdatesExcel", "getReportUpdates", "downloadUpdatesBulkPdf"];
  for (const query of [
    { year: "2026", month: "2", day: "31" },
    { year: "2026", month: "2", day: "29" },
    { year: "2026", month: "4", day: "31" },
    { year: "2026", month: "13" },
    { year: "2026", month: "0" },
    { year: "2026", month: "12", day: "0" },
    { year: "2026x" }, { month: "2" },
    { year: "2026", day: "1" }, { year: ["2026"] },
  ]) {
    for (const name of endpoints) {
      const res = response();
      await controller[name]({ query, user: admin, protocol: "https", get: () => "synthetic.invalid" }, res);
      assert.equal(res.statusCode, 400, name + JSON.stringify(query));
      assert.match(res.body.error, /Invalid report date filter/);
    }
  }
});
test("dashboard counts the IST calendar day across UTC and IST midnight", async t => {
  let range;
  mock(t, prisma.employee, "count", async args => { if (args?.where?.uploadedAt) range = args.where.uploadedAt; return 1; });
  mock(t, prisma.employee, "findMany", async () => []);
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-22T18:29:59Z") });
  for (const [now, expected] of [
    ["2026-12-22T18:29:59Z", "2026-12-21T18:30:00Z"],
    ["2026-12-22T18:30:00Z", "2026-12-22T18:30:00Z"],
    ["2026-12-23T00:00:00Z", "2026-12-22T18:30:00Z"],
    ["2026-12-31T19:00:00Z", "2026-12-31T18:30:00Z"],
  ]) {
    t.mock.timers.setTime(new Date(now).getTime());
    const data = await DashboardService.getDashboardStats();
    assert.equal(range.gte.toISOString(), new Date(expected).toISOString());
    assert.equal(range.lt.getTime() - range.gte.getTime(), 86400000);
    assert.equal(data.stats.todayRegistrations, 1);
  }
});
test("both Excel reports freeze the top row and filter every column including data rows", async t => {
  let rows = [employee, employee];
  mock(t, prisma.employee, "findMany", async () => rows);
  mock(t, prisma.updateRequest, "findMany", async () => rows.map(e => ({ id: "u", employeeId: e.id, firstName: e.firstName, surname: e.surname, Employee: e, updateCategory: "MOBILE_NUMBER", updateData: {}, createdAt: e.joiningDate })));
  for (const expectedRows of [3, 1]) {
    for (const buffer of [await ReportService.exportExcel({}, "https://synthetic.invalid"), await ReportService.exportUpdatesExcel({}, "https://synthetic.invalid")]) {
      const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer);
      const ws = wb.worksheets[0];
      assert.equal(ws.views[0].state, "frozen");
      assert.equal(ws.views[0].ySplit, 1);
      const lastColumn = ws.getCell(1, ws.columnCount).address.replace(/1$/, "");
      assert.equal(ws.autoFilter, "A1:" + lastColumn + expectedRows);
      assert.equal(ws.rowCount, expectedRows);
    }
    rows = [];
  }
});

test("admin report portal returns PDF for an isolated slot without exposing a storage link; auth and legacy redirect are preserved", async t => {
  const doc = { id: "one", type: "FORM", slotId: "form_1", employeeId: "e", employee,
    storedFilename: "one.pdf", mimeType: "application/pdf", uploadedAt: new Date(100) };
  const pdf = await PDFDocument.create(); pdf.addPage([123, 300]);
  const bytes = await pdf.save();
  let reads = 0;
  mock(t, prisma.document, "findUnique", async () => doc);
  mock(t, prisma.document, "findMany", async ({where}) => {
    assert.equal(where.id, "one"); return [doc];
  });
  mock(t, StorageService, "getSignedUrl", async () => { reads++; return "https://synthetic.invalid/private"; });
  mock(t, axios, "get", async () => ({ data: bytes }));
  const res = response();
  await controller.downloadReportDocument({ params: { docId: "one" }, query: {format:"pdf"}, user: admin }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.location, undefined);
  assert.equal(res.headers["Cache-Control"], "private, no-store");
  assert.equal(res.headers["Content-Type"], "application/pdf");
  assert.equal((await PDFDocument.load(res.body)).getPage(0).getWidth(), 123);
  const { authenticateToken } = require("../dist/middleware/auth.middleware");
  const unauth = response();
  await authenticateToken({headers:{}}, unauth, () => assert.fail("unauthenticated request reached controller"));
  assert.equal(unauth.statusCode, 401);
  assert.equal(reads, 1);
  mock(t, UserService, "getUserUnitNames", async () => ["Other Site"]);
  const denied = response();
  await controller.downloadReportDocument({ params: {docId:"one"}, query:{format:"pdf"}, user:supervisor }, denied);
  assert.equal(denied.statusCode, 403);
  assert.equal(reads, 1);
});

test("admin Excel uses configured trusted portal, not incoming host, and never includes auth or storage URL", async t => {
  const old = process.env.ADMIN_PORTAL_URL;
  process.env.ADMIN_PORTAL_URL = "https://portal.example.invalid";
  t.after(() => old === undefined ? delete process.env.ADMIN_PORTAL_URL : process.env.ADMIN_PORTAL_URL = old);
  mock(t, prisma.employee, "findMany", async () => [{...employee, documents:[{
    id:"doc", type:"PAN", slotId:"pan_main", originalFilename:"scan.pdf", uploadedAt:new Date(1),
    storedFilename:"private/path"
  }]}]);
  const res = response();
  await controller.exportExcel({query:{}, protocol:"https", get:() => "unexpected.example.invalid"}, res);
  assert.equal(res.statusCode,200);
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(res.body);
  const sheet=workbook.getWorksheet("Employees");
  const link=label=>sheet.getRow(2).getCell(sheet.getRow(1).values.indexOf(label)).value.hyperlink;
  assert.equal(link("PAN DOC"),"https://portal.example.invalid/reports/document/doc");
  assert.equal(link("ALL DOCUMENTS"),"https://portal.example.invalid/reports/document/doc/all");
});

test("IST update report includes exactly the Indian business day, independent of server timezone", async t => {
  const samples = [
    "2026-12-23T18:29:59.999Z", "2026-12-23T18:30:00Z",
    "2026-12-24T18:29:59.999Z", "2026-12-24T18:30:00Z",
  ].map(value => ({createdAt: new Date(value)}));
  mock(t, prisma.updateRequest, "findMany", async ({where}) =>
    samples.filter(row => row.createdAt >= where.createdAt.gte && row.createdAt < where.createdAt.lt));
  const actual = await ReportService.getFilteredUpdateRequests({year:"2026", month:"12", day:"24"});
  assert.deepEqual(actual, samples.slice(1,3));
});
