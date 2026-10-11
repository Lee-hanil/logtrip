// LogTrip 발표 자료 생성기
// 실행: cd docs/ppt && npm install && node build.js  ->  docs/LogTrip-presentation.pptx
//
// 숫자 출처 (이 스크립트를 만들 때 직접 확인한 값)
// - 테스트: contracts `npx hardhat test` 21 passing (TravelLog 20 + BackendIntegration 1),
//           backend `npm test` 33 pass (api 5, benefits 11, upload 8, data 9)
// - 가스: gas-v1.txt / gas-v2.txt (contracts/scripts/measure-gas.ts, v1은 a6ac876^ 임시 worktree에서 같은 조건으로 측정)
// - 배포: shared/TravelLog.json (deploymentId sepolia-v2), 온체인 regionMask 합계 44곳, paused=false
// - 데이터: backend/data locations 44, regions 11, partners 11, radiusMeter 100~300
const path = require("path");
const pptxgen = require("pptxgenjs");
const { applyTheme } = require("./apply_theme.js");

const OUT = path.resolve(__dirname, "..", "LogTrip-presentation.pptx");

// ───────────── 테마: 앱 토큰 (tailwind.config.ts) ─────────────
const THEME = {
  name: "LogTrip",
  headFontFace: "Pretendard",
  bodyFontFace: "Pretendard",
  colors: {
    dk1: "14193A", // ink
    lt1: "FFFFFF", // card
    dk2: "6B7088", // muted
    lt2: "F5F6FA", // bg
    accent1: "3D5AFE", // point
    accent2: "FFE14D", // lemon (하이라이트만)
    accent3: "E3E6EF", // line
    accent4: "2FBF71", // 강원
    accent5: "FF4F8B", // 서울
    accent6: "8C6BFF", // 경기·인천
    hlink: "3D5AFE",
    folHlink: "8C6BFF",
  },
};
const HEX = THEME.colors;

// 지역 컬러 (frontend/src/theme/regions.ts의 fill)
const REGION = {
  강원: "2FBF71", 서울: "FF4F8B", "경기·인천": "8C6BFF", 충청: "9CCB2E", 전주: "FF6A3D", 전남: "14B8A6",
  경주: "C9A227", 대구: "D957D6", 부산: "2FA8F5", 경남: "5FD0E0", 제주: "FF9A1F",
};
const GANGWON_TINT = "E3F6EC";

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE"; // 13.333 x 7.5 in
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
pres.title = "LogTrip: 블록체인에 남기는 나만의 여행 여권";
pres.author = "LogTrip";
const C = pres.SchemeColor;
const INK = C.text1, WHITE = C.background1, MUTED = C.text2, BG = C.background2;
const POINT = C.accent1, LEMON = C.accent2, LINE = C.accent3;
const W = 13.333;

// ───────────── 넘침 추정 (LibreOffice가 없어 렌더 대신 쓰는 보수적 검사) ─────────────
const warnings = [];
function charEm(ch) {
  if (/[ㄱ-힝]/.test(ch)) return 1.0; // 한글
  if (ch === " ") return 0.3;
  if (/[A-Z0-9%]/.test(ch)) return 0.62;
  return 0.55;
}
function estimateLines(text, widthIn, fontPt) {
  const em = fontPt / 72;
  return String(text)
    .split("\n")
    .reduce((sum, para) => {
      const w = [...para].reduce((s, ch) => s + charEm(ch) * em, 0);
      return sum + Math.max(1, Math.ceil(w / widthIn));
    }, 0);
}
function checkFit(where, text, o) {
  const fontPt = o.fontSize || 18;
  const margin = o.margin === 0 ? 0 : 0.1;
  const lines = estimateLines(text, o.w - margin * 2, fontPt);
  const need = (lines * fontPt * (o.lineSpacingMultiple || 1.2)) / 72 + margin * 2;
  if (need > o.h + 0.02) warnings.push(`${where}: "${String(text).slice(0, 24)}" ${lines}줄, 필요 ${need.toFixed(2)}in > ${o.h}in`);
}

let currentSlide = 0;
function txt(slide, text, o) {
  const plain = Array.isArray(text) ? text.map((r) => r.text + (r.options && r.options.breakLine ? "\n" : "")).join("") : text;
  checkFit(`슬라이드 ${currentSlide}`, plain, o);
  slide.addText(text, { isTextBox: true, valign: "top", ...o });
}
const shadow = () => ({ type: "outer", color: HEX.dk1, opacity: 0.08, blur: 6, offset: 2, angle: 90 });

function card(slide, o) {
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, {
    rectRadius: 0.2,
    fill: { color: WHITE },
    line: { color: LINE, width: 1 },
    shadow: shadow(),
    ...o,
  });
}
// 앱의 스티커: 채운 도형 + 두꺼운 흰 테두리 + 살짝 기울기
function sticker(slide, o) {
  slide.addShape(o.shape || pres.shapes.ROUNDED_RECTANGLE, {
    rectRadius: o.shape ? undefined : 0.18,
    line: { color: WHITE, width: 4 },
    shadow: shadow(),
    ...o,
  });
}
function arrow(slide, x1, y1, x2, y2, color = MUTED, width = 2.25, dash) {
  slide.addShape(pres.shapes.LINE, {
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
    flipH: x2 < x1,
    flipV: y2 < y1,
    line: { color, width, endArrowType: "triangle", dashType: dash || "solid" },
  });
}
function numberDot(slide, x, y, n, fill = POINT, color = WHITE) {
  slide.addShape(pres.shapes.OVAL, { x, y, w: 0.5, h: 0.5, fill: { color: fill }, line: { color: fill, width: 0 } });
  slide.addText(String(n), { isTextBox: true, x, y, w: 0.5, h: 0.5, margin: 0, align: "center", valign: "middle", fontSize: 18, bold: true, color });
}
function lead(slide, text, color = INK) {
  txt(slide, text, { x: 0.6, y: 1.32, w: 12.1, h: 0.6, fontSize: 22, color, margin: 0 });
}

// ───────────── 레이아웃 ─────────────
pres.defineSlideMaster({
  title: "LT_COVER",
  background: { color: INK },
  objects: [
    { placeholder: { options: { name: "title", type: "title", x: 0.8, y: 2.0, w: 8.2, h: 1.5, fontSize: 80, bold: true, color: WHITE, valign: "bottom", margin: 0 }, text: "" } },
    { placeholder: { options: { name: "subtitle", type: "body", x: 0.8, y: 3.7, w: 8.2, h: 0.7, fontSize: 30, color: WHITE, margin: 0 }, text: "" } },
    { placeholder: { options: { name: "presenter", type: "body", x: 0.8, y: 6.2, w: 6.0, h: 0.5, fontSize: 20, color: WHITE, margin: 0 }, text: "" } },
  ],
});
pres.defineSlideMaster({
  title: "LT_CONTENT",
  background: { color: BG },
  margin: [0.5, 0.6, 0.5, 0.6],
  objects: [
    { placeholder: { options: { name: "title", type: "title", x: 0.6, y: 0.42, w: 12.1, h: 0.85, fontSize: 34, bold: true, color: INK, valign: "middle", margin: 0 }, text: "" } },
  ],
  slideNumber: { x: 12.35, y: 6.95, w: 0.6, h: 0.35, fontSize: 12, color: MUTED, align: "right" },
});
pres.defineSlideMaster({
  title: "LT_STATEMENT",
  background: { color: INK },
  objects: [
    { placeholder: { options: { name: "title", type: "title", x: 0.6, y: 0.42, w: 12.1, h: 0.85, fontSize: 34, bold: true, color: WHITE, valign: "middle", margin: 0 }, text: "" } },
  ],
  slideNumber: { x: 12.35, y: 6.95, w: 0.6, h: 0.35, fontSize: 12, color: WHITE, align: "right" },
});

