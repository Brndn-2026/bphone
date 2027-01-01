import type { Request, Response } from "express";
import { z } from "zod";

export function uuidParam(req: Request, res: Response, name: string, error: string) {
  const parsed = z.string().uuid().safeParse(req.params[name]);
  if (!parsed.success) {
    res.status(404).json({ error });
    return undefined;
  }
  return parsed.data;
}
