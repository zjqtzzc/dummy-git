/**
 * `git log` 的命令与解析。**两个查询**：骨架整份取来画图（`skeletonArgs`），详情按 hash 按需取，显示用。
 *
 * 命令行与解析代码**必须放在同一个文件里**：`--format` 声明有几个字段、
 * 解析按几个字段切，这是一份契约的两半。分开放两个文件，改一边忘了另一边就静默错位，
 * 而且错位之后每个字段都还是「一个字符串」，类型上完全合法，只有显示出来才看得出不对。
 *
 * 两个查询也放在一起，因为它们共用记录分隔符与「跳过 git 加的换行」这些格式知识——
 * 拆开就要复制常量，那正是漂移的开始。
 */
import {
  assertNever,
  type Commit,
  CommitOrder,
  type CommitSkeleton,
  type MatchCondition,
  MatchKind,
  type Signature,
} from "@dummy-git/shared";
import { GitParseError } from "./errors.js";
import { decode, split } from "./scan.js";

const NUL = 0x00;
const LF = 0x0a;
const CR = 0x0d;

/**
 * 记录分隔符。
 *
 * 用 `\0\0\x01` 而不是换行：提交消息可以包含**任何字符，包括换行**，
 * 所以「按行切记录」从根上就是错的。而 `\0` 不可能出现在提交消息里
 * （git 的对象格式本身不允许），所以不用赌、不用正则、不用为解析牺牲功能。
 *
 * 别的分法各有代价：换行分字段只能靠正则 + 字段顺序固定来解析；
 * 随机魔法字符串是在赌；用换行分记录则列表里只能拿单行 subject，完整消息要再查一次 git。
 *
 * `\x01` 单独出现是合法的（fixture 里就有一条这样的提交），
 * 只有紧跟在两个 `\0` 之后才构成分隔符。
 */
const RECORD_SEP = Buffer.from([0x00, 0x00, 0x01]);

/** 一条切好的记录：解码后的字段，外加一个带足现场信息的报错构造器。 */
interface LogRecord {
  readonly fields: readonly string[];
  readonly fail: (detail: string) => GitParseError;
}

/**
 * 切记录、切字段、校验字段数。两个查询共用。
 *
 * 字段数是**唯一的校验点**，也是 `\0\0\x01` 这个记录分隔符存在的意义：
 * 有记录边界才能验字段数对不对。数不对说明 format 与解析脱节，或 git 换了输出格式——
 * 继续解析只会把错位的值当成正确的值发出去。
 */
function splitRecords(stdout: Buffer, parser: string, fieldCount: number): LogRecord[] {
  const records: LogRecord[] = [];

  for (const [index, rawRecord] of split(stdout, RECORD_SEP).entries()) {
    // git 在每条 --format 记录后面自己加一个换行，它落在下一条的开头。
    let start = rawRecord.start;
    while (start < rawRecord.end && (stdout[start] === LF || stdout[start] === CR)) start++;
    // 整段输出以 `\0\0\x01\n` 结束，最后那个换行会被切成一条空记录。
    if (start >= rawRecord.end) continue;

    const range = { start, end: rawRecord.end };
    const fail = (detail: string): GitParseError =>
      new GitParseError({ parser, recordIndex: index, detail, buf: stdout, range });

    const fields = split(stdout, NUL, start, rawRecord.end).map((field) => decode(stdout, field));
    if (fields.length !== fieldCount) {
      throw fail(`期望 ${fieldCount} 个字段，实际 ${fields.length} 个`);
    }
    records.push({ fields, fail });
  }

  return records;
}

function at(record: LogRecord, position: number): string {
  const value = record.fields[position];
  // 上面刚验过字段数，走不到这里；写出来是因为 noUncheckedIndexedAccess 要求，
  // 而且真走到了也不该拿别的值顶替——那正是「静默错位」本身。
  if (value === undefined) throw record.fail(`缺少第 ${position} 个字段`);
  return value;
}

