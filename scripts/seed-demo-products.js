import 'dotenv/config';
import { createDb } from '../src/lib/db.js';

const db = createDb(process.env.DATABASE_URL);
const products = [
  ['Fresh Chicken Curry Cut', 'Tender chicken pieces for everyday cooking.', 'CHICKEN', 'PACK', '500 g pack', 18500],
  ['Chicken Breast Fillet', 'Boneless, skinless chicken breast.', 'CHICKEN', 'PACK', '500 g pack', 26500],
  ['Mutton Curry Cut', 'Fresh goat meat cut for curries.', 'MUTTON', 'PACK', '500 g pack', 42500],
  ['Mutton Chops', 'Premium bone-in mutton chops.', 'MUTTON', 'PACK', '500 g pack', 48500],
  ['Lamb Ribs', 'Tender lamb ribs for slow cooking.', 'LAMB', 'PACK', '500 g pack', 46500],
  ['Lamb Mince', 'Freshly minced lamb.', 'LAMB', 'PACK', '500 g pack', 44500],
  ['Chicken Liver', 'Fresh chicken liver, sold by piece.', 'OFFAL', 'PIECE', 'piece', 3500],
  ['Chicken Gizzard', 'Fresh chicken gizzard, sold by piece.', 'OFFAL', 'PIECE', 'piece', 3000],
  ['Chicken Drumstick', 'Fresh chicken drumstick, sold by piece.', 'OFFAL', 'PIECE', 'piece', 4500],
  ['Mutton Head', 'Fresh mutton head portion, sold by piece.', 'OFFAL', 'PIECE', 'piece', 18000],
  ['Mutton Trotter', 'Fresh mutton trotter, sold by piece.', 'OFFAL', 'PIECE', 'piece', 9000],
  ['Mutton Kidney', 'Fresh mutton kidney, sold by piece.', 'OFFAL', 'PIECE', 'piece', 7500],
  ['Mutton Paya', 'Fresh mutton paya, sold by piece.', 'OFFAL', 'PIECE', 'piece', 12000],
  ['Mutton Suvarotti', 'Fresh mutton suvarotti, sold by piece.', 'OFFAL', 'PIECE', 'piece', 9000],
  ['Mutton Lung', 'Fresh mutton lung, sold by piece.', 'OFFAL', 'PIECE', 'piece', 8500],
  ['Mutton Liver', 'Fresh mutton liver.', 'OFFAL', 'PIECE', 'piece', 10000, ['Cut', 'Uncut']],
  ['Mutton Boti', 'Fresh mutton boti.', 'OFFAL', 'PIECE', 'piece', 11000, ['Cut', 'Uncut']],
  ['Mutton Brain', 'Fresh mutton brain, sold by piece.', 'OFFAL', 'PIECE', 'piece', 13000],
  ['Mutton Head', 'Fresh mutton head.', 'OFFAL', 'PIECE', 'piece', 18000, ['Roasted', 'Not Roasted']],
  ['Mutton Shoulder Cut', 'Tender goat shoulder cut, prepared to your selected size.', 'MUTTON', 'PACK', '500 g pack', 47500, ['Small', 'Medium', 'Large', 'Extra Large']],
  ['Mutton Thigh Cut', 'Fresh goat thigh cut, prepared to your selected size.', 'MUTTON', 'PACK', '500 g pack', 47500, ['Small', 'Medium', 'Large', 'Extra Large']],
  ['Normal Mutton Cut', 'Everyday goat cut, prepared to your selected size.', 'MUTTON', 'PACK', '500 g pack', 42500, ['Small', 'Medium', 'Large', 'Extra Large']],
  ['Mutton Gravy Cut', 'Goat cuts ideal for rich gravies.', 'MUTTON', 'PACK', '500 g pack', 43500],
  ['Mutton Chest Chops', 'Fresh bone-in goat chest chops.', 'MUTTON', 'PACK', '500 g pack', 49500],
  ['Mutton Loin Chops', 'Tender goat loin chops.', 'MUTTON', 'PACK', '500 g pack', 52500],
  ['Mutton Boneless', 'Premium boneless goat meat, prepared to your selected size.', 'MUTTON', 'PACK', '500 g pack', 57500, ['Small', 'Medium', 'Large', 'Extra Large']],
  ['Mutton Nalli', 'Goat nalli cut for slow cooking.', 'MUTTON', 'PACK', '500 g pack', 49500],
  ['Mutton Kheema Boneless', 'Fresh boneless goat kheema.', 'MUTTON', 'PACK', '500 g pack', 52500],
  ['Lamb Shoulder Cut', 'Tender Sembari Aadu shoulder cut, prepared to your selected size.', 'LAMB', 'PACK', '500 g pack', 49500, ['Small', 'Medium', 'Large', 'Extra Large']],
  ['Lamb Thigh Cut', 'Fresh Sembari Aadu thigh cut, prepared to your selected size.', 'LAMB', 'PACK', '500 g pack', 49500, ['Small', 'Medium', 'Large', 'Extra Large']],
  ['Normal Lamb Cut', 'Everyday Sembari Aadu cut, prepared to your selected size.', 'LAMB', 'PACK', '500 g pack', 45500, ['Small', 'Medium', 'Large', 'Extra Large']],
  ['Lamb Curry Cut', 'Fresh Sembari Aadu cut for curries.', 'LAMB', 'PACK', '500 g pack', 45500],
  ['Lamb Gravy Cut', 'Sembari Aadu cuts ideal for rich gravies.', 'LAMB', 'PACK', '500 g pack', 46500],
  ['Lamb Chest Chops', 'Fresh bone-in Sembari Aadu chest chops.', 'LAMB', 'PACK', '500 g pack', 51500],
  ['Lamb Loin Chops', 'Tender Sembari Aadu loin chops.', 'LAMB', 'PACK', '500 g pack', 54500],
  ['Lamb Boneless', 'Premium boneless Sembari Aadu meat, prepared to your selected size.', 'LAMB', 'PACK', '500 g pack', 59500, ['Small', 'Medium', 'Large', 'Extra Large']],
  ['Lamb Nalli', 'Sembari Aadu nalli cut for slow cooking.', 'LAMB', 'PACK', '500 g pack', 51500],
  ['Lamb Kheema Boneless', 'Fresh boneless Sembari Aadu kheema.', 'LAMB', 'PACK', '500 g pack', 54500],
];
try {
  for (const [name, description, category, unit, unitLabel, pricePaise, customizationOptions = []] of products) {
    const existing = await db.product.findFirst({ where: { name } });
    const breedSource = category === 'MUTTON' ? 'VELLADU' : category === 'LAMB' ? 'SEMBARI_AADU' : null;
    if (existing) await db.product.update({ where: { id: existing.id }, data: { description, category, breedSource, unit, unitLabel, pricePaise, customizationOptions, active: true } });
    else await db.product.create({ data: { name, description, category, breedSource, unit, unitLabel, pricePaise, customizationOptions, active: true } });
  }
  console.log(`Seeded ${products.length} demo products.`);
} finally { await db.$disconnect(); }
