import { formatIstTimestamp, istWallClock, IST_OFFSET_MS } from "../../utils/ist";
import { prisma } from "../../config/prisma";
import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { UserService } from "../user/user.service";
import { AppError } from "../../utils/AppError";
import { resolveDocumentSlot } from "../employee/document-slots";

export interface ReportFilters {
  day?: string;
  month?: string;
  year?: string;
  unit?: string;
  userId?: string;
}

export interface ReportActorContext {
  id: string;
  role: string;
}

function displayDate(date: Date | null | undefined): string {
  if (!date || !Number.isFinite(date.getTime())) return "N/A";
  return date.toISOString().slice(0, 10).split("-").reverse().join("-");
}

function displayUpdateValue(key: string, value: unknown): unknown {
  if (!["dob", "dateOfBirth", "joiningDate"].includes(key) || typeof value !== "string") return value;
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(value);
  if (iso) return `${iso[3]}-${iso[2]}-${iso[1]}`;
  if (/^\d{2}[/ -]\d{2}[/ -]\d{4}$/.test(value)) return value.replace(/[/ ]/g, "-");
  return value;
}

function displayDateTime(date: Date): string {
  return formatIstTimestamp(date);
}

const excelDate = (date: Date | null | undefined) =>
  date && Number.isFinite(date.getTime()) ? new Date(date.toISOString().slice(0, 10) + "T00:00:00Z") : "";

type ReportDocument = {
  id: string;
  type: string;
  slotId?: string | null;
  originalFilename: string;
  uploadedAt: Date;
};

// This is an export-only mapping. Do not change registration/correction slot
// identities or stored files to accommodate the legacy Other Update aliases.
function numberedReportDocuments(docs: ReportDocument[], type: "FORM" | "OTHER") {
  const assigned = new Map<number, ReportDocument>();
  const legacy: ReportDocument[] = [];
  const matched = docs.filter(doc => doc.type === type);
  const slotPattern = type === "FORM" ? /^form_([123])$/i : /^others?_([1-5])$/i;
  const assign = (slot: string, doc: ReportDocument) => {
    const number = Number(slotPattern.exec(slot)?.[1]);
    // The existing Excel template has only three numbered columns per type.
    if (number >= 1 && number <= 3 && !assigned.has(number)) assigned.set(number, doc);
  };

  // Explicit metadata always wins, even if an older filename differs.
  for (const doc of matched) {
    if (doc.slotId) assign(doc.slotId, doc);
  }
  for (const doc of matched) {
    if (doc.slotId) continue; // Never recycle a known/invalid slot into another column.
    const resolved = resolveDocumentSlot(doc);
    // Older approved Other Updates can have a null slot but an exact OTHER_n
    // suffix in their generated filename (including the fourth/fifth slots).
    const alias = type === "OTHER" ? /_(others?_[1-5])_(?:[0-9]+_)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.pdf$/i.exec(doc.originalFilename)?.[1] : undefined;
    // Retain support for older timestamp-only numbered filenames without
    // treating an arbitrary substring in a person's name as slot metadata.
    const legacyNamedSlot = (type === "FORM" ? /_(form_[123])_[0-9]+\.pdf$/i : /_(others?_[1-5])_[0-9]+\.pdf$/i).exec(doc.originalFilename)?.[1];
    const slot = resolved || alias || legacyNamedSlot;
    if (slot) assign(slot, doc);
    else legacy.push(doc);
  }

  // Preserve the chronological fallback for genuinely unidentified legacy
  // files, but only in slots not occupied by an identified file.
  legacy.sort((a, b) => new Date(a.uploadedAt).getTime() - new Date(b.uploadedAt).getTime());
  for (let number = 1; number <= 3; number++) {
    if (assigned.has(number)) continue;
    const doc = legacy.shift();
    if (doc) assigned.set(number, doc);
  }
  return assigned;
}

const isSupervisorRole = (role?: string) =>
  role === "SUPERVISOR" || role === "USER";