/**
 * 父提交列表。
 *
 * 根提交的 `%P` 是**空字符串**，而 `"".split(" ")` 得到的是 `[""]`——
 * 那会凭空造出一个 hash 为空串的假父提交，画图时表现成一条通向图外的线，
 * 不报任何错。必须显式判空。
 */
function parseParents(raw: string): string[] {
  return raw === "" ? [] : raw.split(" ");
}

function parseTimestamp(record: LogRecord, raw: string, label: string): number {
  const seconds = Number(raw);
  if (!Number.isFinite(seconds)) throw record.fail(`${label}不是数字：${raw}`);
  return seconds;
}

/**
 * 所有 `git log` 查询共用的前缀。
 *
 * `-c log.showSignature=false`：用户在 `~/.gitconfig` 里设了
 * `log.showSignature = true`（用 GPG/SSH 签名的人常设），git 会在**每条**提交前
 * 插入一行签名验证结果，把 `--format` 的输出整个顶歪。实测（空 format 也照样污染）：
 * `Good "git" signature for a@b.c with ED25519 key SHA256:…`
 * 这种 bug 只在特定用户机器上出现，本地永远复现不了。
 *
 * 由 `nameStatus.ts` 一并引用——它也是一条 `git log` 查询，同样会被污染。
 */
export const LOG_PREFIX = ["-c", "log.showSignature=false", "log"];

// ────────────────────────────── 骨架 ──────────────────────────────

const SKELETON_FORMAT = "%H%x00%P%x00%ct%x00%x00%x01";

const SK_HASH = 0;
const SK_PARENTS = 1;
const SK_TIME = 2;
const SK_FIELD_COUNT = 3;

/**
 * 骨架从哪里往下走、怎么排。以后 `--first-parent` 这类遍历选项也加在这里。
 */
export interface SkeletonOptions {
  /** 只走这几个分支（完整引用名，`refs/heads/x` 或 `refs/remotes/origin/x`，非空）。缺席时走 HEAD 与全部分支、远程、标签。 */
  readonly branches?: readonly string[];
  /** 排序；缺席按提交时间。 */
  readonly order?: CommitOrder;
  /** 只沿第一父提交往下走（--first-parent）。 */
  readonly firstParent?: boolean;
}

/** 排序 → git 的参数。两种都保证父提交排在子提交之后，图的行号才对得上。 */
const ORDER_FLAG: Readonly<Record<CommitOrder, string>> = {
  [CommitOrder.Date]: "--date-order",
  [CommitOrder.Topo]: "--topo-order",
};

/**
 * 骨架：最多 `limit` 条，只取画图必需的三个字段。
 *
 * ## 为什么不是 `--all`
 *
 * `--all` 会把 **stash 及其内部实现提交**一并列进来。实测（两条提交 + 一次 stash）：
 *
 * ```
 * $ git log --all --oneline
 * a311794 正常提交2
 * af844da WIP on master: a311794 正常提交2      ← stash 提交
 * bc1cc64 正常提交1
 * a3baced index on master: a311794 正常提交2    ← stash 的**内部 index 提交**
 * ```
 *
 * 用户只要 stash 过一次，提交列表就凭空多两条，其中 `index on master`
 * 是 git stash 的内部实现细节，完全不该出现在界面上。
 *
 * `HEAD` 加显式三件套 `--branches --remotes --tags` 等价于 `--all`，但不带 index 与 stash 那些提交。
 *
 * 默认 `--date-order`：按提交时间排，与 `CommitSkeleton.at` 一致。
 *
 * 只取画图要的三个字段：带上作者与消息，输出要大一倍多，画图却用不到。
 */
export function skeletonArgs(limit: number, options: SkeletonOptions = {}): string[] {
  const starts =
    options.branches === undefined
      ? ["HEAD", "--branches", "--remotes", "--tags"]
      : options.branches;
  return [
    ...LOG_PREFIX,
    `--format=${SKELETON_FORMAT}`,
    `--max-count=${limit}`,
    ...starts,
    ORDER_FLAG[options.order ?? CommitOrder.Date],
    ...(options.firstParent === true ? ["--first-parent"] : []),
    // 起点之后明确结束「版本」部分：分支名永远不会被当成路径。
    "--",
  ];
}

