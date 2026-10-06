// 카카오 로컬 API(키워드 검색)로 locations.json 좌표를 검증한다.
// 실행: npm run verify:locations  (KAKAO_REST_KEY 환경변수 필요)
// 300m 이상 차이 나는 명소와 검색 실패 항목만 출력한다. 키 값은 절대 출력하지 않는다.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

import { calculateDistanceMeters } from "../src/utils/haversine.js";
import type { LocationItem } from "../src/types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const THRESHOLD_METERS = 300;
const KAKAO_KEYWORD_URL = "https://dapi.kakao.com/v2/local/search/keyword.json";

// config.ts와 같은 순서: backend/.env, 없으면 루트 .env (process.env로만 읽음)
for (const envPath of [path.resolve(__dirname, "../.env"), path.resolve(__dirname, "../../.env")]) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
    break;
  }
}

interface KakaoPlace {
  place_name: string;
  address_name: string;
  x: string; // 경도
  y: string; // 위도
}

class FatalError extends Error {}

async function searchKeyword(key: string, query: string): Promise<KakaoPlace | null> {
  let res: globalThis.Response;
  try {
    res = await fetch(`${KAKAO_KEYWORD_URL}?query=${encodeURIComponent(query)}&size=1`, {
      headers: { Authorization: `KakaoAK ${key}` },
    });
  } catch (err: any) {
    throw new Error(`네트워크 오류: ${err?.cause?.code ?? err?.message ?? "연결 실패"}. 인터넷 연결을 확인하세요.`);
  }

  if (res.status === 401) {
    throw new FatalError("401: KAKAO_REST_KEY가 올바르지 않아요. 카카오 디벨로퍼스의 'REST API 키'인지 확인하세요.");
  }
  if (res.status === 403) {
    throw new FatalError("403: 이 앱에서 카카오맵(로컬) API 사용이 꺼져 있어요. 카카오 디벨로퍼스 > 앱 > 제품 설정 > 카카오맵을 켜세요.");
  }
  if (res.status === 429) {
    throw new FatalError("429: 호출 쿼터를 넘었어요. 잠시 후 다시 실행하세요.");
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = (await res.json()) as { documents: KakaoPlace[] };
  return data.documents[0] ?? null;
}

async function main() {
  const key = process.env.KAKAO_REST_KEY;
  if (!key) {
    console.error("KAKAO_REST_KEY가 없어요. backend/.env에 KAKAO_REST_KEY=... 를 넣거나 환경변수로 지정하세요.");
    process.exit(1);
  }

  const locations: LocationItem[] = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, "../data/locations.json"), "utf-8")
  );

  const mismatches: string[] = [];
  const failures: string[] = [];

  for (const loc of locations) {
    try {
      const place = await searchKeyword(key, loc.name);
      if (!place) {
        failures.push(`#${loc.id} ${loc.name}: 검색 결과 없음. 이름을 바꿔 직접 확인하세요.`);
        continue;
      }
      const lat = Number(place.y);
      const lng = Number(place.x);
      const distance = calculateDistanceMeters(loc.lat, loc.lng, lat, lng);
      if (distance >= THRESHOLD_METERS) {
        mismatches.push(
          `#${loc.id} ${loc.name} (${loc.region}) ${Math.round(distance)}m 차이\n` +
            `    현재: ${loc.lat}, ${loc.lng}  (반경 ${loc.radiusMeter}m)\n` +
            `    카카오: ${lat}, ${lng}  ${place.place_name} / ${place.address_name}`
        );
      }
    } catch (err) {
      if (err instanceof FatalError) {
        console.error(`카카오 API 호출 실패 - ${err.message}`);
        process.exit(1);
      }
      failures.push(`#${loc.id} ${loc.name}: ${(err as Error).message}`);
    }
    // 짧은 간격으로 순차 호출
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  console.log(`검사한 명소: ${locations.length}곳`);
  if (mismatches.length === 0) {
    console.log(`${THRESHOLD_METERS}m 이상 차이 나는 명소 없음`);
  } else {
    console.log(`\n${THRESHOLD_METERS}m 이상 차이: ${mismatches.length}곳`);
    for (const line of mismatches) console.log(line);
  }
  if (failures.length > 0) {
    console.log(`\n검색 실패: ${failures.length}곳`);
    for (const line of failures) console.log(line);
  }
  if (mismatches.length > 0 || failures.length > 0) process.exitCode = 1;
}

main();
