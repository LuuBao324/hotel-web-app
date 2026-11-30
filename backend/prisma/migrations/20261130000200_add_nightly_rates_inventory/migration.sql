CREATE TABLE "room_inventory_days" (
    "room_type_id" INTEGER NOT NULL,
    "stay_date" DATE NOT NULL,
    "allotment" INTEGER NOT NULL,
    "blocked" INTEGER NOT NULL DEFAULT 0,
    "stop_sell" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "room_inventory_days_pkey" PRIMARY KEY ("room_type_id", "stay_date"),
    CONSTRAINT "room_inventory_allotment_nonnegative" CHECK ("allotment" >= 0),
    CONSTRAINT "room_inventory_blocked_valid" CHECK ("blocked" >= 0 AND "blocked" <= "allotment"),
    CONSTRAINT "room_inventory_room_type_fkey" FOREIGN KEY ("room_type_id")
        REFERENCES "room_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE "room_daily_rates" (
    "room_type_id" INTEGER NOT NULL,
    "stay_date" DATE NOT NULL,
    "price_per_night" INTEGER NOT NULL,
    CONSTRAINT "room_daily_rates_pkey" PRIMARY KEY ("room_type_id", "stay_date"),
    CONSTRAINT "room_daily_rate_nonnegative" CHECK ("price_per_night" >= 0),
    CONSTRAINT "room_daily_rates_room_type_fkey" FOREIGN KEY ("room_type_id")
        REFERENCES "room_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
