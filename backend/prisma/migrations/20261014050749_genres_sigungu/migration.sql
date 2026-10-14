-- AlterTable
ALTER TABLE "places" ADD COLUMN     "genre" TEXT;

-- CreateTable
CREATE TABLE "sigungus" (
    "region_code" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,

    CONSTRAINT "sigungus_pkey" PRIMARY KEY ("region_code","code")
);

-- CreateIndex
CREATE INDEX "places_region_code_sigungu_code_idx" ON "places"("region_code", "sigungu_code");

-- CreateIndex
CREATE INDEX "places_genre_idx" ON "places"("genre");

-- AddForeignKey
ALTER TABLE "sigungus" ADD CONSTRAINT "sigungus_region_code_fkey" FOREIGN KEY ("region_code") REFERENCES "regions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
