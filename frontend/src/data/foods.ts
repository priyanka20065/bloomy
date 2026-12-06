/**
 * Food database: common foods with per-serving estimates. All values are rough averages for home-style
 * portions and vary by recipe, brand and cooking oil. They are estimates, never medical advice.
 * Keep `name` unique and `id` stable: meal records store `foodId`.
 */
export type FoodCategory =
  | 'Breads'
  | 'Rice & grains'
  | 'Dal & legumes'
  | 'Sabzi & curries'
  | 'Paneer & eggs'
  | 'Non-veg'
  | 'South Indian'
  | 'Snacks & sweets'
  | 'Dairy & drinks'
  | 'Fruits'
  | 'Nuts & seeds'
  | 'Salads & veg'
  | 'Global'

export interface Food {
  id: string
  name: string
  aliases: string[]
  category: FoodCategory
  /** What one serving is, e.g. "1 medium (40 g)". */
  serving: string
  grams: number
  kcal: number
  protein: number
  carbs: number
  fat: number
  fiber: number
}

type Row = [id: string, name: string, aliases: string, cat: FoodCategory, serving: string, grams: number, kcal: number, p: number, c: number, f: number, fib: number]

const B: FoodCategory = 'Breads'
const R: FoodCategory = 'Rice & grains'
const D: FoodCategory = 'Dal & legumes'
const S: FoodCategory = 'Sabzi & curries'
const P: FoodCategory = 'Paneer & eggs'
const N: FoodCategory = 'Non-veg'
const T: FoodCategory = 'South Indian'
const K: FoodCategory = 'Snacks & sweets'
const M: FoodCategory = 'Dairy & drinks'
const F: FoodCategory = 'Fruits'
const U: FoodCategory = 'Nuts & seeds'
const V: FoodCategory = 'Salads & veg'
const G: FoodCategory = 'Global'

