const { test } = require("node:test");
const assert = require("node:assert/strict");
const ExcelJS = require("exceljs");

Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://synthetic:synthetic@127.0.0.1:1/synthetic",
  SUPABASE_URL: "https://synthetic.invalid",
  SUPABASE_SERVICE_KEY: "synthetic-only",
  SUPABASE_BUCKET: "synthetic",
});
const { prisma } = require("../dist/config/prisma");
const { UpdateRequestAdminService } = require("../dist/services/employee/update-request.service");
const { ActivityLogService } = require("../dist/services/logging/activity-log.service");
const { ReportService } = require("../dist/services/reporting/report.service");

function mock(t, obj, key, value) {
  const original = obj[key];
  obj[key] = value;
  t.after(() => { obj[key] = original; });
}

function matches(row, predicate) {
  return Object.entries(predicate).every(([key, condition]) => {
    if (key === "OR") return condition.some(part => matches(row, part));
    if (key === "AND") return condition.every(part => matches(row, part));
    if (typeof condition === "object" && "contains" in condition) {
      const value = row[key] ?? "";
      return condition.mode === "insensitive"
        ? value.toLowerCase().includes(condition.contains.toLowerCase())
        : value.includes(condition.contains);
    }
    return row[key] === condition;
  });
}

test("Update Requests search matches names across fields, preserving filters, codes and pagination", async t => {
  const rows = [
    { id: "a", firstName: "Ravi Kumar", surname: "Sharma", employeeCode: "EMP001", status: "PENDING", updateCategory: "BANK_DETAILS" },
    { id: "b", firstName: "Ravi", surname: "Sharma", employeeCode: "EMP002", status: "PENDING", updateCategory: "BANK_DETAILS" },
    { id: "c", firstName: "Ravi", surname: "Sharma", employeeCode: "EMP003", status: "APPROVED", updateCategory: "BANK_DETAILS" },
    { id: "d", firstName: "Ravi", surname: "Sharma", employeeCode: "EMP004", status: "PENDING", updateCategory: "MOBILE_NUMBER" },
    { id: "e", firstName: "Ravi", surname: "Patel", employeeCode: "EMP005", status: "PENDING", updateCategory: "BANK_DETAILS" },
  ];
  mock(t, prisma.updateRequest, "count", async ({ where }) => rows.filter(row => matches(row, where)).length);
  mock(t, prisma.updateRequest, "findMany", async ({ where, skip, take, orderBy }) => {
    assert.deepEqual(orderBy, { createdAt: "desc" });
    return rows.filter(row => matches(row, where)).slice(skip, skip + take);
  });
  const filters = { status: "PENDING", category: "BANK_DETAILS" };
  for (const [search, expected] of [
    ["Ravi Sharma", ["a", "b"]],
    ["  ravi   KUMAR  sharma ", ["a"]],
    ["Sharma Ravi", ["a", "b"]],
    ["EMP002", ["b"]],
    ["Ravi", ["a", "b", "e"]],
    ["Ravi Missing", []],
    ["   ", ["a", "b", "e"]],
    ["ALL", []],
  ]) {
    const result = await UpdateRequestAdminService.getUpdateRequests({ ...filters, search });
    assert.deepEqual(result.requests.map(row => row.id), expected, search);
    assert.equal(result.total, expected.length);
  }
  const page = await UpdateRequestAdminService.getUpdateRequests({ ...filters, search: "Ravi Sharma" }, 2, 1);
  assert.equal(page.total, 2);
  assert.equal(page.pages, 2);
  assert.equal(page.currentPage, 2);
  assert.deepEqual(page.requests.map(row => row.id), ["b"]);
});

test("approved bank updates clear an explicitly empty MICR, preserve an omitted MICR and retain nonempty values", async t => {
  let payload;
  let employee;
  let request;
  mock(t, ActivityLogService, "logAction", async () => {});
  mock(t, prisma, "$transaction", async fn => fn({
    updateRequest: {
      findUnique: async () => request,
      update: async ({ data }) => ({ ...request, ...data }),
    },
    employee: { update: async ({ where, data }) => {
      assert.equal(where.id, "employee");
      payload = data;
      Object.assign(employee, data);
      return employee;
    }},
    updateDocument: { findMany: async () => [] },
  }));
  for (const [fields, expected] of [
    [{ micr: null }, null],
    [{ micr: "" }, null],
    [{ micr: "   " }, null],
    [{ micr: "123456789" }, "123456789"],
    [{}, "old-micr"],
  ]) {
    employee = { id: "employee", accountNumber: "old-account", micr: "old-micr" };
    request = { id: "request", employeeId: employee.id, firstName: "Synthetic", surname: "Employee",
      status: "PENDING", updateCategory: "BANK_DETAILS",
      updateData: { accountNumber: "new-account", ...fields } };
    const result = await UpdateRequestAdminService.acceptUpdateRequest(request.id, { id: "admin", role: "ADMIN" });
    assert.equal(result.status, "APPROVED");
    assert.equal(employee.accountNumber, "new-account");
    assert.equal(employee.micr, expected);
    assert.equal(Object.hasOwn(payload, "micr"), Object.hasOwn(fields, "micr"));
  }
});

