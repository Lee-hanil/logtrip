"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useAccount, useReadContract } from "wagmi";
import { createPublicClient, http, parseAbiItem } from "viem";
import { sepolia } from "viem/chains";
import { type LocationItem } from "@/types";
import {
  TRAVEL_LOG_ADDRESS,
  TRAVEL_LOG_ABI,
  DEPLOYMENT_BLOCK,
} from "@/config/contract";
import { PassportStamp } from "@/components/PassportStamp";

export interface FeedVisitItem {
  id: string;
  user: `0x${string}`;
  locationId: number;
  photoIPFS: string;
  memo: string;
  timestamp: bigint;
  transactionHash: `0x${string}`;
  blockNumber: bigint;
}

const INITIAL_CHUNK_SIZE = 5000n;
const MIN_CHUNK_SIZE = 10n;

// VisitRecorded 이벤트 ABI 정의
const VISIT_RECORDED_EVENT = parseAbiItem(
  "event VisitRecorded(address indexed user, uint256 indexed locationId, string photoIPFS, string memo, uint64 timestamp)"
);

// 성공한 블록 조회 범위 크기를 세션 동안 기억
let rememberedChunkSize: bigint = INITIAL_CHUNK_SIZE;

// 명소별 이미 조회 완료한 마지막 블록과 이벤트 목록을 캐시 (중복 구간 재조회 방지)
interface LocationFeedCache {
  lastScannedBlock: bigint | null;
  items: FeedVisitItem[];
  seenKeys: Set<string>;
}

const feedCacheMap = new Map<number, LocationFeedCache>();

function getOrCreateCache(locationId: number): LocationFeedCache {
  const existing = feedCacheMap.get(locationId);
  if (existing) return existing;

  const created: LocationFeedCache = {
    lastScannedBlock: null,
    items: [],
    seenKeys: new Set<string>(),
  };
  feedCacheMap.set(locationId, created);
  return created;
}

function resolveStartBlock(latestBlock: bigint): bigint {
  const envBlockRaw = process.env.NEXT_PUBLIC_DEPLOY_BLOCK;
  if (envBlockRaw && /^\d+$/.test(envBlockRaw.trim())) {
    const parsed = BigInt(envBlockRaw.trim());
    if (parsed <= latestBlock) {
      return parsed;
    }
  }

  if (DEPLOYMENT_BLOCK <= latestBlock && latestBlock - DEPLOYMENT_BLOCK <= 100000n) {
    return DEPLOYMENT_BLOCK;
  }

  return latestBlock > 15000n ? latestBlock - 15000n : 0n;
}

