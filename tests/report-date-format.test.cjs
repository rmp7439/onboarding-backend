const { test } = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
const { prisma } = require("../dist/config/prisma");
const { ReportService } = require("../dist/services/reporting/report.service");
const joiningDate = new Date("2026-12-22T00:00:00.000Z");
const dateOfBirth = new Date("2000-02-29T00:00:00.000Z");
const uploadedAt = new Date("2026-12-22T20:15:16.000Z");
const employee = {id:"synthetic", firstName:"Test", surname:"User", joiningDate,dateOfBirth,uploadedAt,documents:[]};
const request = {id:"synthetic-update", employeeId:"synthetic", firstName:"Test", surname:"User", updateCategory:"AADHAR_DETAILS", createdAt:uploadedAt, status:"PENDING", Employee:employee, updateData:{dob:"2000-02-29", description:"Keep 2026-12-22 as text"}};
async function cells(bytes, sheetName) {
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(bytes);
  const sheet = workbook.getWorksheet(sheetName);
  const headers = sheet.getRow(1).values;
  return key => sheet.getRow(2).getCell(headers.indexOf(key));
}
test("employee export retains real Excel date values and uses hyphenated formats", async t => {
  const previous = prisma.employee.findMany; t.after(() => { prisma.employee.findMany = previous; });
  prisma.employee.findMany = async () => [employee];
  const cell = await cells(await ReportService.exportExcel({}, "https://example.invalid"), "Employees");
  assert.equal(cell("Nominee DOB").numFmt, "dd-mm-yyyy");
  assert.equal(cell("Nominee DOB").value ?? "", "");
  for (const [key, value] of [["DOJ",joiningDate], ["DOB",dateOfBirth], ["APPLICATION DATE",new Date("2026-12-23T01:45:16.000Z")]]) {
    assert.deepEqual(cell(key).value, value);
    assert.equal(cell(key).numFmt, key === "APPLICATION DATE" ? "dd-mm-yyyy hh:mm:ss" : "dd-mm-yyyy");
  }
});
test("update export uses real dates, retains times and only formats named date fields", async t => {
  const previous = prisma.updateRequest.findMany; t.after(() => { prisma.updateRequest.findMany = previous; });
  prisma.updateRequest.findMany = async () => [request];
  const cell = await cells(await ReportService.exportUpdatesExcel({}, "https://example.invalid"), "Update Requests");
  assert.deepEqual(cell("DOJ").value, joiningDate);
  assert.equal(cell("DOJ").numFmt, "dd-mm-yyyy");
  assert.deepEqual(cell("SUBMITTED DATE").value, new Date("2026-12-23T01:45:16.000Z"));
  assert.equal(cell("SUBMITTED DATE").numFmt, "dd-mm-yyyy hh:mm:ss");
  assert.deepEqual(JSON.parse(cell("DETAILS").value), {dob:"29-02-2000", description:request.updateData.description});
  assert.equal(request.updateData.dob, "2000-02-29");
});

test("single and bulk PDFs render hyphenated dates", {skip: require("node:child_process").spawnSync("pdftotext", ["-v"]).error ? "pdftotext not installed" : false}, async t => {
  const previous = [prisma.employee.findUnique, prisma.employee.findMany, prisma.updateRequest.findUnique, prisma.updateRequest.findMany];
  t.after(() => { [prisma.employee.findUnique, prisma.employee.findMany, prisma.updateRequest.findUnique, prisma.updateRequest.findMany] = previous; });
  prisma.employee.findUnique = async () => employee;
  prisma.employee.findMany = async () => [employee];
  prisma.updateRequest.findUnique = async () => request;
  prisma.updateRequest.findMany = async () => [request];
  const extract = buffer => {
    const result = require("node:child_process").spawnSync("pdftotext", ["-", "-"], {input:buffer, encoding:"utf8"});
    assert.equal(result.status, 0, result.stderr); return result.stdout;
  };
  for (const buffer of [await ReportService.generateEmployeePdf("e","https://example.invalid"), await ReportService.generateBulkPdf({}, "https://example.invalid")]) {
    const text = extract(buffer);
    assert.match(text, /Joining Date: 22-12-2026/);
    assert.match(text, /Date of Birth: 29-02-2000/);
  }
  for (const buffer of [await ReportService.generateUpdatePdf("r","https://example.invalid"), await ReportService.generateUpdatesBulkPdf({}, "https://example.invalid")]) {
    const text = extract(buffer);
    assert.match(text, /Joining Date:\s*22-12-2026/);
    assert.match(text, /Submitted On:\s*23-12-2026 01:45:16 IST/);
    assert.match(text, /dob:\s*29-02-2000/);
  }
});
