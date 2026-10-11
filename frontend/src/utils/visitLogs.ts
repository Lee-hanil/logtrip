"use client";

// VisitRecorded 이벤트 조회 (피드와 여권 방문 기록 시트가 함께 씀).
// 별도 공개 RPC(NEXT_PUBLIC_LOGS_RPC_URL)로 배포 블록부터 적응형 범위로 훑고, 필터별로 모듈 캐시에 쌓아 증분 조회합니다.

import { useCallback, useEffect, useRef, useState } from "react";
import { createPublicClient, http, parseAbiItem } from "viem";
import { sepolia } from "viem/chains";
import { TRAVEL_LOG_ADDRESS, DEPLOYMENT_BLOCK } from "@/config/contract";

export interface VisitLogItem {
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
const LOGS_ERROR = "기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";
const START_BLOCK_MISSING_ERROR = "시작 블록이 설정되지 않았어요. NEXT_PUBLIC_DEPLOY_BLOCK을 넣어 주세요.";

const VISIT_RECORDED_EVENT = parseAbiItem(
  "event VisitRecorded(address indexed user, uint256 indexed locationId, string photoIPFS, string memo, uint64 timestamp)"
);

// 성공한 블록 조회 범위 크기를 세션 동안 기억
let rememberedChunkSize: bigint = INITIAL_CHUNK_SIZE;

// 필터(명소, 사용자)별로 이미 조회한 마지막 블록과 이벤트 목록을 캐시 (중복 구간 재조회 방지)
interface LogCache {
  lastScannedBlock: bigint | null;
  items: VisitLogItem[];
  seenKeys: Set<string>;
}

const logCacheMap = new Map<string, LogCache>();

function cacheKey(locationId: number, user?: string): string {
  return `${locationId}:${user?.toLowerCase() ?? "*"}`;
}

function getOrCreateCache(key: string): LogCache {
  let cache = logCacheMap.get(key);
  if (!cache) {
    cache = { lastScannedBlock: null, items: [], seenKeys: new Set<string>() };
    logCacheMap.set(key, cache);
  }
  return cache;
}

// 피드 시작 블록: NEXT_PUBLIC_DEPLOY_BLOCK -> config/contract.ts의 DEPLOYMENT_BLOCK. 둘 다 없으면 null
function resolveStartBlock(): bigint | null {
  const envBlockRaw = process.env.NEXT_PUBLIC_DEPLOY_BLOCK?.trim();
  if (envBlockRaw && /^\d+$/.test(envBlockRaw)) return BigInt(envBlockRaw);
  return DEPLOYMENT_BLOCK;
}

function newestFirst(items: VisitLogItem[]): VisitLogItem[] {
  return [...items].sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
}

/**
 * 한 명소의 VisitRecorded 이벤트. user를 주면 그 지갑의 기록만 가져옵니다. 최신순.
 */
export function useVisitLogs({
  locationId,
  user,
  enabled = true,
}: {
  locationId: number;
  user?: `0x${string}`;
  enabled?: boolean;
}) {
  const key = cacheKey(locationId, user);
  const [items, setItems] = useState<VisitLogItem[]>(() => newestFirst(logCacheMap.get(key)?.items ?? []));
  const [isLoading, setIsLoading] = useState<boolean>(enabled);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const isFetchingRef = useRef(false);

  const fetchNewLogs = useCallback(async () => {
    if (!locationId || isFetchingRef.current) return;

    isFetchingRef.current = true;
    const cache = getOrCreateCache(key);
    setItems(newestFirst(cache.items));
    setIsLoading(true);
    setErrorMessage(null);

    const rpcUrl = process.env.NEXT_PUBLIC_LOGS_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
    const publicClient = createPublicClient({ chain: sepolia, transport: http(rpcUrl) });

    try {
      const latestBlock = await publicClient.getBlockNumber();
      // 이미 조회한 구간은 건너뛰고 마지막 조회 블록 + 1부터 최신 블록까지만 조회
      const startBlock = cache.lastScannedBlock !== null ? cache.lastScannedBlock + 1n : resolveStartBlock();
      if (startBlock === null) throw new Error(START_BLOCK_MISSING_ERROR);
      let cursorBlock = startBlock;
      let currentChunkSize = rememberedChunkSize;

      while (cursorBlock <= latestBlock) {
        const toBlock =
          cursorBlock + currentChunkSize - 1n > latestBlock ? latestBlock : cursorBlock + currentChunkSize - 1n;
        try {
          const logs = await publicClient.getLogs({
            address: TRAVEL_LOG_ADDRESS,
            event: VISIT_RECORDED_EVENT,
            args: user ? { locationId: BigInt(locationId), user } : { locationId: BigInt(locationId) },
            fromBlock: cursorBlock,
            toBlock,
          });
          rememberedChunkSize = currentChunkSize;

          for (const log of logs) {
            const uniqueKey = `${log.transactionHash}-${log.logIndex}`;
            if (cache.seenKeys.has(uniqueKey) || !log.args.user) continue;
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

          cache.lastScannedBlock = toBlock;
          cursorBlock = toBlock + 1n;
        } catch {
          // 블록 범위 제한 등으로 실패하면 범위를 절반으로 줄여 같은 구간을 다시 조회
          const halved = currentChunkSize / 2n;
          if (halved < MIN_CHUNK_SIZE) throw new Error(LOGS_ERROR);
          currentChunkSize = halved;
        }
      }

      setItems(newestFirst(cache.items));
    } catch (err) {
      setErrorMessage(err instanceof Error && err.message === START_BLOCK_MISSING_ERROR ? START_BLOCK_MISSING_ERROR : LOGS_ERROR);
    } finally {
      setIsLoading(false);
      isFetchingRef.current = false;
    }
  }, [key, locationId, user]);

  useEffect(() => {
    if (enabled) void fetchNewLogs();
  }, [enabled, fetchNewLogs]);

  return { items, isLoading, errorMessage, retry: fetchNewLogs };
}
