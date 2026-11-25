import { createHash, timingSafeEqual } from "node:crypto";

export type PayAppCredentials = {
  readonly userid: string;
  readonly linkkey: string;
  readonly linkval: string;
  readonly requestkey: string;
};

export function payappHash(userid: string, timestamp: string, requestkey: string): string {
  return createHash("sha256").update(`${userid}${timestamp}${requestkey}`).digest("hex");
}

export function equalPayAppSecret(actual: string, expected: string): boolean {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
