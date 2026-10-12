// v2 locations.json 명소를 수집된 TourAPI 장소에 다시 연결합니다 (TourAPI 호출 없음).
//   npm run link:legacy

import { config } from "../src/config.js";
import { loadData } from "../src/data.js";
import { createDb } from "../src/db.js";
import { linkLegacyLocations } from "../src/services/legacyLink.js";

if (!config.databaseUrl) {
  console.error("DATABASE_URL이 없어요. backend/.env에 넣으세요.");
  process.exit(1);
}
const db = createDb(config.databaseUrl);

linkLegacyLocations(db, loadData().locations)
  .then(({ linked, unmatched }) => {
    linked.forEach((l) => console.log(`  ${l.locationId} ${l.locationName} → ${l.placeId} ${l.placeName} (${l.meters}m)`));
    unmatched.forEach((u) => console.log(`  못 찾음: ${u.locationId} ${u.locationName}`));
    console.log(`연결 ${linked.length}곳, 못 찾음 ${unmatched.length}곳`);
  })
  .finally(() => db.$disconnect());
