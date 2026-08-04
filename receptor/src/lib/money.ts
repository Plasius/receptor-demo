/**
 * Minden pénzösszeg a rendszerben egész számban, fillérben (1/100 Ft) tárolva,
 * hogy elkerüljük a lebegőpontos kerekítési hibákat. Ez a fájl a fillér <-> Ft
 * és a fillér <-> formázott string közti egyetlen átjáró — máshol ne legyen
 * kézi `/ 100` vagy `* 100` a kódban.
 */

const HUF_FORMATTER = new Intl.NumberFormat("hu-HU", {
  style: "currency",
  currency: "HUF",
  maximumFractionDigits: 0,
});

const NUMBER_FORMATTER = new Intl.NumberFormat("hu-HU", {
  maximumFractionDigits: 0,
});

/** Forintban megadott (tizedesjegyet is elfogadó) összeget fillérré alakít. */
export function toMinor(amountInMajorUnits: number): number {
  return Math.round(amountInMajorUnits * 100);
}

/** Fillérben tárolt összeget forintra alakít (megjelenítéshez, nem tárolásra). */
export function toMajor(amountMinor: number): number {
  return amountMinor / 100;
}

/** Fillérben tárolt összeg magyar formázása: "1 234 567 Ft". */
export function formatMoney(amountMinor: number, currency: string = "HUF"): string {
  if (currency !== "HUF") {
    return `${NUMBER_FORMATTER.format(toMajor(amountMinor))} ${currency}`;
  }
  return HUF_FORMATTER.format(toMajor(amountMinor));
}

/** ÁFA-kulcsból (pl. 27) bruttó összeget számol a nettóból, fillérben, kerekítve. */
export function grossFromNet(netMinor: number, vatRatePercent: number): number {
  return Math.round(netMinor * (1 + vatRatePercent / 100));
}

/** ÁFA-kulcsból az ÁFA-összeget számolja a nettóból, fillérben, kerekítve. */
export function vatAmount(netMinor: number, vatRatePercent: number): number {
  return grossFromNet(netMinor, vatRatePercent) - netMinor;
}

/** Százalék formázása egy tizedesjeggyel: "42,3%". */
export function formatPercent(ratio: number): string {
  return new Intl.NumberFormat("hu-HU", {
    style: "percent",
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(ratio);
}