function newSlide(master, section, title) {
  currentSlide += 1;
  const s = pres.addSlide({ masterName: master, sectionTitle: section });
  if (title) s.addText(title, { placeholder: "title" });
  return s;
}

const S1 = "소개", S2 = "컨트랙트 설계", S3 = "검증과 구현", S4 = "확장과 한계", S5 = "마무리";

// ═════════════ 1. 표지 ═════════════
pres.addSection({ title: S1 });
{
  const s = newSlide("LT_COVER", S1);
  s.addText("LogTrip", { placeholder: "title" });
  s.addText("블록체인에 남기는 나만의 여행 여권", { placeholder: "subtitle" });
  s.addText("발표자: 이름", { placeholder: "presenter" });
  txt(s, "스마트 컨트랙트 개발 프로젝트  |  Ethereum Sepolia", { x: 0.8, y: 4.5, w: 8.2, h: 0.5, fontSize: 18, color: LINE, margin: 0 });
  // 도장 스티커 모티프
  sticker(s, { shape: pres.shapes.OVAL, x: 9.6, y: 1.5, w: 2.6, h: 2.6, fill: { color: LEMON }, rotate: -8, objectName: "cover-stamp" });
  s.addText("도장", { isTextBox: true, x: 9.6, y: 2.35, w: 2.6, h: 0.9, align: "center", valign: "middle", fontSize: 36, bold: true, color: INK, rotate: -8, margin: 0 });
  sticker(s, { x: 10.6, y: 4.3, w: 1.6, h: 1.0, fill: { color: REGION["강원"] }, rotate: 6 });
  sticker(s, { x: 9.2, y: 4.6, w: 1.3, h: 0.85, fill: { color: REGION["제주"] }, rotate: -5 });
  sticker(s, { x: 11.3, y: 5.5, w: 1.1, h: 0.75, fill: { color: REGION["서울"] }, rotate: 9 });
  s.addNotes(
    "안녕하세요, LogTrip 발표를 시작하겠습니다. LogTrip은 실제로 가 본 여행지만 블록체인에 도장으로 남기는 여행 여권 서비스입니다. 오늘은 서비스 소개는 짧게 하고, 스마트 컨트랙트를 어떻게 설계했는지에 시간을 많이 쓰겠습니다. 컨트랙트는 Sepolia 테스트넷에 v2로 배포되어 있고, 마지막에 주소를 보여 드리겠습니다."
  );
}

// ═════════════ 2. 문제 ═════════════
{
  const s = newSlide("LT_CONTENT", S1, "여행의 증거는 쉽게 사라지고 쉽게 꾸며져요");
  lead(s, "지금의 여행 기록은 보관도, 진위 확인도 기록을 가진 곳에 달려 있어요");
  const items = [
    { n: 1, t: "종이 스탬프는 잃어버려요", d: "여권 도장, 스탬프 투어 종이는 한 번 잃어버리면 끝이에요", c: REGION["제주"] },
    { n: 2, t: "앱이 사라지면 기록도 사라져요", d: "서비스가 문을 닫으면 내 방문 기록도 함께 없어져요", c: REGION["경기·인천"] },
    { n: 3, t: "가 보지 않은 가짜 후기", d: "방문하지 않아도 누구나 후기를 쓸 수 있어요", c: REGION["서울"] },
  ];
  items.forEach((it, i) => {
    const x = 0.6 + i * 4.15;
    card(s, { x, y: 2.35, w: 3.85, h: 3.9, objectName: `problem-${it.n}` });
    sticker(s, { shape: pres.shapes.OVAL, x: x + 0.35, y: 2.7, w: 0.95, h: 0.95, fill: { color: it.c }, rotate: -6 });
    s.addText(String(it.n), { isTextBox: true, x: x + 0.35, y: 2.7, w: 0.95, h: 0.95, align: "center", valign: "middle", fontSize: 28, bold: true, color: INK, margin: 0 });
    txt(s, it.t, { x: x + 0.35, y: 3.95, w: 3.2, h: 0.95, fontSize: 24, bold: true, color: INK, margin: 0 });
    txt(s, it.d, { x: x + 0.35, y: 4.95, w: 3.2, h: 1.1, fontSize: 18, color: MUTED, margin: 0 });
  });
  s.addNotes(
    "여행 기록에는 세 가지 문제가 있습니다. 첫째, 종이 스탬프나 여권 도장은 잃어버리면 복구할 수 없습니다. 둘째, 앱으로 기록해도 그 서비스가 사라지면 기록도 함께 사라집니다. 셋째, 후기 서비스에서는 실제로 가 보지 않아도 후기를 쓸 수 있어서 진짜 방문인지 알 수 없습니다. LogTrip은 이 세 가지를 블록체인으로 풀어 보려고 했습니다."
  );
}

// ═════════════ 3. 해결 컨셉 (섹션 강조) ═════════════
{
  const s = newSlide("LT_STATEMENT", S1, "LogTrip의 답");
  txt(s, "나만의 영구 여행 스탬프북이 기본이고, 공유는 내가 고른 기록만.\n지역 마스터 같은 업적은 블록체인이 직접 증명해요.", {
    x: 0.6, y: 1.45, w: 12.1, h: 1.4, fontSize: 26, bold: true, color: WHITE, margin: 0,
  });
  const pillars = [
    { t: "영구 기록", d: "방문을 지갑 주소별로 컨트랙트에 저장", c: REGION["강원"] },
    { t: "선택적 공유", d: "기록마다 피드 공유 여부를 직접 선택", c: REGION["부산"] },
    { t: "증명되는 업적", d: "지역 마스터를 컨트랙트가 직접 판정", c: LEMON },
  ];
  pillars.forEach((p, i) => {
    const x = 0.6 + i * 2.75;
    sticker(s, { x, y: 3.35, w: 2.5, h: 2.75, fill: { color: p.c }, rotate: i === 1 ? 2 : -2 });
    txt(s, p.t, { x: x + 0.25, y: 3.6, w: 2.0, h: 0.5, fontSize: 22, bold: true, color: INK, margin: 0 });
    txt(s, p.d, { x: x + 0.25, y: 4.25, w: 2.0, h: 1.6, fontSize: 18, color: INK, margin: 0 });
  });
  // NFT를 쓰지 않은 이유
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 9.0, y: 3.35, w: 3.7, h: 2.75, rectRadius: 0.2, fill: { color: INK }, line: { color: WHITE, width: 1.5 } });
  txt(s, "NFT를 쓰지 않은 이유", { x: 9.25, y: 3.55, w: 3.3, h: 0.5, fontSize: 20, bold: true, color: LEMON, margin: 0 });
  txt(s, [
    { text: "목적은 거래가 아니라 기록 보존", options: { bullet: true, breakLine: true } },
    { text: "토큰 발행 없이 구조체로 저장해 가볍고 저렴", options: { bullet: true } },
  ], { x: 9.25, y: 4.15, w: 3.3, h: 1.8, fontSize: 18, color: WHITE, margin: 0, paraSpaceAfter: 8 });
  s.addNotes(
    "LogTrip의 컨셉은 한 문장으로 '나만의 영구 여행 스탬프북이 기본이고, 공유는 내가 고른 기록만'입니다. 방문은 지갑 주소별로 컨트랙트에 직접 저장되고, 기록마다 피드에 올릴지 사용자가 고릅니다. 그리고 지역의 명소를 모두 모은 지역 마스터 같은 업적은 프론트엔드가 아니라 컨트랙트가 직접 판정합니다. NFT는 일부러 쓰지 않았습니다. 도장은 사고팔 대상이 아니라 내 방문의 기록이라서, ERC-721 토큰을 발행하는 대신 구조체 배열로 저장해 더 가볍고 저렴하게 만들었습니다."
  );
}

