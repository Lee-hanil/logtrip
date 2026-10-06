/**
 * 지도 외 페이지의 본문 틀: 가운데 최대 폭 720px, 좌우 16px 여백.
 * 하단 탭바에 가리지 않는 아래 여백은 layout의 <main>이 맡습니다.
 */
export function PageContainer({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={`w-full max-w-page mx-auto px-4 py-6 ${className}`}>{children}</div>;
}
