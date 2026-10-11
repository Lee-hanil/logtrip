import { http, createConfig, fallback, injected } from "wagmi";
import { sepolia } from "wagmi/chains";

// 온체인 읽기와 영수증 대기에 쓰는 RPC: NEXT_PUBLIC_RPC_URL(있으면) -> viem 기본 공용 RPC 순서로 대체
const customRpcUrl = process.env.NEXT_PUBLIC_RPC_URL?.trim();

export const wagmiConfig = createConfig({
  chains: [sepolia],
  connectors: [
    injected({
      target: "metaMask",
    }),
  ],
  transports: {
    [sepolia.id]: fallback(customRpcUrl ? [http(customRpcUrl), http()] : [http()]),
  },
  ssr: true,
});
