import { afterAll, beforeEach, describe, expect, it } from "bun:test";
import { SQL } from "bun";

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("Use bun run test:db to start the isolated local database.");
const db = new SQL(databaseUrl, { max: 4, idleTimeout: 5, connectionTimeout: 5 });
const user = "11111111-1111-4111-8111-111111111111";
const order = "22222222-2222-4222-8222-222222222222";
const otherOrder = "33333333-3333-4333-8333-333333333333";

beforeEach(async () => {
  await db`truncate public.orders, public.products, public.credit_ledger, auth.users cascade`;
  await db`insert into auth.users(id) values (${user})`;
  await db`insert into products(price_id, id, name, credits, amount)
    values ('pri_old', 'report', '리포트', 3, 4900)`;
  await db`insert into orders(id, user_id, product_id, amount, credits)
    values (${order}, ${user}, 'report', 4900, 3)`;
});
afterAll(() => db.close());

describe("PayApp 주문 원장", () => {
  it("동시 완료는 주문 스냅샷만 한 번 지급한다", async () => {
    await db`update products set amount = 9900, credits = 10 where id = 'report'`;
    const results = await Promise.all([
      db`select complete_order(${order}, '12345', 4900) as applied`,
      db`select complete_order(${order}, '12345', 4900) as applied`,
    ]);
    expect(results.flat().filter((row) => row.applied)).toHaveLength(1);
    expect(await db`select delta, reason, ref from credit_ledger`).toEqual([
      { delta: 3, reason: "purchase", ref: "12345" },
    ]);
    expect(await db`select status, mul_no, phone from orders`).toEqual([
      { status: "paid", mul_no: "12345", phone: null },
    ]);
  });
  it("금액이나 거래번호가 다르면 원장을 변경하지 않는다", async () => {
    await expect(
      Promise.resolve(db`select complete_order(${order}, '12345', 1000)`),
    ).rejects.toThrow("ORDER_MISMATCH");
    await db`update orders set mul_no = '12345' where id = ${order}`;
    await expect(
      Promise.resolve(db`select complete_order(${order}, '99999', 4900)`),
    ).rejects.toThrow("ORDER_MISMATCH");
    expect(await db`select credit_balance(${user}) as balance`).toEqual([{ balance: 0 }]);
  });
  it("같은 거래번호를 다른 주문에 연결하면 지급까지 롤백한다", async () => {
    await db`select complete_order(${order}, '12345', 4900)`;
    await db`insert into orders(id, user_id, product_id, amount, credits)
      values (${otherOrder}, ${user}, 'report', 4900, 3)`;
    await expect(
      Promise.resolve(db`select complete_order(${otherOrder}, '12345', 4900)`),
    ).rejects.toThrow("duplicate key");
    expect(await db`select status from orders where id = ${otherOrder}`).toEqual([
      { status: "requested" },
    ]);
    expect(await db`select credit_balance(${user}) as balance`).toEqual([{ balance: 3 }]);
  });
  it.each(["canceled", "refunded"])("%s 후 지연 완료는 지급하지 않는다", async (status) => {
    await db`select settle_order(${order}, '12345', 4900, ${status})`;
    expect(await db`select complete_order(${order}, '12345', 4900) as applied`).toEqual([
      { applied: false },
    ]);
    expect(await db`select credit_balance(${user}) as balance`).toEqual([{ balance: 0 }]);
  });
  it("사용한 크레딧도 기존 회수 함수로 한 번만 환불한다", async () => {
    await db`select complete_order(${order}, '12345', 4900)`;
    await db`select save_report(${user}, '{}'::jsonb)`;
    await Promise.all([
      db`select settle_order(${order}, '12345', 4900, 'refunded')`,
      db`select settle_order(${order}, '12345', 4900, 'refunded')`,
    ]);
    await db`select settle_order(${order}, '12345', 4900, 'canceled')`;
    expect(await db`select credit_balance(${user}) as balance`).toEqual([{ balance: -1 }]);
    expect(await db`select delta, ref from credit_ledger where reason = 'refund'`).toEqual([
      { delta: -3, ref: "12345" },
    ]);
    expect(await db`select status from orders`).toEqual([{ status: "refunded" }]);
  });
  it("완료와 환불이 경합해도 최종 잔액은 영이다", async () => {
    await Promise.all([
      db`select complete_order(${order}, '12345', 4900)`,
      db`select settle_order(${order}, '12345', 4900, 'refunded')`,
    ]);
    expect(await db`select credit_balance(${user}) as balance`).toEqual([{ balance: 0 }]);
    expect(await db`select status from orders`).toEqual([{ status: "refunded" }]);
  });
  it("완료된 주문은 요청취소 알림으로 취소되지 않는다", async () => {
    await db`select complete_order(${order}, '12345', 4900)`;
    await db`select settle_order(${order}, '12345', 4900, 'canceled')`;
    expect(await db`select status from orders`).toEqual([{ status: "paid" }]);
    expect(await db`select credit_balance(${user}) as balance`).toEqual([{ balance: 3 }]);
  });
  it("Paddle 상품과 지급 함수는 그대로 사용할 수 있다", async () => {
    await db`insert into products(price_id, name, credits) values ('pri_rollback', '팩', 1)`;
    await db`select grant_credits(${user}, 1, 'purchase', 'txn_old')`;
    expect(await db`select amount from products where price_id = 'pri_rollback'`).toEqual([
      { amount: null },
    ]);
    expect(await db`select credit_balance(${user}) as balance`).toEqual([{ balance: 1 }]);
  });
});

describe.each(["anon", "authenticated"])("%s 주문 권한", (role) => {
  it.each([
    "select * from orders",
    `select complete_order('${order}', '12345', 4900)`,
    `select settle_order('${order}', '12345', 4900, 'refunded')`,
  ])("직접 접근을 거절한다: %s", async (query) => {
    await expect(
      db.begin(async (tx) => {
        await tx.unsafe(`set local role ${role}`);
        await tx.unsafe(query);
      }),
    ).rejects.toThrow("permission denied");
  });
});

it("service_role은 주문을 완료할 수 있다", async () => {
  const result = await db.begin(async (tx) => {
    await tx`set local role service_role`;
    return tx`select complete_order(${order}, '12345', 4900) as applied`;
  });
  expect(result).toEqual([{ applied: true }]);
});
