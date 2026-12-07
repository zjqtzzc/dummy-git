# 分支

> Log 面板左栏的分支树与状态栏上的当前分支：显示什么、能对分支做什么、为什么这样做。改分支相关的行为或代码前先读本文；行为变了就改本文。
> 同步（Fetch、Update、Push）见 `product/features/sync.md`；合并、变基的过程与冲突见 `product/features/conflicts.md`。

## 分支树

- 顶上一行 HEAD：在分支上时写 `HEAD → <分支>`，detached 时写 `HEAD (detached at <短 hash>)`。
- 下面两组 `Local`、`Remote`。Remote 先按远程名分，两组里的分支名都按 `/` 折叠成目录。每层按名字排序，目录在前。不显示 `origin/HEAD`：它只是指向远程默认分支的指针，不是分支；`git clone` 出来的仓库才有，`init` 加 `remote add` 的没有。
- Local 默认展开，当前分支加粗；Remote 展开到远程名，下面的目录默认折叠。展开状态存在 webview 的 `setState` 里，重新加载窗口后还在。
- **ahead / behind**（同 IDEA）：本地分支名后面，蓝色 `↙6` 是落后，绿色 `↗50` 是领先，图标和数字同色。只显示不为 0 的一边；完全同步、没有上游、远程分支都不显示；上游在远程已被删除时显示灰色 `gone`。比较的是本地记录的远程分支，所以 Fetch 之后才准。
- 单击只选中；**双击**按这个分支过滤 Log（本地分支连同它的上游，HEAD 那行是当前分支；回车不过滤），见 `product/features/log.md`「分支」；Ctrl+C 复制分支全名，多选时一行一个（`product/features/trees.md`「复制」）。
- 选中的节点跟着分支数据走：节点没了（比如删掉了选中的分支），选中就落空，依赖它的按钮随之置灰。

## 状态栏

- 左侧一项：当前分支名，后面是同步状态：落后 `↓2`、领先 `↑1`、分叉 `↓2↑1`。完全同步、没有上游、上游已删都只写分支名（不写 `gone`）；detached 时写短 hash。不上色：一项只能有一种颜色，落后、领先分不开；分叉也不另标，两边都有数字就是分叉，和分支树一样。和分支树一样比较的是本地记录的远程分支，Fetch 之后才准；refs 一变就跟着刷新。
- **单击开关 Log 面板**：Log 看不见时打开底部面板并聚焦 Log，看得见时关掉面板。开还是关看 Log 此刻是否可见，不记「上次点了什么」：用户手动关掉面板、切到终端标签后，自己记的那份就错了。
- Log 被拖到侧栏时，单击关不掉它：关的是底部面板。
- **有操作在跑时图标换成转圈**，分支名和箭头照旧，悬停列出在做什么（`Fetching all remotes…`，几个同时在跑就一行一个）。只算走进度出口的操作（`product/features/sync.md`「共同的」），自动 Fetch 不转。不显示在跑几个：数字放不进圈里，放在旁边又让按钮宽度跳动。

## 竖按钮区

分支树左边一条竖的按钮区，从上到下：**New Branch from Selected**、**Update Selected**、**Delete Selected**、**Fetch**（同 IDEA 的 Log 窗口），隔开一点再是全部展开、全部收起（同 Commit 面板工具栏，2026-10-20 项目负责人提；展开状态照样存进 `setState`）。前三个作用于分支树里选中的节点，选中的东西不适用时置灰。Commit 面板不放同步操作。
- 竖按钮和右键菜单用同一份菜单项定义（`logic/log/branchTree.ts` 的 `NEW_BRANCH`、`UPDATE_BRANCH`、`DELETE_BRANCHES`）：算不出就置灰，算出来的就是请求的参数，规则只有一份。确认框由扩展弹。
- Update Selected、Fetch 的图标照 IDEA 的形状重画成线条：Update Selected 是实线 ↙，Fetch 是虚线 ↙（虚线逐段排也照 IDEA）。
- Push 不放在这里，只在右键菜单（项目负责人定）：推送会影响别人，也比 Update 用得少。

## 右键菜单

用 VS Code 原生的右键菜单：`package.json` 的 `webview/context`，右键时按选中算好每个菜单项、写在树的容器上（`tech/decisions.md`「右键菜单：每个菜单项一个键」「原生右键菜单是协议的第二个入口」；菜单项定义在 `logic/log/branchTree.ts`）。外观和键盘操作（菜单键、Shift+F10、Esc）都是原生的，省去自己画菜单要踩的坑（超出视口、滚动、失焦）。

不可用的项**不出现**（`when` 条件），不置灰。多选或右键目录、分组时只有 Update（`product/features/sync.md`）和 Delete（见下），其余几项都只能对一个分支做。按「由轻到重」分组，组之间有分隔线：

| 节点 | Checkout | Update、Push…、Merge into Current、Rebase onto This | New Branch from Here…、Rename… | Delete |
|---|---|---|---|---|
| 本地分支（不是当前分支） | ✓ | ✓ | ✓ | ✓ |
| 当前分支（含 HEAD 行） | — | Update、Push… | ✓ | —（git 不许删当前分支） |
| 远程分支 | ✓（见下） | Merge、Rebase | New Branch | ✓（删远程） |
| HEAD 行（detached） | — | — | New Branch（从当前提交） | — |
| 目录、分组、远程名 | — | — | — | 目录、`Local` 组：下面的分支全都能删时（见下）；远程名、`Remote` 组没有 |

