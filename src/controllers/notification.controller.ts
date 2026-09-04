import { Request, Response } from 'express';
import { prisma } from '../config/prisma';
import { logger } from '../utils/logger'; 

export const registerToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = (req as any).user.id;
    const { token, platform } = req.body;
    
    console.log(`[Push] Token registration request received`);
    console.log(`[Push] Authenticated user: ${userId}`);

    if (!token) {
      res.status(400).json({ success: false, error: 'Push token is required.' });
      return;
    }

    await prisma.userPushToken.upsert({
      where: { token },
      update: { userId, active: true, platform, lastUsedAt: new Date() },
      create: { userId, token, platform }
    });
    
    console.log(`[Push] Token saved successfully for user: ${userId}`);
    res.status(200).json({ success: true });
  } catch (err: any) {
    console.error(`[Push] Registration failed for user ${(req as any)?.user?.id}:`, err.message);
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