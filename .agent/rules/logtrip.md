# LogTrip 프로젝트 규칙

작업 규칙과 구조는 루트의 `CLAUDE.md`, 기능 설명은 `docs/v3-design.md`를 따른다. 이 파일에는 핵심 원칙만 남긴다.

- 판매용 NFT, ERC-721, SBT는 쓰지 않는다. 도장은 토큰이 아니라 DB 기록이다.
- 쿠폰은 가게 혜택 교환권인 ERC-1155(`LogTripCoupon`)로 허용한다. 사용자 간 전송과 거래는 막는다.
