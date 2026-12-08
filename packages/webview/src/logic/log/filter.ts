import {
  assertNever,
  type CommitSkeleton,
  type Contact,
  type PickedAuthor,
} from "@dummy-git/shared";

/** Log 的过滤条件。几种条件取交集；没有的条件就是不按它过滤。 */

/** 过滤栏上的四个按钮，各管一种条件。 */
export enum FilterKind {
  Branch = "branch",
  User = "user",
  Date = "date",
  Paths = "paths",
}

/** 日期过滤的三个预设。 */
export enum DateRange {
  Day = "day",
  Week = "week",
  Month = "month",
}

export enum BranchFilterKind {
  /** 一个具体的分支。 */
  Ref = "ref",
  /** 全部本地分支，连同它们的上游。 */
  Local = "local",
}

/**
 * 按分支过滤的一项。`Local` 只记「是这一项」，不记当时有哪些分支：每次取到 refs 后现算
 * （`branchTree.ts` 的 `resolveBranchRefs`），之后新建、删除的本地分支、改了的上游都跟着变。
 */
export type BranchFilter = RefFilter | { readonly kind: BranchFilterKind.Local };

/** 一个具体的分支。 */
export interface RefFilter {
  readonly kind: BranchFilterKind.Ref;
  /** 完整引用名（`refs/heads/x`、`refs/remotes/origin/x`），交给骨架命令当起点。 */
  readonly ref: string;
  /** 给人看的（`x`、`origin/x`）。 */
  readonly name: string;
}

/** 按钮与提示里写这一项的字。 */
export function branchName(branch: BranchFilter): string {
  switch (branch.kind) {
    case BranchFilterKind.Ref:
      return branch.name;
    case BranchFilterKind.Local:
      return "Local";
    default:
      return assertNever(branch, "branchName");
  }
}

/**
 * 这组分支条件的内容，用来判断条件变了没有：去重、排序，选的顺序不同、条件一样得到同一组，
 * 页面不会因此重取骨架。
 */
export function branchKey(branches: readonly BranchFilter[]): string[] {
  const keys = branches.map((b) => (b.kind === BranchFilterKind.Ref ? b.ref : b.kind));
  return [...new Set(keys)].sort();
}

/** 两项是不是同一个。 */
export function sameBranchFilter(a: BranchFilter, b: BranchFilter): boolean {
  return a.kind === BranchFilterKind.Ref
    ? b.kind === BranchFilterKind.Ref && a.ref === b.ref
    : b.kind === BranchFilterKind.Local;
}

export interface LogFilter {
  /** 只看这几个分支的历史（并集），不存空数组。分支不在 `applyFilter` 里筛：它换的是骨架的起点，骨架整个重取。 */
  readonly branches?: readonly BranchFilter[];
  readonly date?: DateRange;
  /** 搜索框里的字：按说明文字或 hash 前缀找。空着就是不按它过滤，不存空串。 */
  readonly text?: string;
  /** 作者（User 按钮选的），多人取并集；不存空数组。 */
  readonly authors?: readonly PickedAuthor[];
  /** 改过这个目录或文件（Paths 按钮选的），相对仓库根。 */
  readonly path?: string;
}

/** 要问 git 的那几项的结果。回来之前列表照上一次的结果显示。 */
export interface Matches {
  readonly text?: TextMatch;
  /** 作者是选中那个人的提交。 */
  readonly author?: ReadonlySet<string>;
  /** 改过选中路径的提交。 */
  readonly path?: ReadonlySet<string>;
}

/**
 * 搜索框那一项的结果。说明文字要问 git（`matchCommits`），回来之前列表按上一次的结果显示，
 * 所以结果连同它对应的那个搜索词一起存，hash 前缀也按那个词算，两半永远对得上。
 */
interface TextMatch {
  readonly text: string;
  /** git 找到的：说明里含有 `text` 的提交。 */
  readonly byMessage: ReadonlySet<string>;
}

/** 4 个以上十六进制字符才当 hash 前缀：4 是 git 缩写的最短长度，免得 `add`、`fix` 这类短词误中。 */
const HASH_PREFIX = /^[0-9a-f]{4,}$/;

