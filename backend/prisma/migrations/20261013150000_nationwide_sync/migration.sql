-- DropIndex
DROP INDEX "sync_runs_kind_region_code_status_idx";

-- AlterTable
ALTER TABLE "places" ADD COLUMN     "hidden" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "hidden_reason" TEXT;

-- AlterTable
ALTER TABLE "sync_runs" ADD COLUMN     "content_type_id" INTEGER,
ADD COLUMN     "hidden" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "skipped" JSONB;

-- CreateIndex
CREATE INDEX "places_hidden_idx" ON "places"("hidden");

-- CreateIndex
CREATE INDEX "sync_runs_kind_content_type_id_region_code_status_idx" ON "sync_runs"("kind", "content_type_id", "region_code", "status");

