import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CommitOrder, type MatchCondition, MatchKind } from "@dummy-git/shared";
import { afterEach, describe, expect, it } from "vitest";
import { cleanupTempRepos, cli, git, makeTempRepo } from "../../../__tests__/support.js";
import { getIdentity } from "../identity.js";
import { getHeadBases, getSkeleton, listAuthors, matchCommits } from "../log.js";
import { listPaths } from "../paths.js";

afterEach(cleanupTempRepos);

const text = (value: string): MatchCondition => ({ kind: MatchKind.Text, text: value });

describe("matchCommits", () => {
  /** 四条提交，从旧到新。返回从新到旧的 hash（同骨架的顺序）与按说明查 hash 的表。 */
  const scene = () => {
    const repo = makeTempRepo("match");
    for (const message of ["Fix Login", "add a.b feature", "fix logout", "unrelated"]) {
      git(repo, ["commit", "-q", "--allow-empty", "-m", message]);
    }
    const hashes = git(repo, ["log", "--format=%H"]).trim().split("\n");
    const bySubject = new Map(
      git(repo, ["log", "--format=%s%x00%H"])
        .trim()
        .split("\n")
        .map((line) => {
          const [subject = "", hash = ""] = line.split("\0");
          return [subject, hash];
        }),
    );
    return { repo, hashes, bySubject };
  };

  it("不分大小写", async () => {
    const { repo, hashes, bySubject } = scene();
    const found = await matchCommits.execute(cli, repo, hashes, text("FIX"));
    expect(new Set(found)).toEqual(
      new Set([bySubject.get("Fix Login"), bySubject.get("fix logout")]),
    );
  });

  it("只在给的提交里找，不顺着父提交走", async () => {
    const { repo, hashes, bySubject } = scene();
    const found = await matchCommits.execute(cli, repo, hashes.slice(0, 2), text("fix"));
    expect(found).toEqual([bySubject.get("fix logout")]);
  });

  it("按普通文字，不当正则", async () => {
    const { repo, hashes } = scene();
    expect(await matchCommits.execute(cli, repo, hashes, text("a.b"))).toHaveLength(1);
    expect(await matchCommits.execute(cli, repo, hashes, text("aXb"))).toEqual([]);
  });
});

describe("按作者", () => {
  /** 三个作者：名字里带点的、带 x 的（`.` 若被当正则会误中它）、邮箱为空的。 */
  const scene = () => {
    const repo = makeTempRepo("authors");
    const commitAs = (name: string, email: string) =>
      git(repo, [
        "-c",
        `user.name=${name}`,
        "-c",
        `user.email=${email}`,
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        name,
      ]);
    commitAs("A.B Smith", "ab@x.com");
    commitAs("A.B Smith", "ab@x.com");
    commitAs("AxB Smith", "axb@x.com");
    commitAs("Nobody", "");
    return { repo, hashes: git(repo, ["log", "--format=%H"]).trim().split("\n") };
  };
  const author = (...contacts: [string, string][]): MatchCondition => ({
    kind: MatchKind.Author,
    contacts: contacts.map(([name, email]) => ({ name, email })),
  });

  it("listAuthors：每人几条，从多到少", async () => {
    const { repo, hashes } = scene();
    expect(await listAuthors.execute(cli, repo, hashes)).toEqual([
      { name: "A.B Smith", email: "ab@x.com", count: 2 },
      { name: "AxB Smith", email: "axb@x.com", count: 1 },
      { name: "Nobody", email: "", count: 1 },
      { name: "t", email: "t@example.com", count: 1 },
    ]);
  });

  it("matchCommits：名字与邮箱按普通文字整串比，邮箱为空的也找得到", async () => {
    const { repo, hashes } = scene();
    expect(
      await matchCommits.execute(cli, repo, hashes, author(["A.B Smith", "ab@x.com"])),
    ).toHaveLength(2);
    expect(await matchCommits.execute(cli, repo, hashes, author(["Nobody", ""]))).toHaveLength(1);
  });

  it("matchCommits：几个身份取并集", async () => {
    const { repo, hashes } = scene();
    expect(
      await matchCommits.execute(
        cli,
        repo,
        hashes,
        author(["A.B Smith", "ab@x.com"], ["Nobody", ""]),
      ),
    ).toHaveLength(3);
  });

  it("getIdentity：读 git 配置的名字与邮箱，名字没配就没有", async () => {
    const repo = makeTempRepo("identity");
    expect(await getIdentity.execute(cli, repo)).toEqual({ name: "t", email: "t@example.com" });
    git(repo, ["config", "user.name", ""]);
    expect(await getIdentity.execute(cli, repo)).toBeUndefined();
  });
});

