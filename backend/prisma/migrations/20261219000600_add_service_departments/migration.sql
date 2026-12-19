CREATE TYPE "ServiceDepartment" AS ENUM (
    'FRONT_DESK', 'FOOD_AND_BEVERAGE', 'HOUSEKEEPING', 'TRANSPORT', 'WELLNESS'
);

ALTER TABLE hotel_services ADD COLUMN department "ServiceDepartment";
