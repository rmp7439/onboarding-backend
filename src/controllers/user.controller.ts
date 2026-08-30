import { Request, Response } from 'express';
import { UserService } from '../services/user/user.service';
import { prisma } from '../config/prisma';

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

const MOBILE_REGEX = /^[6-9]\d{9}$/;

export const getUsers = async (req: Request, res: Response): Promise<void> => {
  try {
    const users = await UserService.getUsers();
    res.status(200).json({ success: true, data: users });
  } catch (error: any) {
    res.status(500).json({ success: false, error: 'Failed to fetch users.' });
  }
};

export const createUser = async (req: Request, res: Response): Promise<void> => {
  try {
    const { userId, name, mobile, password } = req.body;
    
    if (!userId || !name || !mobile || !password) {
      res.status(400).json({ success: false, error: 'User ID, name, mobile, and password are required.' });
      return;
    }
    
    if (!MOBILE_REGEX.test(mobile)) {
      res.status(400).json({ success: false, error: 'Please enter a valid 10-digit mobile number.' });
      return;
    }
    
    const user = await UserService.createUser(req.body, getActorContext(req));
    res.status(201).json({ success: true, data: user });
  } catch (error: any) {
    const statusCode = error.message.includes('already registered') ? 409 : 400;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const updateUser = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    if (req.body.mobile && !MOBILE_REGEX.test(req.body.mobile)) {
      res.status(400).json({ success: false, error: 'Please enter a valid 10-digit mobile number.' });
      return;
    }
    const user = await UserService.updateUser(String(id), req.body, getActorContext(req));
    res.status(200).json({ success: true, data: user });
  } catch (error: any) {
    const statusCode = error.message.includes('already registered') ? 409 : 400;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const deleteUser = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    await UserService.deleteUser(String(id), getActorContext(req));
    res.status(200).json({ success: true, data: { deleted: true } });
  } catch (error: any) {
    res.status(500).json({ success: false, error: 'Failed to delete user.' });
  }
};

export const assignUnits = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { unitIds } = req.body;
    
    if (!Array.isArray(unitIds)) {
      res.status(400).json({ success: false, error: 'unitIds must be an array.' });
      return;
    }

    const updatedUser = await UserService.assignUnits(String(id), unitIds, getActorContext(req));
    res.status(200).json({ success: true, data: updatedUser });
  } catch (error: any) {
    const statusCode = error.message.includes('not found') ? 404 : 400;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const getMyUnits = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { units: { include: { unit: true } } }
    });
    const units = user?.units.map(u => u.unit.name) || [];
    res.status(200).json({ success: true, data: units });
  } catch (error: any) {
    res.status(500).json({ success: false, error: 'Failed to fetch assigned units.' });
  }
};

export const getMe = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    const profile = await UserService.getMe(userId);
    res.status(200).json({ success: true, data: profile });
  } catch (error: any) {
    res.status(404).json({ success: false, error: error.message || 'Failed to fetch profile.' });
  }
};

export const resetPassword = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const { password } = req.body;
    
    if (!password || typeof password !== 'string' || password.trim() === '') {
      res.status(400).json({ success: false, error: 'A valid new password is required.' });
      return;
    }

    await UserService.resetPassword(String(id), password, getActorContext(req));
    res.status(200).json({ success: true, data: { message: "Password reset successfully." } });
  } catch (error: any) {
    const statusCode = error.message.includes('not found') ? 404 : 400;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};