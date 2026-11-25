import "server-only";
import { z } from "zod";
import { payUrlSchema } from "@/lib/core/billing/contracts";
import { payappHash } from "@/lib/core/billing/payapp-hash";

export class PayAppError extends Error {
  constructor(
    readonly code:
      | "BILLING_DISABLED"
      | "BILLING_UNAVAILABLE"
      | "CHECKOUT_FAILED"
      | "PRODUCT_NOT_FOUND",
  ) {
    super(code);
    this.name = "PayAppError";
  }
}

export function payappConfig() {
  const {
    PAYAPP_USERID: userid,
    PAYAPP_LINKKEY: linkkey,
    PAYAPP_LINKVAL: linkval,
    PAYAPP_REQUESTKEY: requestkey,
  } = process.env;
  if (!userid || !linkkey || !linkval || !requestkey) return null;
  return {
    userid,
    linkkey,
    linkval,
    requestkey,
    payTypes: process.env.PAYAPP_PAY_TYPES?.trim() || "card,rbank,naverpay",
  };
}

export function billingMode(): "off" | "test" | "live" {
  const mode = z.enum(["off", "test", "live"]).safeParse(process.env.BILLING_MODE);
  return payappConfig() && mode.success ? mode.data : "off";
}

export function userCanPurchase(userId: string): boolean {
  switch (billingMode()) {
    case "off":
      return false;
    case "live":
      return true;
    case "test":
      return (process.env.BILLING_TEST_USER_IDS ?? "").split(",").some((value) => {
        const parsed = z.uuid().safeParse(value.trim());
        return parsed.success && parsed.data.toLowerCase() === userId.toLowerCase();
      });
  }
}

export async function requestPayment(input: {
  readonly orderId: string;
  readonly name: string;
  readonly amount: number;
  readonly returnUrl: string;
  readonly feedbackUrl: string;
  readonly phone: string | null;
}) {
  const config = payappConfig();
  if (!config) throw new PayAppError("BILLING_DISABLED");
  // PayApp timestamps are Korea local time, independent of the deployment's timezone.
  const requestdate = new Date(Date.now() + 9 * 60 * 60_000)
    .toISOString()
    .slice(0, 19)
    .replace(/\D/g, "");
  const body = new URLSearchParams({
    cmd: "payrequest",
    userid: config.userid,
    linkkey: config.linkkey,
    requestdate,
    hash: payappHash(config.userid, requestdate, config.requestkey),
    goodname: input.name,
    price: String(input.amount),
    var1: input.orderId,
    returnurl: input.returnUrl,
    feedbackurl: input.feedbackUrl,
    openpaytype: config.payTypes,
    smsuse: "n",
    checkretry: "y",
    skip_cstpage: "n",
    ...(input.phone ? { recvphone: input.phone } : {}),
  });
  try {
    // Never retry creation: the first request may already have created a payable transaction.
    const response = await fetch("https://api.payapp.kr/oapi/v2", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(30_000),
      cache: "no-store",
    });
    if (!response.ok) throw new PayAppError("CHECKOUT_FAILED");
    const result = z
      .object({
        state: z.literal("1"),
        mul_no: z.string().regex(/^\d+$/),
        payurl: payUrlSchema,
      })
      .parse(Object.fromEntries(new URLSearchParams(await response.text())));
    return { mulNo: result.mul_no, payUrl: result.payurl };
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    throw new PayAppError("CHECKOUT_FAILED");
  }
}
