/**
 * `postMessage` 边界的运行时校验。
 *
 * ## 为什么非验不可
 *
 * 出错的来源不是攻击（webview 里跑的是我们自己打包的代码），是**版本错位**：
 * 扩展更新了、面板还开着上一版的页面。这时消息形状对不上，
 * 而没有校验的话表现是 `undefined` 一路流进 `spawn` 的参数数组，
 * 报一句 `spawn EINVAL`——与真正的原因隔着十万八千里。
 *
 * ## 为什么文件名是 `.guards.ts`
 *
 * `scripts/check-assertions.mjs` 对 `*.guards.ts` 豁免类型断言禁令。
 * 不过下面实际上一个断言都没用到：全部靠类型谓词收窄，`as` 一次都不需要。
 */

import {
  type CommandName,
  type CommandParams,
  CommitOrder,
  type Contact,
  DialogKind,
  DiffOpenMode,
  type DiffSide,
  DiffSideKind,
  type Generation,
  type InboundMessage,
  type MatchCondition,
  MatchKind,
  MessageKind,
  type PickedAuthor,
  PushTagMode,
} from "@dummy-git/shared";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asGeneration(value: unknown): Generation | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** 相对仓库根的路径。带 `..` 的段会走出仓库，拒收。 */
function asRelPath(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && !value.split(/[\\/]/).includes("..")
    ? value
    : undefined;
}

/**
 * diff 的一边。深验：`hash` 与 `path` 会拼进 `git cat-file` 的命令行，工作区路径会拼成磁盘路径。
 * hash 的格式（完整 40 / 64 位）在 URI 解析时再卡一次，这里只管类型、闭集，以及路径不能有 `..`。
 */
function asDiffSide(value: unknown): DiffSide | undefined {
  if (!isRecord(value)) return undefined;
  const path = asRelPath(value["path"]);
  if (path === undefined) return undefined;
  switch (value["kind"]) {
    case DiffSideKind.Revision: {
      const hash = value["hash"];
      return typeof hash === "string" ? { kind: DiffSideKind.Revision, hash, path } : undefined;
    }
    case DiffSideKind.Missing:
      return { kind: DiffSideKind.Missing, path };
    case DiffSideKind.WorkingTree:
      return { kind: DiffSideKind.WorkingTree, path };
    // 暂存区的一栏只由扩展构造（合并编辑器），页面不发。
    case DiffSideKind.Stage:
      return undefined;
    default:
      return undefined;
  }
}

function asDialogKind(value: unknown): DialogKind | undefined {
  switch (value) {
    case DialogKind.Push:
      return DialogKind.Push;
    case DialogKind.Reword:
      return DialogKind.Reword;
    case DialogKind.Rollback:
      return DialogKind.Rollback;
    case DialogKind.Stash:
      return DialogKind.Stash;
    default:
      return undefined;
  }
}

function asDiffOpenMode(value: unknown): DiffOpenMode | undefined {
  switch (value) {
    case DiffOpenMode.Open:
      return DiffOpenMode.Open;
    case DiffOpenMode.Follow:
      return DiffOpenMode.Follow;
    default:
      return undefined;
  }
}

function asPushTagMode(value: unknown): PushTagMode | undefined {
  switch (value) {
    case PushTagMode.All:
      return PushTagMode.All;
    case PushTagMode.Follow:
      return PushTagMode.Follow;
    default:
      return undefined;
  }
}

function asStringArray(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.every((item) => typeof item === "string") ? value : undefined;
}

/** 非空的（名字，邮箱）列表：空列表交给 git 会变成不过滤。 */
function asContacts(value: unknown): readonly Contact[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const contacts: Contact[] = [];
  for (const item of value) {
    if (!isRecord(item)) return undefined;
    const { name, email } = item;
    if (typeof name !== "string" || typeof email !== "string") return undefined;
    contacts.push({ name, email });
  }
  return contacts;
}

function asPickedAuthors(value: unknown): readonly PickedAuthor[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const authors: PickedAuthor[] = [];
  for (const item of value) {
    if (!isRecord(item)) return undefined;
    const { name, me } = item;
    const contacts = asContacts(item["contacts"]);
    if (typeof name !== "string" || typeof me !== "boolean" || contacts === undefined) {
      return undefined;
    }
    authors.push({ name, me, contacts });
  }
  return authors;
}

function asRelPaths(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const paths: string[] = [];
  for (const item of value) {
    const path = asRelPath(item);
    if (path === undefined) return undefined;
    paths.push(path);
  }
  return paths;
}

