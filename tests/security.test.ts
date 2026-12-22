import test, { describe, before, after, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import axios from "axios";
import { PDFDocument } from "pdf-lib";

let server: http.Server;
let baseUrl: string;
let prisma: typeof import("../src/config/prisma").prisma;
let UserService: typeof import("../src/services/user/user.service").UserService;
let StorageService: typeof import("../src/services/storage/storage.service").StorageService;
let AuthService: typeof import("../src/services/auth/auth.service").AuthService;
let EmployeeService: typeof import("../src/services/employee/employee.service").EmployeeService;

let jwtSecret: string;
let adminToken: string;
let superAdminToken: string;
let devToken: string;
let supervisorToken: string;
let employeeRoleToken: string;
let samplePdfBuffer: Buffer;

const defaultAdmins: Record<string, any> = {
  "admin-1": { id: "admin-1", name: "Admin", username: "admin", role: "ADMIN", active: true },
  "sa-1": { id: "sa-1", name: "Super Admin", username: "sa", role: "SUPER_ADMIN", active: true },
  "dev-1": { id: "dev-1", name: "Dev", username: "dev", role: "DEV", active: true },
};

const defaultUsers: Record<string, any> = {
  "sup-1": { id: "sup-1", userId: "FM-1001", name: "Field Manager", mobile: "9876543210", active: true },
};

// Plain-object Prisma stub so node:test mock.method() sees real own function descriptors
// instead of Prisma v6's Proxy-based model delegates.
const prismaStub = {
  admin: {
    findUnique: async (args: any): Promise<any> => {
      const id = args?.where?.id;
      return id ? defaultAdmins[id] ?? null : null;
    },
    findFirst: async (..._args: any[]): Promise<any> => null,
    findMany: async (..._args: any[]): Promise<any[]> => Object.values(defaultAdmins),
    count: async (..._args: any[]): Promise<number> => Object.keys(defaultAdmins).length,
    create: async (args: any): Promise<any> => args?.data,
    update: async (args: any): Promise<any> => args?.data,
  },
  employee: {
    findMany: async (..._args: any[]): Promise<any[]> => [],
    findUnique: async (..._args: any[]): Promise<any> => null,
  },
  document: {
    findUnique: async (..._args: any[]): Promise<any> => null,
    findMany: async (..._args: any[]): Promise<any[]> => [],
  },
  user: {
    findUnique: async (args: any): Promise<any> => {
      const id = args?.where?.id;
      return id ? defaultUsers[id] ?? null : null;
    },
  },
};

before(async () => {
  // Set required environment variables and globalThis.prisma BEFORE dynamically importing app/config
  jwtSecret = process.env.JWT_SECRET || "test-jwt-secret";
  process.env.DATABASE_URL =
    process.env.DATABASE_URL || "postgresql://test:test@localhost:5432/test";
  process.env.JWT_SECRET = jwtSecret;
  process.env.NODE_ENV = "test";
  process.env.SUPABASE_URL =
    process.env.SUPABASE_URL || "https://test.supabase.co";
  process.env.SUPABASE_SERVICE_KEY =
    process.env.SUPABASE_SERVICE_KEY || "test-service-key";
  process.env.SUPABASE_BUCKET = process.env.SUPABASE_BUCKET || "test-bucket";

  (globalThis as any).prisma = prismaStub;

  const [
    appModule,
    prismaModule,
    userServiceModule,
    storageServiceModule,
    authServiceModule,
    employeeServiceModule,
  ] = await Promise.all([
    import("../src/app"),
    import("../src/config/prisma"),
    import("../src/services/user/user.service"),
    import("../src/services/storage/storage.service"),
    import("../src/services/auth/auth.service"),
    import("../src/services/employee/employee.service"),
  ]);

  prisma = prismaModule.prisma;
  UserService = userServiceModule.UserService;
  StorageService = storageServiceModule.StorageService;
  AuthService = authServiceModule.AuthService;
  EmployeeService = employeeServiceModule.EmployeeService;

  const signToken = (payload: Record<string, unknown>) =>
    jwt.sign(payload, jwtSecret, { expiresIn: "1h", algorithm: "HS256" });

  adminToken = signToken({ id: "admin-1", name: "Admin", username: "admin", role: "ADMIN", accountType: "ADMIN" });
  superAdminToken = signToken({ id: "sa-1", name: "Super Admin", username: "sa", role: "SUPER_ADMIN", accountType: "ADMIN" });
  devToken = signToken({ id: "dev-1", name: "Dev", username: "dev", role: "DEV", accountType: "ADMIN" });
  supervisorToken = signToken({ id: "sup-1", mobile: "9876543210", role: "SUPERVISOR", accountType: "USER" });
  employeeRoleToken = signToken({ id: "emp-1", mobile: "9999999999", role: "EMPLOYEE" });

  const pdf = await PDFDocument.create();
  pdf.addPage([200, 200]);
  samplePdfBuffer = Buffer.from(await pdf.save());

  server = http.createServer(appModule.default);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  assert(addr && typeof addr === "object");
  baseUrl = `http://127.0.0.1:${addr.port}/api`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
  delete (globalThis as any).prisma;
});

afterEach(() => {
  mock.restoreAll();
});

describe("Security: EmployeeService.assertSupervisorAccess()", () => {
  test("allows ADMIN, SUPER_ADMIN, and DEV even when unit is missing", async () => {
    await assert.doesNotReject(() =>
      EmployeeService.assertSupervisorAccess({ id: "a1", role: "ADMIN" }, null),
    );
    await assert.doesNotReject(() =>
      EmployeeService.assertSupervisorAccess({ id: "s1", role: "SUPER_ADMIN" }, undefined),
    );
    await assert.doesNotReject(() =>
      EmployeeService.assertSupervisorAccess({ id: "d1", role: "DEV" }, ""),
    );
  });

  test("allows SUPERVISOR when employee unit is assigned", async () => {
    mock.method(UserService, "getUserUnitNames", async () => ["Unit A"]);
    await assert.doesNotReject(() =>
      EmployeeService.assertSupervisorAccess({ id: "sup-1", role: "SUPERVISOR" }, "Unit A"),
    );
  });

  test("denies SUPERVISOR when unit is missing, blank, or unassigned", async () => {
    mock.method(UserService, "getUserUnitNames", async () => ["Unit A"]);
    await assert.rejects(
      () => EmployeeService.assertSupervisorAccess({ id: "sup-1", role: "SUPERVISOR" }, null),
      (err: any) => err.statusCode === 403,
    );
    await assert.rejects(
      () => EmployeeService.assertSupervisorAccess({ id: "sup-1", role: "SUPERVISOR" }, "   "),
      (err: any) => err.statusCode === 403,
    );
    await assert.rejects(
      () => EmployeeService.assertSupervisorAccess({ id: "sup-1", role: "SUPERVISOR" }, "Unit B"),
      (err: any) => err.statusCode === 403,
    );
  });

  test("denies missing user or unauthorized role safely (fail-closed)", async () => {
    await assert.rejects(
      () => EmployeeService.assertSupervisorAccess(undefined, "Unit A"),
      (err: any) => err.statusCode === 403,
    );
    await assert.rejects(
      () => EmployeeService.assertSupervisorAccess({ id: "e1", role: "EMPLOYEE" }, "Unit A"),
      (err: any) => err.statusCode === 403,
    );
  });
});

describe("Security: Authentication & RBAC on all 5 Report Endpoints", () => {
  const protectedPaths = [
    "/reports/employees",
    "/reports/employee/emp-1",
    "/reports/export/excel",
    "/reports/document/doc-1/download",
    "/reports/document/doc-1/all/download",
  ];

  for (const path of protectedPaths) {
    test(`rejects unauthenticated GET ${path} with 401`, async () => {
      const res = await fetch(`${baseUrl}${path}`, { redirect: "manual" });
      assert.equal(res.status, 401);
    });

    test(`rejects EMPLOYEE role on GET ${path} with 403`, async () => {
      const res = await fetch(`${baseUrl}${path}`, {
        headers: { Authorization: `Bearer ${employeeRoleToken}` },
        redirect: "manual",
      });
      assert.equal(res.status, 403);
    });
  }
});

describe("Security: GET /reports/employees", () => {
  test("combines date filters with supervisor unit restrictions", async () => {
    mock.method(UserService, "getUserUnitNames", async () => ["Unit A"]);
    let capturedWhere: any;
    mock.method(prisma.employee, "findMany", (async (args: any) => {
      capturedWhere = args?.where;
      return [{ id: "emp-a", firstName: "Alice", surname: "Doe", unit: "Unit A", documents: [] }];
    }) as any);

    const res = await fetch(`${baseUrl}/reports/employees?year=2026&month=5&day=10`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(capturedWhere.unit, { in: ["Unit A"] });
    assert.ok(capturedWhere.joiningDate?.gte instanceof Date);
    assert.ok(capturedWhere.joiningDate?.lt instanceof Date);
  });

  test("prevents supervisor cross-unit and cross-userId IDOR", async () => {
    mock.method(UserService, "getUserUnitNames", async () => ["Unit A"]);

    const resUnit = await fetch(`${baseUrl}/reports/employees?unit=Unit%20B`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(resUnit.status, 403);

    const resUser = await fetch(`${baseUrl}/reports/employees?userId=other-sup`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(resUser.status, 403);
  });

  test("returns empty scoped query for supervisor with no assigned units", async () => {
    mock.method(UserService, "getUserUnitNames", async () => []);
    let capturedWhere: any;
    mock.method(prisma.employee, "findMany", (async (args: any) => {
      capturedWhere = args?.where;
      return [];
    }) as any);

    const res = await fetch(`${baseUrl}/reports/employees`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(capturedWhere.unit, { in: [] });
    const body = (await res.json()) as any;
    assert.deepEqual(body.data, []);
  });

  test("allows authorized admin to query any unit", async () => {
    let capturedWhere: any;
    mock.method(prisma.employee, "findMany", (async (args: any) => {
      capturedWhere = args?.where;
      return [{ id: "emp-b", firstName: "Bob", surname: "Smith", unit: "Unit B", documents: [] }];
    }) as any);

    const res = await fetch(`${baseUrl}/reports/employees?unit=Unit%20B`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.status, 200);
    assert.equal(capturedWhere.unit, "Unit B");
  });
});

describe("Security: GET /reports/employee/:id", () => {
  test("prevents supervisor IDOR for unassigned unit, missing unit, or no assigned units", async () => {
    mock.method(UserService, "getUserUnitNames", async () => ["Unit A"]);
    mock.method(prisma.employee, "findUnique", (async () => ({
      id: "emp-b",
      firstName: "Bob",
      surname: "Smith",
      unit: "Unit B",
      documents: [],
    })) as any);

    const resUnassigned = await fetch(`${baseUrl}/reports/employee/emp-b`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(resUnassigned.status, 403);

    mock.restoreAll();
    mock.method(UserService, "getUserUnitNames", async () => ["Unit A"]);
    mock.method(prisma.employee, "findUnique", (async () => ({
      id: "emp-null",
      firstName: "Null",
      surname: "Unit",
      unit: null,
      documents: [],
    })) as any);

    const resMissingUnit = await fetch(`${baseUrl}/reports/employee/emp-null`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(resMissingUnit.status, 403);

    mock.restoreAll();
    mock.method(UserService, "getUserUnitNames", async () => []);
    mock.method(prisma.employee, "findUnique", (async () => ({
      id: "emp-a",
      firstName: "Alice",
      surname: "Doe",
      unit: "Unit A",
      documents: [],
    })) as any);

    const resNoUnits = await fetch(`${baseUrl}/reports/employee/emp-a`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(resNoUnits.status, 403);
  });

  test("allows supervisor for assigned unit and allows SUPER_ADMIN/DEV for any unit", async () => {
    mock.method(UserService, "getUserUnitNames", async () => ["Unit A"]);
    mock.method(prisma.employee, "findUnique", (async () => ({
      id: "emp-a",
      firstName: "Alice",
      surname: "Doe",
      unit: "Unit A",
      documents: [],
    })) as any);

    const resSup = await fetch(`${baseUrl}/reports/employee/emp-a`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(resSup.status, 200);

    const resSA = await fetch(`${baseUrl}/reports/employee/emp-a`, {
      headers: { Authorization: `Bearer ${superAdminToken}` },
    });
    assert.equal(resSA.status, 200);

    const resDev = await fetch(`${baseUrl}/reports/employee/emp-a`, {
      headers: { Authorization: `Bearer ${devToken}` },
    });
    assert.equal(resDev.status, 200);
  });
});

describe("Security: GET /reports/export/excel", () => {
  test("prevents supervisor IDOR for unassigned unit", async () => {
    mock.method(UserService, "getUserUnitNames", async () => ["Unit A"]);
    const res = await fetch(`${baseUrl}/reports/export/excel?unit=Unit%20B`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(res.status, 403);
  });

  test("scopes supervisor with no assigned units to empty set on Excel export", async () => {
    mock.method(UserService, "getUserUnitNames", async () => []);
    let capturedWhere: any;
    mock.method(prisma.employee, "findMany", (async (args: any) => {
      capturedWhere = args?.where;
      return [];
    }) as any);

    const res = await fetch(`${baseUrl}/reports/export/excel?year=2026`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(res.status, 200);
    assert.deepEqual(capturedWhere.unit, { in: [] });
    assert.ok(capturedWhere.joiningDate?.gte instanceof Date);
    assert.match(
      res.headers.get("content-type") || "",
      /spreadsheetml\.sheet/,
    );
  });

  test("allows authorized admin to export Excel report", async () => {
    mock.method(prisma.employee, "findMany", (async () => []) as any);
    const res = await fetch(`${baseUrl}/reports/export/excel?unit=Unit%20B`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.status, 200);
    assert.match(
      res.headers.get("content-type") || "",
      /spreadsheetml\.sheet/,
    );
  });
});

describe("Security: GET /reports/document/:docId/download", () => {
  test("prevents supervisor IDOR for unassigned unit and supervisor with no units", async () => {
    mock.method(UserService, "getUserUnitNames", async () => []);
    mock.method(prisma.document, "findUnique", (async () => ({
      id: "doc-b",
      employeeId: "emp-b",
      type: "AADHAAR",
      storedFilename: "employees/emp-b/doc.pdf",
      employee: { id: "emp-b", firstName: "Bob", surname: "Smith", unit: "Unit B" },
    })) as any);

    const res = await fetch(`${baseUrl}/reports/document/doc-b/download`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
      redirect: "manual",
    });
    assert.equal(res.status, 403);
  });

  test("allows authorized admin and assigned supervisor to download document", async () => {
    mock.method(UserService, "getUserUnitNames", async () => ["Unit B"]);
    mock.method(prisma.document, "findUnique", (async () => ({
      id: "doc-b",
      employeeId: "emp-b",
      type: "PAN",
      storedFilename: "employees/emp-b/pan.pdf",
      employee: { id: "emp-b", firstName: "Bob", surname: "Smith", unit: "Unit B" },
    })) as any);
    mock.method(prisma.document, "findMany", (async () => [
      { id: "doc-b", storedFilename: "employees/emp-b/pan.pdf" },
    ]) as any);
    mock.method(StorageService, "getSignedUrl", async () => "https://storage.example/signed.pdf");

    const resAdmin = await fetch(`${baseUrl}/reports/document/doc-b/download`, {
      headers: { Authorization: `Bearer ${adminToken}` },
      redirect: "manual",
    });
    assert.equal(resAdmin.status, 302);
    assert.equal(resAdmin.headers.get("location"), "https://storage.example/signed.pdf");

    const resSup = await fetch(`${baseUrl}/reports/document/doc-b/download`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
      redirect: "manual",
    });
    assert.equal(resSup.status, 302);
  });
});

describe("Security: GET /reports/document/:docId/all/download", () => {
  test("prevents supervisor IDOR for unassigned unit and supervisor with no units", async () => {
    mock.method(UserService, "getUserUnitNames", async () => []);
    mock.method(prisma.document, "findUnique", (async () => ({
      id: "doc-b",
      employeeId: "emp-b",
      type: "AADHAAR",
      storedFilename: "employees/emp-b/doc.pdf",
      employee: { id: "emp-b", firstName: "Bob", surname: "Smith", unit: "Unit B" },
    })) as any);

    const res = await fetch(`${baseUrl}/reports/document/doc-b/all/download`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
      redirect: "manual",
    });
    assert.equal(res.status, 403);
  });

  test("allows authorized admin and assigned supervisor to download merged ALL PDF", async () => {
    mock.method(UserService, "getUserUnitNames", async () => ["Unit B"]);
    mock.method(prisma.document, "findUnique", (async () => ({
      id: "doc-b",
      employeeId: "emp-b",
      type: "PAN",
      storedFilename: "employees/emp-b/pan.pdf",
      mimeType: "application/pdf",
      employee: { id: "emp-b", firstName: "Bob", surname: "Smith", unit: "Unit B" },
    })) as any);
    mock.method(prisma.document, "findMany", (async () => [
      { id: "doc-b", storedFilename: "employees/emp-b/pan.pdf", mimeType: "application/pdf" },
    ]) as any);
    mock.method(StorageService, "getSignedUrl", async () => "https://storage.example/pan.pdf");
    mock.method(axios, "get", (async () => ({ data: samplePdfBuffer })) as any);

    const resAdmin = await fetch(`${baseUrl}/reports/document/doc-b/all/download`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(resAdmin.status, 200);
    assert.equal(resAdmin.headers.get("content-type"), "application/pdf");

    const resSup = await fetch(`${baseUrl}/reports/document/doc-b/all/download`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(resSup.status, 200);
    assert.equal(resSup.headers.get("content-type"), "application/pdf");
  });
});

describe("Security: Fixed Employee OTP Removal & Password Login Preservation", () => {
  test("rejects POST /api/employee/auth/login with fixed OTP 123456", async () => {
    const res = await fetch(`${baseUrl}/employee/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mobile: "9876543210", otp: "123456" }),
    });
    assert.equal(res.status, 403);
    const body = (await res.json()) as any;
    assert.equal(body.success, false);
  });

  test("AuthService.employeeLogin rejects fixed OTP directly", async () => {
    await assert.rejects(
      () => AuthService.employeeLogin("9876543210", "123456"),
      (err: any) => err.statusCode === 403,
    );
  });

  test("preserves existing User ID + password login flow on POST /api/auth/login", async () => {
    const hashedPassword = await bcrypt.hash("SecretPass123", 4);
    mock.method(prisma.user, "findUnique", (async () => ({
      id: "sup-1",
      userId: "FM-1001",
      name: "Field Manager",
      mobile: "9876543210",
      password: hashedPassword,
      active: true,
    })) as any);

    const res = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "FM-1001", password: "SecretPass123" }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.equal(body.success, true);
    assert.ok(body.data.token);
    assert.equal(body.data.user.userId, "FM-1001");
  });

  test("preserves existing Admin username + password login flow on POST /api/auth/login", async () => {
    const hashedPassword = await bcrypt.hash("AdminPass123", 4);
    mock.method(prisma.admin, "findFirst", (async () => ({
      id: "admin-1",
      username: "admin",
      name: "Admin User",
      role: "ADMIN",
      password: hashedPassword,
      active: true,
    })) as any);

    const res = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin", password: "AdminPass123" }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as any;
    assert.equal(body.success, true);
    assert.ok(body.data.token);
    assert.equal(body.data.user.username, "admin");
    assert.equal(body.data.user.role, "ADMIN");
  });
});

describe("Security: Live Account Status, Live Role & JWT Verification", () => {
  test("rejects disabled admin with existing valid JWT (401)", async () => {
    mock.method(prisma.admin, "findUnique", (async () => ({
      id: "admin-1",
      name: "Admin",
      username: "admin",
      role: "ADMIN",
      active: false,
    })) as any);

    const res = await fetch(`${baseUrl}/reports/employees`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.status, 401);
  });

  test("rejects deleted admin with existing valid JWT (401)", async () => {
    mock.method(prisma.admin, "findUnique", (async () => null) as any);

    const res = await fetch(`${baseUrl}/reports/employees`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.status, 401);
  });

  test("rejects disabled supervisor with existing valid JWT (401)", async () => {
    mock.method(prisma.user, "findUnique", (async () => ({
      id: "sup-1",
      userId: "FM-1001",
      name: "Field Manager",
      mobile: "9876543210",
      active: false,
    })) as any);

    const res = await fetch(`${baseUrl}/reports/employees`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(res.status, 401);
  });

  test("rejects deleted supervisor with existing valid JWT (401)", async () => {
    mock.method(prisma.user, "findUnique", (async () => null) as any);

    const res = await fetch(`${baseUrl}/reports/employees`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(res.status, 401);
  });

  test("enforces admin role downgrade immediately on the next request", async () => {
    mock.method(prisma.admin, "findUnique", (async () => ({
      id: "sa-1",
      name: "Super Admin",
      username: "sa",
      role: "ADMIN",
      active: true,
    })) as any);

    const res = await fetch(`${baseUrl}/admins`, {
      headers: { Authorization: `Bearer ${superAdminToken}` },
    });
    assert.equal(res.status, 403);
  });

  test("enforces admin role upgrade immediately on the next request", async () => {
    mock.method(prisma.admin, "findUnique", (async () => ({
      id: "admin-1",
      name: "Admin",
      username: "admin",
      role: "SUPER_ADMIN",
      active: true,
    })) as any);
    mock.method(prisma.admin, "findMany", (async () => [
      { id: "admin-1", name: "Admin", username: "admin", role: "SUPER_ADMIN", active: true },
    ]) as any);

    const res = await fetch(`${baseUrl}/admins`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(res.status, 200);
  });

  test("enforces supervisor unit removal immediately on the next request", async () => {
    let assignedUnits = ["Unit A"];
    mock.method(UserService, "getUserUnitNames", async () => assignedUnits);
    mock.method(prisma.employee, "findUnique", (async () => ({
      id: "emp-a",
      firstName: "Alice",
      surname: "Doe",
      unit: "Unit A",
      documents: [],
    })) as any);

    const resBefore = await fetch(`${baseUrl}/reports/employee/emp-a`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(resBefore.status, 200);

    assignedUnits = [];

    const resAfter = await fetch(`${baseUrl}/reports/employee/emp-a`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    assert.equal(resAfter.status, 403);
  });

  test("rejects expired JWT with 401", async () => {
    const expiredToken = jwt.sign(
      { id: "admin-1", role: "ADMIN", accountType: "ADMIN" },
      jwtSecret,
      { expiresIn: -10, algorithm: "HS256" },
    );

    const res = await fetch(`${baseUrl}/reports/employees`, {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    assert.equal(res.status, 401);
  });

  test("rejects JWT with invalid signature, malformed token, or disallowed algorithm (401)", async () => {
    const wrongSigToken = jwt.sign(
      { id: "admin-1", role: "ADMIN", accountType: "ADMIN" },
      "completely-wrong-secret",
      { expiresIn: "1h", algorithm: "HS256" },
    );
    const wrongAlgToken = jwt.sign(
      { id: "admin-1", role: "ADMIN", accountType: "ADMIN" },
      jwtSecret,
      { expiresIn: "1h", algorithm: "HS512" },
    );

    const resWrongSig = await fetch(`${baseUrl}/reports/employees`, {
      headers: { Authorization: `Bearer ${wrongSigToken}` },
    });
    assert.equal(resWrongSig.status, 401);

    const resMalformed = await fetch(`${baseUrl}/reports/employees`, {
      headers: { Authorization: "Bearer not.a.valid.jwt" },
    });
    assert.equal(resMalformed.status, 401);

    const resWrongAlg = await fetch(`${baseUrl}/reports/employees`, {
      headers: { Authorization: `Bearer ${wrongAlgToken}` },
    });
    assert.equal(resWrongAlg.status, 401);
  });

  test("refuses startup in production when JWT_SECRET is missing", () => {
    const envModulePath = path.resolve(__dirname, "../dist/config/env.js");
    const result = spawnSync(
      process.execPath,
      ["-e", `require(${JSON.stringify(envModulePath)})`],
      {
        cwd: os.tmpdir(),
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "production",
          DATABASE_URL: "postgresql://prod:prod@localhost:5432/prod",
          RESEND_API_KEY: "re_test",
          ADMIN_NOTIFICATION_EMAIL: "admin@example.com",
          MAIL_FROM: "no-reply@example.com",
          QSTASH_CURRENT_SIGNING_KEY: "sig_current",
          QSTASH_NEXT_SIGNING_KEY: "sig_next",
        },
        encoding: "utf8",
      },
    );

    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /JWT_SECRET/);
  });
});

describe("Security: Initial Admin Provisioning (createInitialAdmin)", () => {
  test("fails startup if admin table is empty and DEFAULT_ADMIN_PASSWORD is missing", async () => {
    const original = process.env.DEFAULT_ADMIN_PASSWORD;
    delete process.env.DEFAULT_ADMIN_PASSWORD;
    mock.method(prisma.admin, "count", async () => 0);

    try {
      await assert.rejects(
        () => AuthService.createInitialAdmin(),
        /DEFAULT_ADMIN_PASSWORD/,
      );
    } finally {
      if (original !== undefined) process.env.DEFAULT_ADMIN_PASSWORD = original;
    }
  });

  test("rejects predictable fallback password ChangeMe123! and weak passwords", async () => {
    const original = process.env.DEFAULT_ADMIN_PASSWORD;
    mock.method(prisma.admin, "count", async () => 0);

    try {
      process.env.DEFAULT_ADMIN_PASSWORD = "ChangeMe123!";
      await assert.rejects(
        () => AuthService.createInitialAdmin(),
        (err: Error) =>
          /minimum security requirements/i.test(err.message) &&
          !err.message.includes("ChangeMe123!"),
      );

      process.env.DEFAULT_ADMIN_PASSWORD = "short";
      await assert.rejects(
        () => AuthService.createInitialAdmin(),
        /minimum security requirements/i,
      );
    } finally {
      if (original === undefined) delete process.env.DEFAULT_ADMIN_PASSWORD;
      else process.env.DEFAULT_ADMIN_PASSWORD = original;
    }
  });

  test("creates initial DEV admin when DEFAULT_ADMIN_PASSWORD is strong", async () => {
    const original = process.env.DEFAULT_ADMIN_PASSWORD;
    process.env.DEFAULT_ADMIN_PASSWORD = "Str0ng!Bootstrap#2026";
    mock.method(prisma.admin, "count", async () => 0);

    let createdData: any;
    mock.method(prisma.admin, "create", (async (args: any) => {
      createdData = args?.data;
      return createdData;
    }) as any);

    try {
      await AuthService.createInitialAdmin();
      assert.equal(createdData.username, "dev");
      assert.equal(createdData.role, "DEV");
      assert.notEqual(createdData.password, "Str0ng!Bootstrap#2026");
      assert.equal(
        await bcrypt.compare("Str0ng!Bootstrap#2026", createdData.password),
        true,
      );
    } finally {
      if (original === undefined) delete process.env.DEFAULT_ADMIN_PASSWORD;
      else process.env.DEFAULT_ADMIN_PASSWORD = original;
    }
  });

  test("does not require DEFAULT_ADMIN_PASSWORD or modify existing admins when DEV exists", async () => {
    const original = process.env.DEFAULT_ADMIN_PASSWORD;
    delete process.env.DEFAULT_ADMIN_PASSWORD;
    mock.method(prisma.admin, "count", async () => 4);
    const createMock = mock.method(prisma.admin, "create", async () => ({}));
    const updateMock = mock.method(prisma.admin, "update", async () => ({}));

    try {
      await AuthService.createInitialAdmin();
      assert.equal(createMock.mock.callCount(), 0);
      assert.equal(updateMock.mock.callCount(), 0);
    } finally {
      if (original !== undefined) process.env.DEFAULT_ADMIN_PASSWORD = original;
    }
  });
});