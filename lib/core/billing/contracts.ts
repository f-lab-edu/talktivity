import { z } from "zod";
import { paidReportSchema } from "./paid-report";

export const productIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
export const payUrlSchema = z.url().refine((value) => {
  const url = new URL(value);
  return (
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    (url.hostname === "payapp.kr" || url.hostname.endsWith(".payapp.kr"))
  );
});
export const minorAmountSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER));
export const currencySchema = z.string().regex(/^[A-Z]{3}$/);
export const creditsResponseSchema = z
  .object({
    balance: z.number().int(),
    products: z.array(
      z
        .object({
          id: productIdSchema,
          name: z.string(),
          credits: z.number().int().positive(),
          amount: z
            .number()
            .int()
            .nonnegative()
            .max(Number.MAX_SAFE_INTEGER)
            .describe("Integer in the currency's minor unit (KRW: won, USD: cents)."),
          currency: currencySchema,
        })
        .strict(),
    ),
  })
  .strict();
export const checkoutPhoneSchema = z
  .string()
  .overwrite((value) => value.replace(/[\s-]/g, ""))
  .regex(/^01[016789]\d{7,8}$/, "휴대폰 번호를 확인해 주세요.");
export const checkoutRequestSchema = z
  .object({
    productId: productIdSchema,
    phone: checkoutPhoneSchema,
    posthogId: z.string().max(200).optional(),
  })
  .strict();
export const checkoutResponseSchema = z.object({ payUrl: payUrlSchema }).strict();
export const storedReportSchema = z
  .object({
    id: z.uuid(),
    content: paidReportSchema,
    createdAt: z.iso.datetime({ offset: true }),
  })
  .strict();
export const reportResponseSchema = z
  .object({
    report: storedReportSchema,
    balance: z.number().int(),
  })
  .strict();
export const reportsListResponseSchema = z
  .object({
    reports: z
      .array(
        z
          .object({
            id: z.uuid(),
            headline: z.string().min(1).max(60),
            createdAt: z.iso.datetime({ offset: true }),
          })
          .strict(),
      )
      .max(50),
  })
  .strict();