const DOC_TYPES = [
  { type: "AADHAAR", label: "Aadhaar" },
  { type: "PAN", label: "PAN" },
  { type: "DRIVING_LICENSE", label: "Driving License" },
  { type: "BANK_PASSBOOK", label: "Bank Passbook" },
  { type: "EDUCATION", label: "Education" },
  { type: "VOTER_ID", label: "Voter ID" },
  { type: "DISCHARGE_BOOK", label: "Discharge Book" },
  { type: "OTHER", label: "Others" },
  { type: "FORM", label: "Forms" },
];

// Validate calendar selections before constructing Date objects: JavaScript
// otherwise silently rolls impossible dates into the following month.
function reportDateRange(filters: ReportFilters, timestamp = false): { gte: Date; lt: Date } | undefined {
  const { year, month, day } = filters;
  const present = (value: unknown) => value !== undefined && value !== "";
  const invalid = () => new AppError("Invalid report date filter. Select a valid calendar date.", 400);
  if (!present(year)) {
    if (present(month) || present(day)) throw invalid();
    return undefined;
  }
  if (typeof year !== "string" || !/^\d{4}$/.test(year)) throw invalid();
  const y = Number(year);
  if (y < 1000 || y > 9999) throw invalid();

  // Joining dates are calendar dates stored at UTC midnight, not instants.
  // Submission timestamps instead use the midnight-to-midnight IST business day.
  const boundary = (month: number, day: number) => new Date(Date.UTC(y, month, day) - (timestamp ? IST_OFFSET_MS : 0));
  if (!present(month)) {
    if (present(day)) throw invalid();
    return { gte: boundary(0, 1), lt: boundary(12, 1) };
  }
  if (typeof month !== "string" || !/^\d{1,2}$/.test(month)) throw invalid();
  const m = Number(month) - 1;
  if (m < 0 || m > 11) throw invalid();

  if (!present(day)) {
    return { gte: boundary(m, 1), lt: boundary(m + 1, 1) };
  }
  if (typeof day !== "string" || !/^\d{1,2}$/.test(day)) throw invalid();
  const d = Number(day);
  if (d < 1 || d > new Date(Date.UTC(y, m + 1, 0)).getUTCDate()) throw invalid();
  return { gte: boundary(m, d), lt: boundary(m, d + 1) };
}

function addWorksheetNavigation(worksheet: ExcelJS.Worksheet) {
  worksheet.views = [{ state: "frozen", ySplit: 1 }];
  worksheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: worksheet.rowCount, column: worksheet.columnCount },
  };
}

async function buildReportFilter(
  filters: ReportFilters,
  user?: ReportActorContext,
) {
  const where: any = {};

  const range = reportDateRange(filters);
  if (range) where.joiningDate = range;

  if (user && isSupervisorRole(user.role)) {
    if (filters.userId && filters.userId !== user.id) {
      throw new AppError(
        "Forbidden: You do not have permission to access another user's report data.",
        403,
      );
    }

    const assignedUnits = await UserService.getUserUnitNames(user.id);

    if (filters.unit) {
      if (!assignedUnits.includes(filters.unit)) {
        throw new AppError(
          "Forbidden: The requested unit is not assigned to your account.",
          403,
        );
      }
      where.unit = filters.unit;
    } else {
      where.unit = { in: assignedUnits };
    }
  } else if (filters.unit && filters.userId) {
    const targetUser = await prisma.user.findUnique({
      where: { id: filters.userId },
      include: { units: { include: { unit: true } } },
    });
    const userUnits = targetUser?.units.map((u) => u.unit.name) || [];
    if (userUnits.includes(filters.unit)) {
      where.unit = filters.unit;
    } else {
      where.unit = "INVALID_INTERSECTION";
    }
  } else if (filters.unit) {
    where.unit = filters.unit;
  } else if (filters.userId) {
    const targetUser = await prisma.user.findUnique({
      where: { id: filters.userId },
      include: { units: { include: { unit: true } } },
    });
    if (targetUser && targetUser.units.length > 0) {
      where.unit = { in: targetUser.units.map((u) => u.unit.name) };
    } else {
      where.unit = { in: [] };
    }
  }

  return where;
}

