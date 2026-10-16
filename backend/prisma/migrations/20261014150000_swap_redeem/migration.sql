-- AlterEnum
BEGIN;
CREATE TYPE "CouponOpKind_new" AS ENUM ('claim', 'swap', 'redeem');
ALTER TABLE "coupon_ops" ALTER COLUMN "kind" TYPE "CouponOpKind_new" USING ("kind"::text::"CouponOpKind_new");
ALTER TABLE "coupon_events" ALTER COLUMN "kind" TYPE "CouponOpKind_new" USING ("kind"::text::"CouponOpKind_new");
ALTER TYPE "CouponOpKind" RENAME TO "CouponOpKind_old";
ALTER TYPE "CouponOpKind_new" RENAME TO "CouponOpKind";
DROP TYPE "public"."CouponOpKind_old";
COMMIT;

-- AlterTable
ALTER TABLE "coupon_ops" ADD COLUMN     "coupon_id" INTEGER;

-- AlterTable
ALTER TABLE "coupons" ADD COLUMN     "lock_op_id" INTEGER,
ADD COLUMN     "redeemed_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "redeem_tokens" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "coupon_id" INTEGER NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "used_by_merchant_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "redeem_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "redeem_tokens_token_hash_key" ON "redeem_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "redeem_tokens_coupon_id_idx" ON "redeem_tokens"("coupon_id");

-- AddForeignKey
ALTER TABLE "redeem_tokens" ADD CONSTRAINT "redeem_tokens_coupon_id_fkey" FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