describe("按作者走 mailmap", () => {
  /** `old <old@x>` 提交了两次，`.mailmap` 把它归到 `New <new@x>`；另有一条 `New <new@x>` 本人提交的。 */
  const scene = () => {
    const repo = makeTempRepo("mailmap");
    const commitAs = (name: string, email: string) =>
      git(repo, [
        "-c",
        `user.name=${name}`,
        "-c",
        `user.email=${email}`,
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        name,
      ]);
    commitAs("old", "old@x");
    commitAs("old", "old@x");
    commitAs("New", "new@x");
    writeFileSync(join(repo, ".mailmap"), "New <new@x> old <old@x>\n");
    return { repo, hashes: git(repo, ["log", "--format=%H"]).trim().split("\n") };
  };
  const author = (...contacts: [string, string][]): MatchCondition => ({
    kind: MatchKind.Author,
    contacts: contacts.map(([name, email]) => ({ name, email })),
  });

  it("listAuthors：同一个人的几个身份合成一项", async () => {
    const { repo, hashes } = scene();
    expect(await listAuthors.execute(cli, repo, hashes)).toEqual([
      { name: "New", email: "new@x", count: 3 },
      { name: "t", email: "t@example.com", count: 1 },
    ]);
  });

  it("matchCommits：列出来的作者选得中它的全部提交，配置里关了 log.mailmap 也一样", async () => {
    const { repo, hashes } = scene();
    expect(await matchCommits.execute(cli, repo, hashes, author(["New", "new@x"]))).toHaveLength(3);
    git(repo, ["config", "log.mailmap", "false"]);
    expect(await matchCommits.execute(cli, repo, hashes, author(["New", "new@x"]))).toHaveLength(3);
  });

  it("getIdentity：配置里的「我」按 mailmap 换算", async () => {
    const { repo } = scene();
    git(repo, ["config", "user.name", "old"]);
    git(repo, ["config", "user.email", "old@x"]);
    expect(await getIdentity.execute(cli, repo)).toEqual({ name: "New", email: "new@x" });
  });
});

describe("按路径", () => {
  /** src/a/x.txt 改过两次；`b*.txt` 改过一次（名字里的 `*` 若当通配符会误中 `bb.txt`）。 */
  const scene = () => {
    const repo = makeTempRepo("paths");
    mkdirSync(join(repo, "src/a"), { recursive: true });
    for (const [file, message] of [
      ["src/a/x.txt", "x1"],
      ["b*.txt", "star"],
      ["bb.txt", "bb"],
      ["src/a/x.txt", "x2"],
    ] as const) {
      writeFileSync(join(repo, file), message);
      git(repo, ["add", "-A"]);
      git(repo, ["commit", "-q", "-m", message]);
    }
    const hashes = git(repo, ["log", "--format=%H"]).trim().split("\n");
    const subjects = async (path: string) => {
      const found = new Set(
        await matchCommits.execute(cli, repo, hashes, { kind: MatchKind.Path, path }),
      );
      return git(repo, ["log", "--format=%H %s"])
        .trim()
        .split("\n")
        .filter((line) => found.has(line.split(" ")[0] ?? ""))
        .map((line) => line.split(" ")[1]);
    };
    return { repo, subjects };
  };

  it("目录与文件都能筛；路径按字面，不当通配符", async () => {
    const { subjects } = scene();
    expect(await subjects("src")).toEqual(["x2", "x1"]);
    expect(await subjects("src/a/x.txt")).toEqual(["x2", "x1"]);
    expect(await subjects("b*.txt")).toEqual(["star"]);
  });

  it("合并提交同 git log：和每个父提交都不一样才中，原样带过来的不中；根提交按里面有没有算", async () => {
    const repo = makeTempRepo("paths-merge");
    const commit = (file: string, content: string, message: string) => {
      mkdirSync(join(repo, "src"), { recursive: true });
      writeFileSync(join(repo, file), content);
      git(repo, ["add", "-A"]);
      git(repo, ["commit", "-q", "-m", message]);
    };
    // 一边改 src/a，一边改 src/b：按文件看各和一边一样，按 src 看和两边都不一样。
    git(repo, ["switch", "-q", "-c", "side"]);
    commit("src/a", "side\n", "side a");
    git(repo, ["switch", "-q", "main"]);
    commit("src/b", "main\n", "main b");
    git(repo, ["merge", "-q", "--no-edit", "-m", "both sides", "side"]);
    // 只有一边动过 src：合并结果的 src 和 side 那边一样，不中。
    git(repo, ["switch", "-q", "side"]);
    git(repo, ["merge", "-q", "--ff-only", "main"]);
    commit("src/c", "side\n", "side c");
    git(repo, ["switch", "-q", "main"]);
    commit("other", "x\n", "main other");
    git(repo, ["merge", "-q", "--no-edit", "-m", "one side", "side"]);
    const hashes = git(repo, ["log", "--format=%H"]).trim().split("\n");
    const subjects = async (path: string) => {
      const found = new Set(
        await matchCommits.execute(cli, repo, hashes, { kind: MatchKind.Path, path }),
      );
      return git(repo, ["log", "--format=%H %s"])
        .trim()
        .split("\n")
        .filter((line) => found.has(line.slice(0, 40)))
        .map((line) => line.slice(41))
        .sort();
    };
    expect(await subjects("src")).toEqual(["both sides", "main b", "side a", "side c"]);
    expect(await subjects("src/a")).toEqual(["side a"]);
    expect(await subjects("f1")).toEqual(["init"]);
  });

  it("listPaths：被跟踪的文件与推出的目录，按路径排序", async () => {
    const { repo } = scene();
    expect(await listPaths.execute(cli, repo)).toEqual([
      { path: "b*.txt", folder: false },
      { path: "bb.txt", folder: false },
      { path: "f1", folder: false },
      { path: "src", folder: true },
      { path: "src/a", folder: true },
      { path: "src/a/x.txt", folder: false },
    ]);
  });
});

