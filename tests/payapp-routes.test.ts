import { describe, expect, it, vi } from "vitest";
import { payappHash } from "../lib/core/billing/payapp-hash";
import {
  authenticatedRequest,
  billingHarness,
  checkoutInput,
  databaseError,
  priceId,
} from "./helpers/billing";

vi.mock("server-only", () => ({}));
const wire = billingHarness();
const orderId = "11111111-1111-4111-8111-111111111111";
const order = { id: orderId, amount: 4900, credits: 5, posthog_id: "analytics", mul_no: "12345" };
function webhook(fields: Record<string, string> = {}, raw?: string) {
  return new Request("https://app.example/api/billing/payapp-webhook", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" },
    body:
      raw ??
      new URLSearchParams({
        userid: "merchant",
        linkkey: "key",
        linkval: "value",
        var1: orderId,
        mul_no: "12345",
        price: "4900",
        pay_state: "4",
        responsedate: "20260101000000",
        hash: payappHash("merchant", "20260101000000", "request"),
        ...fields,
      }),
  });
}

describe("PayApp 웹훅 HTTP", () => {
  it.each([
    ["4", "complete_order", undefined],
    ["9", "settle_order", "refunded"],
    ["64", "settle_order", "refunded"],
    ["70", "settle_order", "refunded"],
    ["71", "settle_order", "refunded"],
    ["8", "settle_order", "canceled"],
    ["32", "settle_order", "canceled"],
  ])("%s 상태를 원자 함수로 처리하고 SUCCESS를 반환한다", async (pay_state, rpc, status) => {
    vi.stubEnv("BILLING_MODE", "off");
    wire.respond = async (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/rest/v1/orders") {
        expect(url.searchParams.get("id")).toBe(`eq.${orderId}`);
        return Response.json(order);
      }
      expect(url.pathname).toBe(`/rest/v1/rpc/${rpc}`);
      expect(await request.json()).toEqual({
        p_order: orderId,
        p_mul_no: "12345",
        p_amount: 4900,
        ...(status ? { p_status: status } : {}),
      });
      return Response.json(true);
    };
    const { POST } = await import("../app/api/billing/payapp-webhook/route");
    const response = await POST(webhook({ pay_state }));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("SUCCESS");
    expect(response.headers.get("Content-Type")).toContain("text/plain");
  });
  it("중복 완료는 성공 응답하되 분석 이벤트를 재발행하지 않는다", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "test");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://analytics.example");
    wire.respond = (request) => {
      if (request.url.includes("/rest/v1/orders")) return Response.json(order);
      expect(request.url).toContain("/rpc/complete_order");
      return Response.json(false);
    };
    const { POST } = await import("../app/api/billing/payapp-webhook/route");
    expect(await (await POST(webhook())).text()).toBe("SUCCESS");
    expect(wire.requests.filter((request) => request.url.includes("analytics.example"))).toEqual(
      [],
    );
  });
  it("최초 지급은 주문에 저장한 금액과 익명 식별자로 이벤트를 보낸다", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "test");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://analytics.example");
    wire.respond = async (request) => {
      if (request.url.includes("/rest/v1/orders")) return Response.json(order);
      if (request.url.includes("/rpc/complete_order")) return Response.json(true);
      expect(await request.json()).toMatchObject({
        distinct_id: "analytics",
        event: "payment_success",
        properties: { amount: 4900, credits: 5, currency: "KRW" },
      });
      return Response.json({});
    };
    const { POST } = await import("../app/api/billing/payapp-webhook/route");
    expect(await (await POST(webhook({ var2: "forged-identity" }))).text()).toBe("SUCCESS");
    expect(
      wire.requests.filter((request) => request.url.includes("analytics.example")),
    ).toHaveLength(1);
  });
  it.each(["lookup", "write"])("저장소 %s 실패는 FAIL로 재시도를 요청한다", async (stage) => {
    wire.respond = (request) =>
      stage === "lookup" || !request.url.includes("/rest/v1/orders")
        ? databaseError("private secret")
        : Response.json(order);
    const { POST } = await import("../app/api/billing/payapp-webhook/route");
    const response = await POST(webhook());
    expect(response.status).toBe(500);
    expect(await response.text()).toBe("FAIL");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private");
  });
  it.each([{ linkkey: "forged" }, { price: "1000" }, { mul_no: "99999" }, { hash: "bad" }])(
    "검증 실패는 저장 함수를 실행하지 않는다: %j",
    async (fields) => {
      wire.respond = () => Response.json(order);
      const { POST } = await import("../app/api/billing/payapp-webhook/route");
      const response = await POST(webhook(fields));
      expect(response.status).toBe(401);
      expect(await response.text()).toBe("FAIL");
      expect(wire.requests).toHaveLength(1);
    },
  );
  it("알 수 없는 상태는 인증·금액 검증 후 SUCCESS로 무시한다", async () => {
    wire.respond = () => Response.json(order);
    const { POST } = await import("../app/api/billing/payapp-webhook/route");
    expect(await (await POST(webhook({ pay_state: "999" }))).text()).toBe("SUCCESS");
    expect(wire.requests).toHaveLength(1);
  });
  it.each(["price=4900", "var1=x", "price=4900&price=1"])(
    "잘못되거나 중복된 form은 DB에 전달하지 않는다: %s",
    async (raw) => {
      const { POST } = await import("../app/api/billing/payapp-webhook/route");
      const response = await POST(webhook({}, raw));
      expect(response.status).toBe(400);
      expect(await response.text()).toBe("FAIL");
      expect(wire.requests).toHaveLength(0);
    },
  );
  it.each(["hash", "responsedate"])("%s 누락은 저장소 조회 전에 거절한다", async (field) => {
    const request = webhook();
    const form = new URLSearchParams(await request.text());
    form.delete(field);
    const { POST } = await import("../app/api/billing/payapp-webhook/route");
    const response = await POST(webhook({}, form.toString()));
    expect(response.status).toBe(400);
    expect(await response.text()).toBe("FAIL");
    expect(wire.requests).toHaveLength(0);
  });
  it("설정 누락 시 웹훅을 승인하지 않는다", async () => {
    vi.stubEnv("PAYAPP_REQUESTKEY", "");
    const { POST } = await import("../app/api/billing/payapp-webhook/route");
    expect((await POST(webhook())).status).toBe(503);
    expect(wire.requests).toHaveLength(0);
  });
});