async function buildUpdateRequestFilter(filters: ReportFilters) {
  const where: any = {};

  const range = reportDateRange(filters, true);
  if (range) where.createdAt = range;

  if (filters.unit && filters.userId) {
    const user = await prisma.user.findUnique({
      where: { id: filters.userId },
      include: { units: { include: { unit: true } } },
    });
    const userUnits = user?.units.map((u) => u.unit.name) || [];
    if (userUnits.includes(filters.unit)) {
      where.Employee = { unit: filters.unit };
    } else {
      where.Employee = { unit: "INVALID_INTERSECTION" };
    }
  } else if (filters.unit) {
    where.Employee = { unit: filters.unit };
  } else if (filters.userId) {
    const user = await prisma.user.findUnique({
      where: { id: filters.userId },
      include: { units: { include: { unit: true } } },
    });
    if (user && user.units.length > 0) {
      where.Employee = { unit: { in: user.units.map((u) => u.unit.name) } };
    } else {
      where.Employee = { unit: { in: [] } };
    }
  }

  return where;
}

// Export links contain only a document identifier, never credentials or signed URLs.
function reportDocumentLink(baseUrl: string, id: string, all = false, legacyApi = false): string {
  const base = baseUrl.replace(/\/+$/, "");
  const encoded = encodeURIComponent(id);
  return legacyApi
    ? `${base}/reports/document/${encoded}${all ? "/all" : ""}/download`
    : `${base}/reports/document/${encoded}${all ? "/all" : ""}`;
}

function renderEmployeeProfileLayout(doc: typeof PDFDocument | any, employee: any, baseUrl: string) {
  doc.fontSize(20).text("Employee Profile", { align: "center" }).moveDown();
  doc.fontSize(12).font("Helvetica-Bold")
    .text(`Application ID: ${employee.id}`)
    .text(`Employee Code: ${employee.employeeCode || "PENDING ASSIGNMENT"}`)
    .text(`Unit / Site: ${employee.unit || "N/A"}`)
    .text(`Joining Date: ${displayDate(employee.joiningDate)}`)
    .text(`Status: ${employee.status}`).moveDown();

  const addSection = (title: string, data: Record<string, any>) => {
    if (doc.y > doc.page.height - 100) doc.addPage();
    doc.fontSize(14).font("Helvetica-Bold").fillColor("#2563eb").text(title).moveDown(0.5);
    doc.fontSize(10).font("Helvetica").fillColor("#000000");

    Object.entries(data).forEach(([key, value]) => {
      const text = `${value || "N/A"}`;
      const options = { continued: false, width: doc.page.width - 150 };
      const height = doc.heightOfString(`${key}: ${text}`, options);
      if (doc.y + height > doc.page.height - 50) doc.addPage();
      doc.font("Helvetica-Bold").text(`${key}: `, { continued: true }).font("Helvetica").text(text, options);
    });
    doc.moveDown();
  };

  const formatEnum = (str: string | null) => str ? str.replace(/_/g, " ").replace(/\w\S*/g, (t) => t.charAt(0).toUpperCase() + t.substr(1).toLowerCase()) : "N/A";

  addSection("Personal Details", {
    "Name as per Aadhaar": employee.firstName,
    Surname: employee.surname,
    "Father Name": employee.fatherName,
    "Husband Name": employee.husbandName,
    Gender: formatEnum(employee.gender),
    "Blood Group": formatEnum(employee.bloodGroup),
    "Marital Status": formatEnum(employee.maritalStatus),
    Education: formatEnum(employee.education),
    "Date of Birth": displayDate(employee.dateOfBirth),
    "Phone Number": employee.mobile,
  });

  addSection("Identity Information", {
    Aadhaar: employee.aadhaar,
    PAN: employee.pan,
    UAN: employee.uan,
    ESIC: employee.esic,
    "Driving Licence": employee.drivingLicence,
  });

  addSection("Address Details", {
    "Permanent Address": employee.permanentAddress,
    "Permanent City": employee.city,
    "Permanent State": employee.state,
    "Permanent PIN Code": employee.pinCode,
    "Police Station": employee.permanentPoliceStation,
    "Current Address": employee.currentAddress,
    "Current City": employee.currentCity,
    "Current State": employee.currentState,
    "Current PIN Code": employee.currentPinCode,
  });

  addSection("Bank Details", {
    "Account Holder Name": employee.accountHolderName,
    "Bank Name": employee.bankName,
    "Account Number": employee.accountNumber,
    "IFSC Code": employee.ifsc,
    "MICR Code": employee.micr,
  });

  addSection("Emergency Contact", {
    Name: employee.emergencyName,
    Relationship: employee.emergencyRelation,
    Phone: employee.emergencyPhone,
  });

  addSection("Nominee Details", {
    "Nominee Name": employee.nomineeName,
    Relationship: employee.nomineeRelation,
    "Mobile Number": employee.nomineeMobile,
  });

  if (doc.y > doc.page.height - 150) doc.addPage();
  doc.fontSize(14).font("Helvetica-Bold").fillColor("#2563eb").text("Uploaded Documents").moveDown(0.5);

  DOC_TYPES.forEach((dt, index) => {
    if (doc.y > doc.page.height - 50) doc.addPage();
    const docItem = employee.documents.find((d: any) => d.type === dt.type);
    doc.fontSize(10).font("Helvetica").fillColor("#000000").text(`${index + 1}. ${dt.label}: `, { continued: true });
    if (docItem) {
      doc.fillColor("#2563eb").text(`View ${dt.label}`, { link: reportDocumentLink(baseUrl, docItem.id), underline: true });
    } else {
      doc.fillColor("#6b7280").text("Not Uploaded", { underline: false });
    }
  });
}

