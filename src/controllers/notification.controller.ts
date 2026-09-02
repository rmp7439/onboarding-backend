import { Request, Response } from 'express';
import { prisma } from '../config/prisma';

export const registerToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    const { token, platform } = req.body;
    
    if (!token) {
      res.status(400).json({ success: false, error: 'Push token is required.' });
      return;
    }

    await prisma.userPushToken.upsert({
      where: { token },
      update: { userId, active: true, platform, lastUsedAt: new Date() },
      create: { userId, token, platform }
    });
    
    res.status(200).json({ success: true });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
};

export const getUnreadCount = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    const count = await prisma.notification.count({ 
      where: { userId, readAt: null } 
    });
    
    res.status(200).json({ success: true, data: { count } });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
};

export const markRead = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    
    // Explicitly cast to string to satisfy Prisma and resolve ts(2322)
    const employeeId = String(req.params.employeeId);

    await prisma.notification.updateMany({
      where: { userId, employeeId },
      data: { readAt: new Date() }
    });
    
    res.status(200).json({ success: true });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
};