/**
 * 骨架里从 HEAD 能走到的最上面那几条（`getHeadBases`）。骨架的起点里有 HEAD 时就是 HEAD 本身；
 * 只走几个分支时是 HEAD 与它们的全部合并基点：这些分支的祖先里 HEAD 也包含的，正好是这几条往下的全部。
 * 一条 `merge-base --all HEAD <分支…>` 就够：随机提交图（60 条提交、HEAD 与 1～3 个分支，300 组，git 2.43）上，
 * 它算出的基点往下走到的集合，总是等于「HEAD 的祖先」与「各分支祖先的并集」的交集。
 */
export function headBasesArgs(options: SkeletonOptions = {}): string[] {
  return ["merge-base", "--all", "HEAD", ...(options.branches ?? ["HEAD"])];
}

export function parseSkeleton(stdout: Buffer): CommitSkeleton[] {
  return splitRecords(stdout, "parseSkeleton", SK_FIELD_COUNT).map((record) => ({
    hash: at(record, SK_HASH),
    parents: parseParents(at(record, SK_PARENTS)),
    at: parseTimestamp(record, at(record, SK_TIME), "提交时间"),
  }));
}

// ────────────────────────────── 详情 ──────────────────────────────

/**
 * `%aN`/`%aE` 是大写：走 **mailmap**（把同一个人的多个邮箱归一），
 * `%an`/`%ae` 才是提交里的原始值。需求明确要求走 mailmap——
 * 不归一的话，按作者过滤时一个人会被拆成好几个。
 */
const LOG_FORMAT = "%H%x00%P%x00%aN%x00%aE%x00%at%x00%cN%x00%cE%x00%ct%x00%B%x00%x00%x01";

const HASH = 0;
const PARENTS = 1;
const AUTHOR_NAME = 2;
const AUTHOR_EMAIL = 3;
const AUTHOR_DATE = 4;
const COMMITTER_NAME = 5;
const COMMITTER_EMAIL = 6;
const COMMITTER_DATE = 7;
const MESSAGE = 8;
const FIELD_COUNT = 9;

/** 一条要喂 stdin 的命令：参数与输入必须一起给，分开就可能忘掉输入。 */
export interface StdinCommand {
  readonly args: string[];
  readonly input: string;
}

/**
 * 按 hash 取详情。
 *
 * `--no-walk`：只输出给定的这些提交，**不遍历它们的历史**。
 * `--stdin`：hash 列表从标准输入读——命令行长度有上限，几百个 hash 就可能超。
 *
 * 返回值把 `args` 与 `input` 绑在一起：`GitCli` 的 stdin 是可选参数，
 * 忘了传的话 git 读到立刻 EOF、返回空结果而**不报错**。
 * 绑成一个值，就没有「忘了传」这种用法。
 */
export function detailsArgs(hashes: readonly string[]): StdinCommand {
  return {
    args: [...LOG_PREFIX, `--format=${LOG_FORMAT}`, "--no-walk", "--stdin"],
    input: stdinOf(hashes),
  };
}

/**
 * 推到 `remote/remoteBranch` 会带上的提交，最新的在前，最多 `limit` 条（推送对话框）。
 *
 * 远程分支已有本地记录：本地分支有、它没有的（`<分支> --not <远程分支>`）。
 * 还没有：本地分支有、那个远程的所有分支都没有的（`--remotes=<远程>`）。
 * 都写成完整引用名，免得和同名 tag 混淆；`--` 收尾，引用名不会被当成路径。
 */
