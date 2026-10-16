"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type Campaign, type CouponTier } from "@/types";
import { PageContainer } from "@/components/shell/PageContainer";
import { useMerchantCampaigns } from "@/hooks/useCoupons";
import { useRegions } from "@/hooks/useRegions";
import { useSession } from "@/hooks/useSession";
import { api } from "@/utils/api";
import { CAMPAIGN_STATUS_LABEL, CHAIN_STATUS_LABEL, TIER_LABEL, formatDate } from "@/utils/merchant";

const TIERS: CouponTier[] = ["LIGHT", "MEAL", "STAY", "SPECIAL"];
const INPUT_CLASS =
  "w-full h-12 px-4 rounded-btn border border-line bg-card text-base text-ink placeholder:text-muted focus:outline-none focus:border-ink";

// 날짜 입력(YYYY-MM-DD)을 KST 하루의 시작·끝으로
const kstStart = (d: string) => new Date(`${d}T00:00:00+09:00`).toISOString();
const kstEnd = (d: string) => new Date(`${d}T23:59:59+09:00`).toISOString();
const todayKst = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-semibold text-ink">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted">{hint}</span>}
    </label>
  );
}

function CampaignForm({ costs, onDone }: { costs: Record<"LIGHT" | "MEAL" | "STAY", number>; onDone: () => void }) {
  const { regions } = useRegions();
  const [form, setForm] = useState({
    title: "",
    benefit: "",
    tier: "LIGHT" as CouponTier,
    totalSupply: "100",
    startDate: todayKst(),
    endDate: "",
    redeemEndDate: "",
    footprintCost: "",
    regionCode: "",
  });
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  const queryClient = useQueryClient();
  const submit = useMutation({
    mutationFn: () =>
      api<{ campaign: Campaign }>("/merchant/campaigns", {
        method: "POST",
        json: {
          title: form.title,
          benefit: form.benefit,
          tier: form.tier,
          totalSupply: Number(form.totalSupply),
          startsAt: kstStart(form.startDate),
          endsAt: form.endDate ? kstEnd(form.endDate) : "",
          redeemEndsAt: form.redeemEndDate ? kstEnd(form.redeemEndDate) : "",
          ...(form.tier === "SPECIAL"
            ? { footprintCost: Number(form.footprintCost), condition: { type: "region_master", regionCode: form.regionCode } }
            : {}),
        },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["campaigns", "mine"] });
      onDone();
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate();
      }}
      className="rounded-card bg-card border border-line p-5 space-y-4"
    >
      <h2 className="text-base font-extrabold text-ink">새 쿠폰 캠페인</h2>
      <Field label="쿠폰 이름">
        <input className={INPUT_CLASS} value={form.title} onChange={set("title")} maxLength={40} placeholder="예: 아메리카노 한 잔" />
      </Field>
      <Field label="혜택 설명">
        <textarea
          className="w-full p-3 rounded-btn border border-line bg-card text-base text-ink focus:outline-none focus:border-ink"
          rows={2}
          value={form.benefit}
          onChange={set("benefit")}
          maxLength={200}
          placeholder="예: 아메리카노 1잔 무료 (1인 1회)"
        />
      </Field>
      <Field label="등급" hint="필요한 발자국은 등급에 따라 정해져요.">
        <select className={INPUT_CLASS} value={form.tier} onChange={set("tier")}>
          {TIERS.map((t) => (
            <option key={t} value={t}>
              {TIER_LABEL[t]} {t === "SPECIAL" ? "(발자국 직접 정함)" : `(발자국 ${costs[t]})`}
            </option>
          ))}
        </select>
      </Field>
      {form.tier === "SPECIAL" && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="필요 발자국">
            <input className={INPUT_CLASS} inputMode="numeric" value={form.footprintCost} onChange={set("footprintCost")} placeholder="예: 10" />
          </Field>
          <Field label="받는 조건">
            <select className={INPUT_CLASS} value={form.regionCode} onChange={set("regionCode")}>
              <option value="">지역 마스터 고르기</option>
              {regions.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.shortName} 마스터
                </option>
              ))}
            </select>
          </Field>
        </div>
      )}
      <Field label="수량">
        <input className={INPUT_CLASS} inputMode="numeric" value={form.totalSupply} onChange={set("totalSupply")} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="받기 시작">
          <input type="date" className={INPUT_CLASS} value={form.startDate} onChange={set("startDate")} />
        </Field>
        <Field label="받기 마감">
          <input type="date" className={INPUT_CLASS} value={form.endDate} onChange={set("endDate")} />
        </Field>
      </div>
      <Field label="사용 마감" hint="받기 마감과 같거나 뒤여야 해요.">
        <input type="date" className={INPUT_CLASS} value={form.redeemEndDate} onChange={set("redeemEndDate")} />
      </Field>
      {submit.isError && (
        <p role="alert" className="text-sm text-danger">
          {submit.error instanceof Error ? submit.error.message : "신청을 보내지 못했어요."}
        </p>
      )}
      <button type="submit" disabled={submit.isPending} className="w-full py-4 rounded-btn bg-ink text-white text-base font-extrabold disabled:opacity-40">
        {submit.isPending ? "보내는 중" : "캠페인 신청"}
      </button>
    </form>
  );
}