// ═════════════ 4. 사용자 흐름 (다이어그램) ═════════════
{
  const s = newSlide("LT_CONTENT", S1, "체크인 한 번의 흐름");
  lead(s, "GPS로 확인된 방문만 백엔드 서명을 받아 블록체인에 기록돼요");
  const steps = [
    { t: "지도에서 명소 선택", d: "전국 44곳, 11개 지역" },
    { t: "GPS 인증", d: "명소 반경 100~300m 안" },
    { t: "백엔드 서명", d: "5분 유효, 1회용 nonce" },
    { t: "recordVisit", d: "내 지갑에서 승인" },
    { t: "여권 도장", d: "도장 연출과 지역 진행도" },
    { t: "피드 공유 (선택)", d: "고른 기록만 피드에" },
  ];
  const BW = 3.45, BH = 1.65, XS = [0.6, 4.95, 9.3], Y1 = 2.25, Y2 = 4.75;
  const pos = [[XS[0], Y1], [XS[1], Y1], [XS[2], Y1], [XS[2], Y2], [XS[1], Y2], [XS[0], Y2]];
  steps.forEach((st, i) => {
    const [x, y] = pos[i];
    const optional = i === 5;
    const onchain = i === 3;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, {
      x, y, w: BW, h: BH, rectRadius: 0.2,
      fill: { color: onchain ? INK : WHITE },
      line: { color: onchain ? INK : LINE, width: optional ? 2 : 1, dashType: optional ? "dash" : "solid" },
      shadow: shadow(), objectName: `flow-step-${i + 1}`,
    });
    numberDot(s, x + 0.25, y + 0.22, i + 1, onchain ? LEMON : POINT, onchain ? INK : WHITE);
    txt(s, st.t, { x: x + 0.25, y: y + 0.8, w: BW - 0.5, h: 0.42, fontSize: 21, bold: true, color: onchain ? WHITE : INK, margin: 0 });
    txt(s, st.d, { x: x + 0.25, y: y + 1.2, w: BW - 0.5, h: 0.38, fontSize: 18, color: onchain ? LINE : MUTED, margin: 0 });
  });
  const cy1 = Y1 + BH / 2, cy2 = Y2 + BH / 2;
  arrow(s, XS[0] + BW + 0.1, cy1, XS[1] - 0.1, cy1, POINT);
  arrow(s, XS[1] + BW + 0.1, cy1, XS[2] - 0.1, cy1, POINT);
  arrow(s, XS[2] + BW / 2, Y1 + BH + 0.1, XS[2] + BW / 2, Y2 - 0.1, POINT);
  arrow(s, XS[2] - 0.1, cy2, XS[1] + BW + 0.1, cy2, POINT);
  arrow(s, XS[1] - 0.1, cy2, XS[0] + BW + 0.1, cy2, MUTED, 2.25, "dash");
  txt(s, "사진은 서명보다 먼저 IPFS에 올려요. 서명 유효시간이 5분이라서예요.", { x: 0.6, y: 6.6, w: 11.5, h: 0.4, fontSize: 18, color: MUTED, margin: 0 });
  s.addNotes(
    "사용자 흐름은 여섯 단계입니다. 지도에서 명소를 고르면 브라우저가 현재 좌표를 백엔드에 보내고, 백엔드는 하버사인 거리로 명소 반경 100에서 300미터 안인지 확인합니다. 반경 안이면 백엔드가 5분짜리 1회용 서명을 발급하고, 사용자는 자기 지갑으로 recordVisit 트랜잭션을 직접 보냅니다. 블록에 기록되면 여권에 도장이 찍히고, 체크인할 때 공유를 켜 둔 기록만 피드에 보입니다. 사진은 서명이 5분 안에 만료되기 때문에 서명을 받기 전에 먼저 업로드합니다."
  );
}

// ═════════════ 5. 시스템 아키텍처 ═════════════
{
  const s = newSlide("LT_CONTENT", S1, "시스템 아키텍처");
  lead(s, "검증은 백엔드, 기록과 판정은 컨트랙트, 사진은 IPFS가 맡아요");
  const node = (x, y, w, h, title, sub, dark = false, name) => {
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.2, fill: { color: dark ? INK : WHITE }, line: { color: dark ? INK : LINE, width: 1 }, shadow: shadow(), objectName: name });
    txt(s, title, { x: x + 0.22, y: y + 0.18, w: w - 0.44, h: 0.45, fontSize: 20, bold: true, color: dark ? WHITE : INK, margin: 0 });
    txt(s, sub, { x: x + 0.22, y: y + 0.62, w: w - 0.44, h: h - 0.66, fontSize: 18, color: dark ? LINE : MUTED, margin: 0 });
  };
  node(0.6, 2.2, 3.7, 2.9, "프론트엔드", "Next.js 14, wagmi\n지도, 체크인, 여권,\n피드, 혜택", false, "arch-frontend");
  node(0.6, 5.7, 3.7, 1.1, "Kakao Map SDK", "지도, 마커 클러스터", false, "arch-kakao");
  node(5.15, 2.2, 3.5, 1.75, "백엔드 Express", "GPS 검증, 서명 발급\n사진 업로드, 혜택 검증", false, "arch-backend");
  node(5.15, 4.35, 3.5, 1.0, "MetaMask 지갑", "트랜잭션 승인", false, "arch-wallet");
  node(9.5, 2.2, 3.2, 1.45, "IPFS (Pinata)", "사진 원본 보관", false, "arch-ipfs");
  node(9.5, 4.35, 3.2, 2.0, "TravelLog v2", "Sepolia 컨트랙트\n방문 기록, 지역 마스터", true, "arch-contract");
  // 데이터 흐름
  arrow(s, 4.4, 2.75, 5.05, 2.75, POINT);
  txt(s, "좌표, 사진", { x: 3.9, y: 2.3, w: 1.6, h: 0.35, fontSize: 16, color: POINT, margin: 0, align: "center" });
  arrow(s, 5.05, 3.45, 4.4, 3.45, POINT);
  txt(s, "서명", { x: 4.2, y: 3.52, w: 1.1, h: 0.35, fontSize: 16, color: POINT, margin: 0, align: "center" });
  arrow(s, 8.75, 2.9, 9.4, 2.9, MUTED);
  txt(s, "CID", { x: 8.6, y: 2.45, w: 1.0, h: 0.35, fontSize: 16, color: MUTED, margin: 0, align: "center" });
  arrow(s, 4.4, 4.85, 5.05, 4.85, POINT);
  arrow(s, 8.75, 4.85, 9.4, 4.85, POINT);
  txt(s, "recordVisit", { x: 8.35, y: 4.42, w: 1.5, h: 0.35, fontSize: 16, color: POINT, margin: 0, align: "center" });
  arrow(s, 9.4, 5.95, 4.4, 5.0, MUTED, 1.75, "dash");
  txt(s, "읽기: getVisits, 진행도, 이벤트", { x: 5.4, y: 5.75, w: 3.6, h: 0.35, fontSize: 16, color: MUTED, margin: 0 });
  arrow(s, 8.4, 4.05, 9.4, 4.45, MUTED, 1.75, "dash");
  txt(s, "hasVisited (혜택)", { x: 9.5, y: 3.8, w: 2.0, h: 0.35, fontSize: 16, color: MUTED, margin: 0 });
  arrow(s, 2.45, 5.7, 2.45, 5.2, MUTED);
  s.addNotes(
    "시스템은 다섯 부분으로 나뉩니다. 프론트엔드는 Next.js 14와 wagmi로 만들었고, 지도는 Kakao Map SDK와 마커 클러스터러를 씁니다. 백엔드 Express 서버는 GPS 거리 검증, 방문 서명 발급, Pinata를 통한 IPFS 사진 업로드, 제휴 혜택 검증을 맡습니다. 트랜잭션은 백엔드가 아니라 사용자의 MetaMask 지갑이 직접 보내기 때문에 기록의 주인은 사용자입니다. 온체인에는 사진 원본이 아니라 IPFS CID만 저장하고, 프론트는 컨트랙트 조회 함수와 VisitRecorded 이벤트로 여권과 피드를 그립니다."
  );
}

