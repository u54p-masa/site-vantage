// 分位点(詳細設計 §11.3.2)。昇順の順位で取り、その場の選択(Hoare の分割)で求めて整列しない。

/** 百分率 percent の分位の昇順の順位(0 始まり): ceil(percent × n ÷ 100) − 1。n が 0 なら −1。 */
export function quantileRank(n: number, percent: number): number {
  if (n <= 0) return -1;
  // percent × n は整数なので、100 で割った値が整数のときは丸めが入らない。
  return Math.max(0, Math.ceil((percent * n) / 100) - 1);
}

type Values = { [index: number]: number; readonly length: number };

/** a の [from, to) の中で昇順の k 番目(from からの順位)の値を返す。範囲の中の並びを入れ替える。 */
export function selectKth(a: Values, k: number, from = 0, to = a.length): number {
  let lo = from;
  let hi = to - 1;
  const target = from + k;
  while (lo < hi) {
    // 3 点の中央を基準にする(並んだ値でも 2 乗にならない)。
    const mid = (lo + hi) >>> 1;
    const x = median3(a[lo]!, a[mid]!, a[hi]!);
    let i = lo;
    let j = hi;
    do {
      while (a[i]! < x) i++;
      while (x < a[j]!) j--;
      if (i <= j) {
        const t = a[i]!;
        a[i] = a[j]!;
        a[j] = t;
        i++;
        j--;
      }
    } while (i <= j);
    if (j < target) lo = i;
    if (target < i) hi = j;
  }
  return a[target]!;
}

function median3(a: number, b: number, c: number): number {
  if (a < b) return b < c ? b : a < c ? c : a;
  return a < c ? a : b < c ? c : b;
}

/** [from, to) の百分率 percent の分位の値。空なら null。並びを入れ替える。 */
export function quantile(a: Values, percent: number, from = 0, to = a.length): number | null {
  const n = to - from;
  if (n <= 0) return null;
  return selectKth(a, quantileRank(n, percent), from, to);
}
