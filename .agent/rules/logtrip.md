# LogTrip 프로젝트 규칙
- 서비스: GPS 인증 기반 온체인 여행 기록 & 방문자 전용 SNS
- NFT/ERC-721/SBT는 절대 사용하지 않는다. 방문 기록은 TravelLog.sol의 Struct + mapping(address => Visit[])에 직접 저장한다.
- 스택: Solidity + Hardhat(Sepolia), Next.js + Tailwind, Kakao Map API, Node.js Express(GPS 검증), Pinata IPFS, Viem/Wagmi
- 개인키·API 키는 .env에만 두고 절대 코드나 커밋에 넣지 않는다.
- 컨트랙트 함수를 추가하면 반드시 Hardhat 테스트도 함께 작성한다.
- recordVisit()은 백엔드가 발급한 서명을 검증한 뒤에만 기록한다.
- 한 번에 한 기능만 구현하고, 끝나면 무엇을 바꿨는지 요약한다.