function matchesText(hash: string, match: TextMatch): boolean {
  if (match.byMessage.has(hash)) return true;
  const prefix = match.text.toLowerCase();
  return HASH_PREFIX.test(prefix) && hash.startsWith(prefix);
}

const DAY = 24 * 60 * 60;

function secondsOf(range: DateRange): number {
  switch (range) {
    case DateRange.Day:
      return DAY;
    case DateRange.Week:
      return 7 * DAY;
    case DateRange.Month:
      return 30 * DAY;
    default:
      return assertNever(range, "secondsOf");
  }
}

/** 有没有任何条件在生效。 */
export function isFiltering(filter: LogFilter): boolean {
  return (
    filter.branches !== undefined ||
    filter.date !== undefined ||
    filter.text !== undefined ||
    filter.authors !== undefined ||
    filter.path !== undefined
  );
}

/**
 * 骨架里留下哪些（保持骨架的顺序），几种条件取交集。
 * 日期按骨架里的提交时间在这里筛，不问 git；要问 git 的几项用 `matches`（搜索框那一项是说明文字
 * 或 hash 前缀，取并集），不看 `filter` 里的值——git 的结果回来之前，列表照上一次的结果显示。
 * `matches` 里缺席的一项就是不按它过滤，由调用方保证只放生效中的条件。
 * `now` 是 unix 秒，由调用方传入，便于测试。
 * `hideMerges`（Graph Options 的 No Merges）去掉有不止一个父提交的。它和别的条件一样只是从骨架里挑行：
 * 交给 git 的 `--no-merges` 不改写子提交的父提交，合并点两侧在骨架里就断了；在这里挑，图照常按完整的骨架算，
 * 合并提交两侧连虚线。
 */
export function applyFilter(
  skeleton: readonly CommitSkeleton[],
  filter: LogFilter,
  now: number,
  matches: Matches,
  hideMerges: boolean,
): string[] {
  const since = filter.date === undefined ? undefined : now - secondsOf(filter.date);
  const { text, author, path } = matches;
  return skeleton
    .filter((commit) => !hideMerges || commit.parents.length <= 1)
    .filter((commit) => since === undefined || commit.at >= since)
    .filter((commit) => text === undefined || matchesText(commit.hash, text))
    .filter((commit) => author === undefined || author.has(commit.hash))
    .filter((commit) => path === undefined || path.has(commit.hash))
    .map((commit) => commit.hash);
}

/** 存进 `viewState` 的写法。 */
const SAVED_DATE: Readonly<Record<DateRange, string>> = {
  [DateRange.Day]: "24h",
  [DateRange.Week]: "7d",
  [DateRange.Month]: "30d",
};

export function saveFilter(filter: LogFilter): unknown {
  return {
    ...(filter.branches === undefined ? {} : { branches: filter.branches.map(saveBranch) }),
    ...(filter.date === undefined ? {} : { date: SAVED_DATE[filter.date] }),
    ...(filter.text === undefined ? {} : { text: filter.text }),
    ...(filter.authors === undefined ? {} : { authors: filter.authors.map(saveAuthor) }),
    ...(filter.path === undefined ? {} : { path: filter.path }),
  };
}

/** 读回存下的过滤条件。认不出的一项当作没有，不报错（旧版本存的、被改坏的）。 */
export function restoreFilter(saved: unknown): LogFilter {
  if (typeof saved !== "object" || saved === null) return {};
  const savedDate = Reflect.get(saved, "date");
  const date = Object.values(DateRange).find((range) => SAVED_DATE[range] === savedDate);
  const text = Reflect.get(saved, "text");
  const authors = restoreAuthors(Reflect.get(saved, "authors"));
  const path = Reflect.get(saved, "path");
  const branches = restoreBranches(Reflect.get(saved, "branches"));
  return {
    ...(branches === undefined ? {} : { branches }),
    ...(date === undefined ? {} : { date }),
    ...(typeof text === "string" && text !== "" ? { text } : {}),
    ...(authors === undefined ? {} : { authors }),
    ...(typeof path === "string" && path !== "" ? { path } : {}),
  };
}

/** 存进 `viewState` 的写法。 */
const SAVED_BRANCH_KIND: Readonly<Record<BranchFilterKind, string>> = {
  [BranchFilterKind.Ref]: "ref",
  [BranchFilterKind.Local]: "local",
};