// ═════════════ 6. 스마트 컨트랙트 개요 (표) ═════════════
pres.addSection({ title: S2 });
{
  const s = newSlide("LT_CONTENT", S2, "TravelLog v2 한눈에 보기");
  lead(s, "NFT 없이 구조체 배열과 비트맵으로 기록과 업적을 저장해요");
  const cell = (name, role) => ({
    text: [
      { text: name, options: { bold: true, color: INK, fontSize: 18, breakLine: true } },
      { text: role, options: { color: MUTED, fontSize: 16 } },
    ],
  });
  const head = (t) => ({ text: t, options: { bold: true, color: WHITE, fill: { color: INK }, fontSize: 20 } });
  const rows = [
    [head("상태 변수"), head("함수"), head("이벤트")],
    [cell("signer", "방문 서명을 발급하는 주소"), cell("recordVisit", "서명 확인 후 방문 기록"), cell("VisitRecorded", "방문 기록, 피드의 원천")],
    [cell("_visits", "지갑별 Visit 구조체 배열"), cell("registerLocations", "명소를 지역에 등록 (owner)"), cell("RegionCompleted", "지역을 처음 완성한 순간")],
    [cell("isNonceUsed", "지갑별 사용한 nonce"), cell("isRegionMaster", "지역 마스터 여부"), cell("LocationRegistered", "명소 등록, 지역 이동")],
    [cell("visitedBitmap", "방문한 명소를 256비트에"), cell("getRegionProgress", "(방문 수, 전체 수)"), cell("SignerUpdated", "signer 변경 (old, new)")],
    [cell("regionMask / _regionOf", "지역별 명소, 명소의 지역"), cell("hasVisited / getVisits", "방문 여부, 기록 조회"), cell("Paused / Unpaused", "기록 정지, 재개")],
  ];
  s.addTable(rows, {
    x: 0.6, y: 2.15, w: 12.1, colW: [4.0, 4.1, 4.0],
    rowH: [0.5, 0.88, 0.88, 0.88, 0.88, 0.88],
    fill: { color: WHITE }, border: { type: "solid", color: HEX.accent3, pt: 1 },
    valign: "middle", margin: [0.06, 0.15, 0.06, 0.15], objectName: "contract-overview",
  });
  s.addNotes(
    "컨트랙트의 구조를 표로 정리했습니다. 상태 변수는 서명 발급 주소인 signer, 지갑별 방문 기록 배열, 재사용 방지용 nonce 기록, 그리고 v2에서 추가한 방문 비트맵과 지역 마스크입니다. 핵심 함수는 서명을 검증하고 기록하는 recordVisit이고, owner만 명소를 지역에 등록할 수 있으며, 조회 함수로 지역 마스터 여부와 진행도를 바로 읽을 수 있습니다. 이벤트 중 VisitRecorded는 피드의 원천이 되고, RegionCompleted는 지역을 처음 완성한 순간을 알려 줍니다."
  );
}

// ═════════════ 7. 서명 기반 체크인 ═════════════
{
  const s = newSlide("LT_CONTENT", S2, "서명 기반 체크인");
  lead(s, "백엔드가 GPS를 확인한 방문에만 5분짜리 1회용 서명을 발급해요");
  txt(s, "서명에 들어가는 값", { x: 0.6, y: 2.1, w: 5.4, h: 0.45, fontSize: 20, bold: true, color: INK, margin: 0 });
  const fields = ["msg.sender", "locationId", "nonce", "deadline", "block.chainid", "address(this)"];
  fields.forEach((f, i) => {
    const x = 0.6 + (i % 2) * 2.75, y = 2.65 + Math.floor(i / 2) * 0.72;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: 2.55, h: 0.58, rectRadius: 0.29, fill: { color: WHITE }, line: { color: POINT, width: 1.5 } });
    txt(s, f, { x, y, w: 2.55, h: 0.58, fontSize: 18, bold: true, color: POINT, align: "center", valign: "middle", margin: 0 });
  });
  arrow(s, 3.3, 4.85, 3.3, 5.15, MUTED);
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.6, y: 5.2, w: 5.3, h: 0.62, rectRadius: 0.15, fill: { color: WHITE }, line: { color: LINE, width: 1 } });
  txt(s, "keccak256 해시, EIP-191 서명", { x: 0.6, y: 5.2, w: 5.3, h: 0.62, fontSize: 18, color: INK, align: "center", valign: "middle", margin: 0 });
  arrow(s, 3.3, 5.85, 3.3, 6.15, MUTED);
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.6, y: 6.2, w: 5.3, h: 0.62, rectRadius: 0.15, fill: { color: INK }, line: { color: INK, width: 1 } });
  txt(s, "ECDSA 복구 주소 == signer", { x: 0.6, y: 6.2, w: 5.3, h: 0.62, fontSize: 18, bold: true, color: WHITE, align: "center", valign: "middle", margin: 0 });

  const head = (t) => ({ text: t, options: { bold: true, color: WHITE, fill: { color: INK }, fontSize: 20 } });
  const two = (a, b) => ({ text: [{ text: a, options: { bold: true, color: INK, breakLine: true } }, { text: b, options: { color: MUTED, fontSize: 16 } }] });
  s.addTable(
    [
      [head("막는 공격"), head("막는 값과 에러")],
      [{ text: "같은 서명 재사용" }, two("nonce", "NonceUsed")],
      [{ text: "만료된 서명" }, two("deadline (5분)", "SignatureExpired")],
      [{ text: "남의 서명 가로채기" }, two("msg.sender", "InvalidSignature")],
      [{ text: "다른 체인, 다른 컨트랙트" }, two("chainid, 컨트랙트 주소", "InvalidSignature")],
    ],
    {
      x: 6.6, y: 2.1, w: 6.1, colW: [2.9, 3.2], rowH: [0.5, 0.95, 0.95, 0.95, 0.95],
      fontSize: 18, color: INK, fill: { color: WHITE }, border: { type: "solid", color: HEX.accent3, pt: 1 },
      valign: "middle", margin: [0.06, 0.15, 0.06, 0.15], objectName: "signature-attacks",
    }
  );
  s.addNotes(
    "체크인의 핵심은 백엔드 서명입니다. 백엔드는 사용자 주소, 명소 ID, 128비트 랜덤 nonce, 5분 뒤 만료 시각, 체인 ID, 컨트랙트 주소를 묶어 keccak256으로 해시하고 EIP-191 방식으로 서명합니다. 컨트랙트는 msg.sender와 block.chainid, address(this)로 같은 해시를 다시 만들고, 복구한 주소가 signer와 같을 때만 기록합니다. 그래서 같은 서명을 두 번 쓰면 NonceUsed, 시간이 지나면 SignatureExpired, 남의 서명이나 다른 체인과 다른 컨트랙트에서 쓰면 InvalidSignature로 거부됩니다. 피드 공유 여부는 사용자의 선택이라 서명에 넣지 않았습니다."
  );
}

