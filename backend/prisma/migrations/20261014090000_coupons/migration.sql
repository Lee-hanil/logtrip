-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('pending', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "CampaignChainStatus" AS ENUM ('none', 'queued', 'submitted', 'created', 'failed');

-- CreateEnum
CREATE TYPE "CouponStatus" AS ENUM ('active', 'redeemed', 'swapped');

-- AlterEnum
BEGIN;
CREATE TYPE "CouponOpStatus_new" AS ENUM ('held', 'submitted', 'confirmed', 'failed', 'refunded');
ALTER TABLE "public"."coupon_ops" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "coupon_ops" ALTER COLUMN "status" TYPE "CouponOpStatus_new" USING ("status"::text::"CouponOpStatus_new");
ALTER TYPE "CouponOpStatus" RENAME TO "CouponOpStatus_old";
ALTER TYPE "CouponOpStatus_new" RENAME TO "CouponOpStatus";
DROP TYPE "public"."CouponOpStatus_old";
ALTER TABLE "coupon_ops" ALTER COLUMN "status" SET DEFAULT 'held';
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "LedgerKind_new" AS ENUM ('earn', 'spend');
ALTER TABLE "footprint_ledger" ALTER COLUMN "kind" TYPE "LedgerKind_new" USING ("kind"::text::"LedgerKind_new");
ALTER TYPE "LedgerKind" RENAME TO "LedgerKind_old";
ALTER TYPE "LedgerKind_new" RENAME TO "LedgerKind";
DROP TYPE "public"."LedgerKind_old";
COMMIT;

-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN     "chain_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "chain_error" TEXT,
ADD COLUMN     "chain_status" "CampaignChainStatus" NOT NULL DEFAULT 'none',
ADD COLUMN     "create_tx_hash" TEXT,
ADD COLUMN     "next_chain_attempt_at" TIMESTAMP(3),
ADD COLUMN     "redeem_ends_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "review_note" TEXT,
ADD COLUMN     "reviewed_at" TIMESTAMP(3),
ADD COLUMN     "reviewed_by_id" INTEGER,
ADD COLUMN     "status" "CampaignStatus" NOT NULL DEFAULT 'pending',
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "coupon_events" ALTER COLUMN "tx_hash" DROP NOT NULL;

-- AlterTable
ALTER TABLE "coupon_ops" ADD COLUMN     "footprint_cost" INTEGER NOT NULL,
ADD COLUMN     "next_attempt_at" TIMESTAMP(3),
ADD COLUMN     "op_id" TEXT NOT NULL,
ALTER COLUMN "status" SET DEFAULT 'held';

-- CreateTable
CREATE TABLE "coupons" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "campaign_id" INTEGER NOT NULL,
    "issue_op_id" INTEGER NOT NULL,
    "status" "CouponStatus" NOT NULL DEFAULT 'active',
    "tx_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coupons_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "coupons_issue_op_id_key" ON "coupons"("issue_op_id");

-- CreateIndex
CREATE INDEX "coupons_user_id_status_idx" ON "coupons"("user_id", "status");

-- CreateIndex
CREATE INDEX "campaigns_status_chain_status_idx" ON "campaigns"("status", "chain_status");

-- CreateIndex
CREATE UNIQUE INDEX "coupon_ops_op_id_key" ON "coupon_ops"("op_id");

-- CreateIndex
CREATE INDEX "coupon_ops_user_id_status_idx" ON "coupon_ops"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "footprint_ledger_coupon_op_id_key" ON "footprint_ledger"("coupon_op_id");

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_issue_op_id_fkey" FOREIGN KEY ("issue_op_id") REFERENCES "coupon_ops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- 발자국 원장은 append-only: 행 UPDATE·DELETE를 DB에서 막음 (TRUNCATE는 행 트리거가 아니라 테스트 초기화는 됨)
CREATE FUNCTION footprint_ledger_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'footprint_ledger is append-only (% not allowed)', TG_OP USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER footprint_ledger_no_update_delete
  BEFORE UPDATE OR DELETE ON "footprint_ledger"
  FOR EACH ROW EXECUTE FUNCTION footprint_ledger_append_only();
