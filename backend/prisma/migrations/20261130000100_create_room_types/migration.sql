CREATE TABLE "room_types" (
    "id" SERIAL NOT NULL,
    "slug" VARCHAR(100) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(2000) NOT NULL,
    "price_per_night" INTEGER NOT NULL,
    "max_guests" INTEGER NOT NULL,
    "is_published" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "room_types_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "room_types_price_nonnegative" CHECK ("price_per_night" >= 0),
    CONSTRAINT "room_types_capacity_positive" CHECK ("max_guests" > 0),
    CONSTRAINT "room_types_name_not_blank" CHECK (length(btrim("name")) > 0)
);

CREATE UNIQUE INDEX "room_types_slug_key" ON "room_types"("slug");
