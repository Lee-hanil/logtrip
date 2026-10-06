import { type Partner, type Visit } from "@/types";

export const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";

export async function fetchPartners(): Promise<Partner[]> {
  const res = await fetch(`${BACKEND_URL}/partners`);
  if (!res.ok) throw new Error(`partners ${res.status}`);
  return res.json();
}

/**
 * getVisits 결과에서 명소별 가장 최근 방문 시각(초)을 뽑는다. 도장 날짜 표시용.
 */
export function latestVisitByLocation(visits: Visit[] | undefined): Map<number, bigint> {
  const map = new Map<number, bigint>();
  (visits ?? []).forEach((visit) => {
    const id = Number(visit.locationId);
    const prev = map.get(id);
    if (prev === undefined || visit.timestamp > prev) map.set(id, visit.timestamp);
  });
  return map;
}
