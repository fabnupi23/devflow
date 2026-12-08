import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import jwt from "jsonwebtoken";
import type { Env } from "../../config/env.js";
import { ConflictError, UnauthorizedError } from "../../lib/errors.js";
import { type PrismaClient, isUniqueViolation } from "../../lib/prisma.js";
import type { LoginInput, RegisterInput } from "./auth.schemas.js";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface Session {
  user: AuthUser;
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  /** Opaque refresh token; sent to the browser only as an httpOnly cookie. */
  refreshToken: string;
  refreshExpiresAt: Date;
}

const ISSUER = "devflow";
const AUDIENCE = "devflow-api";
const ALGORITHM = "HS256";
const USER_FIELDS = { id: true, email: true, name: true } as const;
export const INVALID_CREDENTIALS = "Invalid email or password";
export const SESSION_EXPIRED = "Session expired, please sign in again";

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export class AuthService {
  // Verified against when the email is unknown so response time does not reveal registered emails.
  private dummyHash: Promise<string> | undefined;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly env: Pick<
      Env,
      "JWT_SECRET" | "ACCESS_TOKEN_TTL_SECONDS" | "REFRESH_TOKEN_TTL_DAYS"
    >,
  ) {}

  async register(input: RegisterInput): Promise<Session> {
    const passwordHash = await hash(input.password);
    try {
      const user = await this.prisma.user.create({
        data: { email: input.email, name: input.name, passwordHash },
        select: USER_FIELDS,
      });
      return await this.startSession(user, randomUUID());
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError("An account with this email already exists");
      }
      throw error;
    }
  }

  async login(input: LoginInput): Promise<Session> {
    const user = await this.prisma.user.findUnique({ where: { email: input.email } });
    if (!user) {
      this.dummyHash ??= hash("timing-equalisation-placeholder");
      await verify(await this.dummyHash, input.password);
      throw new UnauthorizedError(INVALID_CREDENTIALS);
    }
    if (!(await verify(user.passwordHash, input.password))) {
      throw new UnauthorizedError(INVALID_CREDENTIALS);
    }
    return this.startSession({ id: user.id, email: user.email, name: user.name }, randomUUID());
  }

  /**
   * Exchanges a refresh token for a new session (rotation). A token can be used once: presenting
   * it again means it was copied, so every token of its family is revoked.
   */
  async refresh(rawToken: string): Promise<Session> {
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(rawToken) },
      include: { user: { select: USER_FIELDS } },
    });
    if (!stored || stored.revokedAt) {
      throw new UnauthorizedError(SESSION_EXPIRED);
    }
    // Atomic claim: only one request can mark the token as used.
    const claimed = await this.prisma.refreshToken.updateMany({
      where: { id: stored.id, usedAt: null, revokedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0) {
      await this.revokeFamily(stored.familyId);
      throw new UnauthorizedError(SESSION_EXPIRED);
    }
    if (stored.expiresAt <= new Date()) {
      throw new UnauthorizedError(SESSION_EXPIRED);
    }
    return this.startSession(stored.user, stored.familyId);
  }

  /** Ends the session the refresh token belongs to (all rotations of that sign-in). */
  async logout(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: sha256(rawToken) },
      select: { familyId: true },
    });
    if (stored) {
      await this.revokeFamily(stored.familyId);
    }
  }

  /** Verifies an access token and loads the user, so deleted accounts lose access immediately. */
  async authenticate(token: string): Promise<AuthUser> {
    let subject: string | undefined;
    try {
      const payload = jwt.verify(token, this.env.JWT_SECRET, {
        algorithms: [ALGORITHM],
        issuer: ISSUER,
        audience: AUDIENCE,
      });
      subject = typeof payload === "string" ? undefined : payload.sub;
    } catch (error) {
      if (error instanceof jwt.TokenExpiredError) {
        throw new UnauthorizedError("Token has expired");
      }
      throw new UnauthorizedError("Invalid token");
    }
    if (!subject || !/^[0-9a-f-]{36}$/i.test(subject)) {
      throw new UnauthorizedError("Invalid token");
    }
    const user = await this.prisma.user.findUnique({ where: { id: subject }, select: USER_FIELDS });
    if (!user) {
      throw new UnauthorizedError("Invalid token");
    }
    return user;
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async startSession(user: AuthUser, familyId: string): Promise<Session> {
    const refreshToken = randomBytes(32).toString("base64url");
    const refreshExpiresAt = new Date(Date.now() + this.env.REFRESH_TOKEN_TTL_DAYS * 86_400_000);
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        familyId,
        tokenHash: sha256(refreshToken),
        expiresAt: refreshExpiresAt,
      },
    });
    const accessToken = jwt.sign({}, this.env.JWT_SECRET, {
      algorithm: ALGORITHM,
      subject: user.id,
      issuer: ISSUER,
      audience: AUDIENCE,
      expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
    });
    return {
      user,
      accessToken,
      tokenType: "Bearer",
      expiresIn: this.env.ACCESS_TOKEN_TTL_SECONDS,
      refreshToken,
      refreshExpiresAt,
    };
  }
}