/**
 * 会进 git 命令行的短名（分支、远程）。空串和 `-` 开头会被当成选项。
 * 完整引用名走 `asRef`，不走这里。
 */
function asArgName(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && !value.startsWith("-")
    ? value
    : undefined;
}

function asArgNames(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const names: string[] = [];
  for (const item of value) {
    const name = asArgName(item);
    if (name === undefined) return undefined;
    names.push(name);
  }
  return names;
}

/** 一批文件：仓库和相对仓库根的路径，至少一个。 */
function asPathsTarget(
  raw: Record<string, unknown>,
): { repo: string; paths: readonly string[] } | undefined {
  const repo = raw["repo"];
  const paths = asRelPaths(raw["paths"]);
  return typeof repo === "string" && paths !== undefined && paths.length > 0
    ? { repo, paths }
    : undefined;
}

/** 工作区里的一个文件：相对仓库根的路径，带 `..` 的段会走出仓库，拒收。 */
function asFileTarget(raw: Record<string, unknown>): { repo: string; path: string } | undefined {
  const repo = raw["repo"];
  const path = asRelPath(raw["path"]);
  return typeof repo === "string" && path !== undefined ? { repo, path } : undefined;
}

function asBranchTarget(
  raw: Record<string, unknown>,
): { repo: string; branch: string } | undefined {
  const repo = raw["repo"];
  const branch = asArgName(raw["branch"]);
  return typeof repo === "string" && branch !== undefined ? { repo, branch } : undefined;
}

/** 远程分支的列表：每项是 `{ remote, branch }`。有一项不对就整条拒收。 */
function asRemoteBranches(
  value: unknown,
): readonly { readonly remote: string; readonly branch: string }[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const list: { readonly remote: string; readonly branch: string }[] = [];
  for (const item of value) {
    if (!isRecord(item)) return undefined;
    const remote = asArgName(item["remote"]);
    const branch = asArgName(item["branch"]);
    if (remote === undefined || branch === undefined) return undefined;
    list.push({ remote, branch });
  }
  return list;
}

/**
 * 会进 git 命令行的引用。只认 `refs/` 开头：`-` 开头的值会被当成选项。
 */
function asRef(value: unknown): string | undefined {
  return typeof value === "string" && value.startsWith("refs/") ? value : undefined;
}

/**
 * 一条提交的完整 hash。40 位是 SHA-1，64 位是 SHA-256。短 hash 可能对上别的提交，不收。
 * 十六进制不会被 git 当成选项。
 */
function asCommit(value: unknown): string | undefined {
  return typeof value === "string" && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i.test(value)
    ? value
    : undefined;
}

function asCommitList(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const hashes: string[] = [];
  for (const item of value) {
    const hash = asCommit(item);
    if (hash === undefined) return undefined;
    hashes.push(hash);
  }
  return hashes;
}

/** 仓库、起点、显示名。起点由调用方决定认引用还是也认 hash。 */
function asNamedStart(
  raw: Record<string, unknown>,
  start: string | undefined,
): { repo: string; start: string; startName: string } | undefined {
  const repo = raw["repo"];
  const startName = raw["startName"];
  return typeof repo === "string" &&
    start !== undefined &&
    typeof startName === "string" &&
    startName !== ""
    ? { repo, start, startName }
    : undefined;
}

function asRefTarget(
  raw: Record<string, unknown>,
): { repo: string; start: string; startName: string } | undefined {
  return asNamedStart(raw, asRef(raw["start"]));
}

/** 变基的起点：分支的完整引用，或一条提交的完整 hash。 */
function asRebaseTarget(
  raw: Record<string, unknown>,
): { repo: string; start: string; startName: string } | undefined {
  return asNamedStart(raw, asRef(raw["start"]) ?? asCommit(raw["start"]));
}

/** 摘、撤一串提交：仓库和完整 hash 的列表，至少一个，每个都要是完整 hash。 */
function asCommitsTarget(
  raw: Record<string, unknown>,
): { repo: string; hashes: readonly string[] } | undefined {
  const repo = raw["repo"];
  const hashes = asCommitList(raw["hashes"]);
  return typeof repo === "string" && hashes !== undefined && hashes.length > 0
    ? { repo, hashes }
    : undefined;
}

/** 一条提交：仓库和完整 hash。 */
function asCommitTarget(raw: Record<string, unknown>): { repo: string; hash: string } | undefined {
  const repo = raw["repo"];
  const hash = asCommit(raw["hash"]);
  return typeof repo === "string" && hash !== undefined ? { repo, hash } : undefined;
}

