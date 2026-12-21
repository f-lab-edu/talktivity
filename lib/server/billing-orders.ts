import "server-only";
import { z } from "zod";
import { BillingStoreError, billingCatalog } from "@/lib/server/billing-store";
import { billingMode, PayAppError, requestPayment, userCanPurchase } from "@/lib/server/payapp";
import { supabaseAdmin } from "@/lib/server/supabase";

export async function purchaseProducts(userId: string) {
  if (!userCanPurchase(userId)) return [];
  return (await billingCatalog()).flatMap((product) =>
    product.active && product.amount !== null
      ? [
          {
            id: product.id,
            name: product.name,
            credits: product.credits,
            amount: product.amount,
            currency: "KRW",
          },
        ]
      : [],
  );
}

export async function createCheckout(
  userId: string,
  input: {
    readonly productId: string;
    readonly phone: string;
    readonly posthogId?: string | undefined;
  },
  origin: string,
) {
  if (billingMode() === "off") throw new PayAppError("BILLING_DISABLED");
  if (!userCanPurchase(userId)) throw new PayAppError("BILLING_UNAVAILABLE");
  const product = (await purchaseProducts(userId)).find((item) => item.id === input.productId);
  if (!product) throw new PayAppError("PRODUCT_NOT_FOUND");
  const orderId = crypto.randomUUID();
  const inserted = await supabaseAdmin()
    .from("orders")
    .insert({
      id: orderId,
      user_id: userId,
      product_id: product.id,
      amount: product.amount,
      credits: product.credits,
      posthog_id: input.posthogId || null,
    });
  if (inserted.error) throw new BillingStoreError("DATABASE_ERROR");
  const payment = await requestPayment({
    orderId,
    name: product.name,
    amount: product.amount,
    phone: input.phone,
    returnUrl: new URL("/#paid-report-area", origin).href,
    feedbackUrl: new URL("/api/billing/payapp-webhook", origin).href,
  });
  // The webhook may bind mul_no first. Never overwrite its terminal status.
  const attached = await supabaseAdmin()
    .from("orders")
    .update({ mul_no: payment.mulNo })
    .eq("id", orderId)
    .or(`mul_no.is.null,mul_no.eq.${payment.mulNo}`)
    .select("id")
    .single();
  if (attached.error) throw new BillingStoreError("DATABASE_ERROR");
  return payment.payUrl;
}

export async function getOrder(id: string) {
  const { data, error } = await supabaseAdmin()
    .from("orders")
    .select("id, amount, credits, posthog_id, mul_no")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new BillingStoreError("DATABASE_ERROR");
  if (!data) return null;
  const row = z
    .object({
      id: z.uuid(),
      amount: z.number().int().min(1000),
      credits: z.number().int().positive(),
      posthog_id: z.string().nullable(),
      mul_no: z.string().nullable(),
    })
    .parse(data);
  return {
    id: row.id,
    amount: row.amount,
    credits: row.credits,
    posthogId: row.posthog_id,
    mulNo: row.mul_no,
  };
}

export async function processOrder(input: {
  readonly orderId: string;
  readonly mulNo: string;
  readonly amount: number;
  readonly action: "grant" | "revoke" | "cancel";
}) {
  const args = { p_order: input.orderId, p_mul_no: input.mulNo, p_amount: input.amount };
  const { data, error } =
    input.action === "grant"
      ? await supabaseAdmin().rpc("complete_order", args)
      : await supabaseAdmin().rpc("settle_order", {
          ...args,
          p_status: input.action === "revoke" ? "refunded" : "canceled",
        });
  if (error) throw new BillingStoreError("DATABASE_ERROR");
  return z.boolean().parse(data);
}