// ═════════════ 8. 온체인 지역 마스터 (비트맵) ═════════════
{
  const s = newSlide("LT_CONTENT", S2, "온체인 지역 마스터");
  lead(s, "방문 비트맵과 지역 마스크를 겹쳐 계산 한 번으로 마스터를 판정해요");
  const ids = [1, 8, 9, 10, null, 48, 49, 50];
  const visited = new Set([1, 9, 48, 49, 50]);
  const gangwon = new Set([1, 48, 49, 50]); // backend/data/locations.json의 강원 명소 id
  const rows = [
    { label: "방문 비트맵", sub: "visitedBitmap[user]", has: (id) => visited.has(id), on: POINT, onText: WHITE },
    { label: "강원 마스크", sub: "regionMask[1]", has: (id) => gangwon.has(id), on: REGION["강원"], onText: INK },
    { label: "AND 결과", sub: "비트맵 & 마스크", has: (id) => visited.has(id) && gangwon.has(id), on: REGION["강원"], onText: INK },
  ];
  const X0 = 3.55, CW = 0.95, GAP = 0.12, Y0 = 2.55, RH = 0.72, RG = 0.3;
  ids.forEach((id, c) => {
    const x = X0 + c * (CW + GAP);
    txt(s, id === null ? "" : `#${id}`, { x, y: Y0 - 0.42, w: CW, h: 0.36, fontSize: 16, color: MUTED, align: "center", margin: 0 });
  });
  rows.forEach((r, ri) => {
    const y = Y0 + ri * (RH + RG);
    txt(s, r.label, { x: 0.6, y: y - 0.02, w: 2.8, h: 0.42, fontSize: 20, bold: true, color: INK, margin: 0 });
    txt(s, r.sub, { x: 0.6, y: y + 0.38, w: 2.8, h: 0.34, fontSize: 16, color: MUTED, margin: 0 });
    ids.forEach((id, c) => {
      const x = X0 + c * (CW + GAP);
      if (id === null) {
        txt(s, "…", { x, y, w: CW, h: RH, fontSize: 24, color: MUTED, align: "center", valign: "middle", margin: 0 });
        return;
      }
      const on = r.has(id);
      s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w: CW, h: RH, rectRadius: 0.12, fill: { color: on ? r.on : WHITE }, line: { color: on ? r.on : LINE, width: 1 } });
      txt(s, on ? "1" : "0", { x, y, w: CW, h: RH, fontSize: 22, bold: on, color: on ? r.onText : MUTED, align: "center", valign: "middle", margin: 0 });
    });
  });
  txt(s, "AND", { x: 12.15, y: Y0 + RH + RG - 0.28, w: 0.7, h: 0.3, fontSize: 16, bold: true, color: MUTED, margin: 0 });
  // 결론
  sticker(s, { x: 0.6, y: 5.55, w: 5.9, h: 1.25, fill: { color: GANGWON_TINT }, line: { color: REGION["강원"], width: 2 }, rotate: 0 });
  txt(s, [
    { text: "AND 결과 == 강원 마스크", options: { bold: true, breakLine: true } },
    { text: "강원 명소 4곳을 모두 방문 → 강원 마스터", options: {} },
  ], { x: 0.85, y: 5.65, w: 5.5, h: 1.05, fontSize: 20, color: INK, margin: 0, valign: "middle" });
  card(s, { x: 6.8, y: 5.55, w: 5.9, h: 1.25, objectName: "region-completed" });
  txt(s, [
    { text: "RegionCompleted(user, regionId)", options: { bold: true, color: POINT, breakLine: true } },
    { text: "이 방문으로 처음 채워질 때 한 번만 나와요", options: { color: INK } },
  ], { x: 7.05, y: 5.65, w: 5.5, h: 1.05, fontSize: 20, margin: 0, valign: "middle" });
  s.addNotes(
    "v2의 가장 큰 변화는 지역 마스터를 컨트랙트가 직접 판정한다는 점입니다. 명소마다 0에서 255번 중 하나의 번호가 있고, 사용자가 방문한 명소는 256칸짜리 출석부인 방문 비트맵의 그 칸에 1이 켜집니다. 지역마다 그 지역 명소 칸만 1인 정답지, 즉 지역 마스크를 owner가 등록해 둡니다. 둘을 AND 했을 때 결과가 마스크와 같으면 그 지역을 모두 방문한 것이고, 예시처럼 강원의 1, 48, 49, 50번을 모두 방문하면 강원 마스터입니다. 이 방문으로 처음 채워질 때만 RegionCompleted 이벤트가 나오고, 같은 명소를 다시 방문해도 비트는 그대로라 진행도가 올라가지 않습니다."
  );
}

// ═════════════ 9. 피드 공유 선택 (섹션 강조) ═════════════
{
  const s = newSlide("LT_STATEMENT", S2, "피드 공유는 선택이에요");
  txt(s, "공유하지 않음은 비공개가 아니라, 피드에 올리지 않는다는 뜻이에요", { x: 0.6, y: 1.4, w: 12.1, h: 0.6, fontSize: 24, color: LEMON, margin: 0 });
  const yes = (t) => ({ text: t, options: { color: INK, bold: true } });
  const no = (t) => ({ text: t, options: { color: MUTED } });
  const head = (t) => ({ text: t, options: { bold: true, color: INK, fill: { color: LINE }, fontSize: 20 } });
  s.addTable(
    [
      [head(""), head("피드"), head("내 여권"), head("블록체인")],
      [{ text: "shared = true", options: { bold: true, color: POINT } }, yes("보여요"), yes("보여요"), yes("기록돼요")],
      [{ text: "shared = false", options: { bold: true, color: POINT } }, no("보이지 않아요"), yes("'나만 보기' 표시"), yes("누구나 조회 가능")],
    ],
    {
      x: 0.6, y: 2.4, w: 12.1, colW: [2.9, 3.0, 3.1, 3.1], rowH: [0.6, 0.9, 0.9],
      fontSize: 20, fill: { color: WHITE }, border: { type: "solid", color: HEX.accent3, pt: 1 },
      valign: "middle", margin: [0.06, 0.2, 0.06, 0.2], objectName: "shared-matrix",
    }
  );
  txt(s, [
    { text: "shared는 서명 대상이 아니라 사용자가 고르는 값이에요", options: { bullet: true, breakLine: true } },
    { text: "체크인 화면에도 \"블록체인에는 기록이 남아 누구나 조회할 수 있어요\"라고 그대로 안내해요", options: { bullet: true } },
  ], { x: 0.6, y: 5.1, w: 12.1, h: 1.4, fontSize: 20, color: WHITE, margin: 0, paraSpaceAfter: 10 });
  s.addNotes(
    "피드 공유는 체크인할 때 사용자가 토글로 고르고, 기본값은 켜짐입니다. 공유를 끄면 Visit 구조체와 이벤트에 shared가 false로 기록되고, 피드 화면은 shared가 true인 기록만 보여 줍니다. 여기서 정직하게 말씀드리면, 공유하지 않는다고 비공개가 되지는 않습니다. 퍼블릭 블록체인이라 메모와 사진 CID는 누구나 조회할 수 있고, 그래서 앱에서도 '비공개'라는 말 대신 '피드에만 표시되지 않아요'라고 안내합니다. 진짜 비공개가 필요하다면 내용을 암호화하거나 오프체인에 두어야 해서 다음 과제로 남겼습니다."
  );
}

