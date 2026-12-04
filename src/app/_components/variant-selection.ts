/**
 * Pure variant-selection rules for the storefront group card — which variant
 * a shopper lands on by default and which variants are still buyable.
 * Server-safe (no React, no DOM) so the card's lazy `useState` initializer
 * can call `pickDefaultVariant` on first paint without a hydration gap.
 */

import { capForProduct } from "./cart-rules";

/** Fields from `StorefrontProduct` a buy check needs. */
export type VariantBuyability = {
  sessionQuota: number;
  claimed: number;
  availableStock: number | null;
  minOrder: number;
};

/**
 * Can a shopper order this variant right now? Mirrors the card's sold-out
 * rule (`capForProduct < minOrder`): when no legal quantity fits the cap —
 * quota exhausted, ERP stock ≤ 0, or remainder below the minimum order — the
 * variant is sold out and its picker chip is disabled.
 */
export function isVariantBuyable(p: VariantBuyability): boolean {
  return capForProduct(p) >= p.minOrder;
}

/**
 * Default selected variant for a group card: the FIRST buyable variant
 * (variants arrive canonical-sorted from `groupByProduct`), falling back to
 * the first visible variant when none is buyable, and `undefined` for an
 * empty group. The card's `useState` initializer runs this once so the
 * always-selected default is correct on first paint.
 */
export function pickDefaultVariant<
  T extends {
    sessionQuota: number;
    claimed: number;
    availableStock: number | null;
    minOrder: number;
  },
>(variants: readonly T[]): T | undefined {
  for (const v of variants) {
    if (isVariantBuyable(v)) return v;
  }
  return variants[0];
}