function useLocationFeedLogs(locationId: number) {
  const [items, setItems] = useState<FeedVisitItem[]>(() => {
    const cache = feedCacheMap.get(locationId);
    return cache ? [...cache.items] : [];
  });
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [scanProgress, setScanProgress] = useState<string>("");

  const isFetchingRef = useRef(false);

  const fetchNewLogs = useCallback(async () => {
    if (!locationId || isFetchingRef.current) return;

    isFetchingRef.current = true;
    setIsLoading(true);
    setErrorMessage(null);

    const rpcUrl =
      process.env.NEXT_PUBLIC_LOGS_RPC_URL ||
      "https://ethereum-sepolia-rpc.publicnode.com";

    const publicClient = createPublicClient({
      chain: sepolia,
      transport: http(rpcUrl),
    });

    const cache = getOrCreateCache(locationId);

    try {
      const latestBlock = await publicClient.getBlockNumber();
      const baseStartBlock = resolveStartBlock(latestBlock);

      // 이미 조회한 구간은 건너뛰고 마지막 조회 블록 + 1부터 최신 블록까지만 조회
      let cursorBlock =
        cache.lastScannedBlock !== null
          ? cache.lastScannedBlock + 1n
          : baseStartBlock;

      if (cursorBlock > latestBlock) {
        const sorted = [...cache.items].sort(
          (a, b) => Number(b.timestamp) - Number(a.timestamp)
        );
        setItems(sorted);
        setIsLoading(false);
        isFetchingRef.current = false;
        return;
      }

      let currentChunkSize = rememberedChunkSize;

      while (cursorBlock <= latestBlock) {
        let chunkSucceeded = false;

        while (!chunkSucceeded) {
          const toBlock =
            cursorBlock + currentChunkSize - 1n > latestBlock
              ? latestBlock
              : cursorBlock + currentChunkSize - 1n;

          setScanProgress(
            `블록 ${cursorBlock.toString()} ~ ${toBlock.toString()} 조회 중 (범위 ${currentChunkSize.toString()})`
          );

          try {
            const logs = await publicClient.getLogs({
              address: TRAVEL_LOG_ADDRESS,
              event: VISIT_RECORDED_EVENT,
              args: {
                locationId: BigInt(locationId),
              },
              fromBlock: cursorBlock,
              toBlock,
            });

            // 조회 성공 시 현재 범위 크기를 기억하여 다음 조회에 사용
            rememberedChunkSize = currentChunkSize;

            for (const log of logs) {
              const uniqueKey = `${log.transactionHash}-${log.logIndex}`;
              if (!cache.seenKeys.has(uniqueKey) && log.args.user) {
                cache.seenKeys.add(uniqueKey);
                cache.items.push({
                  id: uniqueKey,
                  user: log.args.user,
                  locationId: Number(log.args.locationId ?? locationId),
                  photoIPFS: log.args.photoIPFS ?? "",
                  memo: log.args.memo ?? "",
                  timestamp: BigInt(log.args.timestamp ?? 0),
                  transactionHash: log.transactionHash,
                  blockNumber: log.blockNumber,
                });
              }
            }

            // 성공한 구간까지 마지막 조회 블록 갱신
            cache.lastScannedBlock = toBlock;
            cursorBlock = toBlock + 1n;
            chunkSucceeded = true;
          } catch {
            // 블록 범위 제한 등 에러 발생 시 범위를 절반으로 줄여 재시도
            const halved = currentChunkSize / 2n;
            if (halved < MIN_CHUNK_SIZE) {
              throw new Error(
                "이벤트를 불러오지 못했어요. 잠시 후 다시 시도하세요."
              );
            }
            currentChunkSize = halved;
          }
        }
      }

      // 최신 글이 위로 오도록 정렬
      cache.items.sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
      setItems([...cache.items]);
    } catch (err: any) {
      setErrorMessage(
        err?.message || "이벤트를 불러오지 못했어요. 잠시 후 다시 시도하세요."
      );
    } finally {
      setScanProgress("");
      setIsLoading(false);
      isFetchingRef.current = false;
    }
  }, [locationId]);

  useEffect(() => {
    fetchNewLogs();
  }, [fetchNewLogs]);

  return {
    items,
    isLoading,
    errorMessage,
    scanProgress,
    retry: fetchNewLogs,
  };
}

const DEFAULT_LOCATIONS: LocationItem[] = [
  {
    id: 1,
    name: "경포해변",
    description: "동해안 최대의 해변이자 소나무 숲이 아름다운 강릉의 대표 명소",
    lat: 37.8055,
    lng: 128.9078,
    radiusMeter: 100,
  },
  {
    id: 2,
    name: "안목해변 커피거리",
    description: "바다를 바라보며 커피를 즐길 수 있는 대한민국 대표 커피거리",
    lat: 37.7718,
    lng: 128.9482,
    radiusMeter: 100,
  },
  {
    id: 3,
    name: "정동진역",
    description: "세계에서 바다와 가장 가까운 간이역이자 일출 명소",
    lat: 37.6918,
    lng: 129.0325,
    radiusMeter: 100,
  },
  {
    id: 4,
    name: "오죽헌",
    description: "신사임당과 율곡 이이가 태어난 유서 깊은 조선시대 고택",
    lat: 37.7792,
    lng: 128.8797,
    radiusMeter: 100,
  },
  {
    id: 5,
    name: "강릉 선교장",
    description: "조선 후기의 전형적인 사대부 저택으로 한국 전통 가옥의 미를 간직한 곳",
    lat: 37.7865,
    lng: 128.8872,
    radiusMeter: 100,
  },
  {
    id: 6,
    name: "하슬라아트월드",
    description: "동해바다를 배경으로 다양한 현대미술품과 조각공원이 어우러진 복합예술공간",
    lat: 37.7081,
    lng: 129.0116,
    radiusMeter: 100,
  },
  {
    id: 7,
    name: "강릉 중앙시장",
    description: "강릉의 전통과 다양한 먹거리가 가득한 대표 전통시장",
    lat: 37.754,
    lng: 128.8988,
    radiusMeter: 100,
  },
];

