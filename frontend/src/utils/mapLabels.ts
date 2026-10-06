// 지도 명소 이름 라벨의 겹침 처리.
// 화면 좌표 기준 상자를 우선순위가 높은 것부터 놓고, 이미 놓인 상자와 겹치면 숨깁니다.

// 이 줌 레벨 이하(더 가까움)에서만 라벨을 보여줍니다. 클러스터러 minLevel은 이보다 1 큽니다.
export const LABEL_MAX_LEVEL = 7;

export interface LabelBox {
  id: number;
  x: number;
  y: number;
  width: number;
  height: number;
  // 클수록 먼저 자리를 차지 (선택된 곳 > 방문한 곳 > 나머지)
  priority: number;
}

export function labelPriority(selected: boolean, visited: boolean): number {
  return (selected ? 2 : 0) + (visited ? 1 : 0);
}

function overlaps(a: LabelBox, b: LabelBox, gap: number): boolean {
  return (
    a.x < b.x + b.width + gap &&
    b.x < a.x + a.width + gap &&
    a.y < b.y + b.height + gap &&
    b.y < a.y + a.height + gap
  );
}

/**
 * 보여줄 라벨 id 집합. 화면 밖 라벨은 뺍니다.
 * 우선순위가 같으면 입력 순서를 따릅니다.
 */
export function pickVisibleLabels(
  boxes: LabelBox[],
  viewport: { width: number; height: number },
  gap = 4
): Set<number> {
  const placed: LabelBox[] = [];
  const sorted = boxes
    .map((box, index) => ({ box, index }))
    .sort((a, b) => b.box.priority - a.box.priority || a.index - b.index)
    .map(({ box }) => box);

  for (const box of sorted) {
    const onScreen =
      box.x + box.width > 0 && box.x < viewport.width && box.y + box.height > 0 && box.y < viewport.height;
    if (!onScreen) continue;
    if (placed.some((other) => overlaps(box, other, gap))) continue;
    placed.push(box);
  }

  return new Set(placed.map((box) => box.id));
}
