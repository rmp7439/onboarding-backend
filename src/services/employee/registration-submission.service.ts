import { createHash, randomUUID } from "crypto";
import { BloodGroup, Gender, HighestEducation, MaritalStatus, Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma";
import { AppError } from "../../utils/AppError";
import { logger } from "../../utils/logger";
import { DocumentProcessorService } from "../processing/document-processor.service";
import { StorageService } from "../storage/storage.service";
import { EmailService } from "../email/email.service";
import { EmployeeService } from "./employee.service";

type Owner = { id: string; role: string };
type Tx = Prisma.TransactionClient;
const include = { files: true } as const;
type Submission = Prisma.RegistrationSubmissionGetPayload<{include: typeof include}>;
export const REQUIRED_SLOTS = ["selfie", "aadhaar_front", "aadhaar_back"];
import { classifyDocuments, DOCUMENT_SLOTS as types } from "./document-slots";
const requiredFields = [
  "unit", "firstName", "surname", "fatherName", "gender", "bloodGroup", "dateOfBirth",
  "joiningDate", "mobile", "permanentAddress", "currentAddress", "city", "state", "pinCode",
  "permanentPoliceStation", "currentCity", "currentState", "currentPinCode",
  "emergencyName", "emergencyRelation", "emergencyPhone",
];
const optionalFields = [
  "motherName", "husbandName", "maritalStatus", "education", "aadhaar", "pan", "uan", "esic",
  "drivingLicence", "accountHolderName", "branch", "micr", "nomineeName", "nomineeRelation", "nomineeMobile",
];
const emptyAllowed = ["bankName", "accountNumber", "ifsc"];
export function validateSlots(value: unknown, correction = false): string[] {
  if (!Array.isArray(value) || value.some(s => typeof s !== "string" || (s !== "selfie" && !Object.hasOwn(types, s))) ||
      new Set(value).size !== value.length || (!correction && REQUIRED_SLOTS.some(s => !value.includes(s)))) {
    throw new AppError("Select the photograph and both Aadhaar images. Invalid document selection.", 400);
  }
  return ["selfie", ...Object.keys(types)].filter(slot => value.includes(slot));
}
export function validateForm(input: unknown): Record<string, string | null> {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new AppError("Invalid registration details.", 400);
  const form = input as Record<string, unknown>;
  const allowed = [...requiredFields, ...optionalFields, ...emptyAllowed];
  if (Object.keys(form).some(k => !allowed.includes(k))) throw new AppError("Unexpected registration field.", 400);
  const safe: Record<string, string | null> = {};
  for (const key of allowed) {
    const val = form[key];
    if (val != null && (typeof val !== "string" || val.length > 4000)) throw new AppError("Invalid registration field.", 400);
    if (requiredFields.includes(key) && (typeof val !== "string" || !val.trim())) throw new AppError("Missing required field: " + key, 400);
    safe[key] = typeof val === "string" ? val.trim() : emptyAllowed.includes(key) ? "" : null;
  }
  for (const [key, values] of Object.entries({gender: Gender, bloodGroup: BloodGroup, maritalStatus: MaritalStatus, education: HighestEducation})) {
    if (safe[key] && !Object.values(values).includes(safe[key] as never)) throw new AppError("Invalid " + key, 400);
  }
  safe.maritalStatus ||= "SINGLE";
  safe.education ||= "OTHER";
  for (const key of ["dateOfBirth", "joiningDate"]) {
    if (!Number.isFinite(Date.parse(safe[key]!))) throw new AppError("Invalid " + key, 400);
  }
  return safe;
}
const validId = (id: string) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) throw new AppError("Invalid submission ID.", 400);
};
const status = (s: Submission) => ({
  id: s.id, state: s.state, slots: s.slots,
  received: s.state === "COMPLETED" ? s.slots : s.files.map(f => f.slot),
  ...(s.correctionEmployeeId ? {correctionEmployeeId: s.correctionEmployeeId} : {}),
});
const find = async (db: Tx, owner: Owner, id: string) => {
  validId(id);
  const s = await db.registrationSubmission.findUnique({where: {id}, include});
  if (!s || s.ownerId !== owner.id) throw new AppError("Submission not found.", 404);
  return s;
};
const lock = async (tx: Tx, owner: Owner, id: string) => {
  validId(id);
  await tx.$queryRaw`SELECT id FROM "RegistrationSubmission" WHERE id = ${id} AND "ownerId" = ${owner.id} FOR UPDATE`;
  return find(tx, owner, id);
};
const active = (s: Submission) => {
  if (s.state !== "ACTIVE") throw new AppError("Submission is no longer open.", 409);
};
async function checkUnit(owner: Owner, form: Record<string, string | null>) {
  await EmployeeService.assertSupervisorAccess(owner, form.unit);
  const unit = await prisma.unit.findUnique({where: {name: form.unit!}});
  if (!unit || unit.requiredFields.some(k => !form[k]?.trim())) throw new AppError("Required unit details are missing.", 400);
}
type CorrectionEmployee = Prisma.EmployeeGetPayload<{include: {documents: true}}>;
function revision(employee: CorrectionEmployee) {
  // Detect changes to fields, status, selfie and any document record, including older upload routes.
  return createHash("sha256").update(JSON.stringify([
    employee.updatedAt, employee.status, employee.selfieFilename,
    employee.documents.map(d => [d.id, d.type, d.slotId, d.storedFilename, d.originalFilename, d.uploadedAt])
      .sort((a,b) => String(a[0]).localeCompare(String(b[0]))),
  ])).digest("hex");
}
async function correctionEmployee(db: Tx, owner: Owner, employeeId: string, locked = false) {
  if (locked) await db.$queryRaw`SELECT id FROM "Employee" WHERE id = ${employeeId} FOR UPDATE`;
  const employee = await db.employee.findUnique({where: {id: employeeId}, include: {documents: true}});
  if (!employee || employee.createdByUserId !== owner.id) throw new AppError("Application not found.", 404);
  await EmployeeService.assertSupervisorAccess(owner, employee.unit);
  return employee;
}
function assertReturned(employee: CorrectionEmployee) {
  if (!["RETURNED_FOR_CORRECTION", "REJECTED"].includes(employee.status))
    throw new AppError("Application is no longer available for correction. Refresh your applications.", 409);
}
function assertCorrectionSlots(employee: CorrectionEmployee, slots: string[]) {
  const classified = classifyDocuments(employee.documents);
  if (slots.some(slot => classified.blocked.includes(slot))) throw new AppError("A legacy document has no reliable slot. Ask the admin to review it before replacing.", 409);
  const legacyAadhaar = classified.uncertain.includes("AADHAAR") && (classified.counts.AADHAAR || 0) >= 2;
  if ((!employee.selfieFilename && !slots.includes("selfie")) ||
      (!legacyAadhaar && REQUIRED_SLOTS.slice(1).some(slot => !classified.bySlot[slot]?.length && !slots.includes(slot))))
    throw new AppError("Photo and both Aadhaar images are required.", 400);
  return classified;
}
async function cleanupSuperseded(s: Submission) {
  const remaining: string[] = [];
  for (const path of s.cleanupPaths || []) {
    try {
      const counts = await Promise.all([
        prisma.document.count({where: {storedFilename: path}}),
        prisma.updateDocument.count({where: {storedFilename: path}}),
        prisma.employee.count({where: {selfieFilename: path}}),
        prisma.registrationSubmissionFile.count({where: {path}}),
      ]);
      if (counts.every(n => n === 0)) await StorageService.delete(path);
    } catch {
      remaining.push(path);
      logger.warn("Superseded correction object cleanup requires reconciliation");
    }
  }
  if ((s.cleanupPaths || []).length) {
    try { await prisma.registrationSubmission.update({where: {id: s.id}, data: {cleanupPaths: remaining}}); }
    catch { logger.warn("Correction cleanup receipt could not be saved"); }
  }
}
export class RegistrationSubmissionService {
  static async current(owner: Owner) {
    const s = await prisma.registrationSubmission.findFirst({where: {ownerId: owner.id, correctionEmployeeId: null, state: {in: ["ACTIVE", "DISCARDING"]}}, include});
    return s ? status(s) : null;
  }
  static async get(owner: Owner, id: string) {
    return status(await find(prisma, owner, id));
  }
  static async start(owner: Owner, id: string, input: unknown, selected: unknown) {
    validId(id);
    const existing = await prisma.registrationSubmission.findUnique({where: {id}, include});
    if (existing) {
      if (existing.ownerId !== owner.id || existing.correctionEmployeeId) throw new AppError("Submission not found.", 404);
      return status(existing);
    }
    const form = validateForm(input);
    const slots = validateSlots(selected);
    await checkUnit(owner, form);
    try {
      return status(await prisma.registrationSubmission.create({data: {id, ownerId: owner.id, form, slots}, include}));
    } catch (err) {
      if ((err as {code?: string}).code !== "P2002") throw err;
      const same = await prisma.registrationSubmission.findUnique({where: {id}, include});
      if (same?.ownerId === owner.id && !same.correctionEmployeeId) return status(same);
      throw new AppError("Another unfinished registration exists. Resume it before starting a new one.", 409);
    }
  }
  static async correctionInfo(owner: Owner, employeeId: string) {
    const employee = await correctionEmployee(prisma, owner, employeeId);
    const existing = await prisma.registrationSubmission.findFirst({where: {correctionEmployeeId: employeeId, ownerId: owner.id, state: {in: ["ACTIVE", "DISCARDING"]}}, include});
    if (!existing) assertReturned(employee);
    const classified = classifyDocuments(employee.documents);
    return {
      revision: revision(employee), employeeUpdatedAt: employee.updatedAt.toISOString(),
      existingSlots: Object.keys(classified.bySlot),
      blockedSlots: classified.blocked, uncertainTypes: classified.uncertain,
      legacyAadhaarComplete: classified.uncertain.includes("AADHAAR") && (classified.counts.AADHAAR || 0) >= 2,
      current: existing ? status(existing) : null,
    };
  }
  static async startCorrection(owner: Owner, employeeId: string, id: string, baseRevision: unknown, input: unknown, selected: unknown) {
    validId(id);
    const existing = await prisma.registrationSubmission.findUnique({where: {id}, include});
    if (existing) {
      if (existing.ownerId !== owner.id || existing.correctionEmployeeId !== employeeId) throw new AppError("Submission not found.", 404);
      return status(existing);
    }
    const form = validateForm(input);
    const slots = validateSlots(selected, true);
    await checkUnit(owner, form);
    try {
      return await prisma.$transaction(async tx => {
        const employee = await correctionEmployee(tx, owner, employeeId, true);
        assertReturned(employee);
        if (baseRevision !== revision(employee)) throw new AppError("The application changed. Reopen it before resubmitting.", 409);
        assertCorrectionSlots(employee, slots);
        const s = await tx.registrationSubmission.create({data: {
          id, ownerId: owner.id, form, slots, correctionEmployeeId: employeeId, correctionRevision: String(baseRevision),
        }, include});
        return status(s);
      });
    } catch (err) {
      if ((err as {code?: string}).code !== "P2002") throw err;
      const same = await prisma.registrationSubmission.findUnique({where: {id}, include});
      if (same?.ownerId === owner.id && same.correctionEmployeeId === employeeId) return status(same);
      throw new AppError("Another correction is already open. Reopen this application to resume it.", 409);
    }
  }
  static async upload(owner: Owner, id: string, slot: string, file: Express.Multer.File) {
    const s = await find(prisma, owner, id);
    if (s.state === "COMPLETED") return status(s);
    active(s);
    if (!s.slots.includes(slot)) throw new AppError("File was not selected for this submission.", 400);
    if (s.files.some(f => f.slot === slot)) return status(s);
    await EmployeeService.assertSupervisorAccess(owner, (s.form as Record<string, string>).unit);
    if (slot === "selfie" && !file.mimetype.startsWith("image/")) throw new AppError("Photograph must be an image.", 400);
    const processed = slot === "selfie"
      ? await DocumentProcessorService.processSelfie(file.buffer, file.mimetype)
      : await DocumentProcessorService.generateStandardizedPdf(file.buffer, file.mimetype);
    const filename = "REG_" + slot.toUpperCase() + "_" + randomUUID() + (slot === "selfie" ? ".jpg" : ".pdf");
    const employeeId = s.correctionEmployeeId || id;
    const objectPath = slot === "selfie" ? `employees/${employeeId}/selfie_${filename}` : `employees/${employeeId}/documents/${filename}`;
    const path = await StorageService.upload(processed.buffer, objectPath, processed.mimeType);
    // Only the first committed file per slot wins. A retry never replaces a received file.
    // On uncertain DB commit, do not delete a possibly referenced object.
    const outcome = await prisma.$transaction(async tx => {
      const locked = await lock(tx, owner, id);
      if (locked.state !== "ACTIVE" || locked.files.some(f => f.slot === slot)) return {kept: false, result: status(locked)};
      await tx.registrationSubmissionFile.create({data: {
        submissionId: id, slot, path, filename, mimeType: processed.mimeType, size: processed.size, extension: slot === "selfie" ? "jpg" : "pdf",
      }});
      return {kept: true, result: status(await find(tx, owner, id))};
    });
    if (!outcome.kept) {
      try { await StorageService.delete(path); }
      catch { logger.warn("Unreferenced registration upload requires storage reconciliation"); }
    }
    return outcome.result;
  }
  static async complete(owner: Owner, id: string) {
    const initial = await find(prisma, owner, id);
    if (initial.state === "COMPLETED") {
      if (initial.correctionEmployeeId) await cleanupSuperseded(initial);
      return status(initial);
    }
    active(initial);
    await checkUnit(owner, initial.form as Record<string, string>);
    if (initial.correctionEmployeeId) return this.completeCorrection(owner, id);
    const outcome = await prisma.$transaction(async tx => {
      const s = await lock(tx, owner, id);
      if (s.state === "COMPLETED") return {result: status(s), employee: null};
      active(s);
      if (s.slots.some(slot => !s.files.some(f => f.slot === slot))) throw new AppError("Upload all selected files before submitting.", 409);
      const form = validateForm(s.form);
      const selfie = s.files.find(f => f.slot === "selfie")!;
      const completedAt = Date.now();
      const employee = await tx.employee.create({data: {
        ...form, id, dateOfBirth: new Date(form.dateOfBirth!), joiningDate: new Date(form.joiningDate!),
        status: "PENDING", createdByUserId: owner.id,
        selfieFilename: selfie.path, selfieMimeType: selfie.mimeType, selfieSize: selfie.size,
        documents: {create: s.slots.filter(slot => slot !== "selfie").map((slot, index) => {
          const f = s.files.find(file => file.slot === slot)!;
          return {type: types[slot], slotId: slot, storedFilename: f.path, originalFilename: f.filename, mimeType: f.mimeType, fileSize: f.size, fileExtension: f.extension, uploadedAt: new Date(completedAt - s.slots.length + index)};
        })},
      } as Prisma.EmployeeUncheckedCreateInput});
      await tx.registrationSubmissionFile.deleteMany({where: {submissionId: id}});
      const completed = await tx.registrationSubmission.update({where: {id}, data: {state: "COMPLETED", form: Prisma.DbNull}, include});
      return {result: status(completed), employee};
    });
    if (outcome.employee) {
      const e = outcome.employee;
      try {
        await EmailService.sendAdminNotification("New Onboarding Application Received", `You have received an application of ${e.firstName} ${e.surname} from ${e.unit} for your approval.`);
      } catch { logger.error("Completed registration admin email failed"); }
    }
    return outcome.result;
  }
  private static async completeCorrection(owner: Owner, id: string) {
    const completed = await prisma.$transaction(async tx => {
      const s = await lock(tx, owner, id);
      if (s.state === "COMPLETED") return s;
      active(s);
      if (!s.correctionEmployeeId) throw new AppError("Invalid correction submission.", 409);
      if (s.slots.some(slot => !s.files.some(f => f.slot === slot))) throw new AppError("Upload all selected files before submitting.", 409);
      const employee = await correctionEmployee(tx, owner, s.correctionEmployeeId, true);
      assertReturned(employee);
      if (revision(employee) !== s.correctionRevision) throw new AppError("The application changed while you were correcting it. Discard this correction and reopen the application.", 409);
      const classified = assertCorrectionSlots(employee, s.slots);
      const form = validateForm(s.form);
      const oldPaths = new Set<string>();
      const selfie = s.files.find(f => f.slot === "selfie");
      if (selfie && employee.selfieFilename) oldPaths.add(employee.selfieFilename);
      for (const slot of s.slots.filter(slot => slot !== "selfie")) {
        const f = s.files.find(file => file.slot === slot)!;
        const old = classified.bySlot[slot] || [];
        const metadata = {type: types[slot], slotId: slot, storedFilename: f.path, originalFilename: f.filename,
          mimeType: f.mimeType, fileSize: f.size, fileExtension: f.extension};
        if (old.length) {
          // Keep the first document's ID and position (existing exported links still work).
          // Only records proven to refer to this exact slot are superseded.
          await tx.document.update({where: {id: old[0].id}, data: metadata});
          if (old.length > 1) await tx.document.deleteMany({where: {employeeId: employee.id, id: {in: old.slice(1).map(d => d.id)}}});
          for (const d of old) oldPaths.add(d.storedFilename);
        } else {
          await tx.document.create({data: {...metadata, employeeId: employee.id}});
        }
      }
      const employeeData = {
        ...form, dateOfBirth: new Date(form.dateOfBirth!), joiningDate: new Date(form.joiningDate!),
        status: "PENDING", correctionRemark: null, rejectReason: null,
        ...(selfie ? {selfieFilename: selfie.path, selfieMimeType: selfie.mimeType, selfieSize: selfie.size} : {}),
      } as Prisma.EmployeeUncheckedUpdateInput;
      await tx.employee.update({where: {id: employee.id}, data: employeeData});
      await tx.registrationSubmissionFile.deleteMany({where: {submissionId: id}});
      return tx.registrationSubmission.update({where: {id}, data: {
        state: "COMPLETED", form: Prisma.DbNull, correctionRevision: null, cleanupPaths: [...oldPaths],
      }, include});
    });
    // Never reclaim storage before the document swap and status transition commit.
    await cleanupSuperseded(completed);
    return status(completed);
  }
  static async discard(owner: Owner, id: string) {
    validId(id);
    // Reserve a tombstone even if the original start request never reached the server.
    // A delayed POST must not recreate a discarded submission.
    try {
      const tombstone = await prisma.registrationSubmission.create({data: {id, ownerId: owner.id, state: "DISCARDED", slots: []}, include});
      return status(tombstone);
    } catch (err) {
      if ((err as {code?: string}).code !== "P2002") throw err;
    }
    const s = await prisma.$transaction(async tx => {
      const locked = await lock(tx, owner, id);
      if (locked.state === "COMPLETED") throw new AppError("Completed applications cannot be discarded.", 409);
      if (locked.state === "DISCARDED") return locked;
      return tx.registrationSubmission.update({where: {id}, data: {state: "DISCARDING", form: Prisma.DbNull, correctionRevision: null}, include});
    });
    if (s.state === "DISCARDED") return status(s);
    for (const f of s.files) {
      await StorageService.delete(f.path);
      await prisma.registrationSubmissionFile.deleteMany({where: {submissionId: id, slot: f.slot}});
    }
    return prisma.$transaction(async tx => {
      const locked = await lock(tx, owner, id);
      if (locked.files.length) throw new AppError("Discard incomplete. Please retry.", 503);
      return status(await tx.registrationSubmission.update({where: {id}, data: {state: "DISCARDED"}, include}));
    });
  }
}
