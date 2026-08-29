import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';

export const ROLES = {
  DEV: 'DEV',
  SUPER_ADMIN: 'SUPER_ADMIN',
  ADMIN: 'ADMIN',
  SUPERVISOR: 'SUPERVISOR',
} as const;

export const authenticateToken = (req: Request, res: Response, next: NextFunction): void => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ success: false, error: 'Authentication required. Token missing.' });
      return;
    }
    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, env.JWT_SECRET) as any;
    (req as any).admin = decoded;
    (req as any).user = decoded;
    next();
  } catch (error) {
    res.status(401).json({ success: false, error: 'Invalid or expired token.' });
  }
};

export const RequireRole = (...allowedRoles: string[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    const user = (req as any).user;
    if (!user || !user.role) {
      res.status(403).json({ success: false, error: 'Access forbidden. Role identity missing.' });
      return;
    }
    if (!allowedRoles.includes(user.role)) {
      res.status(403).json({ 
        success: false, 
        error: `Access forbidden. Requires one of: ${allowedRoles.join(', ')}.` 
      });
      return;
    }
    next();
  };
};

export const authenticateAdmin = [authenticateToken, RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN)];
export const authenticateUser = [authenticateToken, RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.SUPERVISOR)];