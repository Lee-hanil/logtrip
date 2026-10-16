-- CreateEnum
CREATE TYPE "BadgeKind" AS ENUM ('region', 'sigungu', 'nationwide');

-- AlterEnum
ALTER TYPE "LedgerKind" ADD VALUE 'welcome';

-- AlterTable
ALTER TABLE "footprint_ledger" ADD COLUMN     "grant_key" TEXT;

-- AlterTable
ALTER TABLE "merchants" ADD COLUMN     "lat" DOUBLE PRECISION,
ADD COLUMN     "lng" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "user_badges" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "kind" "BadgeKind" NOT NULL,
    "region_code" TEXT NOT NULL DEFAULT '',
    "sigungu_code" TEXT NOT NULL DEFAULT '',
    "tier" TEXT NOT NULL,
    "earned_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rule_version" INTEGER NOT NULL,

    CONSTRAINT "user_badges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "user_badges_user_id_kind_region_code_sigungu_code_tier_key" ON "user_badges"("user_id", "kind", "region_code", "sigungu_code", "tier");

-- CreateIndex
CREATE UNIQUE INDEX "footprint_ledger_grant_key_key" ON "footprint_ledger"("grant_key");

-- AddForeignKey
ALTER TABLE "user_badges" ADD CONSTRAINT "user_badges_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

