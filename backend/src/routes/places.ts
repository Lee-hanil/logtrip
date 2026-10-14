import { Router, type NextFunction, type Request, type Response } from "express";

import type { Db } from "../db.js";
import { GENRES, isGenre } from "../services/genres.js";
import {
  MAX_PLACES,
  countPlaces,
  findPlaceById,
  findPlacesInBbox,
  listRegionSummaries,
  type Bbox,
  type PlaceFilter,
  type PlaceKind,
} from "../services/places.js";

// Express 4는 async 핸들러의 실패를 잡지 않으므로 에러 핸들러로 넘김
function wrap(handler: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    handler(req, res).catch(next);
  };
}

const PLACE_KINDS: PlaceKind[] = ["attraction", "festival"];

// "swLat,swLng,neLat,neLng" → Bbox (형식이 틀리면 null)
export function parseBbox(raw: unknown): Bbox | null {
  if (typeof raw !== "string") return null;
  const parts = raw.split(",").map((v) => Number(v));
  if (parts.length !== 4 || parts.some((v) => !Number.isFinite(v))) return null;
  const [swLat, swLng, neLat, neLng] = parts;
  if (swLat < -90 || neLat > 90 || swLng < -180 || neLng > 180) return null;
  if (swLat >= neLat || swLng >= neLng) return null;
  return { swLat, swLng, neLat, neLng };
}

/**
 * genre(쉼표로 여러 개)·region·sigungu 쿼리 → 필터, 틀리면 오류 문구.
 * sigungu는 시 단위 코드(수원시면 그 아래 구 전부)이고 region이 있어야 함.
 */
export function parsePlaceFilter(query: Request["query"]): { filter: PlaceFilter } | { error: string } {
  const filter: PlaceFilter = {};
  if (query.genre !== undefined) {
    const parts = typeof query.genre === "string" ? query.genre.split(",").filter(Boolean) : null;
    if (!parts || parts.length === 0 || !parts.every(isGenre)) {
      return { error: `genre는 ${GENRES.join(", ")} 중에서 쉼표로 이어 보내 주세요.` };
    }
    filter.genres = [...new Set(parts)];
  }
  const code = /^\d{1,10}$/;
  if (query.region !== undefined) {
    if (typeof query.region !== "string" || !code.test(query.region)) return { error: "region은 시·도 코드(숫자)여야 해요." };
    filter.region = query.region;
  }
  if (query.sigungu !== undefined) {
    if (typeof query.sigungu !== "string" || !code.test(query.sigungu)) return { error: "sigungu는 시·군·구 코드(숫자)여야 해요." };
    if (!filter.region) return { error: "sigungu를 쓰려면 region(시·도 코드)도 보내 주세요." };
    filter.sigungu = query.sigungu;
  }
  return { filter };
}

/**
 * v3 장소·지역 API (PostgreSQL). db가 없으면(DATABASE_URL 미설정) 503.
 */
export function createPlaceRouter({ db, now }: { db: Db | null; now: () => number }) {
  const router = Router();

  // 이 라우터의 경로에만 적용 (router.use로 걸면 뒤에 오는 v2 경로까지 막힘)
  const requireDb = (_req: Request, res: Response, next: NextFunction) => {
    if (!db) {
      res.status(503).json({ error: "장소 DB가 연결되지 않았어요. 백엔드 .env에 DATABASE_URL을 넣고 다시 시작하세요." });
      return;
    }
    next();
  };

  // GET /places?bbox=swLat,swLng,neLat,neLng&type=attraction|festival&genre=heritage,nature&region=11&sigungu=110&limit=300
  router.get("/places", requireDb, wrap(async (req: Request, res: Response) => {
    const bbox = parseBbox(req.query.bbox);
    if (!bbox) {
      res.status(400).json({ error: "bbox는 '남서위도,남서경도,북동위도,북동경도' 형식으로 보내 주세요." });
      return;
    }
    const type = req.query.type;
    if (type !== undefined && !PLACE_KINDS.includes(type as PlaceKind)) {
      res.status(400).json({ error: "type은 attraction 또는 festival이어야 해요." });
      return;
    }
    const parsed = parsePlaceFilter(req.query);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    let limit = MAX_PLACES;
    if (req.query.limit !== undefined) {
      limit = Number(req.query.limit);
      if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PLACES) {
        res.status(400).json({ error: `limit은 1~${MAX_PLACES} 사이 정수여야 해요.` });
        return;
      }
    }

    const result = await findPlacesInBbox(db!, {
      bbox,
      type: type as PlaceKind | undefined,
      ...parsed.filter,
      limit,
      nowMs: now(),
    });
    res.json(result);
  }));

  // GET /places/counts?genre=&region=&sigungu= — 칩 개수 (전국 기준, 화면 범위 무관). /places/:id보다 먼저
  router.get("/places/counts", requireDb, wrap(async (req: Request, res: Response) => {
    const parsed = parsePlaceFilter(req.query);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    res.json(await countPlaces(db!, { ...parsed.filter, nowMs: now() }));
  }));

  router.get("/places/:id", requireDb, wrap(async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      res.status(400).json({ error: "장소 id가 올바르지 않아요." });
      return;
    }
    const place = await findPlaceById(db!, id, now());
    if (!place) {
      res.status(404).json({ error: "지금은 없는 장소예요." });
      return;
    }
    res.json(place);
  }));

  router.get("/regions", requireDb, wrap(async (_req: Request, res: Response) => {
    res.json(await listRegionSummaries(db!, now()));
  }));

  return router;
}
