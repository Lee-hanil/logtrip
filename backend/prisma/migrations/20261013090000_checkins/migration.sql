-- CreateEnum
CREATE TYPE "VerifyStatus" AS ENUM ('verified', 'pending', 'rejected');

-- AlterTable
ALTER TABLE "stamps" ADD COLUMN     "distance_meter" INTEGER NOT NULL,
ADD COLUMN     "footprint_reason" TEXT,
ADD COLUMN     "image_dhash" BIGINT,
ADD COLUMN     "kst_date" DATE NOT NULL,
ADD COLUMN     "verify_reason" TEXT,
ADD COLUMN     "verify_status" "VerifyStatus";

-- CreateIndex
CREATE UNIQUE INDEX "footprint_ledger_stamp_id_key" ON "footprint_ledger"("stamp_id");

-- CreateIndex
CREATE INDEX "stamps_user_id_kst_date_idx" ON "stamps"("user_id", "kst_date");

-- CreateIndex
CREATE UNIQUE INDEX "stamps_user_id_place_id_kst_date_key" ON "stamps"("user_id", "place_id", "kst_date");

