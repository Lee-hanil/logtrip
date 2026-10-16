// 테스트용 작은 배지 규칙 (장소 몇 곳으로 단계를 재현). 실제 규칙은 data/badges.json
import type { BadgeRules } from "../../src/services/badges.js";

// S·A 등급으로 볼 contentId (addPlace의 tourapiId로 지정)
export const TOP_IDS = ["top1", "top2", "top3"];

export const TEST_BADGE_RULES: BadgeRules = {
  ruleVersion: 1,
  regionTiers: [
    { tier: "starter", label: "첫발", ratio: 0.1, min: 1, max: 1, topShare: null },
    { tier: "explorer", label: "탐험가", ratio: 0.5, min: 2, max: 2, topShare: null },
    { tier: "master", label: "마스터", ratio: 1, min: 3, max: 3, topShare: 1 / 3 },
  ],
  sigungu: { label: "{name} 마스터", minPlaces: 2, ratio: 0.5, min: 1, max: 2 },
  nationwide: {
    label: "전국 일주",
    anyOf: [
      { tier: "master", count: 2 },
      { tier: "explorer", count: 3 },
    ],
  },
  topIds: TOP_IDS,
};
