import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

// 역할 주소는 배포 스크립트(scripts/deploy-coupon.ts)가 키에서 계산해 parameters로 넘긴다. 기본값을 두지 않아 빠지면 배포가 멈춘다.
// 생성자에서 ADMIN·CAMPAIGN·MINTER·REDEEMER 역할을 한 번에 부여하므로 배포 트랜잭션 하나로 끝난다.
const LogTripCouponModule = buildModule("LogTripCouponModule", (m) => {
  const admin = m.getParameter<string>("admin");
  const minter = m.getParameter<string>("minter");
  const redeemer = m.getParameter<string>("redeemer");
  // 메타데이터 uri는 나중에 ADMIN이 setURI로 정할 수 있음
  const uri = m.getParameter<string>("uri", "");
  const coupon = m.contract("LogTripCoupon", [admin, minter, redeemer, uri]);

  return { coupon };
});

export default LogTripCouponModule;
