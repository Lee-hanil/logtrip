import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

// 역할 주소는 배포 스크립트(scripts/deploy-anchor.ts)가 키에서 계산해 parameters로 넘긴다. 기본값을 두지 않아 빠지면 배포가 멈춘다.
// 생성자에서 ADMIN(DEFAULT_ADMIN_ROLE)과 ANCHOR_ROLE(MINTER 지갑)을 한 번에 부여한다.
const StampAnchorModule = buildModule("StampAnchorModule", (m) => {
  const admin = m.getParameter<string>("admin");
  const anchorer = m.getParameter<string>("anchorer");
  const stampAnchor = m.contract("StampAnchor", [admin, anchorer]);

  return { stampAnchor };
});

export default StampAnchorModule;
