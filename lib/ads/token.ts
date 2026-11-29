import crypto from "crypto";

export function generateAgentToken(): string {
  return `smag_${crypto.randomBytes(24).toString("hex")}`;
}

export function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}
