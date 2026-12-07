# 决策记录

> 写代码、写文档、做事的约定，以及为什么、否决过什么。强制规则在 `CLAUDE.md`，技术选型在 `tech/architecture.md`，功能的为什么在 `product/features/`（分工见 `process/writing.md`「写在哪」）。
> 只留对当下仍起指导作用的条目；过时的直接删，不留历史。

## 工作方式

- 流程见 `process/workflow.md`。为什么这么细地拆步：项目负责人的目标是理解每一行代码，理解优先于速度。
- 文档在 `docs/`，随仓库流传；参照源码是本地副本（`.notes/`，不进版本库）。代码注释不引用文档（`CLAUDE.md` F）。

## 扩展身份

名字 **Make Idea Great Again**（界面文案统一用英文），命令与视图前缀 `dummyGit.`，workspace scope `@dummy-git/*`。扩展 ID 由 `package.json` 的 `publisher` 和 `name` 拼出来。
定位是「不用记命令、懒人和外行都能用」，对标「傻瓜相机」。否决过：Turtle Git（无信息量）、Lazy Git（撞 lazygit）。
本地目录仍叫 `turtle_git`，不改（改目录会打断在用的工作区路径）。GitHub 仓库是 `zjqtzzc/dummy-git`。不需兼容任何旧扩展的持久化状态。
商店页标 `preview`：0.1.0，密码输入还没做，先让人知道这是预览。

## 类型策略：已否决的方案

- **branded string**（`type Sha = string & {__brand}`）：是给错误的模型打补丁。正解是 tagged union 建模，让错误状态无法被表达。
- **数值 enum**：诉求是使用纪律而非底层表示；数值 enum 引入序列化重排风险且损害可调试性。
- **wire codec 层**：它的存在理由是数值 enum 的重排风险；string enum 值绑定成员名，重排无害。
- **自描述 token 值**（`'ResetMode.Mixed'`）：为机械强制「值只承担身份」而引入，过度复杂。
  代价：该条成为 `CLAUDE.md` 中唯一不由机器保障的规则，靠映射表纪律 + 审阅落地。
- **测试也禁 `as`**：假数据写不成。B.8 豁免 parser、类型守卫、测试、`as const`，与 `scripts/check-assertions.mjs` 同一份名单。`as const` 是收窄推断，不是绕过类型。

TS 5.0 起全字面量 enum 为 union enum（前提是禁计算成员）。`erasableSyntaxOnly` 禁止 enum，本项目不开。

## 不做检查型 CI，直接提 main；只有推 tag 触发的发布

单人本地项目，remote 只作备份，没有 PR 流程。四项检查（typecheck / lint / test / build）提交前本地执行（`CLAUDE.md` E）。
否决过保留检查型 workflow「以后可能用」：无人看的绿灯比没有 CI 更有误导性。

唯一的 workflow 是发布（`.github/workflows/release.yml`，步骤见 `process/workflow.md` §6）：推 `v*` tag 时检查、打包、建 GitHub Release。
它里面的 `pnpm check` 是关卡，不过就不发，不是给人看的绿灯。本地和 workflow 都用 `pnpm package` 打包，两边是同一个做法。
- 否决 release-please / semantic-release：靠 PR 和约定格式的提交说明算版本，我们两样都没有。
- 否决发布说明按 `feat:` / `fix:` 前缀筛提交：提交说明没有格式约定，筛了就是一份没人声明的契约，漏写前缀的提交会悄悄消失。现在原样列出两个 tag 之间每条提交的第一行。
- 否决手动点 Run workflow 填版本号：workflow 得自己改版本号再提交回 main。
- 否决自己写打包、否决用时才 `npx` 下载 vsce：前者要照着实现清单格式和 `.vscodeignore` 的规则；后者 vsce 的依赖不受 lockfile 锁定。代价是 vsce 带进一百多个上架商店用的开发依赖，不进 .vsix。

## 日志不脱敏