export function outgoingArgs(
  limit: number,
  branch: string,
  remote: string,
  remoteBranch: string | undefined,
): string[] {
  const known =
    remoteBranch === undefined
      ? [`--remotes=${remote}`]
      : [`refs/remotes/${remote}/${remoteBranch}`];
  return [
    ...LOG_PREFIX,
    `--format=${LOG_FORMAT}`,
    `--max-count=${limit}`,
    `refs/heads/${branch}`,
    "--not",
    ...known,
    "--",
  ];
}

/** 按条件筛提交的命令：命令行、输入与怎么读它的输出绑在一起，三种条件的输出格式不一样。 */
export interface MatchCommand extends StdinCommand {
  readonly parse: (stdout: Buffer) => string[];
}

/**
 * 在给定的提交里按条件筛：只输出命中的 hash。
 *
 * 只看喂进去的这些（`--stdin`），不顺着父提交走，仓库再大也最多检查这么多条。
 */
export function matchArgs(hashes: readonly string[], condition: MatchCondition): MatchCommand {
  switch (condition.kind) {
    case MatchKind.Text:
      return logMatch(hashes, ["-i", `--grep=${condition.text}`]);
    case MatchKind.Author:
      // git 拿 `--author` 去比作者的「名字 <邮箱>」（走过 mailmap），邮箱为空时是 `名字 <>`。
      // 多个 `--author` 之间是「或」（git 2.43 实测）。
      // `-F` 下是「包含」：`Bob <b@x>` 也会命中 `JimBob <b@x>`，名字与邮箱同时撞上的极少，接受。
      return logMatch(
        hashes,
        condition.contacts.map(({ name, email }) => `--author=${name} <${email}>`),
      );
    case MatchKind.Path:
      return pathMatch(hashes, condition.path);
    default:
      return assertNever(condition, "matchArgs");
  }
}

/**
 * 说明文字与作者：`log --no-walk --stdin`（同 `detailsArgs`）加上条件，一行一个命中的 hash。
 * 一律 `-F`（按普通文字）：说明里的 `a.b`、名字里的 `.` 都不被当成正则。
 */
function logMatch(hashes: readonly string[], condition: readonly string[]): MatchCommand {
  return {
    args: [
      // `--author` 比的是走过 mailmap 的「名字 <邮箱>」（git 2.25、2.43 实测），和列表显示的作者、
      // User 列出来的作者是同一个人。用户可能在配置里关掉 `log.mailmap`，这里写死，三处才对得上。
      "-c",
      "log.mailmap=true",
      ...LOG_PREFIX,
      "--format=%H",
      "--no-walk",
      "--stdin",
      "-F",
      ...condition,
    ],
    input: stdinOf(hashes),
    parse: parseHashes,
  };
}

/**
 * 路径：`diff-tree --stdin -m -r --root` 把每条提交和它的每个父提交比，只比这个路径下的。
 *
 * 不用 `log --no-walk -- <路径>`：git 2.55 起 `--no-walk` 不再看路径，给的提交全部输出。
 *
 * 命中的规则同 `git log -- <路径>`：普通提交在这个路径下有改动；合并提交和**每个**父提交比都有改动
 * （和某一边一样，就是原样带过来的，不算）；根提交（`--root`，和空树比）这个路径下有东西。
 * 所以要 `-m`（每个父提交各比一次），不用 `-c`：`-c` 按单个文件看，目录下 A 文件来自一边、B 文件来自另一边时
 * 一个文件都不列，按目录看却和两边都不一样。`-r` 也不能省：不展开的话只比到最上面一层目录，
 * 同一目录下别的文件改了也会算成命中。
 *
 * `:(literal)`：路径里的 `*`、`?` 不当通配符。`--` 之后只能是路径。
 */
function pathMatch(hashes: readonly string[], path: string): MatchCommand {
  return {
    args: [
      "diff-tree",
      "--stdin",
      "-z",
      "-m",
      "-r",
      "--root",
      "--name-only",
      `--format=${PATH_MATCH_HEADER}%H %P`,
      "--",
      `:(literal)${path}`,
    ],
    input: stdinOf(hashes),
    parse: parsePathMatches,
  };
}

