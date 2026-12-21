import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "환불정책 | 톡티비티",
  description: "톡티비티 크레딧 환불 기준과 요청 방법 안내",
};

export default function RefundPage() {
  return (
    <article className="legal-page">
      <h1>환불정책</h1>
      <p className="legal-date">시행일: 2026-11-21</p>
      <section>
        <h2>1. 결제 처리</h2>
        <p>
          크레딧은 판매자(문성재, 개인, 사업자등록 없음)가 직접 판매하며, 결제 처리는 결제대행사인
          페이앱(PayApp)에 위탁합니다. 결제수단은 신용카드, 계좌이체, 네이버페이, 애플페이,
          페이코입니다.
        </p>
      </section>
      <section>
        <h2>2. 사용하지 않은 크레딧</h2>
        <p>
          구매일부터 7일 이내에 사용하지 않은 크레딧은 전액 환불합니다(전자상거래 등에서의
          소비자보호에 관한 법률 제17조 제1항).
        </p>
      </section>
      <section>
        <h2>3. 리포트 생성에 사용한 크레딧</h2>
        <ul>
          <li>
            리포트 생성에 사용한 크레딧은 디지털콘텐츠의 제공이 개시되어 청약철회가 제한됩니다(같은
            법 제17조 제2항 제5호). 무료 분석으로 서비스를 미리 체험할 수 있습니다.
          </li>
          <li>
            다만 제공된 내용이 표시·광고 또는 계약 내용과 다르거나 오류로 이용할 수 없는 경우에는
            공급받은 날부터 3개월, 그 사실을 안 날부터 30일 이내에 환불을 요청할 수 있습니다(같은 법
            제17조 제3항).
          </li>
          <li>리포트 생성에 실패하면 크레딧은 차감되지 않습니다.</li>
        </ul>
      </section>
      <section>
        <h2>4. 환불 요청 방법</h2>
        <p>
          <a href="mailto:hhmmmteam@gmail.com">hhmmmteam@gmail.com</a>로 환불을 요청해 주세요.
          판매자가 요청을 확인한 뒤 처리합니다.
        </p>
      </section>
      <section>
        <h2>5. 환불 처리 방법</h2>
        <ul>
          <li>정산 전 결제는 결제를 취소해 결제수단으로 금액이 돌아갑니다.</li>
          <li>
            정산 후 결제는 판매자가 환불금을 직접 반환합니다. 이 경우 환불금을 받을 계좌 정보를
            요청드릴 수 있습니다.
          </li>
          <li>환불된 결제로 지급된 크레딧은 환불 처리와 함께 회수됩니다.</li>
        </ul>
      </section>
    </article>
  );
}
