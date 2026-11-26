"use client";

import { Check, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { authEnabled } from "@/lib/auth-client";
import type { Product } from "@/lib/billing-client";
import { checkoutPhoneSchema } from "@/lib/core/billing/contracts";
import { fallbackTier, formatPrice, reportTitle } from "@/lib/purchase";

export type CardAction =
  | { readonly kind: "report" }
  | { readonly kind: "checkout"; readonly product: Product }
  | { readonly kind: "login" }
  | { readonly kind: "soon" };
export type PaywallCard = {
  readonly key: string;
  readonly title: string;
  readonly price: string;
  readonly tier: number;
  readonly label: string;
  readonly action: CardAction;
};

// Each line maps to a `paidReportSchema` field or the saved-report page; promise nothing else.
const reportIncludes = [
  "대화에서 보이는 상대 반응 해석",
  "그렇게 본 근거 3가지와 조심하면 좋은 점",
  "바로 복사해 보낼 답장 3개 (답장마다 의도 설명)",
  "다음에 해 볼 행동 한 가지",
  "내 리포트에서 다시 보기",
] as const;

// `tier` is the price in won, the key paywall events have always used.
export function buildCards(
  signedIn: boolean,
  balance: number | null,
  products: readonly Product[],
): PaywallCard[] {
  const fallback = {
    key: "fallback",
    title: reportTitle,
    price: formatPrice(fallbackTier, "KRW"),
    tier: fallbackTier,
    label: "리포트 받아보기",
  };
  if (!signedIn)
    return [{ ...fallback, action: authEnabled ? { kind: "login" } : { kind: "soon" } }];
  if (balance !== null && balance >= 1)
    return [
      {
        ...fallback,
        price: "크레딧 1개",
        tier: products[0]?.amount ?? fallbackTier,
        label: "크레딧 1개로 리포트 받기",
        action: { kind: "report" },
      },
    ];
  if (products.length === 0) return [{ ...fallback, action: { kind: "soon" } }];
  return products.map((product) => {
    const price = formatPrice(product.amount, product.currency);
    return {
      key: product.id,
      title: product.name,
      price,
      tier: product.amount,
      label: `${price} 결제하고 받기`,
      action: { kind: "checkout", product },
    };
  });
}

export function PaywallCardView({
  card,
  disabled,
  busy,
  phone,
  onPhoneChange,
  onClick,
  onView,
}: {
  readonly card: PaywallCard;
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly phone: string;
  readonly onPhoneChange: (phone: string) => void;
  readonly onClick: (card: PaywallCard) => void;
  readonly onView: (tier: number) => void;
}) {
  const element = useRef<HTMLDivElement>(null);
  const phoneId = useId();
  const [phoneTouched, setPhoneTouched] = useState(false);
  const validPhone = checkoutPhoneSchema.safeParse(phone).success;
  const phoneError = (phoneTouched || phone.length > 0) && !validPhone;
  const { tier } = card;
  useEffect(() => {
    const target = element.current;
    if (!target || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        observer.disconnect();
        onView(tier);
      },
      { threshold: 0.5 },
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [tier, onView]);
  return (
    <div className="teaser-card" ref={element}>
      <div className="teaser-head">
        <LockKeyhole size={20} />
        <span>{card.title}</span>
        <strong>{card.price}</strong>
      </div>
      <p className="teaser-lead">
        방금 분석한 대화로 상대 반응을 해석하고, 보낼 답장까지 만들어 드려요.
      </p>
      <ul className="teaser-includes">
        {reportIncludes.map((item) => (
          <li key={item}>
            <Check size={14} aria-hidden="true" />
            {item}
          </li>
        ))}
      </ul>
      <p className="teaser-limit">대화에 드러난 만큼만 해석해요. 상대의 마음을 확정하지 않아요.</p>
      {card.action.kind === "checkout" && (
        <div className="checkout-phone">
          <label htmlFor={phoneId}>결제 안내를 받을 휴대폰 번호</label>
          <input
            id={phoneId}
            className="text-field"
            type="tel"
            inputMode="numeric"
            autoComplete="tel"
            placeholder="01012345678"
            value={phone}
            disabled={disabled || busy}
            aria-invalid={phoneError}
            aria-describedby={`${phoneId}-notice${phoneError ? ` ${phoneId}-error` : ""}`}
            onChange={(event) => onPhoneChange(event.target.value)}
            onBlur={() => setPhoneTouched(true)}
          />
          <p id={`${phoneId}-notice`} className="checkout-notice">
            번호는 결제 처리를 위해 PayApp에 전달되며, 톡티비티는 저장하지 않아요.
          </p>
          {phoneError && (
            <p id={`${phoneId}-error`} role="status">
              휴대폰 번호를 확인해 주세요.
            </p>
          )}
        </div>
      )}
      <Button
        className="full-width"
        disabled={disabled || busy || (card.action.kind === "checkout" && !validPhone)}
        onClick={() => onClick(card)}
      >
        {busy ? "잠시만요..." : card.label}
      </Button>
      {card.action.kind === "checkout" && (
        <p className="checkout-notice">
          구매한 크레딧은 7일 이내 사용하지 않으면 전액 환불돼요. 리포트 생성에 사용한 크레딧은
          청약철회가 제한돼요. <Link href="/pricing">요금 안내</Link> ·{" "}
          <Link href="/refund">환불정책</Link>
        </p>
      )}
    </div>
  );
}