function renderUpdateRequestLayout(doc: any, req: any) {
  doc.fontSize(20).text("Update Request Report", { align: "center" }).moveDown();

  doc.fontSize(12).font("Helvetica-Bold")
     .text(`Request ID: `, { continued: true }).font("Helvetica").text(req.id)
     .font("Helvetica-Bold").text(`Application ID: `, { continued: true }).font("Helvetica").text(req.employeeId)
     .font("Helvetica-Bold").text(`Employee Code: `, { continued: true }).font("Helvetica").text(req.employeeCode || "Pending")
     .font("Helvetica-Bold").text(`Employee Name: `, { continued: true }).font("Helvetica").text(`${req.firstName} ${req.surname}`)
     .font("Helvetica-Bold").text(`Unit: `, { continued: true }).font("Helvetica").text(req.Employee?.unit || 'N/A')
     .font("Helvetica-Bold").text(`Joining Date: `, { continued: true }).font("Helvetica").text(displayDate(req.Employee?.joiningDate))
     .font("Helvetica-Bold").text(`Status: `, { continued: true }).font("Helvetica").text(req.status)
     .font("Helvetica-Bold").text(`Category: `, { continued: true }).font("Helvetica").text(req.updateCategory.replace(/_/g, ' '))
     .font("Helvetica-Bold").text(`Submitted On: `, { continued: true }).font("Helvetica").text(displayDateTime(req.createdAt)).moveDown();

  doc.fontSize(14).font("Helvetica-Bold").fillColor("#2563eb").text("Requested Changes").moveDown(0.5);
  doc.fontSize(10).font("Helvetica").fillColor("#000000");

  if (req.updateData) {
    Object.entries(req.updateData).forEach(([key, value]) => {
      if (key === 'description' && !value) return;
      doc.font("Helvetica-Bold").text(`${key}: `, { continued: true }).font("Helvetica").text(`${displayUpdateValue(key, value) || 'N/A'}`);
    });
  }
}

export class ReportService {
  static async getFilteredEmployees(
    filters: ReportFilters,
    user?: ReportActorContext,
  ) {
    const where = await buildReportFilter(filters, user);
    return prisma.employee.findMany({
      where,
      orderBy: { joiningDate: "desc" },
      select: {
        id: true,
        firstName: true,
        surname: true,
        employeeCode: true,
        unit: true,
        status: true,
        joiningDate: true,
        documents: { select: { id: true, type: true } },
      },
    });
  }

  static async getReportEmployeeDetail(id: string) {
    const employee = await prisma.employee.findUnique({
      where: { id },
      select: {
        id: true,
        firstName: true,
        surname: true,
        fatherName: true,
        husbandName: true,
        mobile: true,
        employeeCode: true,
        unit: true,
        status: true,
        joiningDate: true,
        uploadedAt: true,
        documents: { select: { id: true, type: true } },
      },
    });
    if (!employee) throw new Error("Employee not found in reports database.");
    return employee;
  }

