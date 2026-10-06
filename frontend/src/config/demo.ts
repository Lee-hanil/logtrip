// 데모 모드에서만 모의 위치(데모 위치)를 씁니다. 꺼져 있으면 저장된 좌표나 ?mockLat=가 있어도 실제 위치만 씁니다.
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

// 지도와 체크인이 함께 쓰는 데모 위치 저장 키
export const MOCK_COORDS_KEY = "logtrip_mock_coords";
