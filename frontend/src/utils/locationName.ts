/**
 * 명소 이름 표시. 명소 목록에 없는 locationId는 여권·피드·체크인·혜택에서 같은 문구로 표시합니다.
 */
export function getLocationName(
  name: string | null | undefined,
  locationId: number | bigint
): string {
  return name || `알 수 없는 명소 #${locationId}`;
}
