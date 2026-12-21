import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { payappHash } from "../lib/core/billing/payapp-hash";
import { decidePayAppWebhook, payappWebhookSchema } from "../lib/core/billing/payapp-webhook";
import { billingHarness, checkoutInput, userId } from "./helpers/billing";

vi.mock("server-only", () => ({}));
const wire = billingHarness();
const credentials = { userid: "merchant", linkkey: "key", linkval: "value", requestkey: "request" };
const order = { id: "11111111-1111-4111-8111-111111111111", amount: 4900, mulNo: "12345" };
const feedback = {
  userid: "merchant",
  linkkey: "key",
  linkval: "value",
  var1: order.id,
  price: "4900",
  mul_no: "12345",
  pay_state: "4",
  responsedate: "20260101000000",
  hash: payappHash("merchant", "20260101000000", "request"),
};

describe("PayApp 웹훅 검증", () => {
  it.each([
    ["4", "grant"],
    ["9", "revoke"],
    ["64", "revoke"],
    ["70", "revoke"],
    ["71", "revoke"],
    ["8", "cancel"],
    ["32", "cancel"],
    ["1", "ignore"],
    ["10", "ignore"],
    ["999", "ignore"],
  ])("상태 %s는 %s로 판단한다", (pay_state, kind) => {
    expect(
      decidePayAppWebhook(
        payappWebhookSchema.parse({ ...feedback, pay_state }),
        order,
        credentials,
      ),
    ).toEqual({ kind });
  });
  it.each([
    { userid: "forged" },
    { linkkey: "wrong" },
    { linkval: "wrong" },
    { price: "1000" },
    { mul_no: "98765" },
    { var1: "22222222-2222-4222-8222-222222222222" },
  ])("모든 상태에서 잘못된 인증·주문 필드를 거절한다: %j", (fields) => {
    for (const pay_state of ["4", "9", "8", "1"])
      expect(
        decidePayAppWebhook(
          payappWebhookSchema.parse({ ...feedback, ...fields, pay_state }),
          order,
          credentials,
        ),
      ).toEqual({ kind: "invalid" });
  });
  it("웹훅이 먼저 오면 아직 연결되지 않은 거래번호도 검증할 수 있다", () => {
    expect(
      decidePayAppWebhook(
        payappWebhookSchema.parse(feedback),
        { ...order, mulNo: null },
        credentials,
      ),
    ).toEqual({ kind: "grant" });
  });
  it("공식 sha256 공식과 일치하고 오래된 재시도 해시도 검증한다", () => {
    const responsedate = "20260101000000";
    const hash = createHash("sha256").update(`merchant${responsedate}request`).digest("hex");
    expect(payappHash("merchant", responsedate, "request")).toBe(hash);
    expect(
      decidePayAppWebhook(
        payappWebhookSchema.parse({ ...feedback, responsedate, hash }),
        order,
        credentials,
      ),
    ).toEqual({ kind: "grant" });
  });
  it.each([{ hash: "bad", responsedate: "20261125000000" }, { hash: "a".repeat(64) }])(
    "일치하지 않는 해시는 거절한다: %j",
    (fields) => {
      expect(
        decidePayAppWebhook(
          payappWebhookSchema.parse({ ...feedback, ...fields }),
          order,
          credentials,
        ),
      ).toEqual({ kind: "invalid" });
    },
  );
  it.each([
    { price: "4900.5" },
    { price: "-4900" },
    { var1: "invalid" },
    { mul_no: "x" },
    { hash: undefined },
    { hash: "" },
    { responsedate: undefined },
    { responsedate: "" },
    { responsedate: "2026112500000" },
    { responsedate: "202611250000000" },
    { responsedate: "2026112500000x" },
  ])("외부 필드 형식을 거절한다: %j", (fields) => {
    expect(payappWebhookSchema.safeParse({ ...feedback, ...fields }).success).toBe(false);
  });
});