  static async exportExcel(
    filters: ReportFilters,
    baseUrl: string,
    user?: ReportActorContext,
    legacyApi = false,
  ): Promise<Buffer> {
    const where = await buildReportFilter(filters, user);
    const employees = await prisma.employee.findMany({ where, orderBy: { uploadedAt: "desc" }, include: { documents: true } });

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("Employees");


    worksheet.columns = [
      { header: "EMPCODE", key: "empCode", width: 15 },
      { header: "DOJ", key: "doj", width: 15, style: { numFmt: "dd-mm-yyyy" } },
      { header: "UNIT", key: "unit", width: 20 },
      { header: "NAME AS PER AADHAAR", key: "firstName", width: 30 },
      { header: "F/H NAME", key: "fhName", width: 30 },
      { header: "DOB", key: "dob", width: 15, style: { numFmt: "dd-mm-yyyy" } },
      { header: "AGE", key: "age", width: 10 },
      { header: "AADHAAR NO", key: "aadhaarNo", width: 20 },
      { header: "PAN NO", key: "panNo", width: 15 },
      { header: "PF NUMBER", key: "pfNumber", width: 20 },
      { header: "UAN NO", key: "uanNo", width: 20 },
      { header: "ESI NO", key: "esiNo", width: 20 },
      { header: "MOBILE", key: "mobile", width: 15 },
      { header: "ACC HOLDER NAME", key: "accountHolderName", width: 30 },
      { header: "ACCOUNT NO", key: "accountNo", width: 20 },
      { header: "IFSC CODE", key: "ifscCode", width: 15 },
      { header: "BANK NAME", key: "bankName", width: 25 },
      { header: "MICR CODE", key: "micrCode", width: 15 },
      { header: "GATE NO.", key: "gateNo", width: 15 },
      { header: "MOTHER NAME", key: "motherName", width: 20 },
      { header: "PP NO.", key: "ppNo", width: 15 },
      { header: "PERMANENT ADD FULL", key: "permanentAdd1", width: 30 },
      { header: "PERMANENT ADD CITY", key: "permCity", width: 20 },
      { header: "PERMANENT ADD POLICE STATION", key: "policeStation", width: 20 },
      { header: "PERMANENT ADD STATE", key: "permState", width: 20 },
      { header: "PERMANENT ADD PINCODE", key: "permanentPincode", width: 15 },
      { header: "PHYSICALLY FORM RECEIVED OR NOT", key: "physicallyForm", width: 30 },
      { header: "REMARK", key: "remark", width: 20 },
      { header: "MEDICAL REPORT", key: "medicalReport", width: 20 },
      { header: "POLICE VERIFICATION", key: "policeVerification", width: 20 },
      { header: "STATUS", key: "status1", width: 15 },
      { header: "GENDER", key: "gender", width: 10 },
      { header: "JOB TYPE", key: "jobType", width: 15 },
      { header: "LOCAL ADD FULL", key: "localAdd1", width: 30 },
      { header: "LOCAL ADD CITY", key: "currCity", width: 20 },
      { header: "LOCAL ADD STATE", key: "currState", width: 20 },
      { header: "LOCAL ADD PINCODE", key: "localPincode", width: 15 },
      { header: "Nominee Name", key: "nomineeName", width: 25 },
      { header: "Nominee Relationship", key: "nomineeRelation", width: 20 },
      { header: "Nominee DOB", key: "nomineeDob", width: 15, style: { numFmt: "dd-mm-yyyy" } },
      { header: "Nominee Mobile Number", key: "nomineeMobile", width: 20 },
      { header: "Nominee Percentage", key: "nomineePercentage", width: 20 },
      { header: "Driving Licence Number", key: "drivingLicence", width: 20 },
      { header: "Highest Education", key: "education", width: 20 },
      { header: "Marital Status", key: "maritalStatus", width: 15 },
      { header: "AADHAAR STATE CODE", key: "aadhaarStateCode", width: 15 },
      { header: "ALL DOCUMENTS", key: "doc_ALL", width: 25 },
      { header: "STATUS", key: "status2", width: 15 },
      { header: "ADDITIONAL COLUMN 1", key: "additionalCol1", width: 25 },
      { header: "AADHAAR DOC", key: "doc_AADHAAR", width: 25 },
      { header: "PAN DOC", key: "doc_PAN", width: 25 },
      { header: "DRIVING LICENSE DOC", key: "doc_DRIVING_LICENSE", width: 25 },
      { header: "BANK PASSBOOK DOC", key: "doc_BANK_PASSBOOK", width: 25 },
      { header: "EDUCATION DOC", key: "doc_EDUCATION", width: 25 },
      { header: "VOTER ID DOC", key: "doc_VOTER_ID", width: 25 },
      { header: "DISCHARGE BOOK DOC", key: "doc_DISCHARGE_BOOK", width: 25 },
      { header: "OTHER 1 DOC", key: "doc_OTHER_others_1", width: 25 },
      { header: "OTHER 2 DOC", key: "doc_OTHER_others_2", width: 25 },
      { header: "OTHER 3 DOC", key: "doc_OTHER_others_3", width: 25 },
      { header: "FORM 1 DOC", key: "doc_FORM_form_1", width: 25 },
      { header: "FORM 2 DOC", key: "doc_FORM_form_2", width: 25 },
      { header: "FORM 3 DOC", key: "doc_FORM_form_3", width: 25 },
      { header: "APPLICATION NO", key: "applicationNo", width: 20 },
      { header: "CLIENT EMP ID", key: "clientEmpId", width: 15 },
      { header: "BANK CODE", key: "bankCode", width: 15 },
      { header: "PAY MODE", key: "payMode", width: 15 },
      { header: "WEEKLY OFF", key: "weeklyOff", width: 15 },
      { header: "PF DED", key: "pfDed", width: 10 },
      { header: "ESI DED", key: "esiDed", width: 10 },
      { header: "LWF DED", key: "lwfDed", width: 10 },
      { header: "PTAX DED", key: "ptaxDed", width: 10 },
      { header: "CLIENT CODE", key: "clientCode", width: 15 },
      { header: "UNIT CODE", key: "unitCode", width: 15 },
      { header: "DEPT CODE", key: "deptCode", width: 15 },
      { header: "DESIGNATION CODE", key: "designationCode", width: 20 },
      { header: "EMP CAT CODE", key: "empCatCode", width: 15 },
      { header: "CompID", key: "compId", width: 15 },
      { header: "Error", key: "error", width: 10 },
      { header: "APPLICATION DATE", key: "applicationDate", width: 20, style: { numFmt: "dd-mm-yyyy hh:mm:ss" } },
    ];
    worksheet.getRow(1).font = { bold: true };

    const excelDocMappings = [
      { type: "AADHAAR", linkText: "Aadhaar" },
      { type: "PAN", linkText: "Pan" },
      { type: "DRIVING_LICENSE", linkText: "Driving Licence" },
      { type: "BANK_PASSBOOK", linkText: "Passbook" },
      { type: "EDUCATION", linkText: "Education" },
      { type: "VOTER_ID", linkText: "Voter ID" },
      { type: "DISCHARGE_BOOK", linkText: "Discharge Book" },
      { type: "OTHER", slotId: "others_1", linkText: "Other 1" },
      { type: "OTHER", slotId: "others_2", linkText: "Other 2" },
      { type: "OTHER", slotId: "others_3", linkText: "Other 3" },
      { type: "FORM", slotId: "form_1", linkText: "Form 1" },
      { type: "FORM", slotId: "form_2", linkText: "Form 2" },
      { type: "FORM", slotId: "form_3", linkText: "Form 3" },
    ];

    const getDocHyperlink = (doc: ReportDocument | undefined, label: string) => {
      if (doc) return { text: `View ${label}`, hyperlink: reportDocumentLink(baseUrl, doc.id, false, legacyApi) };
      return "Not Uploaded";
    };

    employees.forEach((emp) => {
      const rowData: any = {
        empCode: emp.employeeCode || "", doj: excelDate(emp.joiningDate), unit: emp.unit || "", firstName: emp.firstName || "",
        fhName: emp.fatherName || "", dob: excelDate(emp.dateOfBirth), age: "", aadhaarNo: emp.aadhaar || "",
        panNo: emp.pan || "", pfNumber: "", uanNo: emp.uan || "", esiNo: emp.esic || "", mobile: emp.mobile || "",
        accountHolderName: emp.accountHolderName || "", accountNo: emp.accountNumber || "", ifscCode: emp.ifsc || "",
        bankName: emp.bankName || "", micrCode: emp.micr || "", gateNo: "", motherName: emp.motherName || "", ppNo: "",
        permanentAdd1: emp.permanentAddress || "",
        permCity: emp.city || "", permState: emp.state || "", permanentPincode: emp.pinCode || "", physicallyForm: "", remark: "",
        medicalReport: "", policeVerification: "", status1: emp.status || "", gender: emp.gender || "", jobType: "",
        localAdd1: emp.currentAddress || "",
        currCity: emp.currentCity || "", currState: emp.currentState || "", localPincode: emp.currentPinCode || "",
        nomineeName: emp.nomineeName || "", nomineeRelation: emp.nomineeRelation || "", nomineeDob: "", nomineeMobile: emp.nomineeMobile || "",
        nomineePercentage: 100, policeStation: emp.permanentPoliceStation || "", drivingLicence: emp.drivingLicence || "",
        education: emp.education ? emp.education.replace(/_/g, " ").replace(/\w\S*/g, (txt) => txt.charAt(0).toUpperCase() + txt.substr(1).toLowerCase()) : "",
        maritalStatus: emp.maritalStatus ? emp.maritalStatus.charAt(0).toUpperCase() + emp.maritalStatus.slice(1).toLowerCase() : "",
        aadhaarStateCode: "", doc_ALL: emp.documents && emp.documents.length > 0 ? { text: "View All Documents", hyperlink: reportDocumentLink(baseUrl, emp.documents[0].id, true, legacyApi) } : "Not Uploaded",
        status2: emp.status || "", additionalCol1: "Processed", applicationNo: emp.id || "", clientEmpId: "", bankCode: "", payMode: "", weeklyOff: "",
        pfDed: "", esiDed: "", lwfDed: "", ptaxDed: "", clientCode: "", unitCode: "", deptCode: "", designationCode: "", empCatCode: "",
        compId: "", error: "", applicationDate: emp.uploadedAt ? istWallClock(emp.uploadedAt) : ""
      };
      const numbered = {
        FORM: numberedReportDocuments(emp.documents, "FORM"),
        OTHER: numberedReportDocuments(emp.documents, "OTHER"),
      };
      excelDocMappings.forEach((dt) => {
        const key = dt.slotId ? `doc_${dt.type}_${dt.slotId}` : `doc_${dt.type}`;
        const doc = dt.slotId && (dt.type === "FORM" || dt.type === "OTHER")
          ? numbered[dt.type].get(Number(dt.slotId.slice(-1)))
          : emp.documents.find(d => d.type === dt.type);
        rowData[key] = getDocHyperlink(doc, dt.linkText);
      });
      worksheet.addRow(rowData);
    });
    addWorksheetNavigation(worksheet);
    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer as ArrayBuffer);
  }

  static async generateEmployeePdf(employeeId: string, baseUrl: string): Promise<Buffer> {
    const employee = await prisma.employee.findUnique({ where: { id: employeeId }, include: { documents: true } });
    if (!employee) throw new Error("Employee not found.");
    return new Promise((resolve, reject) => {
      try {
        const doc = new PDFDocument({ margin: 50, size: "A4" });
        const buffers: Buffer[] = [];
        doc.on("data", buffers.push.bind(buffers));
        doc.on("end", () => resolve(Buffer.concat(buffers)));
        renderEmployeeProfileLayout(doc, employee, baseUrl);
        doc.end();
      } catch (error) { reject(error); }
    });
  }

  static async generateBulkPdf(filters: ReportFilters, baseUrl: string): Promise<Buffer> {
    const where = await buildReportFilter(filters);
    const employees = await prisma.employee.findMany({ where, orderBy: { joiningDate: "desc" }, include: { documents: true } });
    if (!employees.length) throw new Error("No employees found for the selected filters.");
    return new Promise((resolve, reject) => {
      try {
        const doc = new PDFDocument({ margin: 50, size: "A4" });
        const buffers: Buffer[] = [];
        doc.on("data", buffers.push.bind(buffers));
        doc.on("end", () => resolve(Buffer.concat(buffers)));
        employees.forEach((employee, index) => {
          if (index > 0) doc.addPage();
          renderEmployeeProfileLayout(doc, employee, baseUrl);
        });
        doc.end();
      } catch (error) { reject(error); }
    });
  }

  static async getFilteredUpdateRequests(filters: ReportFilters) {
    const where = await buildUpdateRequestFilter(filters);
    return prisma.updateRequest.findMany({
      where,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        employeeId: true,
        firstName: true,
        surname: true,
        employeeCode: true,
        updateCategory: true,
        status: true,
        createdAt: true,
        Employee: { select: { unit: true, joiningDate: true } },
      },
    });
  }

  static async exportUpdatesExcel(filters: ReportFilters, baseUrl: string): Promise<Buffer> {
    const where = await buildUpdateRequestFilter(filters);
    const requests = await prisma.updateRequest.findMany({ where, orderBy: { createdAt: 'desc' }, include: { Employee: true } });
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Update Requests');

    worksheet.columns = [
      { header: 'UPDATE REQUEST ID', key: 'id', width: 20 },
      { header: 'APPLICATION ID', key: 'employeeId', width: 25 },
      { header: 'EMPLOYEE CODE', key: 'employeeCode', width: 15 },
      { header: 'EMPLOYEE NAME', key: 'name', width: 30 },
      { header: 'UPDATE CATEGORY', key: 'category', width: 25 },
      { header: 'STATUS', key: 'status', width: 15 },
      { header: 'SUBMITTED DATE', key: 'submittedDate', width: 20, style: { numFmt: 'dd-mm-yyyy hh:mm:ss' } },
      { header: 'UNIT', key: 'unit', width: 20 },
      { header: 'DOJ', key: 'joiningDate', width: 15, style: { numFmt: 'dd-mm-yyyy' } },
      { header: 'DETAILS', key: 'details', width: 50 },
    ];
    worksheet.getRow(1).font = { bold: true };

    requests.forEach(req => {
      worksheet.addRow({
        id: req.id,
        employeeId: req.employeeId,
        employeeCode: req.employeeCode || '',
        name: `${req.firstName} ${req.surname}`.trim(),
        category: req.updateCategory.replace(/_/g, ' '),
        status: req.status,
        submittedDate: istWallClock(req.createdAt),
        unit: req.Employee?.unit || '',
        joiningDate: excelDate(req.Employee?.joiningDate),
        details: JSON.stringify(req.updateData, displayUpdateValue),
      });
    });

    addWorksheetNavigation(worksheet);
    const buffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(buffer as ArrayBuffer);
  }

  static async generateUpdatePdf(id: string, baseUrl: string): Promise<Buffer> {
    const req = await prisma.updateRequest.findUnique({ where: { id }, include: { Employee: true } });
    if (!req) throw new Error("Update request not found.");
    return new Promise((resolve, reject) => {
      try {
        const doc = new PDFDocument({ margin: 50, size: "A4" });
        const buffers: Buffer[] = [];
        doc.on("data", buffers.push.bind(buffers));
        doc.on("end", () => resolve(Buffer.concat(buffers)));
        renderUpdateRequestLayout(doc, req);
        doc.end();
      } catch (error) { reject(error); }
    });
  }

  static async generateUpdatesBulkPdf(filters: ReportFilters, baseUrl: string): Promise<Buffer> {
    const where = await buildUpdateRequestFilter(filters);
    const requests = await prisma.updateRequest.findMany({ where, orderBy: { createdAt: "desc" }, include: { Employee: true } });
    if (!requests.length) throw new Error("No update requests found for the selected filters.");
    return new Promise((resolve, reject) => {
      try {
        const doc = new PDFDocument({ margin: 50, size: "A4" });
        const buffers: Buffer[] = [];
        doc.on("data", buffers.push.bind(buffers));
        doc.on("end", () => resolve(Buffer.concat(buffers)));
        requests.forEach((req, index) => {
          if (index > 0) doc.addPage();
          renderUpdateRequestLayout(doc, req);
        });
        doc.end();
      } catch (error) { reject(error); }
    });
  }
}
