import "server-only";

function normalize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // ékezetek eltávolítása
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Egyszerű Levenshtein-távolság. */
function levenshtein(a: string, b: string): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
  for (let i = 0; i <= a.length; i++) dp[i][0] = i;
  for (let j = 0; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[a.length][b.length];
}

/** 0..1 közötti hasonlósági pontszám: 1 = egyezés, 0 = teljesen eltérő. */
function similarity(a: string, b: string): number {
  const na = normalize(a);
  const nb = normalize(b);
  if (na === nb) return 1;
  if (na.length === 0 || nb.length === 0) return 0;
  if (na.includes(nb) || nb.includes(na)) return 0.9;
  const distance = levenshtein(na, nb);
  return Math.max(0, 1 - distance / Math.max(na.length, nb.length));
}

export type MatchCandidate<T> = { item: T; score: number };

/**
 * A `query` szöveghez legjobban illeszkedő elemek a `candidates` listából,
 * csökkenő pontszám szerint. `getLabel` adja meg az összehasonlítandó mezőt.
 */
export function findBestMatches<T>(
  query: string,
  candidates: T[],
  getLabel: (item: T) => string,
  limit = 3,
): MatchCandidate<T>[] {
  return candidates
    .map((item) => ({ item, score: similarity(query, getLabel(item)) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