function asCommitOrder(value: unknown): CommitOrder | undefined {
  switch (value) {
    case CommitOrder.Date:
      return CommitOrder.Date;
    case CommitOrder.Topo:
      return CommitOrder.Topo;
    default:
      return undefined;
  }
}

/** `getSkeleton`：仓库、排序，外加可选的分支（同 `branchParams`）与 `firstParent`（给了就必须是布尔值）。 */
function skeletonParams(raw: Record<string, unknown>):
  | {
      repo: string;
      order: CommitOrder;
      branches?: readonly string[];
      firstParent?: boolean;
    }
  | undefined {
  const order = asCommitOrder(raw["order"]);
  const rest = branchParams(raw);
  const firstParent = raw["firstParent"];
  if (order === undefined || rest === undefined) return undefined;
  if (firstParent !== undefined && typeof firstParent !== "boolean") return undefined;
  return {
    ...rest,
    order,
    ...(firstParent === undefined ? {} : { firstParent }),
  };
}

/** `getHeadBases`（`getSkeleton` 也用）：仓库，外加可选的分支（给了就必须非空）。 */
function branchParams(
  raw: Record<string, unknown>,
): { repo: string; branches?: readonly string[] } | undefined {
  const repo = raw["repo"];
  const branches = raw["branches"];
  if (typeof repo !== "string") return undefined;
  if (branches === undefined) return { repo };
  // 会进 git 的命令行：只认完整引用名，`-` 开头的值不能被当成选项。
  const refs = asStringArray(branches);
  return refs !== undefined && refs.length > 0 && refs.every((ref) => ref.startsWith("refs/"))
    ? { repo, branches: refs }
    : undefined;
}

/**
 * 每条命令怎么把 `unknown` 变成它的参数类型。
 *
 * **与 `Commands` 是两张表，但回答的是两个不同的问题**：`Commands` 说
 * 「参数的类型是什么」，这里说「一个运行时的值是不是那个类型」。
 * TypeScript 无法从类型推出校验器（类型不在运行时存在），所以这份重复是必要的，
 * 不是「同一个问题被回答两次」。
 *
 * `satisfies` 保证这张表**每条命令都有**，漏一条编译不过——
 * 与 `defineHandlers` 同一个思路：完整性由编译器管，不靠记性。
 */
