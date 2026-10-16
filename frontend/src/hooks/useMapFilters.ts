"use client";

import { useCallback, useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { GENRE_ORDER, isGenre } from "@/theme/genres";
import { type MapFilters } from "@/types";

const CODE = /^\d{1,10}$/;

/** URL 쿼리 → 지도 필터. 모르는 장르, 숫자가 아닌 코드, 시·도 없는 시·군·구는 버림 */
export function parseMapFilters(params: URLSearchParams): MapFilters {
  const raw = (params.get("genre") ?? "").split(",").filter(isGenre);
  const genres = GENRE_ORDER.filter((g) => raw.includes(g));
  const regionParam = params.get("region");
  const region = regionParam && CODE.test(regionParam) ? regionParam : null;
  const sigunguParam = params.get("sigungu");
  const sigungu = region && sigunguParam && CODE.test(sigunguParam) ? sigunguParam : null;
  return { genres, region, sigungu };
}

/**
 * 지도 필터(장르 여러 개, 시·도, 시·군·구)를 URL 쿼리에 둠. 새로고침하거나 링크를 공유해도 같은 화면.
 * 바꿀 때는 기록을 쌓지 않고(replace) 스크롤도 그대로.
 */
export function useMapFilters() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const key = searchParams.toString();
  const filters = useMemo(() => parseMapFilters(new URLSearchParams(key)), [key]);

  const setFilters = useCallback(
    (next: MapFilters) => {
      const params = new URLSearchParams();
      const genres = GENRE_ORDER.filter((g) => next.genres.includes(g));
      if (genres.length > 0) params.set("genre", genres.join(","));
      if (next.region) {
        params.set("region", next.region);
        if (next.sigungu) params.set("sigungu", next.sigungu);
      }
      const query = params.toString();
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [router, pathname]
  );

  return { filters, setFilters };
}
