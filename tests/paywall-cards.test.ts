import { describe, expect, it, vi } from "vitest";
import { billingHarness } from "./helpers/billing";

billingHarness();
describe("서버 상품에 따른 결제 카드", () => {
  it("브라우저 Paddle 토큰 없이 서버 상품으로 결제할 수 있다", async () => {
    vi.stubEnv("NEXT_PUBLIC_PADDLE_CLIENT_TOKEN", "");
    const { buildCards } = await import("../components/paywall-card");
    const product = { id: "report", name: "리포트", credits: 1, amount: 4900, currency: "KRW" };
    expect(buildCards(true, 0, [product])).toMatchObject([
      {
        key: "report",
        price: "4,900원",
        action: { kind: "checkout", product },
      },
    ]);
  });
  it("브라우저 토큰이 있어도 서버 상품이 비면 곧 오픈이다", async () => {
    vi.stubEnv("NEXT_PUBLIC_PADDLE_CLIENT_TOKEN", "legacy-token");
    const { buildCards } = await import("../components/paywall-card");
    expect(buildCards(true, 0, [])[0]?.action).toEqual({ kind: "soon" });
  });
  it("상품이 없어도 보유 크레딧으로 리포트를 받을 수 있다", async () => {
    const { buildCards } = await import("../components/paywall-card");
    expect(buildCards(true, 1, [])[0]?.action).toEqual({ kind: "report" });
  });
  it("로그인 전에는 로그인으로 안내한다", async () => {
    const { buildCards } = await import("../components/paywall-card");
    expect(buildCards(false, null, [])[0]?.action).toEqual({ kind: "login" });
  });
});
