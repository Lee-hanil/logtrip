import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

const DEFAULT_SIGNER = "0xCb9419767D766A36f7515A40842c26367cf83a23";

const TravelLogModule = buildModule("TravelLogModule", (m) => {
  const signer = m.getParameter("signer", DEFAULT_SIGNER);
  const travelLog = m.contract("TravelLog", [signer]);

  return { travelLog };
});

export default TravelLogModule;
