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

/**
 * 지역 선택 상태용 라벨 배치: 숨기지 않고, 겹치면 위아래 후보 위치로 밀어냅니다.
 * offsets는 기본 위치(핀 아래) 기준 세로 이동량(px) 후보이고, 첫 번째가 기본입니다.
 * obstacles(핀 상자 등)도 피합니다.
 * 반환값: id -> 고른 세로 이동량. 모든 후보가 겹치면 기본 위치(0번 후보)에 둡니다.
 */
export function placeLabels(
  boxes: LabelBox[],
  offsetsOf: (box: LabelBox) => number[],
  obstacles: LabelBox[] = [],
  gap = 4
): Map<number, number> {
  const placed: LabelBox[] = [...obstacles];
  const result = new Map<number, number>();
  const sorted = boxes
    .map((box, index) => ({ box, index }))
    .sort((a, b) => b.box.priority - a.box.priority || a.index - b.index)
    .map(({ box }) => box);

  for (const box of sorted) {
    const offsets = offsetsOf(box);
    let chosen = offsets[0] ?? 0;
    for (const dy of offsets) {
      const moved = { ...box, y: box.y + dy };
      if (!placed.some((other) => overlaps(moved, other, gap))) {
        chosen = dy;
        break;
      }
    }
    placed.push({ ...box, y: box.y + chosen });
    result.set(box.id, chosen);
  }
  return result;
}

// 라벨 크기 추정 (실제 너비를 못 잴 때와 맞춤 계산에 사용): 11px 글자 + 좌우 여백 + 테두리
export const LABEL_HEIGHT = 22;
// 핀 끝에서 라벨 위쪽까지 간격 (라벨 요소의 mt-1)
export const LABEL_GAP = 4;
export function estimateLabelWidth(name: string): number {
  let width = 18;
  for (const ch of name) width += ch === " " ? 3.5 : /[가-힣]/.test(ch) ? 11 : 6.5;
  return Math.ceil(width);
}
