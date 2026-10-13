// 기준값 맞추기: 사진 한 장과 장소 ID로 유사도와 화면 의심 점수만 출력 (DB는 읽기만)
// npm run photo:score -- --photo ./a.jpg --place 123
import fs from "node:fs";
import { parseArgs } from "node:util";

import { config } from "../src/config.js";
import { createDb } from "../src/db.js";
import { createClipAnalyzer } from "../src/services/clip.js";
import { processPhoto } from "../src/services/photo.js";
import { cosine, createImageFetcher, isAllowedReferenceUrl } from "../src/services/photoCheck.js";

const { values } = parseArgs({ options: { photo: { type: "string" }, place: { type: "string" } } });
const placeId = Number(values.place);
if (!values.photo || !Number.isInteger(placeId) || placeId < 1) {
  console.error("사용법: npm run photo:score -- --photo <사진 경로> --place <장소 ID>");
  process.exit(1);
}
if (!config.databaseUrl) {
  console.error("DATABASE_URL이 없어요. backend/.env를 확인하세요.");
  process.exit(1);
}

const db = createDb(config.databaseUrl);
try {
  const place = await db.place.findUnique({ where: { id: placeId }, select: { imageUrl: true } });
  if (!place) throw new Error(`장소 ${placeId}가 없어요.`);

  const analyzer = createClipAnalyzer();
  // 체크인과 같게 재인코딩한 사진으로 계산
  const { jpeg } = await processPhoto(fs.readFileSync(values.photo));
  const embedding = await analyzer.embedImage(jpeg);
  const screenScore = await analyzer.screenScore(embedding);

  let similarity: string = "기준 사진 없음";
  if (place.imageUrl && isAllowedReferenceUrl(place.imageUrl, config.photoCheck.referenceHosts)) {
    const reference = await analyzer.embedImage(await createImageFetcher(30_000)(place.imageUrl));
    similarity = cosine(embedding, reference).toFixed(4);
  } else if (place.imageUrl) {
    similarity = "기준 사진 호스트가 REFERENCE_IMAGE_HOSTS에 없음";
  }
  console.log(`유사도: ${similarity}`);
  console.log(`화면 의심 점수: ${screenScore.toFixed(4)}`);
} finally {
  await db.$disconnect();
}