function CampaignRow({ campaign }: { campaign: Campaign }) {
  const status =
    campaign.status === "approved" ? CHAIN_STATUS_LABEL[campaign.chainStatus] : CAMPAIGN_STATUS_LABEL[campaign.status];
  return (
    <li className="rounded-card bg-card border border-line p-4 space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="h-5 px-2 rounded-full bg-bg text-xs font-semibold text-ink flex items-center">{TIER_LABEL[campaign.tier]}</span>
        <span className="text-xs font-extrabold text-ink">{status}</span>
      </div>
      <p className="text-base font-extrabold text-ink">{campaign.title}</p>
      <p className="text-sm text-ink">{campaign.benefit}</p>
      <p className="text-xs text-muted tabular-nums">
        받은 사람 {campaign.claimed}/{campaign.totalSupply}, 발자국 {campaign.footprintCost}
      </p>
      <p className="text-xs text-muted">
        {formatDate(campaign.startsAt)}부터 {formatDate(campaign.endsAt)}까지 받기, {formatDate(campaign.redeemEndsAt)}까지 사용
      </p>
      {campaign.status === "rejected" && campaign.reviewNote && <p className="text-sm text-danger">반려 사유: {campaign.reviewNote}</p>}
    </li>
  );
}

/** 가게: 쿠폰 캠페인 신청과 내 캠페인 (운영자가 승인하면 받기 가능해짐) */
export default function MerchantCampaignsPage() {
  const { user, status: sessionStatus } = useSession();
  const canUse = user?.merchant?.status === "approved";
  const { data, isPending, isError, refetch } = useMerchantCampaigns(canUse);
  const [showForm, setShowForm] = useState(false);

  if (sessionStatus === "loading") {
    return (
      <PageContainer>
        <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">확인하는 중이에요</p>
      </PageContainer>
    );
  }
  if (!canUse) {
    return (
      <PageContainer>
        <div className="rounded-card bg-card border border-line p-8 text-center space-y-4">
          <p className="text-base font-extrabold text-ink">승인된 가게만 캠페인을 열 수 있어요</p>
          <Link href="/merchant/apply" className="inline-flex h-12 px-6 items-center rounded-btn bg-ink text-white text-sm font-extrabold">
            가게 등록 신청
          </Link>
        </div>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <div className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-extrabold text-ink">내 캠페인</h1>
            <p className="mt-1 text-sm text-muted">{user?.merchant?.name}</p>
          </div>
          {!showForm && (
            <button type="button" onClick={() => setShowForm(true)} className="h-10 px-4 rounded-btn bg-point text-white text-sm font-extrabold">
              새 캠페인
            </button>
          )}
        </div>
        {showForm && data && <CampaignForm costs={data.costs} onDone={() => setShowForm(false)} />}
        {isPending ? (
          <p className="rounded-card bg-card border border-line p-8 text-center text-sm font-semibold text-muted">불러오는 중이에요</p>
        ) : isError || !data ? (
          <div role="alert" className="rounded-card bg-card border border-line p-8 text-center space-y-4">
            <p className="text-sm text-ink">캠페인을 불러오지 못했어요.</p>
            <button type="button" onClick={() => void refetch()} className="h-11 px-5 rounded-btn bg-ink text-white text-sm font-extrabold">
              다시 시도
            </button>
          </div>
        ) : data.campaigns.length === 0 ? (
          <p className="rounded-card bg-card border border-line p-8 text-center text-sm text-muted">
            아직 캠페인이 없어요. 새 캠페인을 신청하면 운영자 승인 뒤 여행자가 받을 수 있어요.
          </p>
        ) : (
          <ul className="space-y-3">
            {data.campaigns.map((c) => (
              <CampaignRow key={c.id} campaign={c} />
            ))}
          </ul>
        )}
      </div>
    </PageContainer>
  );
}
