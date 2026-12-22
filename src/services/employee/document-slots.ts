import { DocumentType } from "@prisma/client";

export const DOCUMENT_SLOTS: Record<string, DocumentType> = {
  aadhaar_front: "AADHAAR", aadhaar_back: "AADHAAR", pan_main: "PAN",
  voter_front: "VOTER_ID", voter_back: "VOTER_ID",
  driving_front: "DRIVING_LICENSE", driving_back: "DRIVING_LICENSE",
  ...Object.fromEntries([1,2,3,4,5].map(n => ["discharge_" + n, "DISCHARGE_BOOK"])),
  bank_main: "BANK_PASSBOOK", education_main: "EDUCATION",
  ...Object.fromEntries([1,2,3].map(n => ["others_" + n, "OTHER"])),
  ...Object.fromEntries([1,2,3].map(n => ["form_" + n, "FORM"])),
};
type SlotDocument = {id: string; type: string; slotId?: string | null; originalFilename?: string | null; uploadedAt?: Date | string};
const uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
export function resolveDocumentSlot(doc: SlotDocument): string | null {
  const candidates = Object.keys(DOCUMENT_SLOTS).filter(slot => DOCUMENT_SLOTS[slot] === doc.type);
  if (doc.slotId) return candidates.includes(doc.slotId) ? doc.slotId : null;
  // Only trust a generated filename's exact slot suffix, not a substring in a person's name.
  const name = doc.originalFilename || "";
  const match = candidates.find(slot => new RegExp("^(?:REG_|.+_)" + slot + "_(?:[0-9]+_)?" + uuid + "\\.pdf$", "i").test(name));
  if (match) return match;
  // A one-slot document type has no front/back ambiguity.
  return candidates.length === 1 ? candidates[0] : null;
}
export function classifyDocuments<T extends SlotDocument>(documents: T[]) {
  const bySlot: Record<string, T[]> = {};
  const uncertain = new Set<string>();
  const counts: Record<string, number> = {};
  for (const doc of documents) {
    counts[doc.type] = (counts[doc.type] || 0) + 1;
    const slot = resolveDocumentSlot(doc);
    if (slot) (bySlot[slot] ??= []).push(doc);
    else uncertain.add(doc.type);
  }
  for (const docs of Object.values(bySlot)) {
    docs.sort((a, b) => new Date(a.uploadedAt ?? 0).getTime() - new Date(b.uploadedAt ?? 0).getTime() || a.id.localeCompare(b.id));
  }
  const blocked = Object.keys(DOCUMENT_SLOTS).filter(slot => uncertain.has(DOCUMENT_SLOTS[slot]) && !bySlot[slot]?.length);
  return { bySlot, blocked, uncertain: [...uncertain], counts };
}

// Keep legacy ordering for unidentified files. Within fully identified groups, canonical slot
// order ensures that a newly supplied front image never ends up behind the back image.
export function sortDocumentSlots<T extends SlotDocument>(documents: T[]): T[] {
  const result = [...documents];
  for (const type of new Set(documents.map(d => d.type))) {
    const positions = result.map((doc, index) => doc.type === type ? index : -1).filter(i => i >= 0);
    const group = positions.map(i => result[i]);
    if (group.some(d => !resolveDocumentSlot(d))) continue;
    const order = Object.keys(DOCUMENT_SLOTS);
    group.sort((a,b) => order.indexOf(resolveDocumentSlot(a)!) - order.indexOf(resolveDocumentSlot(b)!));
    positions.forEach((i, n) => { result[i] = group[n]; });
  }
  return result;
}