function formatShortAddress(addr: string): string {
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function formatKoreanDate(timestamp: bigint): string {
  const date = new Date(Number(timestamp) * 1000);
  return date.toLocaleDateString("ko-KR", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

export default function LocationFeedPage() {
  const params = useParams();
  const locationId = Number(params?.id || 1);

  const { address, isConnected } = useAccount();
  const [location, setLocation] = useState<LocationItem | null>(null);

  // 1. 백엔드 GET /locations에서 명소 정보 매칭
  useEffect(() => {
    const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000";
    fetch(`${backendUrl}/locations`)
      .then((res) => {
        if (!res.ok) throw new Error("Failed");
        return res.json();
      })
      .then((data: LocationItem[]) => {
        const matched = data.find((loc) => loc.id === locationId);
        setLocation(
          matched || DEFAULT_LOCATIONS.find((loc) => loc.id === locationId) || null
        );
      })
      .catch(() => {
        setLocation(DEFAULT_LOCATIONS.find((loc) => loc.id === locationId) || null);
      });
  }, [locationId]);

  // 2. 현재 연결된 지갑이 이 명소에 방문한 적 있는지(hasVisited) 조회
  const { data: hasVisited } = useReadContract({
    address: TRAVEL_LOG_ADDRESS,
    abi: TRAVEL_LOG_ABI,
    functionName: "hasVisited",
    args: address ? [address, BigInt(locationId)] : undefined,
    query: {
      enabled: Boolean(isConnected && address && locationId),
    },
  });

  // 3. VisitRecorded 온체인 이벤트 조회 (적응형 블록 범위 + 증분 조회)
  const { items, isLoading, errorMessage, scanProgress, retry } =
    useLocationFeedLogs(locationId);

  const locationName = location?.name || `강릉 명소 ${locationId}`;
  const isVisitedUser = Boolean(isConnected && hasVisited);

  return (
    <div className="flex-1 pt-6 pb-28 px-3 sm:px-6">
      {/* 모바일(390px) 기준 설계, 데스크톱에서는 여권 펼침 폭(760px)으로 가운데 정렬 */}
      <div className="max-w-[760px] mx-auto border-2 border-cover-navy bg-paper passport-guilloche-sheet">
        {/* 상단: 명소 이름 & 인증된 방문 수 */}
        <header className="p-5 sm:p-7 border-b-2 border-cover-navy bg-paper/90 space-y-4">
          <div className="flex items-center justify-between text-xs border-b border-guilloche pb-2.5">
            <Link href="/" className="text-ink-black/75 underline underline-offset-4">
              지도로 돌아가기
            </Link>
            <button
              type="button"
              onClick={retry}
              disabled={isLoading}
              className="font-mono text-xs text-ink-black px-2 py-0.5 border border-guilloche bg-paper rounded-[2px] disabled:opacity-50"
            >
              {isLoading ? "조회 중" : "새로 조회하기"}
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="space-y-1.5">
              <h1 className="font-display text-3xl sm:text-4xl tracking-tight text-ink-black">
                {locationName}
              </h1>
              {location?.description && (
                <p className="text-xs text-ink-black/80 max-w-[40ch] leading-relaxed">
                  {location.description}
                </p>
              )}
            </div>

            <div className="border border-guilloche bg-paper px-4 py-2.5 shrink-0">
              <span className="block text-[11px] text-ink-black/65">
                이 장소에 인증된 방문 수
              </span>
              <span className="font-mono text-xl font-semibold text-ink-black">
                {items.length}건
              </span>
            </div>
          </div>
        </header>

        {/* 본문: 로딩 / 에러 / 빈 상태 / 방문자 사증 기록 목록 */}
        {isLoading && items.length === 0 ? (
          <div className="p-12 text-center space-y-2 min-h-[280px] flex flex-col items-center justify-center">
            <p className="text-sm text-ink-black">
              온체인 방문 기록을 불러오고 있어요.
            </p>
            {scanProgress && (
              <p className="font-mono text-[11px] text-ink-black/60">
                {scanProgress}
              </p>
            )}
          </div>
        ) : errorMessage ? (
          <div className="p-12 text-center space-y-4 min-h-[280px] flex flex-col items-center justify-center">
            <p className="text-sm text-ink-red max-w-[40ch]">
              {errorMessage}
            </p>
            <button
              type="button"
              onClick={retry}
              className="px-5 py-2.5 bg-cover-navy text-paper text-xs font-semibold rounded-[2px]"
            >
              다시 시도하기
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center min-h-[280px] flex items-center justify-center">
            <p className="text-sm text-ink-black max-w-[40ch]">
              아직 이 장소에 찍힌 도장이 없어요. 첫 방문자가 되어보세요.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-guilloche">
            {items.map((item, idx) => {
              const koreanDate = formatKoreanDate(item.timestamp);
              const isPlaceholderPhoto =
                !item.photoIPFS || item.photoIPFS === "ipfs://placeholder";
              const isOdd = idx % 2 === 1;

              return (
                <article
                  key={item.id}
                  className="p-5 sm:p-6 flex flex-col justify-between gap-4 overflow-visible"
                >
                  {/* 상단: 작성자 지갑 주소 & 방문 날짜 */}
                  <div className="flex items-center justify-between border-b border-guilloche/60 pb-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-ink-black">
                        {formatShortAddress(item.user)}
                      </span>
                      <span className="px-1.5 py-0.5 border border-ink-teal text-ink-teal font-mono text-[10px] rounded-[2px]">
                        온체인 인증
                      </span>
                    </div>
                    <span className="font-mono text-ink-black/70">
                      {koreanDate}
                    </span>
                  </div>

                  {/* 중단: 비자 페이지에 남긴 메모 + 결정론적 도장 */}
                  <div
                    className={`flex items-center justify-between gap-4 py-2 ${
                      isOdd ? "flex-row-reverse" : "flex-row"
                    }`}
                  >
                    <div className="flex-1 min-w-0 space-y-2">
                      {/*
                        [추후 Pinata IPFS 사진 표시 위치]
                        item.photoIPFS가 임시 값("ipfs://placeholder")이 아닌 실제 CID일 때
                        이 자리에 사증 첨부 사진을 렌더링합니다.
                        현재(isPlaceholderPhoto === true)는 이미지 대신 우측 도장만 표시합니다.
                      */}
                      {!isPlaceholderPhoto && (
                        <div className="font-mono text-[11px] text-ink-black/60">
                          첨부 기록: {item.photoIPFS}
                        </div>
                      )}

                      <p className="text-sm text-ink-black leading-relaxed max-w-[40ch] break-words">
                        {item.memo}
                      </p>
                    </div>

                    {/* /passport와 동일한 결정론적 규칙(locationId + timestamp 시드) 도장 */}
                    <div className="shrink-0 px-1">
                      <PassportStamp
                        locationId={locationId}
                        locationName={locationName}
                        timestamp={item.timestamp}
                      />
                    </div>
                  </div>

                  {/* 하단: 작은 Etherscan 트랜잭션 링크 */}
                  <div className="pt-2 border-t border-guilloche/40 flex items-center justify-between text-[11px]">
                    <span className="font-mono text-ink-black/55">
                      블록 #{item.blockNumber.toString()}
                    </span>
                    <a
                      href={`https://sepolia.etherscan.io/tx/${item.transactionHash}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono text-ink-black/70 underline underline-offset-4"
                    >
                      Etherscan 트랜잭션 ({item.transactionHash.slice(0, 10)}...)
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* 하단 고정 버튼: 모든 사용자에게 /check-in/[id]로 가는 버튼 표시 */}
      <div className="fixed bottom-0 left-0 right-0 z-40 bg-paper border-t-2 border-cover-navy px-4 py-3">
        <div className="max-w-[760px] mx-auto">
          <Link
            href={`/check-in/${locationId}`}
            className="block w-full py-3 px-4 bg-cover-navy text-foil-gold text-center text-xs sm:text-sm font-bold rounded-[2px]"
          >
            {isVisitedUser
              ? "다시 방문 기록 남기기"
              : "이 장소에 직접 가야 후기를 남길 수 있어요. 도장 찍으러 가기"}
          </Link>
        </div>
      </div>
    </div>
  );
}