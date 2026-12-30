import type { VerifiedIdentity } from '../services/jwtVerifier';

declare global {
  namespace Express {
    interface Request {
      auth?: VerifiedIdentity;
    }
  }
}

export {};
