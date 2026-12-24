const { test } = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");

// This suite never contacts a real database or storage service.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic";
const { prisma } = require("../dist/config/prisma");
const { ReportService } = require("../dist/services/reporting/report.service");

const sample = {
  id: "synthetic-employee", employeeCode: "SYN-001", firstName: "Synthetic",
  status: "APPROVED",
  permanentAddress: "Village Example, Example City, Example State 123456",
  city: "Example City", state: "Example State", pinCode: "123456",
  permanentPoliceStation: "Example Station",
  currentAddress: "Room 7, Sample City, Sample State 654321",
  currentCity: "Sample City", currentState: "Sample State", currentPinCode: "654321",
  documents: [{ id: "synthetic-doc", type: "AADHAAR", originalFilename: "sample.pdf" }],
  uploadedAt: new Date("2026-01-01T00:00:00Z"),
};

async function exportRows(t, employees) {
  const original = prisma.employee.findMany;
  t.after(() => { prisma.employee.findMany = original; });
  prisma.employee.findMany = async () => employees;
  const buffer = await ReportService.exportExcel({}, "https://example.invalid");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Employees");
  const headers = sheet.getRow(1).values.slice(1);
  const columns = Object.fromEntries(headers.map((header, index) => [header, index + 1]));
  return { headers, value: (row, header) => sheet.getRow(row).getCell(columns[header]).value };
}

test("address columns use saved address fields, not appended city/state/PIN", async t => {
  const original = structuredClone(sample);
  const { value } = await exportRows(t, [sample, {
    ...sample, id: "synthetic-2", permanentAddress: "", currentAddress: null,
    permanentPoliceStation: null, currentCity: "", currentState: null, currentPinCode: null,
  }, {
    ...sample, id: "synthetic-3",
    permanentAddress: "House 21, Sample Road",
    currentAddress: "Room 9",
  }]);
  assert.equal(value(2, "PERMANENT ADD FULL"), sample.permanentAddress);
  assert.equal(value(2, "LOCAL ADD FULL"), sample.currentAddress);
  assert.equal(value(2, "PERMANENT ADD CITY"), sample.city);
  assert.equal(value(2, "PERMANENT ADD STATE"), sample.state);
  assert.equal(value(2, "PERMANENT ADD PINCODE"), sample.pinCode);
  assert.equal(value(2, "LOCAL ADD CITY"), sample.currentCity);
  assert.equal(value(2, "LOCAL ADD STATE"), sample.currentState);
  assert.equal(value(2, "LOCAL ADD PINCODE"), sample.currentPinCode);
  for (const header of ["PERMANENT ADD FULL", "LOCAL ADD FULL", "PERMANENT ADD POLICE STATION", "LOCAL ADD CITY", "LOCAL ADD STATE", "LOCAL ADD PINCODE"]) {
    assert.equal(value(3, header) ?? "", "", header);
  }
  assert.equal(value(3, "PERMANENT ADD CITY"), sample.city);
  assert.equal(value(4, "PERMANENT ADD FULL"), "House 21, Sample Road");
  assert.equal(value(4, "LOCAL ADD FULL"), "Room 9");
  assert.deepEqual(sample, original);
});

test("police station appears exactly between permanent city and state, and unrelated columns retain their data", async t => {
  const { headers, value } = await exportRows(t, [sample]);
  const idx = headers.indexOf("PERMANENT ADD FULL");
  assert.deepEqual(headers.slice(idx, idx + 5), [
    "PERMANENT ADD FULL", "PERMANENT ADD CITY", "PERMANENT ADD POLICE STATION",
    "PERMANENT ADD STATE", "PERMANENT ADD PINCODE",
  ]);
  assert.equal(headers.filter(h => h === "PERMANENT ADD POLICE STATION").length, 1);
  assert.equal(value(2, "PERMANENT ADD POLICE STATION"), sample.permanentPoliceStation);
  assert.equal(value(2, "EMPCODE"), sample.employeeCode);
  assert.equal(value(2, "APPLICATION NO"), sample.id);
  assert.equal(value(2, "AADHAAR DOC").hyperlink, "https://example.invalid/reports/document/synthetic-doc");
  assert.equal(value(2, "ALL DOCUMENTS").hyperlink, "https://example.invalid/reports/document/synthetic-doc/all");
  assert.deepEqual(value(2, "APPLICATION DATE"), new Date(sample.uploadedAt.getTime() + 19800000));
});
