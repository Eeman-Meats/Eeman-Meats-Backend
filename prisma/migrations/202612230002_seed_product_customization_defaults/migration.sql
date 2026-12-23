-- Ensure every product type that requires a preparation choice exposes it to the app.
UPDATE "eeman_api"."Product"
SET "customizationOptions" = ARRAY['Small', 'Medium', 'Large', 'Extra Large']
WHERE cardinality("customizationOptions") = 0
  AND ("name" ILIKE '%shoulder%' OR "name" ILIKE '%thigh%' OR "name" ILIKE '%boneless%'
    OR "name" ILIKE '%normal mutton%' OR "name" ILIKE '%whole chicken%'
    OR "name" ILIKE '%chest piece%' OR "name" ILIKE '%back piece%');

UPDATE "eeman_api"."Product"
SET "customizationOptions" = ARRAY['Cut', 'Uncut']
WHERE cardinality("customizationOptions") = 0
  AND ("name" ILIKE '%liver%' OR "name" ILIKE '%boti%' OR "name" ILIKE '%gizzard%' OR "name" ILIKE '%neck%');

UPDATE "eeman_api"."Product"
SET "customizationOptions" = ARRAY['Roasted', 'Not Roasted']
WHERE cardinality("customizationOptions") = 0
  AND "name" ILIKE '%head%';
