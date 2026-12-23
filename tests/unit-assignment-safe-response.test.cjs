const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// Load the real service/controller with only synthetic dependencies.
// No Prisma connection, storage, notifications or live HTTP requests.
function load(file, imports) {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, "../src", file), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module, exports: module.exports,
    require(name) {
      assert.ok(Object.hasOwn(imports, name), "Unexpected import: " + name);
      return imports[name];
    },
  }, { filename: file });
  return module.exports;
}
function harness() {
  const user = {
    id: "supervisor", userId: "SUP001", name: "Synthetic Supervisor",
    mobile: "9000000000", active: true, isProtected: false,
    createdAt: new Date(0), updatedAt: new Date(1),
    password: "SYNTHETIC_HASH_NEVER_RETURN", units: [{ unit: { id: "a", name: "Site A" } }],
  };
  const queries = [], actions = [], logs = [];
  const prisma = {
    user: { findUnique: async query => {
      queries.push(query);
      // Prisma selects only explicitly listed fields; include retains scalars.
      if (!query.select) return { ...user };
      return Object.fromEntries(Object.keys(query.select).map(key => [key, user[key]]));
    }},
    userUnit: {
      deleteMany: args => ({ op: "delete", args }),
      createMany: args => ({ op: "create", args }),
    },
    $transaction: async ops => {
      actions.push(...ops);
      user.units = ops[1].args.data.map(({ unitId }) => ({ unit: { id: unitId, name: "Site " + unitId.toUpperCase() } }));
    },
  };
  const { UserService } = load("services/user/user.service.ts", {
    "../../config/prisma": { prisma }, bcryptjs: {},
    "../logging/activity-log.service": { ActivityLogService: { logAction: async data => logs.push(data) } },
  });
  const { assignUnits } = load("controllers/user.controller.ts", {
    "../services/user/user.service": { UserService }, "../config/prisma": { prisma },
  });
  const invoke = async unitIds => {
    const response = { status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    await assignUnits({ params: { id: user.id }, body: { unitIds }, admin: { id: "admin", role: "ADMIN" }, get() {} }, response);
    return response;
  };
  return { invoke, queries, actions, logs, user };
}

test("assignment API excludes password hash while preserving the public response and assignment transaction", async () => {
  const h = harness();
  const response = await h.invoke(["b"]);
  assert.equal(response.code, 200);
  assert.equal(response.body.success, true);
  const data = response.body.data;
  assert.equal(Object.hasOwn(data, "password"), false);
  assert.equal(JSON.stringify(response.body).includes("SYNTHETIC_HASH_NEVER_RETURN"), false);
  for (const key of ["id", "userId", "name", "mobile", "active", "isProtected", "createdAt", "updatedAt"]) {
    assert.equal(data[key], h.user[key]);
  }
  assert.equal(data.units[0].unit.name, "Site B");
  assert.equal(h.actions.length, 2);
  assert.equal(h.actions[0].op, "delete");
  assert.equal(h.actions[1].op, "create");
  assert.equal(h.actions[1].args.data[0].unitId, "b");
  assert.equal(h.logs.length, 1);
  for (const query of h.queries) {
    assert.ok(query.select);
    assert.equal(Object.hasOwn(query.select, "password"), false);
  }
});

test("clearing all unit assignments returns an empty units array and no hash", async () => {
  const h = harness();
  const response = await h.invoke([]);
  assert.equal(response.code, 200);
  assert.equal(response.body.data.units.length, 0);
  assert.equal(Object.hasOwn(response.body.data, "password"), false);
  assert.equal(h.actions[1].args.data.length, 0);
});

test("unchanged assignment does not add an activity log or expose the hash", async () => {
  const h = harness();
  const response = await h.invoke(["a"]);
  assert.equal(response.code, 200);
  assert.equal(Object.hasOwn(response.body.data, "password"), false);
  assert.equal(h.logs.length, 0);
});
