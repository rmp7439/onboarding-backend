import { Request, Response, NextFunction } from 'express';
import jwt, { JwtPayload } from 'jsonwebtoken';
import { env } from '../config/env';
import { prisma } from '../config/prisma';

export const ROLES = {
  DEV: 'DEV',
  SUPER_ADMIN: 'SUPER_ADMIN',
  ADMIN: 'ADMIN',
  SUPERVISOR: 'SUPERVISOR',
} as const;

const ADMIN_ROLES = new Set<string>([ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN]);
const SUPERVISOR_ROLES = new Set<string>([ROLES.SUPERVISOR, 'USER']);

type ResolvedAccountType = 'ADMIN' | 'USER' | 'UNSUPPORTED' | 'INVALID';

function resolveAccountType(decoded: JwtPayload): ResolvedAccountType {
  if (decoded.accountType !== undefined) {
    if (decoded.accountType === 'ADMIN') return 'ADMIN';
    if (decoded.accountType === 'USER') return 'USER';
    return 'UNSUPPORTED';
  }

  // Backward-compatible resolution for tokens issued before accountType was added
  if (typeof decoded.role !== 'string' || decoded.role.trim() === '') {
    return 'INVALID';
  }
  if (ADMIN_ROLES.has(decoded.role)) return 'ADMIN';
  if (SUPERVISOR_ROLES.has(decoded.role)) return 'USER';
  return 'UNSUPPORTED';
}

export const authenticateToken = async (
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ success: false, error: 'Authentication required. Token missing.' });
    return;
  }

  const token = authHeader.split(' ')[1];
  let decoded: JwtPayload;

  try {
    const verified = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
    if (typeof verified === 'string' || !verified || typeof verified.id !== 'string' || !verified.id.trim()) {
      res.status(401).json({ success: false, error: 'Invalid or expired token.' });
      return;
    }
    decoded = verified;
  } catch {
    res.status(401).json({ success: false, error: 'Invalid or expired token.' });
    return;
  }

  const accountType = resolveAccountType(decoded);
  if (accountType === 'INVALID') {
    res.status(401).json({ success: false, error: 'Invalid or expired token.' });
    return;
  }
  if (accountType === 'UNSUPPORTED') {
    res.status(403).json({ success: false, error: 'Access forbidden. Unauthorized role.' });
    return;
  }

  try {
    if (accountType === 'ADMIN') {
      const admin = await prisma.admin.findUnique({
        where: { id: decoded.id },
        select: {
          id: true,
          name: true,
          username: true,
          role: true,
          active: true,
        },
      });

      if (!admin || !admin.active) {
        res.status(401).json({ success: false, error: 'Account is inactive or no longer exists.' });
        return;
      }

      const authContext = {
        id: admin.id,
        name: admin.name,
        username: admin.username,
        role: admin.role,
        accountType: 'ADMIN' as const,
      };
      (req as any).admin = authContext;
      (req as any).user = authContext;
      next();
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: {
        id: true,
        userId: true,
        name: true,
        mobile: true,
        active: true,
      },
    });

    if (!user || !user.active) {
      res.status(401).json({ success: false, error: 'Account is inactive or no longer exists.' });
      return;
    }

    const authContext = {
      id: user.id,
      userId: user.userId,
      name: user.name,
      mobile: user.mobile,
      role: ROLES.SUPERVISOR,
      accountType: 'USER' as const,
    };
    (req as any).user = authContext;
    (req as any).admin = undefined;
    next();
  } catch {
    res.status(500).json({ success: false, error: 'Failed to verify account status.' });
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
        error: `Access forbidden. Requires one of: ${allowedRoles.join(', ')}.`,
      });
      return;
    }
    next();
  };
};

export const authenticateAdmin = [authenticateToken, RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN)];
export const authenticateUser = [authenticateToken, RequireRole(ROLES.DEV, ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.SUPERVISOR)];