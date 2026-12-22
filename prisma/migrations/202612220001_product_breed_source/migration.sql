SET search_path TO "eeman_api";

CREATE TYPE "BreedSource" AS ENUM ('VELLADU', 'SEMBARI_AADU');
ALTER TABLE "Product" ADD COLUMN "breedSource" "BreedSource";