// ═════════════ 10. 보안과 품질 ═════════════
{
  const s = newSlide("LT_CONTENT", S2, "보안과 품질");
  lead(s, "권한은 좁게, 실패는 분명하게, 사고에는 멈출 수 있게 만들었어요");
  const cards = [
    { k: "권한", t: "Ownable2Step", lines: ["새 owner가 수락해야 소유권 이전", "setSigner는 SignerUpdated(old, new)로 기록"], c: REGION["경기·인천"] },
    { k: "보호", t: "Pausable + 등록 명소만", lines: ["사고 시 기록만 멈추고 조회는 허용", "등록된 0~255번 명소만 기록"], c: REGION["부산"] },
    { k: "실패", t: "커스텀 에러 9종", lines: ["require 문자열 대신 에러 이름", "프론트가 이름으로 한국어 안내"], c: REGION["전주"] },
  ];
  cards.forEach((cd, i) => {
    const x = 0.6 + i * 4.15;
    card(s, { x, y: 2.2, w: 3.85, h: 3.75, objectName: `security-${cd.k}` });
    sticker(s, { x: x + 0.3, y: 2.5, w: 1.1, h: 0.55, fill: { color: cd.c }, rotate: -4 });
    txt(s, cd.k, { x: x + 0.3, y: 2.5, w: 1.1, h: 0.55, fontSize: 18, bold: true, color: INK, align: "center", valign: "middle", margin: 0 });
    txt(s, cd.t, { x: x + 0.3, y: 3.3, w: 3.25, h: 0.9, fontSize: 22, bold: true, color: INK, margin: 0 });
    txt(s, cd.lines.map((l, j) => ({ text: l, options: { bullet: true, breakLine: j < cd.lines.length - 1 } })), {
      x: x + 0.3, y: 4.25, w: 3.3, h: 1.6, fontSize: 18, color: MUTED, margin: 0, paraSpaceAfter: 6,
    });
  });
  txt(s, "백엔드는 시작할 때 온체인 signer와 서명 키, 등록된 명소 수(44곳)를 자동으로 대조해요", { x: 0.6, y: 6.3, w: 12.1, h: 0.45, fontSize: 18, color: INK, margin: 0 });
  s.addNotes(
    "보안과 품질은 세 가지로 정리했습니다. 권한 쪽은 OpenZeppelin Ownable2Step을 써서 새 owner가 직접 수락해야 소유권이 넘어가고, signer를 바꾸면 이전 주소와 새 주소가 이벤트로 남습니다. 보호 쪽은 Pausable로 사고가 나면 기록만 멈추고 조회는 계속되게 했고, owner가 등록한 명소만 기록할 수 있게 했습니다. 실패 처리는 v1의 require 문자열 대신 커스텀 에러 9종을 정의해 가스를 줄이고, 프론트가 에러 이름으로 정확한 한국어 안내를 보여 줍니다. 또 백엔드가 시작할 때 온체인 signer와 서명 키, 등록된 명소 수를 자동으로 대조해서 설정 실수를 바로 알 수 있습니다."
  );
}

// ═════════════ 11. 가스 최적화 (큰 숫자 + 표) ═════════════
{
  const s = newSlide("LT_CONTENT", S2, "가스 최적화");
  lead(s, "기능을 더했는데도 recordVisit 가스는 5~15% 줄었어요");
  // gas-v1.txt / gas-v2.txt 측정값
  const data = [
    { k: "첫 방문", photo: [285870, 271715], none: [220042, 205887] },
    { k: "두 번째 방문\n(다른 명소)", photo: [268770, 237515], none: [202930, 171675] },
    { k: "같은 명소 재방문", photo: [248870, 232281], none: [183030, 166441] },
    { k: "지역 완성 방문 *", photo: [268770, 239059], none: [202942, 173231] },
  ];
  const pct = ([a, b]) => `−${(((a - b) / a) * 100).toFixed(1)}%`;
  const fmt = (n) => n.toLocaleString("en-US");
  const maxSave = Math.max(...data.flatMap((d) => [d.photo, d.none]).map(([a, b]) => ((a - b) / a) * 100));

  txt(s, `−${maxSave.toFixed(1)}%`, { x: 0.6, y: 2.2, w: 4.6, h: 1.3, fontSize: 72, bold: true, color: POINT, margin: 0 });
  txt(s, "최대 절감\n두 번째 방문, 사진 없음", { x: 0.6, y: 3.55, w: 4.6, h: 0.85, fontSize: 18, color: MUTED, margin: 0 });
  const causes = ["구조체 패킹: 숫자 3개를 1슬롯에", "비트맵: 방문 여부 매핑 쓰기 제거"];
  causes.forEach((c, i) => {
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.6, y: 4.65 + i * 0.75, w: 4.6, h: 0.6, rectRadius: 0.3, fill: { color: WHITE }, line: { color: POINT, width: 1.5 } });
    txt(s, c, { x: 0.6, y: 4.65 + i * 0.75, w: 4.6, h: 0.6, fontSize: 18, bold: true, color: INK, align: "center", valign: "middle", margin: 0 });
  });

  const head = (t) => ({ text: t, options: { bold: true, color: WHITE, fill: { color: INK }, fontSize: 18, align: "center" } });
  const num = (t, o = {}) => ({ text: t, options: { align: "right", ...o } });
  const rows = [[head("경우"), head("사진"), head("v1"), head("v2"), head("절감")]];
  data.forEach((d) => {
    rows.push([
      { text: d.k, options: { rowspan: 2, bold: true, valign: "middle" } },
      { text: "있음", options: { align: "center" } }, num(fmt(d.photo[0])), num(fmt(d.photo[1])), num(pct(d.photo), { bold: true, color: POINT }),
    ]);
    rows.push([
      { text: "없음", options: { align: "center" } }, num(fmt(d.none[0])), num(fmt(d.none[1])), num(pct(d.none), { bold: true, color: POINT }),
    ]);
  });
  s.addTable(rows, {
    x: 5.6, y: 2.2, w: 7.1, colW: [2.15, 0.85, 1.4, 1.4, 1.3], rowH: [0.48, 0.47, 0.47, 0.47, 0.47, 0.47, 0.47, 0.47, 0.47],
    fontSize: 18, color: INK, fill: { color: WHITE }, border: { type: "solid", color: HEX.accent3, pt: 1 },
    valign: "middle", margin: [0.03, 0.1, 0.03, 0.1], objectName: "gas-table",
  });
  txt(s, "측정: 로컬 Hardhat, 옵티마이저 끔, 메모 20자(46바이트), CID 59자, receipt.gasUsed (contracts/scripts/measure-gas.ts)\n* v1에는 지역 개념이 없어 다른 명소 방문과 같은 동작이에요", {
    x: 5.6, y: 6.45, w: 7.1, h: 0.62, fontSize: 12, color: MUTED, margin: 0,
  });
  s.addNotes(
    "v2는 기능을 더했는데도 recordVisit 가스가 줄었습니다. 첫째 이유는 구조체 패킹으로, locationId를 uint32로, timestamp를 uint64로 줄이고 shared bool을 함께 두어 세 값이 저장소 한 칸에 들어갑니다. 둘째는 v1의 hasVisited 매핑 대신 비트맵 하나를 써서 방문할 때마다 하던 저장소 쓰기를 없앤 것입니다. 같은 조건에서 v1과 v2를 측정했더니 경우에 따라 5에서 15퍼센트 줄었고, 사진 없이 두 번째 명소를 방문할 때 가장 많이 줄었습니다. 측정은 로컬 Hardhat 네트워크에서 옵티마이저를 끈 같은 컴파일 설정으로 했습니다."
  );
}

