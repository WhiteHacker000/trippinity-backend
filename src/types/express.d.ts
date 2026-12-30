import type { VerifiedIdentity } from '../services/jwtVerifier';
import type { ResolvedProfile } from '../services/profileService';

declare global {
  namespace Express {
    interface Request {
      auth?: VerifiedIdentity;
      profile?: ResolvedProfile;
    }
  }
}

export {};
