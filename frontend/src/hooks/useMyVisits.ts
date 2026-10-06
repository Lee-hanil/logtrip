"use client";

import { useMemo } from "react";
import { useAccount, useReadContract } from "wagmi";
import { type LocationItem, type Visit } from "@/types";
import { TRAVEL_LOG_ADDRESS, TRAVEL_LOG_ABI } from "@/config/contract";
import { useLocations } from "@/hooks/useLocations";

/** 한 명소의 도장 스티커 = 그 명소의 방문 기록 묶음 */
export interface SpotStamp {
  location: LocationItem;
  visits: Visit[]; // 최신순
  count: number;
  latest: Visit;
}

export type MyVisitsStatus = "disconnected" | "loading" | "locationsError" | "visitsError" | "ready";

const EMPTY_STAMPS: SpotStamp[] = [];
const EMPTY_IDS = new Set<number>();
const EMPTY_MAP = new Map<number, SpotStamp>();

/**
 * 내 방문 기록의 유일한 가공 지점. 여권, 혜택 등 모든 화면이 이 결과를 씁니다.
 * - /locations에 없는 locationId의 기록(예전 테스트 방문)은 화면에서 빼고 hiddenCount로만 셉니다.
 * - 명소 목록을 못 불러오면 아무것도 숨기지 않고 status를 "locationsError"로 돌려줍니다.
 *   (실패 때문에 기록이 모두 사라져 빈 여권처럼 보이지 않도록)
 * - 같은 명소의 여러 방문은 스티커 하나로 묶습니다. 진행도와 도장 수는 서로 다른 명소 기준입니다.
 */
export function useMyVisits() {
  const { address, isConnected } = useAccount();
  const locationsQuery = useLocations();
  const { locations, getLocation } = locationsQuery;

  const {
    data: rawVisits,
    isLoading: isLoadingVisits,
    isError: isVisitsError,
    refetch: refetchVisits,
  } = useReadContract({
    address: TRAVEL_LOG_ADDRESS,
    abi: TRAVEL_LOG_ABI,
    functionName: "getVisits",
    args: address ? [address] : undefined,
    query: { enabled: Boolean(isConnected && address) },
  });

  const status: MyVisitsStatus = !isConnected || !address
    ? "disconnected"
    : locationsQuery.isError
      ? "locationsError"
      : locationsQuery.isLoading || isLoadingVisits
        ? "loading"
        : isVisitsError
          ? "visitsError"
          : "ready";

  const derived = useMemo(() => {
    if (status !== "ready") {
      return { stamps: EMPTY_STAMPS, stampByLocation: EMPTY_MAP, visitedIds: EMPTY_IDS, totalVisits: 0, hiddenCount: 0 };
    }

    const byLocation = new Map<number, Visit[]>();
    let hiddenCount = 0;
    ((rawVisits as Visit[] | undefined) ?? []).forEach((visit) => {
      const id = Number(visit.locationId);
      if (!getLocation(id)) {
        hiddenCount += 1;
        return;
      }
      byLocation.set(id, [...(byLocation.get(id) ?? []), visit]);
    });

    const stamps: SpotStamp[] = [];
    byLocation.forEach((visits, id) => {
      const sorted = [...visits].sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
      stamps.push({ location: getLocation(id)!, visits: sorted, count: sorted.length, latest: sorted[0] });
    });
    stamps.sort((a, b) => Number(b.latest.timestamp) - Number(a.latest.timestamp));

    return {
      stamps,
      stampByLocation: new Map(stamps.map((stamp) => [stamp.location.id, stamp])),
      visitedIds: new Set(stamps.map((stamp) => stamp.location.id)),
      totalVisits: stamps.reduce((sum, stamp) => sum + stamp.count, 0),
      hiddenCount,
    };
  }, [status, rawVisits, getLocation]);

  return {
    status,
    address,
    locations,
    getLocation,
    ...derived,
    retryLocations: locationsQuery.retry,
    isRetryingLocations: locationsQuery.isRetrying,
    refetchVisits: () => {
      void refetchVisits();
    },
  };
}