// ═════════════ 12. 테스트 (큰 숫자) ═════════════
pres.addSection({ title: S3 });
{
  const s = newSlide("LT_CONTENT", S3, "테스트");
  lead(s, "컨트랙트와 백엔드를 합쳐 54개 테스트가 모두 통과해요");
  const stat = (x, n, label, sub, color) => {
    card(s, { x, y: 2.2, w: 3.0, h: 3.0 });
    txt(s, String(n), { x: x + 0.3, y: 2.35, w: 2.4, h: 1.4, fontSize: 80, bold: true, color, margin: 0 });
    txt(s, label, { x: x + 0.3, y: 3.75, w: 2.4, h: 0.45, fontSize: 20, bold: true, color: INK, margin: 0 });
    txt(s, sub, { x: x + 0.3, y: 4.2, w: 2.5, h: 0.85, fontSize: 16, color: MUTED, margin: 0 });
  };
  stat(0.6, 21, "컨트랙트", "단위 20 + 백엔드 연동 1", POINT);
  stat(3.85, 33, "백엔드", "API 5, 혜택 11\n업로드 8, 데이터 9", INK);
  txt(s, "주요 케이스", { x: 7.3, y: 2.2, w: 5.4, h: 0.45, fontSize: 20, bold: true, color: INK, margin: 0 });
  const cases = [
    ["서명 공격 5종 거부", "만료, nonce 재사용, 남의 서명, 잘못된 signer, 형식 오류"],
    ["RegionCompleted는 딱 한 번", "재방문은 진행도를 올리지 않음"],
    ["백엔드 서명으로 실제 기록 성공", "signer.ts를 바꾸지 않고 v2에서 통과"],
  ];
  cases.forEach(([t, d], i) => {
    const y = 2.8 + i * 1.15;
    numberDot(s, 7.3, y + 0.05, i + 1);
    txt(s, t, { x: 8.0, y, w: 4.7, h: 0.42, fontSize: 20, bold: true, color: INK, margin: 0 });
    txt(s, d, { x: 8.0, y: y + 0.42, w: 4.7, h: 0.62, fontSize: 16, color: MUTED, margin: 0 });
  });
  txt(s, "그 밖에 공유 선택, 빈 사진 CID, 미등록 명소, 지역 재등록, 일시정지, Ownable2Step, owner 권한을 검사해요", {
    x: 0.6, y: 5.75, w: 12.1, h: 0.75, fontSize: 18, color: INK, margin: 0,
  });
  s.addNotes(
    "테스트는 컨트랙트 21개, 백엔드 33개로 모두 통과합니다. 컨트랙트 테스트는 viem 기반이고, 만료나 nonce 재사용, 남의 서명, 잘못된 signer, 형식이 틀린 서명까지 서명 공격 다섯 가지를 모두 커스텀 에러로 거부하는지 확인합니다. 지역 마스터는 RegionCompleted가 지역이 처음 채워질 때 딱 한 번만 나오고, 같은 명소를 다시 방문해도 진행도가 올라가지 않는지 검사합니다. 연동 테스트에서는 실제 백엔드 서버가 발급한 서명으로 v2 컨트랙트에 기록이 성공해서, 백엔드 서명 코드를 바꾸지 않아도 된다는 것을 확인했습니다."
  );
}

// ═════════════ 13. 구현 화면 (스크린샷 자리) ═════════════
{
  const s = newSlide("LT_CONTENT", S3, "구현 화면");
  lead(s, "지도에서 시작해 도장, 여권, 피드, 혜택까지 한 흐름으로 이어져요");
  const screens = ["지도", "체크인", "도장 연출", "여권 스티커북", "피드", "혜택"];
  screens.forEach((name, i) => {
    const x = 0.6 + i * 2.06;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 2.15, w: 1.85, h: 3.95, rectRadius: 0.22, fill: { color: LINE }, line: { color: LINE, width: 1 }, objectName: `screenshot-${name}` });
    txt(s, `스크린샷:\n${name}`, { x, y: 3.6, w: 1.85, h: 1.0, fontSize: 16, color: MUTED, align: "center", valign: "middle", margin: 0 });
    txt(s, name, { x: x - 0.1, y: 6.25, w: 2.05, h: 0.45, fontSize: 18, bold: true, color: INK, align: "center", margin: 0 });
  });
  s.addNotes(
    "실제 구현 화면입니다. 지도에서는 지역 칩과 스티커 모양 핀으로 명소를 고르고, 체크인 화면에서 위치 확인, 사진과 한 줄 기록, 피드 공유 여부를 정한 뒤 도장을 찍습니다. 트랜잭션이 확정되면 도장이 찍히는 연출이 나오고, 지역을 완성했다면 마스터 달성 표시가 함께 보입니다. 여권은 지역별 스티커북으로 보여 주고, 피드에는 공유한 기록만, 혜택 화면에서는 방문 기록으로 제휴 혜택을 받을 수 있습니다."
  );
}

// ═════════════ 14. 제휴 혜택 ═════════════
pres.addSection({ title: S4 });
{
  const s = newSlide("LT_CONTENT", S4, "제휴 혜택");
  lead(s, "도장을 쓰거나 넘기지 않고, 방문 기록을 조회만 해서 혜택을 승인해요");
  const steps = [
    { t: "일회용 메시지", d: "5분 유효 nonce" },
    { t: "지갑으로 서명", d: "본인 지갑 확인" },
    { t: "hasVisited 조회", d: "온체인 방문 확인" },
    { t: "6자리 코드", d: "10분 동안 유효" },
  ];
  steps.forEach((st, i) => {
    const x = 0.6 + i * 3.15;
    const last = i === 3;
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: 2.3, w: 2.75, h: 1.75, rectRadius: 0.2, fill: { color: last ? LEMON : WHITE }, line: { color: last ? LEMON : LINE, width: 1 }, shadow: shadow(), objectName: `benefit-step-${i + 1}` });
    numberDot(s, x + 0.25, 2.52, i + 1, last ? INK : POINT, WHITE);
    txt(s, st.t, { x: x + 0.25, y: 3.0, w: 2.3, h: 0.45, fontSize: 20, bold: true, color: INK, margin: 0 });
    txt(s, st.d, { x: x + 0.25, y: 3.45, w: 2.3, h: 0.45, fontSize: 18, color: last ? INK : MUTED, margin: 0 });
    if (i < 3) arrow(s, x + 2.8, 3.18, x + 3.1, 3.18, POINT);
  });
  const facts = [
    { big: "0", label: "소각, 전송되는 도장" },
    { big: "1번", label: "지갑, 업체별 하루 (한국 시간)" },
    { big: "11곳", label: "제휴 업체, 모든 지역에 1곳 이상" },
  ];
  facts.forEach((f, i) => {
    const x = 0.6 + i * 4.15;
    card(s, { x, y: 4.55, w: 3.85, h: 1.9 });
    txt(s, f.big, { x: x + 0.3, y: 4.7, w: 3.3, h: 0.9, fontSize: 44, bold: true, color: POINT, margin: 0 });
    txt(s, f.label, { x: x + 0.3, y: 5.6, w: 3.3, h: 0.7, fontSize: 18, color: INK, margin: 0 });
  });
  s.addNotes(
    "방문 기록은 제휴 혜택으로 이어집니다. 사용자가 혜택 받기를 누르면 백엔드가 5분짜리 일회용 메시지를 주고, 사용자가 지갑으로 서명하면 백엔드가 서명자를 확인한 뒤 컨트랙트의 hasVisited로 실제 방문을 조회합니다. 방문이 확인되면 10분 동안 유효한 6자리 코드를 보여 주고, 가게에서 이 코드를 보여 주면 됩니다. 도장을 소각하거나 전송하지 않기 때문에 혜택을 받아도 여권 기록은 그대로 남습니다. 같은 지갑은 같은 업체에서 한국 시간 기준 하루 한 번만 받을 수 있고, 제휴 업체는 11곳입니다."
  );
}

