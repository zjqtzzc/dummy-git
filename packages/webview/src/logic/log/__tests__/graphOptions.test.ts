import { CommitOrder } from "@dummy-git/shared";
import { describe, expect, it } from "vitest";
import { PopupItemKind } from "../../popupMenu.js";
import {
  graphOptionsMenu,
  restoreOrder,
  restoreSkeletonToggles,
  SkeletonToggle,
  saveOrder,
  saveSkeletonToggles,
} from "../graphOptions.js";

describe("存、读回排序", () => {
  it("存了再读回，原样；落盘的是映射表里的字符串", () => {
    for (const order of Object.values(CommitOrder))
      expect(restoreOrder(saveOrder(order))).toBe(order);
    expect(saveOrder(CommitOrder.Topo)).toBe("topo");
  });

  it("什么都没存、认不出：按提交时间", () => {
    expect(restoreOrder(undefined)).toBe(CommitOrder.Date);
    expect(restoreOrder("intellisort")).toBe(CommitOrder.Date);
  });
});

describe("存、读回两个开关", () => {
  it("存了再读回，原样；落盘的是映射表里的字符串", () => {
    const both = new Set([SkeletonToggle.NoMerges, SkeletonToggle.FirstParent]);
    expect(restoreSkeletonToggles(saveSkeletonToggles(both))).toEqual(both);
    expect(saveSkeletonToggles(both)).toEqual({ on: ["no-merges", "first-parent"] });
    expect(saveSkeletonToggles(new Set())).toEqual({ on: [] });
  });

  it("什么都没存、认不出：两项都关", () => {
    expect(restoreSkeletonToggles(undefined)).toEqual(new Set());
    expect(restoreSkeletonToggles("bogus")).toEqual(new Set());
    expect(restoreSkeletonToggles({ on: ["bogus"] })).toEqual(new Set());
  });
});

describe("graphOptionsMenu", () => {
  it("一节 Sort 是单选，一节 Options 是两个各自的勾选", () => {
    const chosen: CommitOrder[] = [];
    const toggled: [SkeletonToggle, boolean][] = [];
    const items = graphOptionsMenu(
      CommitOrder.Topo,
      (order) => chosen.push(order),
      new Set([SkeletonToggle.NoMerges]),
      (toggle, on) => toggled.push([toggle, on]),
    );
    expect(items[0]).toEqual({ kind: PopupItemKind.Separator, label: "Sort" });
    expect(items[3]).toEqual({ kind: PopupItemKind.Separator, label: "Options" });

    const byDate = items[1];
    const topo = items[2];
    if (byDate?.kind !== PopupItemKind.Radio || topo?.kind !== PopupItemKind.Radio) {
      throw new Error("应是单选项");
    }
    expect([byDate.label, byDate.selected, topo.label, topo.selected]).toEqual([
      "By Commit Date",
      false,
      "Topologically",
      true,
    ]);
    byDate.select();
    expect(chosen).toEqual([CommitOrder.Date]);

    const noMerges = items[4];
    const firstParent = items[5];
    if (noMerges?.kind !== PopupItemKind.Toggle || firstParent?.kind !== PopupItemKind.Toggle) {
      throw new Error("应是勾选项");
    }
    expect([noMerges.label, noMerges.checked, firstParent.label, firstParent.checked]).toEqual([
      "No Merges",
      true,
      "First Parent",
      false,
    ]);
    firstParent.toggle(true);
    noMerges.toggle(false);
    expect(toggled).toEqual([
      [SkeletonToggle.FirstParent, true],
      [SkeletonToggle.NoMerges, false],
    ]);
  });
});
