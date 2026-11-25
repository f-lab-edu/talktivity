import { z } from "zod";
import { equalPayAppSecret, type PayAppCredentials, payappHash } from "./payapp-hash";

export const payappWebhookSchema = z.object({
  userid: z.string().min(1),
  linkkey: z.string().min(1),
  linkval: z.string().min(1),
  var1: z.uuid(),
  mul_no: z.string().regex(/^\d+$/),
  price: z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(1000).max(2147483647)),
  pay_state: z.string().regex(/^\d+$/),
  hash: z.string().optional(),
  responsedate: z.string().optional(),
});

export type PayAppDecision = {
  readonly kind: "invalid" | "grant" | "revoke" | "cancel" | "ignore";
};

export function decidePayAppWebhook(
  input: z.infer<typeof payappWebhookSchema>,
  order: { readonly id: string; readonly amount: number; readonly mulNo: string | null },
  credentials: PayAppCredentials,
): PayAppDecision {
  if (
    !equalPayAppSecret(input.userid, credentials.userid) ||
    !equalPayAppSecret(input.linkkey, credentials.linkkey) ||
    !equalPayAppSecret(input.linkval, credentials.linkval) ||
    input.var1 !== order.id ||
    input.price !== order.amount ||
    (order.mulNo !== null && input.mul_no !== order.mulNo)
  )
    return { kind: "invalid" };
  // A retry can be much older than 15 minutes. Authenticity, not freshness, is checked here.
  if (
    input.hash !== undefined &&
    (!input.responsedate ||
      !/^\d{14}$/.test(input.responsedate) ||
      !equalPayAppSecret(
        input.hash,
        payappHash(credentials.userid, input.responsedate, credentials.requestkey),
      ))
  )
    return { kind: "invalid" };
  switch (input.pay_state) {
    case "4":
      return { kind: "grant" };
    case "9":
    case "64":
    case "70":
    case "71":
      return { kind: "revoke" };
    case "8":
    case "32":
      return { kind: "cancel" };
    default:
      // PayApp's state namespace is open; authenticated unrelated states are acknowledged.
      return { kind: "ignore" };
  }
}
