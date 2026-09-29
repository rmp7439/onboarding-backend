import { Request, Response } from 'express';
import { UpdateRequestAdminService } from '../services/employee/update-request.service';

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

export const getUpdateRequests = async (req: Request, res: Response): Promise<void> => {
  try {
    const page = parseInt(req.query.page as string) || 1;
    const limit = parseInt(req.query.limit as string) || 10;
    const result = await UpdateRequestAdminService.getUpdateRequests(req.query, page, limit);
    res.status(200).json({ success: true, data: result });
  } catch (error: any) {
    res.status(500).json({ success: false, error: 'Failed to fetch update requests.' });
  }
};

export const getUpdateRequestById = async (req: Request, res: Response): Promise<void> => {
  try {
    const request = await UpdateRequestAdminService.getUpdateRequestById(String(req.params.id));
    res.status(200).json({ success: true, data: request });
  } catch (error: any) {
    const statusCode = error.message.includes('not found') ? 404 : 500;
    res.status(statusCode).json({ success: false, error: error.message });
  }
};

export const downloadUpdateDocument = async (req: Request, res: Response): Promise<void> => {
  try {
    const signedUrl = await UpdateRequestAdminService.getUpdateDocumentDownloadUrl(String(req.params.docId));
    res.redirect(signedUrl);
  } catch (error: any) {
    const statusCode = error.message.includes('not found') ? 404 : 500;
    res.status(statusCode).json({ success: false, error: 'Failed to fetch document.' });
  }
};

export const acceptUpdateRequest = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await UpdateRequestAdminService.acceptUpdateRequest(String(req.params.id), getActorContext(req));
    res.status(200).json({ success: true, data: result });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
};

export const rejectUpdateRequest = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.body.reason || !req.body.reason.trim()) {
      res.status(400).json({ success: false, error: "Rejection reason is required." });
      return;
    }
    const result = await UpdateRequestAdminService.rejectUpdateRequest(String(req.params.id), req.body.reason.trim(), getActorContext(req));
    res.status(200).json({ success: true, data: result });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
};

export const returnUpdateRequest = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.body.remark || !req.body.remark.trim()) {
      res.status(400).json({ success: false, error: "Correction remark is required." });
      return;
    }
    const result = await UpdateRequestAdminService.returnUpdateRequest(String(req.params.id), req.body.remark.trim(), getActorContext(req));
    res.status(200).json({ success: true, data: result });
  } catch (error: any) {
    res.status(400).json({ success: false, error: error.message });
  }
};