describe("getSkeleton 按分支", () => {
  it("只走这个分支：别的分支独有的提交不在里面", async () => {
    const repo = makeTempRepo("skeleton-branch");
    git(repo, ["switch", "-q", "-c", "side"]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "side only"]);
    git(repo, ["switch", "-q", "main"]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "main only"]);
    const subjects = async (options: { branches?: readonly string[] }) => {
      const hashes = new Set((await getSkeleton.execute(cli, repo, options)).map((c) => c.hash));
      return git(repo, ["log", "--all", "--format=%H %s"])
        .trim()
        .split("\n")
        .filter((line) => hashes.has(line.slice(0, 40)))
        .map((line) => line.slice(41));
    };
    expect((await subjects({})).sort()).toEqual(["init", "main only", "side only"]);
    expect(await subjects({ branches: ["refs/heads/side"] })).toEqual(["side only", "init"]);
  });

  it("几个分支：各自历史的并集", async () => {
    const repo = makeTempRepo("skeleton-branches");
    git(repo, ["switch", "-q", "-c", "a"]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "a only"]);
    git(repo, ["switch", "-q", "main"]);
    git(repo, ["switch", "-q", "-c", "b"]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "b only"]);
    git(repo, ["switch", "-q", "main"]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "main only"]);
    const subjects = async (branches: readonly string[]) => {
      const hashes = new Set(
        (await getSkeleton.execute(cli, repo, { branches })).map((c) => c.hash),
      );
      return git(repo, ["log", "--all", "--format=%H %s"])
        .trim()
        .split("\n")
        .filter((line) => hashes.has(line.slice(0, 40)))
        .map((line) => line.slice(41))
        .sort();
    };
    expect(await subjects(["refs/heads/a", "refs/heads/b"])).toEqual(["a only", "b only", "init"]);
    expect(await subjects(["refs/heads/a", "refs/heads/main"])).toEqual([
      "a only",
      "init",
      "main only",
    ]);
  });
});