describe("PayApp 크레딧 상품과 주문 저장 실패", () => {
  it("DB 순서와 원화 가격을 사용하며 가격 없는 상품과 비활성 상품을 제외한다", async () => {
    wire.products = [
      { price_id: priceId, id: "report", amount: 5900, name: "리포트", credits: 1, active: true },
      { price_id: "pri_old", amount: null, name: "이전", credits: 1, active: true },
      { price_id: "pri_disabled", amount: 4900, name: "중지", credits: 1, active: false },
    ];
    wire.respond = () => Response.json(-2);
    const { GET } = await import("../app/api/credits/route");
    const response = await GET(authenticatedRequest("/api/credits"));
    expect(await response.json()).toEqual({
      balance: -2,
      products: [{ id: "report", name: "리포트", credits: 1, amount: 5900, currency: "KRW" }],
    });
    expect(wire.requests).toHaveLength(2);
    expect(new URL(wire.requests[1]?.url ?? wire.requests[0]?.url ?? "").hostname).toBe(
      "example.supabase.co",
    );
  });
  it.each(["off", "test"])("미허용 %s 계정에는 상품 없이 잔액만 준다", async (mode) => {
    vi.stubEnv("BILLING_MODE", mode);
    vi.stubEnv("BILLING_TEST_USER_IDS", "");
    wire.respond = () => Response.json(2);
    const { GET } = await import("../app/api/credits/route");
    expect(await (await GET(authenticatedRequest("/api/credits"))).json()).toEqual({
      balance: 2,
      products: [],
    });
    expect(wire.requests).toHaveLength(1);
  });
  it.each(["insert", "attach"])("%s 저장 실패는 결제 URL을 공개하지 않는다", async (stage) => {
    wire.respond = (request) => {
      if (request.url.includes("api.payapp.kr"))
        return new Response("state=1&mul_no=12345&payurl=https://payapp.kr/pay/test");
      return stage === "insert" || request.method === "PATCH"
        ? databaseError("private")
        : new Response(null, { status: 201 });
    };
    const { POST } = await import("../app/api/billing/checkout/route");
    const response = await POST(authenticatedRequest("/api/billing/checkout", checkoutInput));
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("payapp.kr");
    expect(wire.requests.filter((request) => request.url.includes("api.payapp.kr"))).toHaveLength(
      stage === "insert" ? 0 : 1,
    );
  });
  it("test 허용 계정도 가격 미설정 상품은 구매할 수 없다", async () => {
    wire.products = [{ price_id: priceId, amount: null, name: "준비", credits: 1, active: true }];
    const { POST } = await import("../app/api/billing/checkout/route");
    const response = await POST(authenticatedRequest("/api/billing/checkout", checkoutInput));
    expect(response.status).toBe(400);
    expect(wire.requests).toHaveLength(1);
  });
});
