-- CreateEnum
CREATE TYPE "Role" AS ENUM ('traveler', 'merchant', 'admin');

-- CreateEnum
CREATE TYPE "PlaceType" AS ENUM ('attraction', 'festival');

-- CreateEnum
CREATE TYPE "FootprintStatus" AS ENUM ('none', 'pending', 'granted', 'rejected');

-- CreateEnum
CREATE TYPE "LedgerKind" AS ENUM ('earn', 'hold', 'refund');

-- CreateEnum
CREATE TYPE "MerchantStatus" AS ENUM ('pending', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "CouponTier" AS ENUM ('LIGHT', 'MEAL', 'STAY', 'SPECIAL');

-- CreateEnum
CREATE TYPE "CouponOpKind" AS ENUM ('claim', 'exchange', 'redeem');

-- CreateEnum
CREATE TYPE "CouponOpStatus" AS ENUM ('reserved', 'sending', 'confirmed', 'failed');

-- CreateEnum
CREATE TYPE "SyncStatus" AS ENUM ('running', 'done', 'failed');

-- CreateTable
CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_user_id" TEXT NOT NULL,
    "nickname" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'traveler',
    "wallet_address" TEXT,
    "encrypted_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "regions" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "short_name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "center_lat" DOUBLE PRECISION NOT NULL,
    "center_lng" DOUBLE PRECISION NOT NULL,
    "level" INTEGER NOT NULL,

    CONSTRAINT "regions_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "places" (
    "id" SERIAL NOT NULL,
    "tourapi_id" TEXT NOT NULL,
    "content_type_id" INTEGER NOT NULL,
    "type" "PlaceType" NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "region_code" TEXT NOT NULL,
    "sigungu_code" TEXT,
    "image_url" TEXT,
    "thumbnail_url" TEXT,
    "image_copyright" TEXT,
    "radius_meter" INTEGER NOT NULL,
    "event_start" DATE,
    "event_end" DATE,
    "is_master_spot" BOOLEAN NOT NULL DEFAULT false,
    "legacy_location_id" INTEGER,
    "tourapi_modified_at" TEXT,
    "synced_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "places_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stamps" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "place_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "photo_cid" TEXT,
    "image_hash" TEXT,
    "verification" JSONB,
    "footprint_status" "FootprintStatus" NOT NULL DEFAULT 'none',
    "memo" TEXT NOT NULL,
    "shared" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "stamps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "footprint_ledger" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "kind" "LedgerKind" NOT NULL,
    "amount" INTEGER NOT NULL,
    "stamp_id" INTEGER,
    "coupon_op_id" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "footprint_ledger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "merchants" (
    "id" SERIAL NOT NULL,
    "owner_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "address" TEXT,
    "region_code" TEXT,
    "place_id" INTEGER,
    "status" "MerchantStatus" NOT NULL DEFAULT 'pending',
    "reviewed_by_id" INTEGER,
    "reviewed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "merchants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaigns" (
    "id" SERIAL NOT NULL,
    "merchant_id" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "benefit" TEXT NOT NULL,
    "tier" "CouponTier" NOT NULL,
    "footprint_cost" INTEGER NOT NULL,
    "condition" JSONB,
    "total_supply" INTEGER NOT NULL,
    "remaining" INTEGER NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "token_id" DECIMAL(78,0),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupon_ops" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "kind" "CouponOpKind" NOT NULL,
    "status" "CouponOpStatus" NOT NULL DEFAULT 'reserved',
    "idempotency_key" TEXT NOT NULL,
    "campaign_id" INTEGER NOT NULL,
    "from_campaign_id" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "tx_hash" TEXT,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "coupon_ops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupon_events" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "campaign_id" INTEGER NOT NULL,
    "kind" "CouponOpKind" NOT NULL,
    "coupon_op_id" INTEGER NOT NULL,
    "tx_hash" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "coupon_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "anchors" (
    "id" SERIAL NOT NULL,
    "date" DATE NOT NULL,
    "merkle_root" TEXT NOT NULL,
    "leaf_count" INTEGER NOT NULL,
    "tx_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "anchors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_runs" (
    "id" SERIAL NOT NULL,
    "kind" "PlaceType" NOT NULL,
    "region_code" TEXT,
    "next_page" INTEGER NOT NULL DEFAULT 1,
    "total_count" INTEGER,
    "upserted" INTEGER NOT NULL DEFAULT 0,
    "status" "SyncStatus" NOT NULL DEFAULT 'running',
    "last_error" TEXT,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),

    CONSTRAINT "sync_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_wallet_address_key" ON "users"("wallet_address");

