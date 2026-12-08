import { CommitOrder } from "@dummy-git/shared";
import { type PopupItem, PopupItemKind } from "../popupMenu.js";

/** Graph Options 里的顺序、开关与文字。 */
const ORDER_MENU: readonly { readonly order: CommitOrder; readonly label: string }[] = [
  { order: CommitOrder.Date, label: "By Commit Date" },
  { order: CommitOrder.Topo, label: "Topologically" },
];

/** Graph Options 里的两个开关：隐藏合并提交、只沿第一父提交往下走，各自独立。 */
export enum SkeletonToggle {
  NoMerges = "noMerges",
  FirstParent = "firstParent",
}

/** Options 一节里的顺序与文字。 */
const TOGGLE_MENU: readonly {
  readonly toggle: SkeletonToggle;
  readonly label: string;
}[] = [
  { toggle: SkeletonToggle.NoMerges, label: "No Merges" },
  { toggle: SkeletonToggle.FirstParent, label: "First Parent" },
];

/** 两个开关在 `viewState` 里记的字符串。 */
const SAVED_TOGGLE: Readonly<Record<SkeletonToggle, string>> = {
  [SkeletonToggle.NoMerges]: "no-merges",
  [SkeletonToggle.FirstParent]: "first-parent",
};

/** 存进 `viewState` 的写法。 */
const SAVED_ORDER: Readonly<Record<CommitOrder, string>> = {
  [CommitOrder.Date]: "date",
  [CommitOrder.Topo]: "topo",
};

export function saveOrder(order: CommitOrder): unknown {
  return SAVED_ORDER[order];
}

/** 读回存下的排序。什么都没存、认不出时按提交时间。 */
export function restoreOrder(saved: unknown): CommitOrder {
  return (
    Object.values(CommitOrder).find((order) => SAVED_ORDER[order] === saved) ?? CommitOrder.Date
  );
}

/** 存进 `viewState` 的写法：只记开着的那两个。 */
export function saveSkeletonToggles(enabled: ReadonlySet<SkeletonToggle>): unknown {
  return {
    on: Object.values(SkeletonToggle)
      .filter((toggle) => enabled.has(toggle))
      .map((toggle) => SAVED_TOGGLE[toggle]),
  };
}

/** 读回两个开关。什么都没存、认不出时两项都关。 */
export function restoreSkeletonToggles(saved: unknown): ReadonlySet<SkeletonToggle> {
  const on = typeof saved === "object" && saved !== null ? Reflect.get(saved, "on") : undefined;
  const ons = Array.isArray(on) ? on : [];
  return new Set(
    Object.values(SkeletonToggle).filter((toggle) => ons.includes(SAVED_TOGGLE[toggle])),
  );
}

/** Graph Options 的选单项：一节 `Sort` 的两种排序是单选；一节 `Options` 的两个开关各自独立。 */
export function graphOptionsMenu(
  current: CommitOrder,
  select: (order: CommitOrder) => void,
  toggles: ReadonlySet<SkeletonToggle>,
  toggle: (toggle: SkeletonToggle, on: boolean) => void,
): PopupItem[] {
  return [
    { kind: PopupItemKind.Separator, label: "Sort" },
    ...ORDER_MENU.map(
      (entry): PopupItem => ({
        kind: PopupItemKind.Radio,
        label: entry.label,
        selected: entry.order === current,
        select: () => select(entry.order),
      }),
    ),
    { kind: PopupItemKind.Separator, label: "Options" },
    ...TOGGLE_MENU.map(
      (entry): PopupItem => ({
        kind: PopupItemKind.Toggle,
        label: entry.label,
        checked: toggles.has(entry.toggle),
        toggle: (on) => toggle(entry.toggle, on),
      }),
    ),
  ];
}
