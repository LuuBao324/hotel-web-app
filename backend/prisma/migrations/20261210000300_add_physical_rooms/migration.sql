CREATE TABLE "physical_rooms" (
    "id" SERIAL NOT NULL,
    "number" VARCHAR(12) NOT NULL,
    "floor" INTEGER NOT NULL,
    "room_type_id" INTEGER NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "physical_rooms_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "physical_rooms_number_check" CHECK ("number" ~ '^[A-Z0-9][A-Z0-9-]{0,11}$'),
    CONSTRAINT "physical_rooms_floor_check" CHECK ("floor" BETWEEN -5 AND 200),
    CONSTRAINT "physical_rooms_version_check" CHECK ("version" > 0),
    CONSTRAINT "physical_rooms_room_type_id_fkey" FOREIGN KEY ("room_type_id")
        REFERENCES "room_types" ("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "physical_rooms_number_key" ON "physical_rooms" ("number");
CREATE INDEX "physical_rooms_room_type_id_id_idx" ON "physical_rooms" ("room_type_id", "id");