/** `pathMatch` 输出里每段的开头，后面是 `<hash> <父提交…>`。文件名都以要筛的路径开头，不会以它开头。 */
const PATH_MATCH_HEADER = "\x01";

/**
 * `pathMatch` 的输出：和某个父提交比出差异才有一段，段头 `\x01<hash> <父提交…>` 后面是有差异的文件名，都以 NUL 结尾。
 * 没有差异的不出段头，所以一条提交的段数等于它的父提交数（根提交算一个）就是命中。
 */
function parsePathMatches(stdout: Buffer): string[] {
  const parentCount = new Map<string, number>();
  const changedCount = new Map<string, number>();
  for (const token of stdout.toString("utf8").split("\0")) {
    if (!token.startsWith(PATH_MATCH_HEADER)) continue;
    const [hash = "", ...parents] = token
      .slice(PATH_MATCH_HEADER.length)
      .split(" ")
      .filter((part) => part !== "");
    parentCount.set(hash, Math.max(parents.length, 1));
    changedCount.set(hash, (changedCount.get(hash) ?? 0) + 1);
  }
  return [...changedCount].flatMap(([hash, count]) =>
    count === parentCount.get(hash) ? [hash] : [],
  );
}

/**
 * 给定提交的作者（User 按钮的列表）：一行一条，名字与邮箱之间 NUL。
 * 走 mailmap（`%aN` / `%aE`），同列表显示的作者：同一个人的几个邮箱合成一项，`--author` 也按 mailmap 比，列出来的才选得中。
 */
export function authorsArgs(hashes: readonly string[]): StdinCommand {
  return {
    args: [...LOG_PREFIX, "--format=%aN%x00%aE", "--no-walk", "--stdin"],
    input: stdinOf(hashes),
  };
}

/** `authorsArgs` 的输出 → 每人几条，按条数从多到少，一样多的按名字。 */
export function parseAuthors(stdout: Buffer): AuthorCount[] {
  const counts = new Map<string, AuthorCount>();
  for (const line of stdout.toString("utf8").split("\n")) {
    if (line === "") continue;
    const [name = "", email = ""] = line.split("\0");
    const key = `${name}\0${email}`;
    const known = counts.get(key);
    counts.set(key, { name, email, count: (known?.count ?? 0) + 1 });
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

export interface AuthorCount {
  readonly name: string;
  readonly email: string;
  readonly count: number;
}

function stdinOf(hashes: readonly string[]): string {
  return hashes.length === 0 ? "" : `${hashes.join("\n")}\n`;
}

/** `matchArgs` 的输出：一行一个 hash。 */
export function parseHashes(stdout: Buffer): string[] {
  return stdout
    .toString("utf8")
    .split("\n")
    .filter((line) => line !== "");
}

export function parseLog(stdout: Buffer): Commit[] {
  return splitRecords(stdout, "parseLog", FIELD_COUNT).map((record) => {
    const author: Signature = {
      name: at(record, AUTHOR_NAME),
      email: at(record, AUTHOR_EMAIL),
      at: parseTimestamp(record, at(record, AUTHOR_DATE), "作者时间"),
    };
    const committer: Signature = {
      name: at(record, COMMITTER_NAME),
      email: at(record, COMMITTER_EMAIL),
      at: parseTimestamp(record, at(record, COMMITTER_DATE), "提交时间"),
    };
    return {
      hash: at(record, HASH),
      parents: parseParents(at(record, PARENTS)),
      author,
      committer,
      // 剥掉结尾换行：`%B` 的结尾换行数量是 0/1/3 不等（取决于提交时的 cleanup 设置），
      // 留着的话每个用到 message 的地方都得各自规范化，迟早写得不一致。
      // 这是数据层唯一的规范化动作，其余一律原样。
      message: at(record, MESSAGE).replace(/\n+$/, ""),
    };
  });
}
