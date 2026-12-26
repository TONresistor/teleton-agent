import type { Api } from "telegram";

function usd(cents: bigint): string {
  return `${cents / 100n}.${(cents % 100n).toString().padStart(2, "0")}`;
}

/** Telegram estimates, independent of resale prices and minimum offers. */
export function giftValuation(gift: Api.StarGiftUnique) {
  const current = gift.valueUsdAmount?.toString();
  const previous = gift.valueWeekAgoUsdAmount?.toString();
  const now = current === undefined ? undefined : BigInt(current);
  const weekAgo = previous === undefined ? undefined : BigInt(previous);
  const change =
    now !== undefined && weekAgo !== undefined && weekAgo > 0n
      ? Number(
          ((now - weekAgo) * 10_000n + (now < weekAgo ? -1n : 1n) * (weekAgo / 2n)) / weekAgo
        ) / 100
      : undefined;

  return {
    valueUsd: now === undefined ? undefined : usd(now),
    valueWeekAgoUsd: weekAgo === undefined ? undefined : usd(weekAgo),
    change7dPct: change,
  };
}