// ═════════════ 15. 한계와 개선 (표) ═════════════
{
  const s = newSlide("LT_CONTENT", S4, "한계와 개선");
  lead(s, "블록체인이 지켜 주지 못하는 지점을 솔직하게 정리했어요");
  const head = (t) => ({ text: t, options: { bold: true, color: WHITE, fill: { color: INK }, fontSize: 20 } });
  const bold = (t) => ({ text: t, options: { bold: true, color: INK } });
  const mute = (t) => ({ text: t, options: { color: MUTED } });
  const fix = (t) => ({ text: t, options: { bold: true, color: POINT } });
  s.addTable(
    [
      [head("한계"), head("지금"), head("개선안")],
      [bold("클라이언트 GPS 위조"), mute("브라우저가 보낸 좌표를 백엔드가 그대로 사용"), fix("현장 QR로 방문 확인")],
      [bold("업로드 엔드포인트"), mute("IP당 10분 5회, 5MB, 형식 검사만 있음"), fix("체크인 서명과 묶은 1회용 업로드 (제안)")],
      [bold("서명 키 단일 장애점"), mute("백엔드 키 하나, 유출 시 setSigner로 교체"), fix("다중 signer, EIP-712 구조화 서명")],
      [bold("혜택 코드 위조"), mute("6자리 코드를 화면에 보여 줄 뿐, 업체가 검증할 수단 없음"), fix("업체 확인: 업체가 코드를 직접 조회")],
    ],
    {
      x: 0.6, y: 2.15, w: 12.1, colW: [3.1, 5.0, 4.0], rowH: [0.55, 1.0, 1.0, 1.0, 1.0],
      fontSize: 18, fill: { color: WHITE }, border: { type: "solid", color: HEX.accent3, pt: 1 },
      valign: "middle", margin: [0.06, 0.18, 0.06, 0.18], objectName: "limits-table",
    }
  );
  s.addNotes(
    "한계도 솔직하게 말씀드리겠습니다. 가장 큰 한계는 GPS 좌표를 브라우저가 보내기 때문에 위치를 조작하면 막기 어렵다는 점이고, 현장에 QR을 두어 실제 방문을 한 번 더 확인하는 방식으로 보완할 수 있습니다. 사진 업로드 엔드포인트는 지금 IP당 10분에 5회, 5메가바이트, 형식 검사만 하고 있어서, 체크인 서명과 묶은 1회용 업로드로 바꾸는 것을 제안합니다. 서명 키가 하나라 단일 장애점이 되므로 다중 signer와 EIP-712 구조화 서명을 다음 단계로 생각하고 있습니다. 혜택 코드는 지금 업체가 검증할 수단이 없어서, 업체가 코드를 직접 조회하는 업체 확인 기능이 필요합니다."
  );
}

// ═════════════ 16. 마무리 ═════════════
pres.addSection({ title: S5 });
{
  const s = newSlide("LT_STATEMENT", S5, "정리");
  txt(s, "가 본 곳만 도장이 되고, 도장은 지갑에 영원히 남고,\n업적은 블록체인이 증명하는 여행 여권", { x: 0.6, y: 1.5, w: 12.1, h: 1.4, fontSize: 28, bold: true, color: WHITE, margin: 0 });
  const stats = [
    { n: "44곳", l: "온체인에 등록된 명소" },
    { n: "11개", l: "지역 마스터" },
    { n: "54개", l: "통과한 테스트" },
  ];
  stats.forEach((st, i) => {
    const x = 0.6 + i * 2.75;
    txt(s, st.n, { x, y: 3.35, w: 2.5, h: 0.95, fontSize: 44, bold: true, color: LEMON, margin: 0 });
    txt(s, st.l, { x, y: 4.3, w: 2.5, h: 0.45, fontSize: 18, color: WHITE, margin: 0 });
  });
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 0.6, y: 5.15, w: 12.1, h: 1.55, rectRadius: 0.2, fill: { color: WHITE }, line: { color: WHITE, width: 1 } });
  txt(s, "TravelLog v2, Ethereum Sepolia", { x: 0.9, y: 5.3, w: 11.5, h: 0.45, fontSize: 18, bold: true, color: MUTED, margin: 0 });
  txt(s, "0xD49e92b74c52E7B1eA5E1eB298a5a6E618b80609", { x: 0.9, y: 5.72, w: 11.5, h: 0.45, fontSize: 22, bold: true, color: INK, margin: 0 });
  s.addText("sepolia.etherscan.io/address/0xD49e92b74c52E7B1eA5E1eB298a5a6E618b80609", {
    isTextBox: true, x: 0.9, y: 6.17, w: 11.5, h: 0.4, fontSize: 16, color: POINT, margin: 0,
    hyperlink: { url: "https://sepolia.etherscan.io/address/0xD49e92b74c52E7B1eA5E1eB298a5a6E618b80609" },
  });
  txt(s, "감사합니다", { x: 9.2, y: 3.5, w: 3.5, h: 0.9, fontSize: 36, bold: true, color: WHITE, align: "right", margin: 0 });
  s.addNotes(
    "정리하겠습니다. LogTrip은 실제로 가 본 곳만 백엔드 서명을 거쳐 도장이 되고, 그 도장은 사용자 지갑 주소에 묶여 블록체인에 영구히 남으며, 지역 마스터 같은 업적은 컨트랙트가 비트맵으로 직접 판정합니다. 현재 Sepolia에 배포된 v2 컨트랙트에는 11개 지역, 44곳의 명소가 등록되어 있고, 컨트랙트와 백엔드 테스트 54개가 모두 통과합니다. 화면의 주소로 Etherscan에서 실제 트랜잭션을 확인하실 수 있습니다. 들어 주셔서 감사하고, 질문 받겠습니다."
  );
}

(async () => {
  await pres.writeFile({ fileName: OUT });
  await applyTheme(OUT, THEME);
  console.log(`[ppt] ${OUT} (${currentSlide}장)`);
  if (warnings.length) {
    console.log(`[ppt] 넘침 의심 ${warnings.length}건`);
    warnings.forEach((w) => console.log("  " + w));
  } else {
    console.log("[ppt] 넘침 의심 없음");
  }
})();
