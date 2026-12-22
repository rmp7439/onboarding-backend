const { test } = require("node:test");
const assert = require("node:assert/strict");
const { classify, listObjects } = require("../scripts/audit-supabase-documents.cjs");
const now = Date.parse("2026-12-22T00:00:00Z");
const file = (name, overrides = {}) => ({ path: "employees/e/documents/" + name, size: 5, createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z", ...overrides });
test("protects live references, staging, receipts, recent files and unknown metadata", () => {
  const objects = [file("live"), file("staged"), file("receipt"), file("recent", { updatedAt: "2026-12-21T00:00:00Z" }), file("unknown", { size: null }), file("old"), file("scope", {path:"employees/e/unknown/a"})];
  const result = classify(objects, { live: [objects[0].path, objects[1].path, "employees/missing/documents/a"], receipts: [objects[2].path] }, now);
  assert.deepEqual(result.candidates, [objects[5]]);
  assert.equal(result.counts.candidateBytes, 5);
  assert.equal(result.counts.protected, 2);
  assert.equal(result.counts.cleanupReceipt, 1);
  assert.equal(result.counts.recentOrUnknown, 2);
  assert.deepEqual(result.missing, ["employees/missing/documents/a"]);
});
test("lists nested folders and all pages, and fails closed on duplicate entries", async () => {
  const folders = [{ name: "e", id: null, metadata: null }];
  const files = Array.from({length: 101}, (_,i) => ({name: String(i), id: String(i), metadata: {size:1}}));
  const bucket = {list: async (prefix, opts) => ({data: (prefix === "employees" ? folders : files).slice(opts.offset, opts.offset + opts.limit)})};
  assert.equal((await listObjects(bucket)).length, 101);
  await assert.rejects(listObjects({ list: async () => ({data: files.slice(0,100)}) }), /Duplicate/);
});
