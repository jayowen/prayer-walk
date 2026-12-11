import type { NextFunction, Request, Response } from "express";

// Anonymous device identity: the app sends its stable device id as a bearer
// token. There are no credentials to verify — the id IS the identity.
declare global {
  namespace Express {
    interface Request {
      deviceId?: string;
    }
  }
}

const DEVICE_ID_REGEX = /^[A-Za-z0-9_-]{8,128}$/;

export function deviceAuth(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (header?.startsWith("Bearer ")) {
    const token = header.slice(7).trim();
    if (DEVICE_ID_REGEX.test(token)) {
      req.deviceId = token;
    }
  }
  next();
}

export function requireDevice(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (!req.deviceId) {
    res.status(401).json({ message: "Missing device identity" });
    return;
  }
  next();
}
