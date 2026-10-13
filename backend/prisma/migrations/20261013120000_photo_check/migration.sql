-- AlterTable
ALTER TABLE "stamps" ADD COLUMN     "next_recheck_at" TIMESTAMP(3),
ADD COLUMN     "recheck_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "screen_score" DOUBLE PRECISION,
ADD COLUMN     "similarity" DOUBLE PRECISION;

-- CreateTable
CREATE TABLE "place_embeddings" (
    "place_id" INTEGER NOT NULL,
    "image_url" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "embedding" DOUBLE PRECISION[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "place_embeddings_pkey" PRIMARY KEY ("place_id")
);

-- CreateTable
CREATE TABLE "photo_retakes" (
    "user_id" INTEGER NOT NULL,
    "place_id" INTEGER NOT NULL,
    "kst_date" DATE NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "photo_retakes_pkey" PRIMARY KEY ("user_id","place_id","kst_date")
);

-- CreateIndex
CREATE INDEX "stamps_verify_status_next_recheck_at_idx" ON "stamps"("verify_status", "next_recheck_at");

-- AddForeignKey
ALTER TABLE "place_embeddings" ADD CONSTRAINT "place_embeddings_place_id_fkey" FOREIGN KEY ("place_id") REFERENCES "places"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "photo_retakes" ADD CONSTRAINT "photo_retakes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "photo_retakes" ADD CONSTRAINT "photo_retakes_place_id_fkey" FOREIGN KEY ("place_id") REFERENCES "places"("id") ON DELETE CASCADE ON UPDATE CASCADE;

