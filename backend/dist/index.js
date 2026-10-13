import { createApp } from "./app.js";
import { config } from "./config.js";
import { createDb } from "./db.js";
import { createClipAnalyzer } from "./services/clip.js";
import { createImageFetcher } from "./services/photoCheck.js";
import { createStoredPhotoFetcher, startPhotoRecheck } from "./services/recheck.js";
import { logStartupCheck } from "./startupCheck.js";
const db = config.databaseUrl ? createDb(config.databaseUrl) : null;
const photoAnalyzer = createClipAnalyzer();
const fetchReferenceImage = createImageFetcher(config.photoCheck.timeoutMs);
const app = createApp({}, { db: db ?? undefined, photoAnalyzer, fetchReferenceImage });
app.listen(config.port, () => {
    console.log(`[LogTrip Backend] API server listening on port ${config.port}`);
    logStartupCheck();
    // 첫 체크인이 모델 로딩으로 시간 초과되지 않게 미리 불러 둠 (실패해도 서버는 계속, 체크인 때 다시 시도)
    photoAnalyzer
        .warmUp()
        .then(() => console.log("[LogTrip Backend] 사진 분석 모델 준비 완료"))
        .catch((err) => console.warn("[LogTrip Backend] 사진 분석 모델을 불러오지 못했어요:", err?.message ?? err));
    // 분석 실패로 보류된 발자국 자동 재검사
    if (db) {
        startPhotoRecheck(db, {
            photoCheck: { analyzer: photoAnalyzer, fetchImage: fetchReferenceImage, options: config.photoCheck },
            fetchStoredPhoto: createStoredPhotoFetcher(config.pinataGateway, config.photoCheck.timeoutMs),
            intervalMs: config.photoRecheckIntervalMs,
            maxRechecks: config.photoRecheckMax,
        });
    }
});