function saveBranch(branch: BranchFilter): unknown {
  switch (branch.kind) {
    case BranchFilterKind.Ref:
      return { kind: SAVED_BRANCH_KIND[branch.kind], ref: branch.ref, name: branch.name };
    case BranchFilterKind.Local:
      return { kind: SAVED_BRANCH_KIND[branch.kind] };
    default:
      return assertNever(branch, "saveBranch");
  }
}

function restoreBranches(saved: unknown): BranchFilter[] | undefined {
  if (!Array.isArray(saved)) return undefined;
  const branches = saved.flatMap((item): BranchFilter[] => {
    if (typeof item !== "object" || item === null) return [];
    const kind = Reflect.get(item, "kind");
    if (kind === SAVED_BRANCH_KIND[BranchFilterKind.Local])
      return [{ kind: BranchFilterKind.Local }];
    const ref = Reflect.get(item, "ref");
    const name = Reflect.get(item, "name");
    return kind === SAVED_BRANCH_KIND[BranchFilterKind.Ref] &&
      typeof ref === "string" &&
      typeof name === "string"
      ? [{ kind: BranchFilterKind.Ref, ref, name }]
      : [];
  });
  return branches.length === 0 ? undefined : branches;
}

function saveAuthor(author: PickedAuthor): unknown {
  return {
    name: author.name,
    me: author.me,
    contacts: author.contacts.map(({ name, email }) => ({ name, email })),
  };
}

function restoreAuthors(saved: unknown): PickedAuthor[] | undefined {
  if (!Array.isArray(saved)) return undefined;
  const authors = saved.flatMap((item): PickedAuthor[] => {
    if (typeof item !== "object" || item === null) return [];
    const name = Reflect.get(item, "name");
    const me = Reflect.get(item, "me");
    const contacts = restoreContacts(Reflect.get(item, "contacts"));
    return typeof name === "string" && typeof me === "boolean" && contacts !== undefined
      ? [{ name, me, contacts }]
      : [];
  });
  return authors.length === 0 ? undefined : authors;
}

function restoreContacts(saved: unknown): Contact[] | undefined {
  if (!Array.isArray(saved)) return undefined;
  const contacts = saved.flatMap((item): Contact[] => {
    if (typeof item !== "object" || item === null) return [];
    const name = Reflect.get(item, "name");
    const email = Reflect.get(item, "email");
    return typeof name === "string" && typeof email === "string" ? [{ name, email }] : [];
  });
  return contacts.length === 0 ? undefined : contacts;
}

/**
 * 作者条件交给 git 的身份：所有选中的人的每一对，去掉重复，排好序。
 * 排序让「选的顺序不同、人一样」得到同一个条件，页面不会因此重查。
 */
export function authorContacts(authors: readonly PickedAuthor[]): Contact[] {
  const byKey = new Map<string, Contact>();
  for (const { contacts } of authors) {
    for (const { name, email } of contacts) byKey.set(`${name}\0${email}`, { name, email });
  }
  return [...byKey].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, contact]) => contact);
}

/** 每个值最多这么多个字符，超了截断。 */
const MAX_VALUE_CHARS = 20;

/** 过滤栏按钮上的值：写出来的字，和悬停提示（全部值的完整写法）。 */
export interface FilterLabel {
  readonly text: string;
  readonly tooltip: string;
}

/**
 * 四个按钮共用的写法：第一个值，后面接 ` +N`（只有一个值时不接）。每个值最多 `MAX_VALUE_CHARS` 个字符
 * （按字符数，中文、emoji 算一个），超了截成前 19 个加 `…`。提示是全部值用 `, ` 隔开，不截断；
 * `full` 缺席时用 `values`（路径按钮上只写最后一段，提示里写完整路径）。
 */
export function filterLabel(
  values: readonly string[],
  full: readonly string[] = values,
): FilterLabel {
  const first = Array.from(values[0] ?? "");
  const shown =
    first.length > MAX_VALUE_CHARS
      ? `${first.slice(0, MAX_VALUE_CHARS - 1).join("")}…`
      : first.join("");
  return {
    text: values.length > 1 ? `${shown} +${values.length - 1}` : shown,
    tooltip: full.join(", "),
  };
}
