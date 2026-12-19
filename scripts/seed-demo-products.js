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
];
try {
  for (const [name, description, category, unit, unitLabel, pricePaise] of products) {
    const existing = await db.product.findFirst({ where: { name } });
    if (existing) await db.product.update({ where: { id: existing.id }, data: { description, category, unit, unitLabel, pricePaise, active: true } });
    else await db.product.create({ data: { name, description, category, unit, unitLabel, pricePaise, active: true } });
  }
  console.log(`Seeded ${products.length} demo products.`);
} finally { await db.$disconnect(); }
