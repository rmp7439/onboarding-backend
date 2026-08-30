import { prisma } from '../../config/prisma';
import { ActivityLogService, ActorContext } from '../logging/activity-log.service';

export class UnitService {
  static async getUnits() {
    return prisma.unit.findMany({
      orderBy: { name: 'asc' }
    });
  }

  static async createUnit(name: string, requiredFields: string[] = [], actor: ActorContext) {
    const existing = await prisma.unit.findUnique({ where: { name } });
    if (existing) throw new Error('Unit name already exists.');

    const newUnit = await prisma.unit.create({
      data: { name, requiredFields }
    });

    await ActivityLogService.logAction({
      action: "UNIT_CREATED",
      actor,
      target: { id: newUnit.id, name: newUnit.name, type: "UNIT" },
      changes: [
        { field: "name", old: null, new: newUnit.name },
        { field: "requiredFields", old: null, new: newUnit.requiredFields }
      ]
    });

    return newUnit;
  }

  static async updateUnit(id: string, name: string, requiredFields: string[] = [], actor: ActorContext) {
    const existing = await prisma.unit.findUnique({ where: { id } });
    if (!existing) throw new Error('Unit not found.');
    
    if (existing.isProtected && existing.name !== name) {
      throw new Error('This protected system unit cannot be renamed.');
    }

    const existingName = await prisma.unit.findUnique({ where: { name } });
    if (existingName && existingName.id !== id) throw new Error('Unit name already exists.');

    const updatedUnit = await prisma.unit.update({
      where: { id },
      data: { name, requiredFields }
    });

    const changes = ActivityLogService.computeChanges(existing, updatedUnit);
    if (changes.length > 0) {
      await ActivityLogService.logAction({
        action: "UNIT_UPDATED",
        actor,
        target: { id: updatedUnit.id, name: updatedUnit.name, type: "UNIT" },
        changes
      });
    }

    return updatedUnit;
  }

  static async deleteUnit(id: string, actor: ActorContext) {
    const existing = await prisma.unit.findUnique({ where: { id } });
    if (!existing) throw new Error('Unit not found.');
    
    if (existing.isProtected) {
      throw new Error('This is a protected system unit and cannot be deleted.');
    }

    await prisma.unit.delete({
      where: { id }
    });

    await ActivityLogService.logAction({
      action: "UNIT_DELETED",
      actor,
      target: { id: existing.id, name: existing.name, type: "UNIT" }
    });

    return true;
  }
}