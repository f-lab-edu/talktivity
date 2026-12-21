import { decidePayAppWebhook, payappWebhookSchema } from "@/lib/core/billing/payapp-webhook";
import { captureBillingEvent } from "@/lib/server/billing-analytics";
import { getOrder, processOrder } from "@/lib/server/billing-orders";
import { payappConfig } from "@/lib/server/payapp";

function reply(body: "SUCCESS" | "FAIL", status = 200) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  try {
    // Refund notifications must still work when new purchases are off or tester-only.
    const config = payappConfig();
    if (!config) return reply("FAIL", 503);
    if (
      request.headers.get("Content-Type")?.split(";")[0]?.trim() !==
      "application/x-www-form-urlencoded"
    )
      return reply("FAIL", 400);
    const form = new URLSearchParams(await request.text());
    if ([...form.keys()].some((key) => form.getAll(key).length !== 1)) return reply("FAIL", 400);
    const parsed = payappWebhookSchema.safeParse(Object.fromEntries(form));
    if (!parsed.success) return reply("FAIL", 400);
    const order = await getOrder(parsed.data.var1);
    if (!order) return reply("FAIL", 400);
    const decision = decidePayAppWebhook(parsed.data, order, config);
    switch (decision.kind) {
      case "invalid":
        return reply("FAIL", 401);
      case "ignore":
        return reply("SUCCESS");
      case "grant":
      case "revoke":
      case "cancel": {
        const applied = await processOrder({
          orderId: order.id,
          mulNo: parsed.data.mul_no,
          amount: parsed.data.price,
          action: decision.kind,
        });
        if (applied && order.posthogId) {
          switch (decision.kind) {
            case "grant":
              await captureBillingEvent(order.posthogId, {
                event: "payment_success",
                properties: { credits: order.credits, amount: order.amount, currency: "KRW" },
              });
              break;
            case "revoke":
              await captureBillingEvent(order.posthogId, {
                event: "refund_processed",
                properties: { credits: order.credits },
              });
              break;
            case "cancel":
              break;
          }
        }
        return reply("SUCCESS");
      }
      default: {
        const exhaustive: never = decision.kind;
        return exhaustive;
      }
    }
  } catch (error) {
    if (!(error instanceof Error)) throw error;
    // No payload, credentials, phone number, or vendor error text enters logs.
    console.error("PayApp webhook storage failed");
    return reply("FAIL", 500);
  }
}
