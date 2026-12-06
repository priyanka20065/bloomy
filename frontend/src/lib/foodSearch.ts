import { FOODS, type Food } from '../data/foods'

/** Lowercase, strip diacritics and punctuation, collapse spaces. "Dāl  Tadkā!" -> "dal tadka". */
export function normalize(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

interface Indexed {
  food: Food
  name: string
  nameWords: string[]
  aliases: string[]
}

const INDEX: Indexed[] = FOODS.map((food) => {
  const name = normalize(food.name)
  return { food, name, nameWords: name.split(' '), aliases: food.aliases.map(normalize) }
})

/** Edit distance, capped: returns max+1 as soon as it is certain to exceed `max`. */
function within(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      best = Math.min(best, cur[j])
    }
    if (best > max) return false
    prev = cur
  }
  return prev[b.length] <= max
}

/** Score of one query token against the words of a text: prefix beats substring beats a one-letter typo. */
function tokenScore(tok: string, words: string[], text: string): number {
  let s = 0
  for (const w of words) {
    if (w === tok) s = Math.max(s, 100)
    else if (w.startsWith(tok)) s = Math.max(s, 80)
    else if (tok.length >= 4 && within(tok, w, 1)) s = Math.max(s, 30)
  }
  if (s === 0 && tok.length >= 2 && text.includes(tok)) s = 50
  return s
}

function scoreOf(ix: Indexed, q: string, tokens: string[]): number {
  if (ix.name === q) return 10_000
  if (ix.aliases.includes(q)) return 9_000
  if (ix.name.startsWith(q)) return 7_000 - ix.name.length
  if (ix.aliases.some((a) => a.startsWith(q))) return 6_000
  // every token must match somewhere in the name or an alias; the name is worth more
  let total = 0
  for (const tok of tokens) {
    const inName = tokenScore(tok, ix.nameWords, ix.name)
    let best = inName * 2
    for (const a of ix.aliases) best = Math.max(best, tokenScore(tok, a.split(' '), a))
    if (best === 0) return 0
    total += best
  }
  if (ix.name.includes(q)) total += 400
  return total
}

/**
 * Searches the food database by name and aliases. Case and diacritic insensitive; an exact name always comes
 * first, then exact alias, prefixes, and finally token matches (prefix, substring, one-letter typo).
 * An empty query returns nothing. Ties break on shorter name, then alphabetically, so results are stable.
 */
export function searchFoods(query: string, limit = 12): Food[] {
  const q = normalize(query)
  if (!q) return []
  const tokens = q.split(' ')
  return INDEX
    .map((ix) => ({ food: ix.food, score: scoreOf(ix, q, tokens) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.food.name.length - b.food.name.length || a.food.name.localeCompare(b.food.name))
    .slice(0, limit)
    .map((r) => r.food)
}
