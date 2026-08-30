import { Request, Response } from 'express';
import { UnitService } from '../services/unit/unit.service';

const getActorContext = (req: Request) => {
  const adminReq = (req as any).admin || (req as any).user;
  return {
    id: adminReq?.id || 'unknown',
    name: adminReq?.name || adminReq?.username || 'unknown',
    username: adminReq?.username || 'unknown',
    role: adminReq?.role || 'unknown',
    ip: req.ip,
    userAgent: req.get('User-Agent')
  };
};

export const getUnits = async (req: Request, res: Response): Promise<void> => {
  try {
    const units = await UnitService.getUnits();
    res.status(200).json({ success: true, data: units });
  } catch (error: any) {
    res.status(500).json({ success: false, error: 'Failed to fetch units.' });
  }
};

export const createUnit = async (req: Request, res: Response): Promise<void> => {
  try {
    const { name, requiredFields } = req.body;
    if (!name || typeof name !== 'string' || name.trim() === '') {
      res.status(400).json({ success: false, error: 'Unit name is required and cannot be empty.' });
      return;
    }
    const unit = await UnitService.createUnit(name.trim(), requiredFields || [], getActorContext(req));
    res.status(201).json({ success: true, data: unit });
  } catch (error: any) {
    const statusCode = error.message.includes('already exists') ? 409 : 400;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const updateUnit = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { name, requiredFields } = req.body;
    if (!name || typeof name !== 'string' || name.trim() === '') {
      res.status(400).json({ success: false, error: 'Unit name is required and cannot be empty.' });
      return;
    }
    const unit = await UnitService.updateUnit(String(id), name.trim(), requiredFields || [], getActorContext(req));
    res.status(200).json({ success: true, data: unit });
  } catch (error: any) {
    const statusCode = error.message.includes('already exists') ? 409 : 400;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const deleteUnit = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    await UnitService.deleteUnit(String(id), getActorContext(req));
    res.status(200).json({ success: true, data: { deleted: true } });
  } catch (error: any) {
    res.status(500).json({ success: false, error: 'Failed to delete unit.' });
  }
};