-- CreateIndex
CREATE UNIQUE INDEX "users_provider_provider_user_id_key" ON "users"("provider", "provider_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "places_tourapi_id_key" ON "places"("tourapi_id");

-- CreateIndex
CREATE UNIQUE INDEX "places_legacy_location_id_key" ON "places"("legacy_location_id");

-- CreateIndex
CREATE INDEX "places_lat_lng_idx" ON "places"("lat", "lng");

-- CreateIndex
CREATE INDEX "places_region_code_type_idx" ON "places"("region_code", "type");

-- CreateIndex
CREATE INDEX "places_type_event_end_idx" ON "places"("type", "event_end");

-- CreateIndex
CREATE INDEX "stamps_user_id_created_at_idx" ON "stamps"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "stamps_place_id_shared_created_at_idx" ON "stamps"("place_id", "shared", "created_at");

-- CreateIndex
CREATE INDEX "stamps_image_hash_idx" ON "stamps"("image_hash");

-- CreateIndex
CREATE INDEX "footprint_ledger_user_id_idx" ON "footprint_ledger"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "merchants_owner_id_key" ON "merchants"("owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "campaigns_token_id_key" ON "campaigns"("token_id");

-- CreateIndex
CREATE INDEX "coupon_ops_status_idx" ON "coupon_ops"("status");

-- CreateIndex
CREATE UNIQUE INDEX "coupon_ops_user_id_idempotency_key_key" ON "coupon_ops"("user_id", "idempotency_key");

-- CreateIndex
CREATE UNIQUE INDEX "coupon_events_coupon_op_id_key" ON "coupon_events"("coupon_op_id");

-- CreateIndex
CREATE INDEX "coupon_events_user_id_idx" ON "coupon_events"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "anchors_date_key" ON "anchors"("date");

-- CreateIndex
CREATE INDEX "sync_runs_kind_region_code_status_idx" ON "sync_runs"("kind", "region_code", "status");

-- AddForeignKey
ALTER TABLE "places" ADD CONSTRAINT "places_region_code_fkey" FOREIGN KEY ("region_code") REFERENCES "regions"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stamps" ADD CONSTRAINT "stamps_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stamps" ADD CONSTRAINT "stamps_place_id_fkey" FOREIGN KEY ("place_id") REFERENCES "places"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "footprint_ledger" ADD CONSTRAINT "footprint_ledger_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "footprint_ledger" ADD CONSTRAINT "footprint_ledger_stamp_id_fkey" FOREIGN KEY ("stamp_id") REFERENCES "stamps"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "footprint_ledger" ADD CONSTRAINT "footprint_ledger_coupon_op_id_fkey" FOREIGN KEY ("coupon_op_id") REFERENCES "coupon_ops"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_region_code_fkey" FOREIGN KEY ("region_code") REFERENCES "regions"("code") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "merchants" ADD CONSTRAINT "merchants_place_id_fkey" FOREIGN KEY ("place_id") REFERENCES "places"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaigns" ADD CONSTRAINT "campaigns_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_ops" ADD CONSTRAINT "coupon_ops_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_ops" ADD CONSTRAINT "coupon_ops_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_events" ADD CONSTRAINT "coupon_events_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_events" ADD CONSTRAINT "coupon_events_campaign_id_fkey" FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_events" ADD CONSTRAINT "coupon_events_coupon_op_id_fkey" FOREIGN KEY ("coupon_op_id") REFERENCES "coupon_ops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
