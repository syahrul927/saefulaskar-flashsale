import { describe, expect, it } from "vitest";
import {
  groupAddState,
  groupByProduct,
  groupKey,
} from "@/server/product-groups";

type Row = {
  itemId: number;
  itemGroupId: number | null;
  itemGroupName: string | null;
  productName: string | null;
};
const row = (o: Partial<Row> & { itemId: number }): Row => ({
  itemGroupId: null,
  itemGroupName: "Variant",
  productName: "Product",
  ...o,
});

describe("groupKey", () => {
  it("uses the Jubelio group id when present", () => {
    expect(groupKey({ itemId: 7, itemGroupId: 1868 })).toBe("group:1868");
  });
  it("falls back to a namespaced item key for legacy rows", () => {
    expect(groupKey({ itemId: 7, itemGroupId: null })).toBe("item:7");
  });
  it("never collides group ids with legacy item ids", () => {
    expect(groupKey({ itemId: 1868, itemGroupId: null })).not.toBe(
      groupKey({ itemId: 1, itemGroupId: 1868 }),
    );
  });
});

describe("groupByProduct", () => {
  it("keeps every variant, hidden nothing, and orders groups by product name", () => {
    const groups = groupByProduct([
      row({
        itemId: 11,
        itemGroupId: 1868,
        productName: "Kabel",
        itemGroupName: "PVC, 2 Pin Female",
      }),
      row({
        itemId: 12,
        itemGroupId: 1868,
        productName: "Kabel",
        itemGroupName: "Nylon, 2 Pin Male",
      }),
      row({
        itemId: 20,
        itemGroupId: null,
        productName: null,
        itemGroupName: "Adaptor",
      }),
    ]);
    expect(groups.map((g) => g.key)).toEqual(["item:20", "group:1868"]);
    expect(groups[1]?.variants.map((v) => v.itemId)).toEqual([12, 11]); // label asc
    expect(groups[1]?.productName).toBe("Kabel");
  });
  it("falls back to the first variant label for the product name", () => {
    const [group] = groupByProduct([
      row({ itemId: 20, productName: null, itemGroupName: "Adaptor" }),
    ]);
    expect(group?.productName).toBe("Adaptor");
  });
  it("returns [] for no rows", () => {
    expect(groupByProduct([])).toEqual([]);
  });
});

describe("groupAddState", () => {
  const variants = [{ itemId: 11 }, { itemId: 12 }, { itemId: 13 }];
  it("none when no variant has a row", () => {
    expect(groupAddState(variants, [], false)).toBe("none");
  });
  it("partial when some variants have rows (including skipped ones)", () => {
    expect(
      groupAddState(variants, [{ itemId: 11, hidden: false }], false),
    ).toBe("partial");
  });
  it("done when every variant has a row", () => {
    expect(
      groupAddState(
        variants,
        [
          { itemId: 11, hidden: false },
          { itemId: 12, hidden: false },
          { itemId: 13, hidden: false },
        ],
        false,
      ),
    ).toBe("done");
  });
  it("live: all rows but one hidden is partial, so re-add can unhide", () => {
    expect(
      groupAddState(
        variants,
        [
          { itemId: 11, hidden: true },
          { itemId: 12, hidden: false },
          { itemId: 13, hidden: false },
        ],
        true,
      ),
    ).toBe("partial");
  });
  it("SCHEDULED: hidden rows still count as present (re-add would reset config)", () => {
    expect(
      groupAddState(
        variants,
        [
          { itemId: 11, hidden: true },
          { itemId: 12, hidden: false },
          { itemId: 13, hidden: false },
        ],
        false,
      ),
    ).toBe("done");
  });
});
