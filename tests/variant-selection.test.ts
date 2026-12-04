import { describe, expect, it } from "vitest";
import { isVariantBuyable, pickDefaultVariant } from "@/app/_components/variant-selection";

const v = (o: Partial<{ sessionQuota: number; claimed: number; availableStock: number | null; minOrder: number; itemId: number }> = {}) => ({
  itemId: 1, sessionQuota: 10, claimed: 0, availableStock: null, minOrder: 1, ...o,
});

describe("isVariantBuyable", () => {
  it("is true when quota remains and min order fits", () => {
    expect(isVariantBuyable(v())).toBe(true);
  });
  it("is false at zero remaining quota or below min order", () => {
    expect(isVariantBuyable(v({ sessionQuota: 3, claimed: 3 }))).toBe(false);
    expect(isVariantBuyable(v({ sessionQuota: 5, claimed: 5, minOrder: 1 }))).toBe(false);
    expect(isVariantBuyable(v({ sessionQuota: 5, minOrder: 6 }))).toBe(false);
  });
  it("honours zero ERP stock but not unknown stock", () => {
    expect(isVariantBuyable(v({ availableStock: 0 }))).toBe(false);
    expect(isVariantBuyable(v({ availableStock: null }))).toBe(true);
  });
});

describe("pickDefaultVariant", () => {
  it("selects the first buyable variant", () => {
    expect(pickDefaultVariant([v({ itemId: 1, claimed: 10 }), v({ itemId: 2 })])?.itemId).toBe(2);
  });
  it("falls back to the first visible variant when none is buyable", () => {
    expect(pickDefaultVariant([v({ itemId: 1, claimed: 10 }), v({ itemId: 2, claimed: 10 })])?.itemId).toBe(1);
  });
  it("returns undefined for an empty group", () => {
    expect(pickDefaultVariant([])).toBeUndefined();
  });
});
