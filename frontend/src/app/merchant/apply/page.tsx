"use client";

import { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageContainer } from "@/components/shell/PageContainer";
import { BACKEND_URL } from "@/config/backend";
import { SESSION_QUERY_KEY, useSession } from "@/hooks/useSession";
import { type MerchantApplication, type MerchantCategory } from "@/types";
import { MERCHANT_CATEGORY_LABEL, MERCHANT_STATUS_TEXT } from "@/utils/merchant";

const MERCHANT_QUERY_KEY = ["merchant", "me"] as const;

async function fetchMyMerchant(): Promise<MerchantApplication | null> {
  const res = await fetch(`${BACKEND_URL}/merchants/me`, { credentials: "include" });
  if (!res.ok) throw new Error(`GET /merchants/me failed: ${res.status}`);
  return ((await res.json()) as { merchant: MerchantApplication | null }).merchant;
}

interface Form {
  name: string;
  address: string;
  category: MerchantCategory | "";
  phone: string;
}

const EMPTY_FORM: Form = { name: "", address: "", category: "", phone: "" };

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-semibold text-ink">{label}</span>
      {children}
    </label>
  );
}

const INPUT_CLASS =
  "w-full h-12 px-4 rounded-btn border border-line bg-card text-base text-ink placeholder:text-muted focus:outline-none focus:border-ink";

function ApplyForm({ initial, onDone }: { initial: Form; onDone: () => void }) {
  const [form, setForm] = useState<Form>(initial);
  const queryClient = useQueryClient();
  const submit = useMutation({
    mutationFn: async (body: Form) => {
      const res = await fetch(`${BACKEND_URL}/merchants/apply`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { merchant?: MerchantApplication; error?: string };
      if (!res.ok) throw new Error(data.error ?? "신청을 보내지 못했어요. 잠시 후 다시 시도해 주세요.");
      return data.merchant!;
    },
    onSuccess: (merchant) => {
      queryClient.setQueryData(MERCHANT_QUERY_KEY, merchant);
      void queryClient.invalidateQueries({ queryKey: SESSION_QUERY_KEY });
      onDone();
    },
  });
  const set = (key: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm((prev) => ({ ...prev, [key]: e.target.value }));

  return (
    <form
      className="rounded-sheet bg-card border border-line p-6 space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit.mutate(form);
      }}
    >
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold text-ink">가게 등록 신청</h1>
        <p className="text-sm text-muted">운영자가 확인한 뒤 승인하면 쿠폰을 열 수 있어요.</p>
      </div>
      <Field label="가게 이름">
        <input className={INPUT_CLASS} value={form.name} onChange={set("name")} maxLength={60} required placeholder="바다카페" />
      </Field>
      <Field label="주소">
        <input
          className={INPUT_CLASS}
          value={form.address}
          onChange={set("address")}
          maxLength={200}
          required
          placeholder="부산 해운대구 해운대해변로 1"
        />
      </Field>
      <Field label="업종">
        <select className={INPUT_CLASS} value={form.category} onChange={set("category")} required>
          <option value="" disabled>
            골라 주세요
          </option>
          {(Object.keys(MERCHANT_CATEGORY_LABEL) as MerchantCategory[]).map((key) => (
            <option key={key} value={key}>
              {MERCHANT_CATEGORY_LABEL[key]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="연락처">
        <input
          className={`${INPUT_CLASS} tabular-nums`}
          value={form.phone}
          onChange={set("phone")}
          inputMode="tel"
          required
          placeholder="051-123-4567"
        />
      </Field>
      {submit.isError && (
        <p role="alert" className="text-sm text-danger">
          {submit.error.message}
        </p>
      )}
      <button
        type="submit"
        disabled={submit.isPending}
        className="w-full py-4 rounded-btn bg-ink text-white text-base font-extrabold disabled:opacity-50"
      >
        {submit.isPending ? "보내는 중" : "신청하기"}
      </button>
    </form>
  );
}

export default function MerchantApplyPage() {
  const { status } = useSession();
  const merchantQuery = useQuery({
    queryKey: MERCHANT_QUERY_KEY,
    queryFn: fetchMyMerchant,
    enabled: status === "user",
    retry: 1,
  });
  // 반려된 신청을 고쳐 보내려고 폼을 연 상태
  const [editing, setEditing] = useState(false);

  if (status === "loading" || (status === "user" && merchantQuery.isPending)) {
    return (
      <PageContainer>
        <p className="text-sm font-semibold text-muted">불러오는 중이에요.</p>
      </PageContainer>
    );
  }

  if (status === "guest") {
    return (
      <PageContainer>
        <div className="rounded-sheet bg-card border border-line p-6 space-y-4">
          <p className="text-lg font-extrabold text-ink">로그인하면 가게를 등록할 수 있어요</p>
          <Link href="/login" className="block w-full py-4 rounded-btn bg-ink text-white text-center text-base font-extrabold">
            로그인
          </Link>
        </div>
      </PageContainer>
    );
  }

  if (status === "error" || merchantQuery.isError) {
    return (
      <PageContainer>
        <p className="text-sm text-ink">서버에 연결하지 못했어요. 백엔드가 켜져 있는지 확인하고 새로고침해 주세요.</p>
      </PageContainer>
    );
  }

  const merchant = merchantQuery.data ?? null;
  const canApply = !merchant || (merchant.status === "rejected" && editing);

  return (
    <PageContainer>
      {canApply ? (
        <ApplyForm
          initial={
            merchant
              ? { name: merchant.name, address: merchant.address, category: merchant.category, phone: merchant.phone }
              : EMPTY_FORM
          }
          onDone={() => setEditing(false)}
        />
      ) : (
        <div className="rounded-sheet bg-card border border-line p-6 space-y-4">
          <div className="space-y-1">
            <p className="text-sm text-muted">가게 등록 신청</p>
            <h1 className="text-2xl font-extrabold text-ink">{MERCHANT_STATUS_TEXT[merchant!.status].title}</h1>
            <p className="text-sm text-muted">{MERCHANT_STATUS_TEXT[merchant!.status].body}</p>
            {merchant!.status === "rejected" && merchant!.reviewNote && (
              <p className="text-sm text-danger">반려 사유: {merchant!.reviewNote}</p>
            )}
          </div>
          <dl className="rounded-card border border-line divide-y divide-line text-sm">
            {[
              ["가게 이름", merchant!.name],
              ["주소", merchant!.address],
              ["업종", MERCHANT_CATEGORY_LABEL[merchant!.category]],
              ["연락처", merchant!.phone],
            ].map(([label, value]) => (
              <div key={label} className="flex gap-4 px-4 py-3">
                <dt className="w-16 shrink-0 text-muted">{label}</dt>
                <dd className="text-ink break-all">{value}</dd>
              </div>
            ))}
          </dl>
          {merchant!.status === "rejected" && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="w-full py-4 rounded-btn bg-ink text-white text-base font-extrabold"
            >
              고쳐서 다시 신청
            </button>
          )}
          <Link href="/me" className="block text-center text-sm font-semibold text-muted">
            내 정보로
          </Link>
        </div>
      )}
    </PageContainer>
  );
}