// aliases are comma separated
const ROWS: Row[] = [
  // Breads
  ['roti', 'Roti / Phulka', 'chapati,chapatti,phulka,fulka,rotli,wheat roti', B, '1 medium (40 g)', 40, 104, 3.1, 21, 0.7, 2.8],
  ['chapati-ghee', 'Chapati with ghee', 'roti ghee,ghee roti,ghee phulka', B, '1 medium (45 g)', 45, 140, 3.2, 20, 5, 2.7],
  ['paratha-plain', 'Paratha (plain)', 'plain paratha,parantha', B, '1 medium (60 g)', 60, 190, 4.5, 27, 8, 2.5],
  ['paratha-aloo', 'Aloo paratha', 'potato paratha,aloo parantha', B, '1 medium (100 g)', 100, 260, 5.5, 36, 10.5, 3],
  ['paratha-paneer', 'Paneer paratha', 'paneer parantha', B, '1 medium (100 g)', 100, 290, 10, 30, 14, 2.5],
  ['puri', 'Puri', 'poori,fried bread', B, '1 piece (30 g)', 30, 100, 1.8, 11, 5.5, 1],
  ['naan', 'Naan', 'plain naan,tandoori naan', B, '1 piece (90 g)', 90, 262, 8.7, 45, 5, 2],
  ['naan-butter', 'Butter naan', 'garlic naan,naan butter', B, '1 piece (100 g)', 100, 320, 8, 46, 11, 2],
  ['bhatura', 'Bhatura', 'bhature,chole bhature bread', B, '1 piece (80 g)', 80, 280, 6, 35, 13, 1.5],
  ['thepla', 'Methi thepla', 'thepla,gujarati thepla', B, '1 piece (40 g)', 40, 120, 3.5, 16, 4.5, 2],
  ['missi-roti', 'Missi roti', 'besan roti,gram flour roti', B, '1 piece (50 g)', 50, 140, 5, 22, 3.5, 3],
  ['bajra-roti', 'Bajra roti', 'pearl millet roti,bajre ki roti', B, '1 piece (50 g)', 50, 135, 4, 25, 2.5, 3],
  ['jowar-roti', 'Jowar roti', 'sorghum roti,jolada rotti,bhakri', B, '1 piece (50 g)', 50, 120, 3.7, 25, 1, 3],
  ['bread-white', 'White bread', 'bread slice,double roti,pav bread', B, '1 slice (30 g)', 30, 80, 2.7, 15, 1, 0.8],
  ['bread-brown', 'Brown / whole wheat bread', 'multigrain bread,atta bread', B, '1 slice (30 g)', 30, 75, 3.2, 13.5, 1, 2],
  ['toast-butter', 'Toast with butter', 'buttered toast,bread butter', B, '1 slice (35 g)', 35, 110, 2.5, 14, 5, 0.8],
  // Rice & grains
  ['rice-white', 'Rice (white, cooked)', 'chawal,bhaat,steamed rice,plain rice', R, '1 cup cooked (150 g)', 150, 195, 4, 43, 0.4, 0.6],
  ['rice-brown', 'Brown rice (cooked)', 'brown chawal', R, '1 cup cooked (150 g)', 150, 165, 3.5, 35, 1.3, 2.3],
  ['rice-jeera', 'Jeera rice', 'cumin rice,zeera rice', R, '1 cup (150 g)', 150, 235, 4, 41, 5.5, 1],
  ['khichdi-moong', 'Moong dal khichdi', 'khichdi,khichri,dal khichdi', R, '1 bowl (250 g)', 250, 280, 10, 45, 6, 5],
  ['pulao-veg', 'Veg pulao', 'vegetable pulao,pulav,pilaf', R, '1 cup (200 g)', 200, 290, 6, 48, 8, 3],
  ['biryani-veg', 'Veg biryani', 'vegetable biryani,biriyani veg', R, '1 plate (250 g)', 250, 380, 8, 60, 12, 4],
  ['biryani-chicken', 'Chicken biryani', 'biriyani chicken,murgh biryani', R, '1 plate (300 g)', 300, 490, 25, 60, 16, 3],
  ['curd-rice', 'Curd rice', 'dahi chawal,thayir sadam,perugu annam', R, '1 bowl (200 g)', 200, 250, 7, 38, 7, 1],
  ['lemon-rice', 'Lemon rice', 'chitranna,nimbu chawal', R, '1 cup (180 g)', 180, 270, 5, 45, 7, 2],
  ['pongal', 'Ven pongal', 'pongal,khara pongal', R, '1 bowl (200 g)', 200, 280, 8, 40, 10, 2],
  ['poha', 'Poha', 'flattened rice,aval,chivda poha,kanda poha', R, '1 plate (180 g)', 180, 250, 5, 43, 7, 2],
  ['upma', 'Upma', 'rava upma,suji upma,semolina upma', R, '1 bowl (200 g)', 200, 250, 6, 38, 8, 3],
  ['daliya', 'Daliya porridge', 'dalia,broken wheat,cracked wheat', R, '1 bowl (200 g)', 200, 180, 6, 34, 2.5, 5],
  ['oats-water', 'Oats porridge (water)', 'oatmeal,oats,jai', R, '1 bowl (200 g)', 200, 150, 5, 27, 3, 4],
  ['oats-milk', 'Oats porridge (milk)', 'oats milk,oatmeal with milk', R, '1 bowl (250 g)', 250, 230, 10, 32, 6, 4],
  // Dal & legumes
  ['dal-tadka', 'Dal tadka', 'daal tadka,dal fry,tadka dal,daal', D, '1 bowl (200 g)', 200, 180, 9, 24, 5, 6],
  ['dal-makhani', 'Dal makhani', 'daal makhani,black dal,maa ki dal', D, '1 bowl (200 g)', 200, 300, 11, 28, 16, 7],
  ['dal-moong', 'Moong dal', 'daal moong,yellow moong,mung dal', D, '1 bowl (200 g)', 200, 150, 10, 22, 2.5, 5],
  ['dal-toor', 'Toor dal', 'arhar dal,tuvar dal,pigeon pea dal,daal', D, '1 bowl (200 g)', 200, 170, 9, 26, 3, 5],
  ['dal-chana', 'Chana dal', 'daal chana,bengal gram dal', D, '1 bowl (200 g)', 200, 190, 10, 28, 4, 7],
  ['rajma', 'Rajma', 'rajma masala,kidney beans curry', D, '1 bowl (200 g)', 200, 220, 10, 32, 5, 8],
  ['chole', 'Chole', 'chana masala,chickpea curry,chhole', D, '1 bowl (200 g)', 200, 270, 11, 36, 9, 9],
  ['sambar', 'Sambar', 'sambhar,lentil vegetable stew', D, '1 bowl (200 g)', 200, 130, 6, 18, 3.5, 4],
  ['rasam', 'Rasam', 'saaru,charu,pepper water', D, '1 bowl (200 g)', 200, 50, 1.5, 8, 1.5, 1],
  ['kadhi', 'Kadhi', 'punjabi kadhi,gujarati kadhi,curd curry', D, '1 bowl (200 g)', 200, 190, 6, 17, 10, 1],
  ['chana-boiled', 'Boiled chana', 'kala chana,boiled chickpeas,chana', D, '1 katori (100 g)', 100, 164, 8.9, 27, 2.6, 7.6],
  ['sprouts-moong', 'Moong sprouts', 'sprouts,sprouted moong,ankurit', D, '1 bowl (100 g)', 100, 100, 7, 17, 0.5, 3],
  ['soya-chunks-curry', 'Soya chunks curry', 'soya chunk,meal maker,nutrela', D, '1 bowl (150 g)', 150, 200, 16, 14, 9, 5],
  ['tofu', 'Tofu', 'bean curd', D, '100 g', 100, 80, 8, 2, 4.8, 0.3],
  // Sabzi & curries
  ['bhindi-sabzi', 'Bhindi sabzi', 'bhindi masala,okra,ladyfinger,sabji', S, '1 bowl (150 g)', 150, 110, 3, 10, 7, 4],
  ['aloo-gobi', 'Aloo gobi', 'potato cauliflower,gobi aloo,sabji', S, '1 bowl (180 g)', 180, 170, 4, 22, 8, 4],
  ['palak-paneer', 'Palak paneer', 'spinach paneer,saag paneer', S, '1 bowl (200 g)', 200, 280, 13, 10, 21, 4],
  ['mixed-veg', 'Mixed vegetable sabzi', 'mix veg,sabji,subzi,vegetable curry', S, '1 bowl (180 g)', 180, 140, 4, 16, 7, 4],
  ['baingan-bharta', 'Baingan bharta', 'brinjal bharta,eggplant bharta,begun bharta', S, '1 bowl (180 g)', 180, 150, 3, 14, 9, 5],
  ['aloo-jeera', 'Jeera aloo', 'aloo sabzi,potato sabji,dry aloo', S, '1 bowl (150 g)', 150, 170, 3, 25, 7, 3],
  ['matar-paneer', 'Matar paneer', 'peas paneer,mutter paneer', S, '1 bowl (200 g)', 200, 290, 12, 16, 20, 4],
  ['lauki-sabzi', 'Lauki sabzi', 'bottle gourd curry,dudhi,doodhi sabji', S, '1 bowl (150 g)', 150, 80, 2, 9, 4, 2.5],
  ['paneer-butter-masala', 'Paneer butter masala', 'paneer makhani,butter paneer', P, '1 bowl (200 g)', 200, 400, 14, 14, 32, 2],
  // Paneer & eggs
  ['paneer-raw', 'Paneer (plain)', 'cottage cheese,raw paneer', P, '50 g', 50, 133, 9, 0.6, 10, 0],
  ['paneer-tikka', 'Paneer tikka', 'tandoori paneer,grilled paneer', P, '6 pieces (120 g)', 120, 280, 18, 6, 20, 1],
  ['paneer-bhurji', 'Paneer bhurji', 'scrambled paneer,paneer burji', P, '1 bowl (120 g)', 120, 270, 15, 6, 20, 1],
  ['egg-boiled', 'Boiled egg', 'anda,hard boiled egg,ande', P, '1 large (50 g)', 50, 78, 6.3, 0.6, 5.3, 0],
  ['omelette', 'Omelette (2 eggs)', 'omelet,masala omelette,anda omelette', P, '2 eggs (110 g)', 110, 190, 12.5, 1.5, 15, 0],
  ['egg-bhurji', 'Egg bhurji', 'anda bhurji,egg burji,spicy scrambled egg', P, '2 eggs (130 g)', 130, 220, 13, 5, 16, 1],
  ['egg-scrambled', 'Scrambled eggs', 'scrambled egg', P, '2 eggs (120 g)', 120, 200, 13, 2, 15, 0],
  ['egg-curry', 'Egg curry', 'anda curry,anda masala', P, '2 eggs + gravy (250 g)', 250, 320, 15, 10, 24, 2],
  // Non-veg
  ['chicken-curry', 'Chicken curry', 'murgh curry,chicken masala,murgh', N, '1 bowl (200 g)', 200, 290, 24, 8, 18, 1.5],
  ['butter-chicken', 'Butter chicken', 'murgh makhani,chicken makhani', N, '1 bowl (200 g)', 200, 400, 26, 12, 28, 2],
  ['chicken-tandoori', 'Tandoori chicken', 'chicken tikka,tandoori murgh', N, '2 pieces (150 g)', 150, 260, 30, 4, 14, 1],
  ['chicken-grilled', 'Grilled chicken breast', 'chicken breast,boiled chicken', N, '100 g', 100, 165, 31, 0, 3.6, 0],
  ['fish-curry', 'Fish curry', 'machli curry,meen curry,fish masala', N, '1 bowl (200 g)', 200, 240, 22, 6, 14, 1],
  ['fish-grilled', 'Grilled fish', 'fish fry,baked fish,machli', N, '1 fillet (120 g)', 120, 180, 26, 0, 8, 0],
  ['mutton-curry', 'Mutton curry', 'gosht,mutton masala,lamb curry', N, '1 bowl (200 g)', 200, 360, 26, 7, 26, 1.5],
  // South Indian
  ['idli', 'Idli', 'idly,steamed rice cake', T, '1 piece (40 g)', 40, 58, 2, 12, 0.4, 0.6],
  ['dosa-plain', 'Dosa (plain)', 'sada dosa,dosai,crispy dosa', T, '1 medium (90 g)', 90, 150, 3.5, 26, 3.5, 1],
  ['dosa-masala', 'Masala dosa', 'potato dosa,masala dosai', T, '1 large (180 g)', 180, 280, 6, 40, 10, 3],
  ['uttapam', 'Uttapam', 'uttappa,oothappam', T, '1 medium (120 g)', 120, 190, 5, 30, 5.5, 2],
  ['vada-medu', 'Medu vada', 'vada,vadai,urad vada', T, '1 piece (50 g)', 50, 160, 4.5, 15, 9, 2],
  ['dhokla', 'Dhokla', 'khaman dhokla,khaman', T, '2 pieces (80 g)', 80, 150, 6, 22, 4, 1.5],
  ['appam', 'Appam', 'palappam,hoppers', T, '1 piece (60 g)', 60, 120, 2, 24, 1.5, 0.5],
  ['chutney-coconut', 'Coconut chutney', 'nariyal chutney,chutney', T, '2 tbsp (30 g)', 30, 60, 1, 3, 5, 1.5],
  // Snacks & sweets
  ['samosa', 'Samosa', 'aloo samosa', K, '1 piece (70 g)', 70, 190, 3.5, 20, 11, 2],
  ['pakora', 'Pakora', 'pakoda,bhajiya,bhajji,fritters', K, '4 pieces (60 g)', 60, 180, 5, 15, 11, 2.5],
  ['bhel-puri', 'Bhel puri', 'bhel', K, '1 plate (100 g)', 100, 170, 4, 28, 5, 3],
  ['pani-puri', 'Pani puri', 'golgappa,puchka,gol gappe', K, '6 pieces (120 g)', 120, 200, 3, 32, 7, 2],
  ['vada-pav', 'Vada pav', 'wada pav,batata vada pav', K, '1 piece (130 g)', 130, 290, 6.5, 42, 11, 3],
  ['pav-bhaji', 'Pav bhaji', 'bhaji pav', K, '1 plate (250 g)', 250, 480, 10, 70, 17, 7],
  ['chana-roasted', 'Roasted chana', 'bhuna chana,roasted chickpeas', K, '1 handful (30 g)', 30, 110, 6, 18, 2, 5],
  ['khakhra', 'Khakhra', 'methi khakhra', K, '1 piece (25 g)', 25, 100, 3, 15, 3.5, 2],
  ['makhana', 'Makhana (roasted)', 'fox nuts,lotus seeds,phool makhana', K, '1 cup (30 g)', 30, 105, 3.5, 22, 0.2, 1.5],
  ['biscuit-marie', 'Marie biscuits', 'biscuits,tea biscuits', K, '4 pieces (28 g)', 28, 120, 2, 21, 3, 0.5],
  ['gulab-jamun', 'Gulab jamun', 'jamun,mithai', K, '1 piece (40 g)', 40, 150, 2, 22, 6, 0.2],
  ['jalebi', 'Jalebi', 'jilebi', K, '2 pieces (40 g)', 40, 150, 1, 28, 4, 0],
  ['kheer', 'Kheer', 'rice pudding,payasam,payesh', K, '1 bowl (150 g)', 150, 220, 6, 32, 8, 0.3],
  ['laddu-besan', 'Besan laddu', 'laddoo,ladoo', K, '1 piece (40 g)', 40, 190, 3.5, 22, 10, 1.5],
  ['halwa-suji', 'Suji halwa', 'sooji halwa,sheera,rava kesari', K, '1 bowl (100 g)', 100, 280, 3, 40, 12, 1],
  ['ice-cream', 'Ice cream', 'icecream,kulfi', K, '1 scoop (70 g)', 70, 140, 2.4, 16, 7.3, 0.5],
  ['chocolate-dark', 'Dark chocolate', 'chocolate', K, '2 squares (20 g)', 20, 120, 1.5, 9, 8.5, 2],
  // Dairy & drinks
  ['curd', 'Curd / Dahi', 'dahi,yogurt,yoghurt,plain curd,dahi', M, '1 bowl (150 g)', 150, 92, 5, 7, 5, 0],
  ['raita', 'Raita', 'boondi raita,cucumber raita,dahi raita', M, '1 bowl (100 g)', 100, 70, 3, 6, 3.5, 0.5],
  ['buttermilk', 'Buttermilk (chaas)', 'chaas,chhaas,mattha,majjige,takra', M, '1 glass (250 ml)', 250, 45, 3, 5, 1.2, 0],
  ['lassi-sweet', 'Sweet lassi', 'meethi lassi,lassi', M, '1 glass (250 ml)', 250, 190, 6, 32, 4, 0],
  ['lassi-salted', 'Salted lassi', 'namkeen lassi', M, '1 glass (250 ml)', 250, 110, 6, 10, 5, 0],
  ['chai', 'Chai (milk, sugar)', 'tea,masala chai,doodh chai,cutting chai', M, '1 cup (150 ml)', 150, 80, 2.5, 11, 3, 0],
  ['chai-light', 'Chai (milk, no sugar)', 'unsweetened tea,sugar free chai,tea no sugar', M, '1 cup (150 ml)', 150, 45, 2.5, 4, 2.5, 0],
  ['coffee-milk', 'Coffee (milk, sugar)', 'filter coffee,cappuccino,latte,coffee', M, '1 cup (150 ml)', 150, 80, 2.5, 11, 3, 0],
  ['coffee-black', 'Black coffee', 'americano,black tea,green tea', M, '1 cup (240 ml)', 240, 5, 0.3, 0, 0, 0],
  ['milk-whole', 'Milk (full cream)', 'doodh,whole milk,full fat milk', M, '1 glass (250 ml)', 250, 150, 8, 12, 8, 0],
  ['milk-toned', 'Milk (toned)', 'toned doodh,toned milk', M, '1 glass (250 ml)', 250, 125, 8, 12, 4.5, 0],
  ['milk-skim', 'Milk (skimmed)', 'skim milk,low fat milk,double toned', M, '1 glass (250 ml)', 250, 90, 8.5, 12, 0.3, 0],
  ['coconut-water', 'Coconut water', 'nariyal pani,tender coconut', M, '1 glass (250 ml)', 250, 45, 1.7, 9, 0.5, 2.6],
  ['juice-orange', 'Orange juice', 'juice,fruit juice,santra juice', M, '1 glass (250 ml)', 250, 110, 2, 26, 0.5, 0.5],
  ['nimbu-pani', 'Nimbu pani (sweet)', 'lemonade,lemon water,shikanji', M, '1 glass (250 ml)', 250, 60, 0, 15, 0, 0],
  ['cola', 'Cola / soft drink', 'soda,coke,pepsi,cold drink', M, '1 can (330 ml)', 330, 140, 0, 35, 0, 0],
  ['cheese-slice', 'Cheese slice', 'cheese', M, '1 slice (20 g)', 20, 65, 4, 0.5, 5, 0],
  ['ghee', 'Ghee', 'clarified butter,desi ghee', M, '1 tsp (5 g)', 5, 45, 0, 0, 5, 0],
  // Fruits
  ['apple', 'Apple', 'seb', F, '1 medium (180 g)', 180, 95, 0.5, 25, 0.3, 4.4],
  ['banana', 'Banana', 'kela', F, '1 medium (118 g)', 118, 105, 1.3, 27, 0.4, 3.1],
  ['orange', 'Orange', 'santra,mosambi,sweet lime', F, '1 medium (130 g)', 130, 62, 1.2, 15, 0.2, 3.1],
  ['mango', 'Mango', 'aam', F, '1 cup sliced (165 g)', 165, 99, 1.4, 25, 0.6, 2.6],
  ['papaya', 'Papaya', 'papita', F, '1 cup (140 g)', 140, 60, 0.7, 15, 0.2, 2.5],
  ['guava', 'Guava', 'amrud,peru', F, '1 medium (100 g)', 100, 68, 2.6, 14, 1, 5.4],
  ['pomegranate', 'Pomegranate', 'anar,pomegranate seeds', F, '1/2 cup seeds (87 g)', 87, 72, 1.5, 16, 1, 3.5],
  ['watermelon', 'Watermelon', 'tarbooz', F, '1 cup (150 g)', 150, 46, 0.9, 11.5, 0.2, 0.6],
  ['grapes', 'Grapes', 'angoor', F, '1 cup (150 g)', 150, 104, 1.1, 27, 0.2, 1.4],
  ['pear', 'Pear', 'nashpati', F, '1 medium (180 g)', 180, 100, 0.6, 27, 0.2, 5.5],
  ['pineapple', 'Pineapple', 'ananas', F, '1 cup (165 g)', 165, 82, 0.9, 22, 0.2, 2.3],
  ['chikoo', 'Chikoo (sapota)', 'sapota,chiku', F, '1 medium (80 g)', 80, 70, 0.4, 17, 1, 4],
  ['blueberries', 'Blueberries', 'berries,mixed berries', F, '1 cup (150 g)', 150, 85, 1.1, 21, 0.5, 3.6],
  ['avocado', 'Avocado', 'butter fruit', F, '1/2 fruit (100 g)', 100, 160, 2, 9, 15, 7],
  // Nuts & seeds
  ['almonds', 'Almonds', 'badam,nuts', U, '10 pieces (12 g)', 12, 70, 2.5, 2.6, 6, 1.5],
  ['walnuts', 'Walnuts', 'akhrot', U, '4 halves (14 g)', 14, 92, 2.1, 2, 9, 1],
  ['cashews', 'Cashews', 'kaju', U, '10 pieces (15 g)', 15, 85, 2.7, 4.5, 6.8, 0.5],
  ['peanuts', 'Peanuts', 'moongphali,groundnuts,mungfali', U, '1 handful (30 g)', 30, 170, 7.7, 4.8, 14.7, 2.5],
  ['peanut-butter', 'Peanut butter', 'pb', U, '1 tbsp (16 g)', 16, 95, 4, 3, 8, 1],
  ['chia-seeds', 'Chia seeds', 'chia', U, '1 tbsp (12 g)', 12, 58, 2, 5, 3.7, 4.1],
  ['flax-seeds', 'Flax seeds', 'alsi,linseed', U, '1 tbsp (10 g)', 10, 55, 1.9, 3, 4.2, 2.8],
  ['dates', 'Dates', 'khajoor,khajur', U, '2 pieces (20 g)', 20, 55, 0.5, 15, 0, 1.4],
  // Salads & veg
  ['salad-kachumber', 'Kachumber salad', 'cucumber salad,onion tomato salad,salad', V, '1 bowl (120 g)', 120, 35, 1.3, 7, 0.3, 2],
  ['salad-green', 'Green salad', 'garden salad,lettuce salad,salad', V, '1 bowl (150 g)', 150, 30, 2, 6, 0.3, 2.5],
  ['salad-sprouts', 'Sprouts salad', 'chana moong salad,sprout salad', V, '1 bowl (100 g)', 100, 130, 8, 20, 1.5, 5],
  ['salad-chicken', 'Chicken salad', 'grilled chicken salad', V, '1 bowl (250 g)', 250, 280, 28, 10, 14, 3],
  ['sweet-potato', 'Sweet potato (boiled)', 'shakarkandi,shakarkand', V, '1 medium (130 g)', 130, 112, 2, 26, 0.1, 3.9],
  ['corn-boiled', 'Sweet corn (boiled)', 'bhutta,makai,corn', V, '1 cup (150 g)', 150, 143, 5, 31, 2, 3.6],
  ['soup-tomato', 'Tomato soup', 'soup', V, '1 bowl (250 ml)', 250, 90, 2, 15, 3, 2],
  ['soup-chicken', 'Chicken soup', 'clear soup', V, '1 bowl (250 ml)', 250, 100, 8, 8, 3.5, 1],
  // Global
  ['sandwich-veg', 'Veg sandwich', 'vegetable sandwich,grilled sandwich', G, '1 sandwich (130 g)', 130, 230, 6, 35, 7, 4],
  ['noodles-instant', 'Instant noodles', 'maggi,maggie,ramen', G, '1 pack (70 g dry)', 70, 310, 6.5, 44, 13, 2],
  ['pasta', 'Pasta (cooked)', 'spaghetti,macaroni,penne', G, '1 cup (140 g)', 140, 220, 8, 43, 1.3, 2.5],
  ['pizza', 'Pizza slice', 'cheese pizza', G, '1 slice (107 g)', 107, 285, 12, 36, 10, 2.5],
  ['burger', 'Burger', 'cheeseburger,veg burger', G, '1 burger (120 g)', 120, 300, 15, 30, 14, 1.5],
  ['fries', 'French fries', 'chips,potato fries,finger chips', G, '1 medium (117 g)', 117, 365, 4, 48, 17, 4.4],
  ['fried-rice', 'Fried rice', 'veg fried rice,chinese rice', G, '1 plate (250 g)', 250, 380, 9, 60, 11, 2],
  ['cornflakes-milk', 'Cornflakes with milk', 'cereal,cornflakes,breakfast cereal', G, '1 bowl (200 g)', 200, 220, 7, 38, 4, 1.5],
  ['yogurt-greek', 'Greek yogurt (plain)', 'greek yoghurt,hung curd', G, '1 bowl (150 g)', 150, 120, 13, 5, 5.5, 0],
  ['smoothie-banana', 'Banana milk shake', 'banana shake,smoothie,milkshake', G, '1 glass (300 ml)', 300, 220, 7, 40, 4, 3],
  ['protein-shake', 'Protein shake', 'whey,protein powder', G, '1 scoop (30 g)', 30, 120, 24, 3, 2, 0.5],
]

export const FOODS: readonly Food[] = ROWS.map(([id, name, aliases, category, serving, grams, kcal, protein, carbs, fat, fiber]) => ({
  id,
  name,
  aliases: aliases.split(',').map((a) => a.trim()).filter(Boolean),
  category,
  serving,
  grams,
  kcal,
  protein,
  carbs,
  fat,
  fiber,
}))

const BY_ID = new Map(FOODS.map((f) => [f.id, f]))
export const foodById = (id: string | undefined): Food | undefined => (id ? BY_ID.get(id) : undefined)

/** Chips on the Nutrition tab: label as shown, id of the database food it opens. */
export const INDIAN_CHIPS: readonly { emoji: string; name: string; query: string }[] = [
  { emoji: '🫓', name: 'Roti / Phulka', query: 'roti' },
  { emoji: '🍲', name: 'Dal Tadka', query: 'dal tadka' },
  { emoji: '🥣', name: 'Poha', query: 'poha' },
  { emoji: '🥘', name: 'Moong Khichdi', query: 'khichdi' },
  { emoji: '⚪', name: 'Idli & Sambar', query: 'idli' },
  { emoji: '🥞', name: 'Crispy Dosa', query: 'dosa' },
]
