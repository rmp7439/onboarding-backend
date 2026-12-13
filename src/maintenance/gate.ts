import { randomUUID } from "node:crypto";
import { prisma } from "../config/prisma";

export function maintenanceEnabled(): boolean {
  const flag = process.env.RETRO_MAINTENANCE_GATE;
  if (flag === undefined || flag === "false") return false;
  if (flag === "true") return true;
  throw new Error("Invalid RETRO_MAINTENANCE_GATE configuration");
}

export interface Admission {
  acquire(): Promise<string | null>;
  release(id: string): Promise<void>;
}

// A durable admission row survives process failure. Never expire it automatically.
// Serialize admissions and operator transitions on the singleton row.
export const admission: Admission = {
  async acquire() {
    const id = randomUUID();
    return prisma.$transaction(async tx => {
      const state = await tx.$queryRaw<{phase: string}[]>`
        SELECT phase FROM retro_maintenance.gate WHERE id = 1 FOR UPDATE
      `;
      if (state.length !== 1) throw new Error("Missing maintenance gate");
      if (state[0].phase !== "open") return null;
      const inserted = await tx.$executeRaw`
        INSERT INTO retro_maintenance.active (id) VALUES (${id}::uuid)
      `;
      if (inserted !== 1) throw new Error("Admission failed");
      return id;
    });
  },
  async release(id) {
    const removed = await prisma.$executeRaw`
      DELETE FROM retro_maintenance.active WHERE id = ${id}::uuid
    `;
    if (removed !== 1) throw new Error("Admission release failed");
  }
};
