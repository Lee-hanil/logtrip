import { redirect } from "next/navigation";

// v2 혜택 탭 주소: 쿠폰샵으로 옮김
export default function BenefitsPage() {
  redirect("/coupons/shop");
}