## Checkout

统一用 `git switch`（命令行见 `git/commands/index.ts`）：`checkout` 还兼管恢复文件，参数有歧义；而且旧的 `checkout` 不检查有没有操作停在半路，`switch` 会检查。

- 本地分支：直接切过去。
- 远程分支 `origin/feat`：本地名用 `Ref` 里不带远程前缀的 `name`，不拆字符串。

  | 情况 | 做法 |
  |---|---|
  | 本地没有 `feat` | 建本地 `feat`，跟踪 `origin/feat`，切过去 |
  | 本地 `feat` 跟踪 `origin/feat`，一样或领先 | 切到本地 `feat` |
  | 同上，本地落后 | 切过去并快进（`merge --ff-only`，用本地记录，不联网） |
  | 同上，分叉 | 只切过去、不动它，状态栏提示 `feat and origin/feat have diverged` |
  | 本地 `feat` 跟踪的不是它，或没有上游 | 不切，提示 `A local branch named feat already exists and doesn't track origin/feat.` |

- 工作区有改动：不冲突时 git 会带过去，不拦；冲突时 git 拒绝，显示 git 原文。被别的 worktree 占用时同样显示 git 原文。
- 走进度出口；完成消息用 git 自己的那句（`Switched to branch 'feat'`）。

## 新建、改名、删除

**New Branch from Here…**（右键）和 **New Branch from Selected**（竖按钮）是同一条命令，起点由同一个函数算出：本地分支、远程分支，或 HEAD 行（当前提交）。
- 名字用 VS Code 原生输入框（标题 `New branch from origin/feat`，默认为空），边输入边校验：用 `git check-ref-format --branch` 判断是否合法，再对照分支列表判断是否重名。不合法时输入框下面写原因，确定按钮点不了。
- 从 HEAD 行（含 detached）或当前分支新建：建好直接切过去，走进度出口，完成消息用 git 自己的那句。按分支身份判断，其他分支即使与 HEAD 指向同一提交，也不自动切换（2026-11-06 项目负责人定）。
- 从其他本地分支或远程分支新建：只建不切，只加一个引用，不碰工作区，工作区有什么改动都挡不住。要用它再 Checkout。和改名一样不走进度出口，没有完成消息，新分支在分支树里立刻出现。
- 带 `--no-track`：从远程分支建时，git 默认会让新分支跟踪起点，之后一推送就推到别人的分支上去了。不跟踪的话，第一次推送会推到同名分支并设为上游。

**Rename…**：`branch -m`，当前分支也能改（git 允许）。输入框标题 `Rename branch feat`，预填旧名并全选，校验同新建；和旧名相同就当作取消。上游照 git 的默认随改名带过去，远程分支不跟着改名。只改一个引用，不走进度出口；git 不输出东西，所以也没有完成消息。

**Delete**：
- 本地分支（同 IDEA）：先 `git branch -d`。已合并的直接删、不确认，状态栏显示 git 那句 `Deleted branch feat (was 1a2b3c4).`，短 hash 留着方便找回。没合并的（`not fully merged`）弹原生模态确认 `feat has commits that are not merged anywhere. Delete it anyway?`，按钮 `Delete`，确认后用 `-D`。
- 远程分支：在远程上删（`push --delete`），每次都弹模态确认 `Delete feat on origin? This removes it for everyone using the remote.`。这是网络操作，走远程道和进度出口。
- 本地分支和远程分支在 `Ref` 里是不同的类型，菜单命令拿到的是带类型的节点，不会把远程删成本地。
- **一次删好几个**（多选，或右键目录、`Local` 组，2026-10-20 项目负责人定）：一条 `deleteBranches`，规则和删一个完全一样，只看删的是什么、不看删几个（同 IDEA：批量删除就是把单个删除循环一遍）。
  - **全部严格**：选中的、目录展开后的，每一个都要能删（不是当前分支的本地分支、远程分支），有一个不能删 Delete 就不出现。所以里面有当前分支的目录、分组没有 Delete，Ctrl+A 之后也没有。
  - **远程名、`Remote` 组不给 Delete**：删掉一个远程上的全部分支等于替所有人清空它；远程名下面的目录照常能删。
  - 先删本地、再删远程。本地每个分支各一条 `branch -d`，状态栏各说一句 git 那句，日志里每个分支的 `(was <hash>)` 都在。没合并的收在一起问一次（`3 branches have commits that are not merged anywhere. Delete them anyway?`，说明里列出前 5 个名字），取消就留着它们、接着问远程。远程的收在一起问一次（`Delete 2 branches on remotes? …`），每个远程一条 `push --delete`。删了不止一个时，最后状态栏说 `Deleted 5 branches`。
  - 不加「删不止一个时先总问一次」：同一个删除会因个数不同而表现不同。代价：右键一个全是已合并分支的目录点 Delete，会不提醒直接全删，只能从日志里找回。
- 删除后不弹带 Restore 的通知（`product/never.md`）。

## Merge、Rebase

本地分支（非当前）和远程分支的右键菜单里有 **Merge into Current** 和 **Rebase onto This**（把当前分支变基到它）。做法、停在冲突时怎么继续、怎么放弃，见 `product/features/conflicts.md`。