const uuid = "11111111-1111-4111-8111-111111111111";
const doc = (id, type, slotId, originalFilename = "scan.pdf", at = 1) =>
  ({ id, type, slotId, originalFilename, uploadedAt: new Date(at) });

test("Excel numbered document links use explicit slots and generated slot suffixes, including Other Update aliases", async t => {
  const samples = [
    { documents: [doc("form2", "FORM", "form_2")] },
    { documents: [doc("other3", "OTHER", null, "SYNTHETIC_EMPLOYEE_OTHER_OTHER_3_123_" + uuid + ".pdf")] },
    { documents: [doc("alias2", "OTHER", "other_2"), doc("alias4", "OTHER", "other_4"), doc("alias5", "OTHER", null, "SYNTHETIC_OTHER_OTHER_5_123_" + uuid + ".pdf")] },
    { documents: [doc("explicit3", "FORM", "form_3", "REG_FORM_1_" + uuid + ".pdf"), doc("generated2", "FORM", null, "REG_FORM_2_" + uuid + ".pdf")] },
    { documents: [doc("legacy2", "FORM", null, "scan2.pdf", 20), doc("legacy1", "FORM", null, "scan1.pdf", 10)] },
    { documents: [doc("legacy", "FORM", null, "scan.pdf", 10), doc("exact2", "FORM", "form_2", "scan.pdf", 20), doc("duplicate2", "FORM", "form_2", "scan.pdf", 30)] },
    { documents: [doc("invalid", "OTHER", "form_1"), doc("exact3", "OTHER", "others_3", "scan.pdf")] },
    { documents: [doc("aadhaar", "AADHAAR", "aadhaar_front"), doc("pan", "PAN", "pan_main")] },
    { documents: [doc("old-form3", "FORM", null, "SYNTHETIC_FORM_3_123456789.pdf"), doc("old-other2", "OTHER", null, "SYNTHETIC_OTHERS_2_123456789.pdf")] },
    { documents: [doc("inferred1", "FORM", null, "REG_FORM_1_" + uuid + ".pdf"), doc("explicit1", "FORM", "form_1"), doc("legacy2", "FORM", null, "scan.pdf")] },
  ].map((sample, index) => ({ id: "employee-" + index, firstName: "Synthetic", surname: "Employee", status: "APPROVED", ...sample }));
  const original = structuredClone(samples);
  mock(t, prisma.employee, "findMany", async () => samples);
  const buffer = await ReportService.exportExcel({}, "https://synthetic.invalid");
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);
  const sheet = workbook.getWorksheet("Employees");
  const headers = sheet.getRow(1).values;
  const value = (row, label) => sheet.getRow(row).getCell(headers.indexOf(label)).value;
  const expectLink = (row, label, id) => {
    const actual = value(row, label);
    if (!id) assert.equal(actual, "Not Uploaded", label);
    else assert.equal(actual.hyperlink, "https://synthetic.invalid/reports/document/" + id + "/download", label);
  };
  const expected = [
    [null, "form2", null, null, null, null],
    [null, null, null, null, null, "other3"],
    [null, null, null, null, "alias2", null],
    [null, "generated2", "explicit3", null, null, null],
    ["legacy1", "legacy2", null, null, null, null],
    ["legacy", "exact2", null, null, null, null],
    [null, null, null, null, null, "exact3"],
    [null, null, null, null, null, null],
    [null, null, "old-form3", null, "old-other2", null],
    ["explicit1", "legacy2", null, null, null, null],
  ];
  expected.forEach((row, n) => row.forEach((id, i) =>
    expectLink(n + 2, ["FORM 1 DOC", "FORM 2 DOC", "FORM 3 DOC", "OTHER 1 DOC", "OTHER 2 DOC", "OTHER 3 DOC"][i], id)));
  expectLink(9, "AADHAAR DOC", "aadhaar");
  expectLink(9, "PAN DOC", "pan");
  assert.equal(value(4, "ALL DOCUMENTS").hyperlink, "https://synthetic.invalid/reports/document/alias2/all/download");
  assert.deepEqual(samples, original, "export must not mutate employee documents");
});