describe("getSkeleton 的排序", () => {
  it("按提交时间两支穿插；拓扑时同一支连在一起", async () => {
    // base 之后两支交替提交：a1、b1、a2、b2（时间依次递增），再把 b 合进 a。
    const repo = makeTempRepo("skeleton-order");
    const at = (n: number) => ({ GIT_COMMITTER_DATE: `${1_700_000_000 + n} +0000` });
    git(repo, ["switch", "-q", "-c", "b"]);
    git(repo, ["switch", "-q", "-c", "a"]);
    let n = 1;
    for (const [branch, subject] of [
      ["a", "a1"],
      ["b", "b1"],
      ["a", "a2"],
      ["b", "b2"],
    ] as const) {
      git(repo, ["switch", "-q", branch]);
      git(repo, ["commit", "-q", "--allow-empty", "-m", subject], at(n++));
    }
    git(repo, ["switch", "-q", "a"]);
    git(repo, ["merge", "-q", "--no-ff", "-m", "merge", "b"], at(n++));
    const subjects = async (order: CommitOrder) => {
      const hashes = (
        await getSkeleton.execute(cli, repo, { branches: ["refs/heads/a"], order })
      ).map((c) => c.hash);
      const bySha = new Map(
        git(repo, ["log", "--all", "--format=%H %s"])
          .trim()
          .split("\n")
          .map((line) => [line.slice(0, 40), line.slice(41)]),
      );
      return hashes.map((hash) => bySha.get(hash));
    };
    expect(await subjects(CommitOrder.Date)).toEqual(["merge", "b2", "a2", "b1", "a1", "init"]);
    expect(await subjects(CommitOrder.Topo)).toEqual(["merge", "b2", "b1", "a2", "a1", "init"]);
  });
});

describe("getHeadBases", () => {
  const head = (repo: string) => git(repo, ["rev-parse", "HEAD"]).trim();
  const tip = (repo: string, ref: string) => git(repo, ["rev-parse", ref]).trim();

  it("不按分支过滤、按当前分支过滤：就是 HEAD", async () => {
    const repo = makeTempRepo("bases-head");
    git(repo, ["commit", "-q", "--allow-empty", "-m", "two"]);
    expect(await getHeadBases.execute(cli, repo, {})).toEqual([head(repo)]);
    expect(await getHeadBases.execute(cli, repo, { branches: ["refs/heads/main"] })).toEqual([
      head(repo),
    ]);
  });

  it("按别的分支过滤：是两边的合并基点", async () => {
    const repo = makeTempRepo("bases-fork");
    const fork = head(repo);
    git(repo, ["switch", "-q", "-c", "side"]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "side only"]);
    git(repo, ["switch", "-q", "main"]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "main only"]);
    expect(await getHeadBases.execute(cli, repo, { branches: ["refs/heads/side"] })).toEqual([
      fork,
    ]);
  });

  it("交叉合并：两个合并基点都在", async () => {
    // a、b 各从 init 分出，再互相合并一次：main 与 side 的合并基点是 a 和 b 两条。
    const repo = makeTempRepo("bases-criss-cross");
    git(repo, ["switch", "-q", "-c", "side"]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "b"]);
    git(repo, ["switch", "-q", "main"]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "a"]);
    const [a, b] = [tip(repo, "main"), tip(repo, "side")];
    git(repo, ["merge", "-q", "--no-ff", "-m", "main gets b", "side"]);
    git(repo, ["switch", "-q", "side"]);
    git(repo, ["merge", "-q", "--no-ff", "-m", "side gets a", a]);
    git(repo, ["switch", "-q", "main"]);
    const bases = await getHeadBases.execute(cli, repo, { branches: ["refs/heads/side"] });
    expect([...bases].sort()).toEqual([a, b].sort());
  });

  it("几个分支：HEAD 与它们各自的基点都在，没有共同祖先的那个不影响其他", async () => {
    // main: init ─ m1 ─ m2（HEAD）；near 从 m1 分出；far 从 init 分出；pages 是孤儿分支。
    const repo = makeTempRepo("bases-many");
    const init = head(repo);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "m1"]);
    const m1 = head(repo);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "m2"]);
    git(repo, ["switch", "-q", "-c", "near", m1]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "near"]);
    git(repo, ["switch", "-q", "-c", "far", init]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "far"]);
    git(repo, ["switch", "-q", "--orphan", "pages"]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "pages"]);
    git(repo, ["switch", "-q", "main"]);
    const bases = await getHeadBases.execute(cli, repo, {
      branches: ["refs/heads/near", "refs/heads/far", "refs/heads/pages"],
    });
    // 往下走到的集合：init 与 m1（near、far 各自与 HEAD 的共同祖先）
    const reach = new Set(
      bases.flatMap((base) => git(repo, ["rev-list", base]).trim().split("\n")),
    );
    expect(reach).toEqual(new Set([init, m1]));
  });

  it("没有共同祖先：空", async () => {
    const repo = makeTempRepo("bases-unrelated");
    git(repo, ["switch", "-q", "--orphan", "pages"]);
    git(repo, ["commit", "-q", "--allow-empty", "-m", "pages"]);
    git(repo, ["switch", "-q", "main"]);
    expect(await getHeadBases.execute(cli, repo, { branches: ["refs/heads/pages"] })).toEqual([]);
  });
});
