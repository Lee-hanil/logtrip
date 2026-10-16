-- CreateEnum
CREATE TYPE "AnchorStatus" AS ENUM ('pending', 'submitted', 'confirmed', 'failed');

-- AlterTable
ALTER TABLE "anchors" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "confirmed_at" TIMESTAMP(3),
ADD COLUMN     "day_id" INTEGER NOT NULL,
ADD COLUMN     "last_error" TEXT,
ADD COLUMN     "status" "AnchorStatus" NOT NULL DEFAULT 'pending',
ADD COLUMN     "submitted_at" TIMESTAMP(3),
ADD COLUMN     "tree" JSONB NOT NULL,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "anchors_day_id_key" ON "anchors"("day_id");

-- CreateIndex
CREATE INDEX "anchors_status_idx" ON "anchors"("status");