const PARAM_GUARDS = {
  // 没有参数。仍然要有一条守卫——表必须是完整的，`satisfies` 才拦得住漏写。
  getRepositories: () => ({}),
  getSkeleton: skeletonParams,
  getHeadBases: branchParams,
  getIdentity: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    return typeof repo === "string" ? { repo } : undefined;
  },
  getCommitDetails: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    const hashes = asCommitList(raw["hashes"]);
    return typeof repo === "string" && hashes !== undefined ? { repo, hashes } : undefined;
  },
  getRefs: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    return typeof repo === "string" ? { repo } : undefined;
  },
  openDiff: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    const left = asDiffSide(raw["left"]);
    const right = asDiffSide(raw["right"]);
    const mode = asDiffOpenMode(raw["mode"]);
    return typeof repo === "string" &&
      left !== undefined &&
      right !== undefined &&
      mode !== undefined
      ? { repo, left, right, mode }
      : undefined;
  },
  getCommitFiles: asCommitTarget,
  getStashes: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    return typeof repo === "string" ? { repo } : undefined;
  },
  applyStash: asCommitTarget,
  applyStashFiles: (raw: Record<string, unknown>) => {
    const target = asCommitTarget(raw);
    const paths = asRelPaths(raw["paths"]);
    const untracked = asRelPaths(raw["untracked"]);
    return target !== undefined &&
      paths !== undefined &&
      untracked !== undefined &&
      paths.length + untracked.length > 0
      ? { ...target, paths, untracked }
      : undefined;
  },
  popStash: asCommitTarget,
  dropStash: asCommitTarget,
  renameStash: asCommitTarget,
  matchCommits: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    const hashes = asStringArray(raw["hashes"]);
    const condition = parseMatchCondition(raw["condition"]);
    return typeof repo === "string" && hashes !== undefined && condition !== undefined
      ? { repo, hashes, condition }
      : undefined;
  },
  pickPath: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    return typeof repo === "string" ? { repo } : undefined;
  },
  pickAuthor: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    const hashes = asStringArray(raw["hashes"]);
    const selected = asPickedAuthors(raw["selected"]);
    return typeof repo === "string" && hashes !== undefined && selected !== undefined
      ? { repo, hashes, selected }
      : undefined;
  },
  resetTo: asCommitTarget,
  markResolved: asPathsTarget,
  removeConflictFile: asPathsTarget,
  resolveDeletion: asFileTarget,
  addUntracked: asPathsTarget,
  deleteUntracked: asPathsTarget,
  openFile: asFileTarget,
  openMergeEditor: asFileTarget,
  openPushDialog: asBranchTarget,
  openRewordDialog: asCommitTarget,
  openRollbackDialog: asPathsTarget,
  openStashDialog: asPathsTarget,
  reword: (raw: Record<string, unknown>) => {
    const target = asCommitTarget(raw);
    const message = raw["message"];
    return target !== undefined && typeof message === "string" ? { ...target, message } : undefined;
  },
  closeDialog: (raw: Record<string, unknown>) => {
    const dialog = asDialogKind(raw["dialog"]);
    return dialog === undefined ? undefined : { dialog };
  },
  reportError: (raw: Record<string, unknown>) => {
    const message = raw["message"];
    const stack = raw["stack"];
    return typeof message === "string" && typeof stack === "string"
      ? { message, stack }
      : undefined;
  },
  copyText: (raw: Record<string, unknown>) => {
    const text = raw["text"];
    return typeof text === "string" ? { text } : undefined;
  },
  pick: (raw: Record<string, unknown>) => {
    const title = raw["title"];
    const items = asStringArray(raw["items"]);
    return typeof title === "string" && items !== undefined ? { title, items } : undefined;
  },
  pickMany: (raw: Record<string, unknown>) => {
    const title = raw["title"];
    const items = asStringArray(raw["items"]);
    const picked = raw["picked"];
    return typeof title === "string" &&
      items !== undefined &&
      Array.isArray(picked) &&
      picked.every((index) => typeof index === "number")
      ? { title, items, picked }
      : undefined;
  },
  getStatus: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    return typeof repo === "string" ? { repo } : undefined;
  },
  getOperation: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    return typeof repo === "string" ? { repo } : undefined;
  },
  continueOperation: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    const message = raw["message"];
    return typeof repo === "string" && typeof message === "string" ? { repo, message } : undefined;
  },
  abortOperation: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    return typeof repo === "string" ? { repo } : undefined;
  },
  commit: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    const message = raw["message"];
    const paths = asRelPaths(raw["paths"]);
    // 空列表会让 `commit --only` 提交整个暂存区：在这里拒绝。
    return typeof repo === "string" &&
      typeof message === "string" &&
      paths !== undefined &&
      paths.length > 0
      ? { repo, message, paths }
      : undefined;
  },
  checkout: asBranchTarget,
  checkoutRemote: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    const remote = asArgName(raw["remote"]);
    const branch = asArgName(raw["branch"]);
    return typeof repo === "string" && remote !== undefined && branch !== undefined
      ? { repo, remote, branch }
      : undefined;
  },
  newBranch: asRebaseTarget,
  renameBranch: asBranchTarget,
  deleteBranches: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    const local = asArgNames(raw["local"]);
    const remote = asRemoteBranches(raw["remote"]);
    return typeof repo === "string" &&
      local !== undefined &&
      remote !== undefined &&
      local.length + remote.length > 0
      ? { repo, local, remote }
      : undefined;
  },
  getPushTarget: asBranchTarget,
  getOutgoingCommits: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    const branch = asArgName(raw["branch"]);
    const remote = asArgName(raw["remote"]);
    const remoteBranch = asArgName(raw["remoteBranch"]);
    return typeof repo === "string" &&
      branch !== undefined &&
      remote !== undefined &&
      remoteBranch !== undefined
      ? { repo, branch, remote, remoteBranch }
      : undefined;
  },
  push: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    const branch = asArgName(raw["branch"]);
    const remote = asArgName(raw["remote"]);
    const remoteBranch = asArgName(raw["remoteBranch"]);
    const force = raw["force"];
    const remoteUrl = raw["remoteUrl"];
    const tags = raw["tags"] === undefined ? undefined : asPushTagMode(raw["tags"]);
    if (
      typeof repo !== "string" ||
      branch === undefined ||
      remote === undefined ||
      remoteBranch === undefined ||
      typeof force !== "boolean" ||
      (remoteUrl !== undefined && typeof remoteUrl !== "string") ||
      (raw["tags"] !== undefined && tags === undefined)
    ) {
      return undefined;
    }
    return {
      repo,
      branch,
      remote,
      remoteBranch,
      force,
      ...(remoteUrl === undefined ? {} : { remoteUrl }),
      ...(tags === undefined ? {} : { tags }),
    };
  },
  update: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    const branches = asArgNames(raw["branches"]);
    return typeof repo === "string" && branches !== undefined && branches.length > 0
      ? { repo, branches }
      : undefined;
  },
  merge: asRefTarget,
  rebase: asRebaseTarget,
  cherryPick: asCommitsTarget,
  revert: asCommitsTarget,
  fetch: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    return typeof repo === "string" ? { repo } : undefined;
  },
  rollback: asPathsTarget,
  stash: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    const paths = asRelPaths(raw["paths"]);
    if (typeof repo !== "string" || paths === undefined) return undefined;
    const message = raw["message"];
    if (message === undefined) return { repo, paths };
    return typeof message === "string" ? { repo, paths, message } : undefined;
  },
  amend: (raw: Record<string, unknown>) => {
    const repo = raw["repo"];
    const message = raw["message"];
    const paths = asRelPaths(raw["paths"]);
    return typeof repo === "string" && typeof message === "string" && paths !== undefined
      ? { repo, message, paths }
      : undefined;
  },
} satisfies { [K in CommandName]: (raw: Record<string, unknown>) => CommandParams<K> | undefined };

