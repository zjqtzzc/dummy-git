import type { CommitSkeleton } from "@dummy-git/shared";
import { describe, expect, it } from "vitest";
import {
  applyFilter,
  authorContacts,
  BranchFilterKind,
  branchKey,
  branchName,
  DateRange,
  filterLabel,
  isFiltering,
  type LogFilter,
  restoreFilter,
  sameBranchFilter,
  saveFilter,
} from "../filter.js";

const HOUR = 60 * 60;
const NOW = 1_000_000_000;
const commit = (hash: string, hoursAgo: number): CommitSkeleton => ({
  hash,
  parents: [],
  at: NOW - hoursAgo * HOUR,
});
const skeleton = [commit("a", 1), commit("b", 30), commit("c", 24 * 10), commit("d", 24 * 40)];

describe("applyFilter", () => {
  it("没有条件：全部，顺序不变", () => {
    expect(applyFilter(skeleton, {}, NOW, {}, false)).toEqual(["a", "b", "c", "d"]);
    expect(isFiltering({})).toBe(false);
  });

  it("日期：24 小时、7 天、一个月", () => {
    expect(applyFilter(skeleton, { date: DateRange.Day }, NOW, {}, false)).toEqual(["a"]);
    expect(applyFilter(skeleton, { date: DateRange.Week }, NOW, {}, false)).toEqual(["a", "b"]);
    expect(applyFilter(skeleton, { date: DateRange.Month }, NOW, {}, false)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });
});

describe("applyFilter：搜索框", () => {
  const hashed = [
    { hash: "abcd1234", parents: [], at: NOW },
    { hash: "beef0000", parents: [], at: NOW },
    { hash: "cafe0000", parents: [], at: NOW - 24 * 40 * HOUR },
  ];

  it("说明文字命中的与 hash 前缀命中的取并集", () => {
    const text = { text: "ABCD", byMessage: new Set(["beef0000"]) };
    expect(applyFilter(hashed, { text: "ABCD" }, NOW, { text }, false)).toEqual([
      "abcd1234",
      "beef0000",
    ]);
  });

  it("不到 4 个十六进制字符、或不是十六进制的，不当 hash 前缀", () => {
    expect(
      applyFilter(hashed, {}, NOW, { text: { text: "abc", byMessage: new Set() } }, false),
    ).toEqual([]);
    expect(
      applyFilter(hashed, {}, NOW, { text: { text: "cafe!", byMessage: new Set() } }, false),
    ).toEqual([]);
  });

  it("与日期取交集", () => {
    const text = { text: "cafe", byMessage: new Set(["abcd1234"]) };
    expect(applyFilter(hashed, { date: DateRange.Week }, NOW, { text }, false)).toEqual([
      "abcd1234",
    ]);
  });
});

describe("applyFilter：作者", () => {
  it("只留作者命中的，与其他条件取交集", () => {
    const author = new Set(["a", "c"]);
    expect(applyFilter(skeleton, {}, NOW, { author }, false)).toEqual(["a", "c"]);
    expect(applyFilter(skeleton, { date: DateRange.Week }, NOW, { author }, false)).toEqual(["a"]);
  });
});

describe("applyFilter：路径", () => {
  it("只留改过这个路径的，与作者取交集", () => {
    expect(applyFilter(skeleton, {}, NOW, { path: new Set(["b", "c"]) }, false)).toEqual([
      "b",
      "c",
    ]);
    expect(
      applyFilter(skeleton, {}, NOW, { path: new Set(["b", "c"]), author: new Set(["c"]) }, false),
    ).toEqual(["c"]);
  });
});

describe("applyFilter：隐藏合并提交", () => {
  it("去掉不止一个父提交的，其余顺序不变，与别的条件取交集", () => {
    const merged = [
      { hash: "m", parents: ["a", "b"], at: NOW - HOUR },
      { hash: "a", parents: ["r"], at: NOW - 2 * HOUR },
      { hash: "b", parents: ["r"], at: NOW - 30 * HOUR },
      { hash: "r", parents: [], at: NOW - 40 * HOUR },
    ];
    expect(applyFilter(merged, {}, NOW, {}, true)).toEqual(["a", "b", "r"]);
    expect(applyFilter(merged, { date: DateRange.Day }, NOW, {}, true)).toEqual(["a"]);
  });
});

describe("saveFilter / restoreFilter", () => {
  it("存了再读回来一样", () => {
    for (const date of Object.values(DateRange)) {
      expect(restoreFilter(saveFilter({ date }))).toEqual({ date });
    }
    expect(restoreFilter(saveFilter({}))).toEqual({});
    const full: LogFilter = {
      branches: [
        { kind: BranchFilterKind.Local },
        { kind: BranchFilterKind.Ref, ref: "refs/remotes/origin/main", name: "origin/main" },
      ],
      date: DateRange.Day,
      text: "fix",
      authors: [
        { name: "Ann", me: true, contacts: [{ name: "Ann", email: "a@x" }] },
        { name: "Bob", me: false, contacts: [{ name: "Bob", email: "b@x" }] },
      ],
      path: "src/a",
    };
    expect(restoreFilter(saveFilter(full))).toEqual(full);
  });

  it("认不出的当作没有", () => {
    expect(restoreFilter(undefined)).toEqual({});
    expect(restoreFilter({ date: "week" })).toEqual({});
    // 旧版存的单个作者、空数组、缺字段的，都当作没有
    expect(restoreFilter({ author: { name: "Ann", email: "a@x", me: true } })).toEqual({});
    expect(restoreFilter({ branch: { ref: "refs/heads/main", name: "main" } })).toEqual({});
    // 没有 kind 的旧写法、认不出的 kind
    expect(restoreFilter({ branches: [{ ref: "refs/heads/main", name: "main" }] })).toEqual({});
    expect(restoreFilter({ branches: [{ kind: "tag" }] })).toEqual({});
    expect(restoreFilter({ branches: [] })).toEqual({});
    expect(restoreFilter({ authors: [] })).toEqual({});
    expect(restoreFilter({ authors: [{ name: "Ann", me: true, contacts: [] }] })).toEqual({});
  });
});

describe("authorContacts", () => {
  it("每个人的每一对，去重，与选的顺序无关", () => {
    const ann = { name: "Ann", me: false, contacts: [{ name: "Ann", email: "a@x" }] };
    const bob = {
      name: "Bob",
      me: false,
      contacts: [
        { name: "Bob", email: "b@x" },
        { name: "Ann", email: "a@x" },
      ],
    };
    expect(authorContacts([ann, bob])).toEqual(authorContacts([bob, ann]));
    expect(authorContacts([ann, bob])).toEqual([
      { name: "Ann", email: "a@x" },
      { name: "Bob", email: "b@x" },
    ]);
  });
});

describe("branchKey", () => {
  it("去重、排序：选的顺序不同、条件一样，得到同一组", () => {
    const a = { kind: BranchFilterKind.Ref, ref: "refs/heads/a", name: "a" } as const;
    const b = {
      kind: BranchFilterKind.Ref,
      ref: "refs/remotes/origin/b",
      name: "origin/b",
    } as const;
    const local = { kind: BranchFilterKind.Local } as const;
    expect(branchKey([b, local, a, a])).toEqual(["local", "refs/heads/a", "refs/remotes/origin/b"]);
    expect(branchKey([a, b, local])).toEqual(branchKey([local, b, a]));
  });
});

describe("branchName / sameBranchFilter", () => {
  it("Local 写 Local，具体的分支写显示名；同一项才相同", () => {
    const main = { kind: BranchFilterKind.Ref, ref: "refs/heads/main", name: "main" } as const;
    const local = { kind: BranchFilterKind.Local } as const;
    expect(branchName(local)).toBe("Local");
    expect(branchName(main)).toBe("main");
    expect(sameBranchFilter(local, { kind: BranchFilterKind.Local })).toBe(true);
    expect(sameBranchFilter(main, { ...main })).toBe(true);
    expect(sameBranchFilter(main, local)).toBe(false);
    expect(sameBranchFilter(local, main)).toBe(false);
  });
});

describe("filterLabel", () => {
  it("一个值照写，多个值写第一个加 +N，提示是全部", () => {
    expect(filterLabel(["Ann"])).toEqual({ text: "Ann", tooltip: "Ann" });
    expect(filterLabel(["Ann", "Bob", "Cid"])).toEqual({
      text: "Ann +2",
      tooltip: "Ann, Bob, Cid",
    });
  });

  it("超过 20 个字符截成 19 个加省略号，按字符数算（中文、emoji 算一个）", () => {
    const long = "a".repeat(25);
    expect(filterLabel([long]).text).toBe(`${"a".repeat(19)}…`);
    expect(filterLabel(["a".repeat(20)]).text).toBe("a".repeat(20));
    expect(filterLabel(["😀".repeat(21), "x"]).text).toBe(`${"😀".repeat(19)}… +1`);
    expect(filterLabel([long]).tooltip).toBe(long);
  });

  it("提示可以和显示的不同（路径只显示最后一段）", () => {
    expect(filterLabel(["a.ts"], ["src/a.ts"])).toEqual({ text: "a.ts", tooltip: "src/a.ts" });
  });
});