`GitLogger` 不对 remote URL 里的凭据做脱敏。已知风险：`https://user:token@host/…` 会原样进输出面板，
用户把日志贴出去即泄漏 token。用户明确决定不做。

## 数据结构：数据层都提供，应用层决定怎么渲染

**数据层丢掉的信息应用层拿不回来，应用层不想显示的字段随时可以不显示**，所以默认给全。
边界是**携带成本**：同一次调用顺手就给、且已经在解析的 → 提供；要多跑一条命令或多写一段解析的 → 不提供。
据此 `Commit.committer`、`Ref.annotated` 保留；`FileChange` 同时保留暂存区与工作区两列——
提交时「只对未跟踪文件 `add`」就靠这个区分，数据层丢掉它，动作层再也补不回来。

`CommitFileChange` 不复用 `FileChange`：一条已存在的提交没有「暂存区 / 工作区」两个维度，复用就得编造值，编造的值会被下游当真。

`shared/` 按概念分文件（`commit.ts` / `ref.ts` / `change.ts`），不按语言构造分（不设 `enums.ts`）。

## 代码组织

- **`vscode/` 里凡能与 vscode API 分离的纯逻辑，单独成文件**，判据是那个文件能不能不 import `vscode`。
  这样「Windows 上对不对」能在 Linux 上测（`relativePath.ts`）。否决过用 `node:path`：它在 Linux 上不认 `\`，同样测不了。
- **不设 `features/` 目录**：「每条命令怎么执行」由 `ipc/handlers.ts` 一张表承担，一次性给全正是它的价值。
  等它真长到需要按功能拆时，再按那时的形状定规则。
- **关掉 Biome 的 `useLiteralKeys`**：它要求 `obj.k`，与 tsconfig 的 `noPropertyAccessFromIndexSignature`（索引签名必须 `obj["k"]`）直接冲突，保留 TS 那条。
- **Biome 打开 Vue 完整支持**（`html.experimentalFullSupportEnabled`）：不开时 Biome 只看 `<script>`，把模板里用到的函数误报成未使用，
  且 `--write` 会把它们删掉。`biome.json` 不能写注释，理由只能记在这里。
- **`switch` 的穷尽性检查要对准被 switch 的那个值**：只有带 `kind` 的联合类型才会把整个对象收窄成 `never`，普通结构要写 `assertNever(x.field)`。

## 原生右键菜单是协议的第二个入口，不是第二套流程

VS Code 的 `webview/context` 菜单项被点时，VS Code 直接调扩展里注册的命令，参数是页面元素上 `data-vscode-context` 的 JSON——不经过 Router。
所以菜单命令只做薄薄一层：用同一张参数校验表（`protocol.guards.ts` 的 `parseParams`）把 context 校验成某条协议命令的参数 → 调同一个 handler → 出错交给同一个错误关口（命令注册包装）。
执行逻辑、校验、错误出口都只有一份；菜单能做的事都登记在协议表里，按钮或双击以后也能走 Router 用。CLAUDE.md C.1 随之改为「webview 来的数据有两个入口，用同一张校验表」。
否决过：菜单命令自己写执行逻辑（两套并行）；菜单命令转发回页面再走 Router（绕一圈，且要页面活着）。

## 右键菜单的排序与分隔

所有右键菜单按「作用由轻到重」分组，组间分隔线：① 切换 / 查看类（不改内容或最常用）② 同步类（Update、Push）③ 新建 / 修改类（可撤回）④ 删除类（找不回来，永远最下、单独一组，免得手滑）。
组内按使用频率排。只有一两项时不加分隔线。落地为 `package.json` 菜单项的 `group`：`1_switch` / `2_sync` / `3_edit` / `4_delete`（stash 的取回类叫 `1_apply`），组内 `@1`、`@2` 排序。
分支菜单同 IDEA 的顺序，各项见 `product/features/branches.md`。
不可用的项不出现（`when` 条件），不置灰。

## 右键菜单：每个菜单项一个键，右键那一刻按整个选中算好（2026-10-19）

**写在哪**：行上不带 `data-vscode-context`。列表或树的容器收到 `contextmenu` 时，先改选中（点在已选中的行上不变，点在别的行上改成只选它），再算出这次的上下文，**直接改 DOM** 写到容器上（`webview/src/logic/menuContext.ts`）。右键事件先到容器、后到 VS Code 挂在最外层的监听，它读到的已经是新值（F5 调试窗口实测：交替右键两条提交，菜单与命令收到的参数都跟着变）。不经 Vue：Vue 稍后才写进 DOM，赶不赶得上取决于浏览器内部的时机。依据是 GitLens 的 webview 同样这么做。
- 否决每行带上整个选中：选中一变，每个可见的选中行都要重写一遍整串。否决点了菜单项再回头问页面：只解决得了点下去做什么，解决不了菜单里出现哪些项。
- 否决自己画菜单：能像 IDEA 一样弹菜单时直接读选中，但只能画在 webview 那块矩形里（Log 是底部面板，常放不下八九项），外观、键盘、点到 webview 外面时关菜单都要自己做。哪天原生菜单不够用了（比如要写置灰的原因）再回来定。
- 菜单键、Shift+F10 没测（Mac 上不好按）；现在点在空白处只拦掉默认菜单，不弹我们的项。

**每个菜单项一个键**，键就是它的命令 id：键在，这一项就出现（`when` 只写 `webviewId == … && <命令 id>`，`menu.test.ts` 守着）；值是这条命令的协议参数（不含 `repo`），扩展的菜单命令都一样：取出自己那一格、补上 `repo`、过同一张参数校验表、交给 handler。竖按钮、工具栏按钮用同一份定义。同 IDEA：每个菜单项的 `update()` 和 `actionPerformed()` 读同一份选中、用同一段判断。实测 `when` 里只写键名，值是列表、字符串都当作「有」。
- 一个菜单项写四样（`webview/src/logic/menuItems.ts` 的 `menuItem`）：看法、单个判断（从这一个里取出要用的东西，取不出就是不能做）、整体条件（可选：「正好一个」「至少两个且相邻」，只能单选和只能多选是同一回事；需要时也能看点中的节点本身，比如远程名不给 Delete）、值。定义带着参数的类型，竖按钮、工具栏按钮直接调它（`evaluate`），不从菜单上下文里捞没有类型的值。
- **全部严格**（项目负责人定）：每一个都能做、整体条件满足才出现，点了就全做，不跳过任何东西。代价：目录里只要有一个做不了的，整组就没有这一项（右键 `Local` 没有 Delete，因为里面有当前分支）。
- **两种看法**：展开看——选中的叶子加上选中目录下面列出的全部，去掉重复（同 IDEA `VcsTreeModelData.selected`）；原样看——点中的节点本身（同 `exactlySelected`）。目录只是归类时用展开看（分支目录、Commit 面板的目录：只动列出来的，不碰目录里没列出的），目录本身就是对象时用原样看（远程名的 Fetch、目录的历史）。
- 否决「名单 + 节点类型 + 开关键」：每一项真正要动的是名单的一部分，挑这一部分的规则页面要写一份（决定出不出现），扩展又要写一份（决定动谁）；`when` 也是没人测的字符串。否决「直接选的严格、目录带进来的只取能做的」：要给每一项带上「怎么进来的」标记，规则多一层，参照里也没有人这么做。

## 文档分工：一个事实只有一个家（2026-10-22 项目负责人定）

同一件事曾同时写在 architecture、decisions、features 里（刷新、并发、选单、日志入口……），改一处漏一处；AI 不记得它还写在哪，搜措辞又常搜不全。所以按「写在哪」的判断表只留一处，别处写「见 ……」；代码里有的细节不抄进文档，文档只写决定和理由。`CLAUDE.md` 开头放一句指向，因为只有它每次都在 AI 眼前。
- 否决「所有为什么都进 decisions」：功能的理由离开功能文档，改功能时看不到。
- 否决合成一份大文档：太长，AI 只读得了一部分。

## 防漏改文档：规矩加提醒（2026-10-22 项目负责人定）

AI 每次会话从零开始，记不得一件事还写在哪；按字面搜，换个说法就漏；改完主体就以为做完了。只靠「记得改」不行。
- 规矩：`CLAUDE.md` D.7。
- 提醒：Hook 加 `pnpm docs:remind`，做法见 `process/workflow.md` §3 第 4 条「文档」。只提醒，不拦。
- 否决「文档里写的路径必须存在」的硬检查：只做提醒（项目负责人定）。
- 否决回合结束时的 Hook：它给 AI 的话一律会续上这一轮，做不到不阻塞；而且每次回复结束都触发，等手测时也会一直续。
- 否决单列「照 IDEA 做的说法必须附源码 `文件:行`」：IDEA 不特殊，D.5「自己抽查事实」已经管住了。
- 否决每个会话一个 worktree（2026-10-22 项目负责人定）：共用工作区靠 D.7(c)。

## 防臃肿（2026-10-22 项目负责人定）

AI 只加不删：删要先确认没人用，冷启动的会话不敢；注释容易写成给审阅者看的辩护；同一件事在注释和文档里各写一份。
- 验收时那个新子代理同时找能删的，列清单由项目负责人定（`process/workflow.md` §2「结束」）。
- 注释只写这段代码特有的（`CLAUDE.md` F）。
- 否决按行数管（给文件、文档设上限，提示净增行数）：多少行合适取决于业务，要看实际内容（项目负责人定）。
- 机器查死代码：knip 在 `pnpm lint` 里，查没人用的导出、文件与依赖（D.6b 的一部分交给机器）。测试里 import 也算有人用（knip 默认），只为测试导出的纯逻辑不报。

## 需求只有一份：`product/` 下的路线图、需求池、永不做

永不做只放明确定了的、每条写理由；只是暂时不做的放需求池的「暂缓」（2026-10-16 项目负责人指出：以前不少「暂时不做」被写成了永不做）。

否决需求池另开 jsonl / CSV：多一份清单必然过期，筛标签用 `rg '#冲突' docs/product/backlog.md`（2026-10-27 项目负责人定）。

每个阶段一句验收句，自成一体、不引用别的文件。否决过保留旧清单的 ID 体系做交叉引用：两份清单并存，必然有一份过期。

## 代码注释只解释我们自己的代码

规则见 `CLAUDE.md` F，「不引用 `docs/`」的理由也写在那里（2026-10-16 项目负责人定）。另外：
- 不复述规矩，不写参照出处、实测数字和「项目负责人定」（2026-10-22 项目负责人定）：这些各有一个家，注释里再写一份就是第二份，迟早和原件走岔。复述规矩的注释多半是写给审阅者看的辩护，`CLAUDE.md` 每次会话都会加载，不必再说。

## 图标：自己画的一律是线条，照 IDEA 的形状

`logic/icons.ts` 的 `ICON_STROKES` 表：16×16、线宽 1、`currentColor`，每个图标是几条 path。codicon 没有的、或 IDEA 的更好认的，自己画。
IDEA 新界面的图标很多是把线条描成了填充轮廓：照形状**重画成线条**，不往表里加填充路径（否决：表里也放填充 path，原样搬 IDEA 的——两种画法并存，粗细对不齐）。
旧插件 `webview/src/shared/components/Icons.tsx` 里还没搬的，用到时照上面的办法搬，别另找：
- 第 5 阶段跳转（若做按钮）：Locate（准星）
- 第 7、9 阶段：CherryPick、Edit（改说明）、Patch、Diff
- 以后可能用：Settings、Refresh、Copy、Star、History（Paths 过滤或文件历史）
codicon 的照抄版（Clear、History 等）不用搬，codicon 字体本来就有。Rollback、Delete 也不搬：codicon 的 `discard`、`trash` 够好。
复选框里的勾和横条是控件的一部分，不算图标：画在 `ui/CheckBox.vue` 里，线宽 2（照 IDEA 新界面的 `checkBoxSelected.svg`），不进 `ICON_STROKES`。

## D.6(a) 放宽：消费者已排进当前阶段实现顺序的，可以先加（2026-10-14）

规则与界限见 `CLAUDE.md` D.6(a)。理由：开发流程完整，一个模块的字段一次给全，免得后面回头改同一个文件。
否决：维持只认已存在的消费者——实现顺序已经定好、用户确认过，「等它存在」只是把同一处改动拆成两次。

## F5 调试仓库：独立仓库 + 场景，不用 worktree

调试窗口打开的仓库由 `scripts/debug/setup.mjs` 按场景从零建（机制见 `process/manual-testing.md`）。
否决过本项目的 linked worktree：detached HEAD 只隔离了提交，`refs/heads`、`refs/stash`、配置整库共享——
调试窗口里删分支、drop stash 动真实仓库；`main` 已在主 worktree 检出，切不过去；进行中的 rebase 重置不掉。
否决过复用 `fixture.mjs` 的固定身份与时间：手测要贴近日常，「User: Me」「最近 24 小时」在固定值下匹配不到。
否决过 F5 弹 `pickString` 选场景：名单要在 `launch.json` 再抄一份，且同一轮手测每次 F5 都要多点一下。

**几个固定的复合场景，新形态往里补**（2026-10-26）：按功能类别（日常、远程同步、停下的操作、大仓库）各留一个，名单在 `process/manual-testing.md`。
否决「每个阶段按需新建、验收时删」作为常态：先后建过 21 个，删掉的 19 个里同一类现场（冲突、远程分叉、批量）反复重写，
新建的又和删掉的重合。临时场景只留给放不进固定场景的情况。

## 标签页对话框先不抽共用部分（2026-10-27）

推送、改说明、Rollback、右键 Stash 四处都用编辑器标签页对话框（`product/features/dialogs.md`）。第三种出现时本该抽打开命令和「标签 + 控件」那一行，第四种出现仍不抽。触发条件见 `product/backlog.md`「技术债」。

## 作者「同一个人」只有一条两两比较规则（2026-12-07）

名字键或邮箱键（`@` 前那段）有一个相同（`shared/identity.ts` 的 `samePerson`），User 选择框分组、Me、My Commits 高亮共用；规则细节见 `product/features/log.md`「作者」。放 `shared/` 是因为扩展（分组）和页面（高亮）要完全相同的判断，且是纯函数，不是映射表。
照 IDEA 拿邮箱 `@` 前那段当键；曾否决（`ivan@a.com`、`ivan@b.com` 会撞），实测同一个人常有同前缀的不同邮箱，改回。否决只在「我」上再按完整邮箱滤一遍（IDEA 的 `resolveCurrentUser`）：Me 和别人该用同一条规则。否决合并传递（A~B、B~C 则 A~C）：结果取决于谁先当锚点，且「是不是同一个人」会有两套规则。否决骨架刷新时重新解析选中的人：要多跑一条取作者的命令。

## 多个分支过滤：一条 `merge-base`、一次取骨架（2026-12-07）

起点就是选中的分支，`log` 与 `merge-base --all HEAD` 都直接给多个。`merge-base` 多参数的语义用随机提交图实测（见 `product/features/log.md`「Current Branch 怎么算」），不用逐个分支各跑一次再合并。
否决左栏回车也过滤：回车是键盘选中后的操作，过滤会重取一万条，误触代价大；只留双击。否决左栏加「追加到现有过滤」的修饰键：想自己搭配用 Branch 按钮的多选框，不引入新的点击约定。