/** 命令名是不是协议表里的。**这是「不存在游离命令」在运行时的那一半。** */
function isCommandName(value: unknown): value is CommandName {
  return typeof value === "string" && Object.hasOwn(PARAM_GUARDS, value);
}

/** 按命令名校验参数。命令名已经收窄过，所以这里能精确到具体那条命令的形状。 */
export function parseParams<K extends CommandName>(
  command: K,
  raw: unknown,
): CommandParams<K> | undefined {
  if (!isRecord(raw)) return undefined;
  return PARAM_GUARDS[command](raw);
}

export enum InboundKind {
  /** 合法的消息。 */
  Message = "message",
  /** 读得出代号与 id，但命令名或参数不合法。 */
  Rejected = "rejected",
}

export type Inbound =
  | { readonly kind: InboundKind.Message; readonly message: InboundMessage }
  | {
      readonly kind: InboundKind.Rejected;
      readonly generation: Generation;
      readonly id: number;
      readonly reason: string;
    };

/**
 * 校验整个信封。
 *
 * - 返回 `undefined`：连代号或 id 都读不出，**回不了**，只能丢弃并记日志。
 * - `Rejected`：代号与 id 都在，只是命令名或参数不对（比如 webview 与扩展宿主版本不一致：
 *   webview 已是新构建、扩展宿主还没重新加载）。**能回就必须回一个错误**——
 *   「每条请求恰好回一次」是不设超时的前提，丢掉它前端就永远等下去。
 */
export function parseInbound(raw: unknown): Inbound | undefined {
  if (!isRecord(raw)) return undefined;

  const generation = asGeneration(raw["generation"]);
  if (generation === undefined) return undefined;

  if (raw["kind"] === MessageKind.Ready) {
    return { kind: InboundKind.Message, message: { kind: MessageKind.Ready, generation } };
  }

  if (raw["kind"] === MessageKind.Request) {
    const id = raw["id"];
    if (typeof id !== "number" || !Number.isInteger(id)) return undefined;
    const command = raw["command"];
    if (!isCommandName(command)) {
      return {
        kind: InboundKind.Rejected,
        generation,
        id,
        reason: `unknown command ${JSON.stringify(command)}`,
      };
    }

    const params = parseParams(command, raw["params"]);
    if (params === undefined) {
      return {
        kind: InboundKind.Rejected,
        generation,
        id,
        reason: `invalid params for ${command}`,
      };
    }

    return {
      kind: InboundKind.Message,
      message: { kind: MessageKind.Request, generation, id, command, params },
    };
  }

  return undefined;
}

/** Log 过滤的条件：带 `kind` 的联合，按 `kind` 校验各自的字段。 */
function parseMatchCondition(raw: unknown): MatchCondition | undefined {
  if (!isRecord(raw)) return undefined;
  switch (raw["kind"]) {
    case MatchKind.Text: {
      const text = raw["text"];
      return typeof text === "string" ? { kind: MatchKind.Text, text } : undefined;
    }
    case MatchKind.Author: {
      const contacts = asContacts(raw["contacts"]);
      return contacts === undefined ? undefined : { kind: MatchKind.Author, contacts };
    }
    case MatchKind.Path: {
      const path = asRelPath(raw["path"]);
      return path === undefined ? undefined : { kind: MatchKind.Path, path };
    }
    default:
      return undefined;
  }
}