describe("PayApp 서버 설정과 요청", () => {
  it.each([
    "BILLING_MODE",
    "PAYAPP_USERID",
    "PAYAPP_LINKKEY",
    "PAYAPP_LINKVAL",
    "PAYAPP_REQUESTKEY",
  ])("%s 누락은 결제를 끈다", async (key) => {
    vi.stubEnv(key, "");
    const { billingMode, userCanPurchase } = await import("../lib/server/payapp");
    expect(billingMode()).toBe("off");
    expect(userCanPurchase(userId)).toBe(false);
  });
  it.each(["off", "invalid"])("%s 모드는 결제를 끈다", async (mode) => {
    vi.stubEnv("BILLING_MODE", mode);
    const { billingMode } = await import("../lib/server/payapp");
    expect(billingMode()).toBe("off");
  });
  it("test에서는 UUID 허용 계정만, live에서는 모두 구매한다", async () => {
    const { userCanPurchase } = await import("../lib/server/payapp");
    vi.stubEnv("BILLING_TEST_USER_IDS", ` invalid, ${userId.toUpperCase()} ,`);
    expect(userCanPurchase(userId)).toBe(true);
    expect(userCanPurchase(order.id)).toBe(false);
    vi.stubEnv("BILLING_MODE", "live");
    expect(userCanPurchase(order.id)).toBe(true);
  });
  it.each(["", "card,rbank"])(
    "서버 가격·연락처·복귀 방법을 form으로 전송한다: %s",
    async (types) => {
      vi.stubEnv("PAYAPP_PAY_TYPES", types);
      wire.respond = async (request) => {
        expect(request.url).toBe("https://api.payapp.kr/oapi/v2");
        const form = new URLSearchParams(await request.text());
        expect(Object.fromEntries(form)).toMatchObject({
          cmd: "payrequest",
          userid: "merchant",
          price: "4900",
          var1: order.id,
          smsuse: "n",
          checkretry: "y",
          skip_cstpage: "n",
          recvphone: checkoutInput.phone,
          openpaytype: types || "card,rbank,naverpay,applepay,payco",
          returnurl: "https://app.example/#paid-report-area",
          feedbackurl: "https://app.example/api/billing/payapp-webhook",
        });
        expect(form.has("requestkey")).toBe(false);
        expect(form.has("linkval")).toBe(false);
        expect(form.has("requestdate")).toBe(false);
        expect(form.has("hash")).toBe(false);
        return new Response("state=1&mul_no=12345&payurl=https%3A%2F%2Fpayapp.kr%2Fpay%2Fabc");
      };
      const { requestPayment } = await import("../lib/server/payapp");
      expect(
        await requestPayment({
          orderId: order.id,
          name: "리포트",
          amount: 4900,
          phone: checkoutInput.phone,
          returnUrl: "https://app.example/#paid-report-area",
          feedbackUrl: "https://app.example/api/billing/payapp-webhook",
        }),
      ).toEqual({ mulNo: "12345", payUrl: "https://payapp.kr/pay/abc" });
    },
  );
  it.each([
    "state=0&errorMessage=private",
    "state=1&mul_no=x&payurl=https://payapp.kr/pay/abc",
    "state=1&mul_no=1&payurl=javascript:alert(1)",
    "state=1&mul_no=1&payurl=https://evil.example/pay",
  ])("잘못된 응답은 재요청하거나 원문을 공개하지 않는다", async (body) => {
    wire.respond = () => new Response(body);
    const { requestPayment } = await import("../lib/server/payapp");
    await expect(
      requestPayment({
        orderId: order.id,
        name: "리포트",
        amount: 4900,
        phone: checkoutInput.phone,
        returnUrl: "https://app.example/",
        feedbackUrl: "https://app.example/hook",
      }),
    ).rejects.toThrow("CHECKOUT_FAILED");
    expect(wire.requests).toHaveLength(1);
  });
});
