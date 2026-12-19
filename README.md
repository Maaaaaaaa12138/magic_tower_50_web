# 魔塔 50 层 · 原生 H5 原版素材版

在浏览器中运行的完整经典《魔塔 50 层》复刻：保留 0F–50F 地图、数值、原版对白、经典像素图片、7 个原版音效和原版规则，并加入现代 Web 操作、响应式布局、本地自动存档、3 个手动档位和坏档备份恢复。

运行期不依赖框架、构建工具、后端、账号或外网请求。项目代码是原生 HTML / CSS / ES Modules，棋盘由 Canvas 2D 渲染，菜单与文本使用 DOM。

在线试玩：https://maaaaaaaa12138.github.io/magic_tower_50_web/

## 效果预览

| 桌面端主界面 | 390px 移动端 |
| --- | --- |
| ![桌面端主界面](./verification/desktop.png) | <img src="./verification/mobile.png" width="280" alt="移动端主界面"> |

<p align="center">
  <img src="./verification/floor50.png" width="760" alt="50 层通关状态">
</p>

## 立即运行

需要现代浏览器。ES Modules 必须经 HTTP 访问，不能直接双击 `index.html`。

```bash
python3 -m http.server 4173 --bind 127.0.0.1
# 浏览器打开 http://127.0.0.1:4173/
```

也可以运行 `npm run serve`。无需 `npm install` 即可游玩；`npm install` 只用于可选的 Playwright 浏览器验收。

## 已实现内容

- **完整经典数据**：0F–50F 共 51 层、11×11 棋盘、34 种怪物、32 种道具、39 类 NPC、27 段脚本事件、6 类门。
- **完整原版规则**：无经验/等级；勇者先手、确定性伤害计算；按楼层成长的药水与宝石；共享涨价商店；暗墙、三色锁、怪物门、地图魔法、特殊装备、炸弹/镐/地震卷轴/楼层传送器、24F→50F 剧情传送与最终 Boss。
- **原版图片**：155 张经典 PNG 帧，包含角色四向行走、怪物、NPC、门、地形、火焰、指针与开关动画。
- **原版文本**：对白、NPC 提示、物品说明、怪物名称均直接来自固定上游数据，不做改写。
- **原版音效与音乐**：7 个经典 MP3 音效（攻击、受击、开门、拾取、事件、骷髅、吸血鬼）和 1 首经典 H5 魔塔循环 BGM。首次点击开始时解锁音频；设置内可独立开关并调整音乐/音效音量。
- **现代交互**：方向键 / WASD 单步移动；点击空地自动寻路并在障碍前停下；点击相邻目标直接交互；手机方向键与滑动手势；怪物伤害数字和战报弹窗；怪物手册；道具袋。
- **存档**：按行动结算自动保存；保留上一份有效自动档；3 个手动档位支持保存、覆盖、读取、删除；刷新自动续玩；主自动档损坏时从备份恢复；`localStorage` 不可用或被写满时明确提示且不破坏已有有效存档。
- **响应式**：桌面三栏布局；840px 以下状态区折叠；390px 手机视口无横向溢出，触控目标不小于 44px。

## 操作

| 操作 | 方式 |
|---|---|
| 单步移动 | 方向键 / WASD / 屏幕方向键 / 棋盘滑动 |
| 自动寻路 | 点击或点按可达空地，障碍前自动停下 |
| 交互 | 点击相邻的怪物、门、道具、NPC、楼梯或机关 |
| 怪物手册 | 顶部“怪物手册”或 `M`（需先获得手册道具） |
| 道具袋 | 顶部“道具”或 `I` |
| 取消寻路/选中 | `Esc` |
| 存档/设置 | 顶部“存档”“设置” |

怪物右下角的数字是预计损失生命，`∞` 表示无法破防。自动寻路不会主动撞怪物、开门或上楼梯；到达目标旁后需要再次点击确认交互。

## 素材来源与许可

所有来源固定到 Git 提交，逐文件记录在 [`SOURCE_MANIFEST.json`](./SOURCE_MANIFEST.json) 中，包含原始路径、提交号、许可证和 SHA-256。完整许可见 `licenses/`。

| 内容 | 来源 | 许可 |
|---|---|---|
| 完整 0F–50F 数据、原版文本、155 张经典图片、7 个音效 | [yunny0/magic-tower-50-remaster](https://github.com/yunny0/magic-tower-50-remaster) @ `4a1ccc5`；其素材和数据上游为 [tacthgin/MagicTower](https://github.com/tacthgin/MagicTower) @ `651515b` | MIT |
| 经典 H5 魔塔背景音乐 | [ckcz123/mota-js](https://github.com/ckcz123/mota-js) @ `3efb548` | BSD-3-Clause |

经典 50 层归档提供 7 个原版音效；未找到可确认授权的 Flash 独立 BGM。因此背景音乐使用 BSD-3 许可的 H5 魔塔样板随包经典 BGM，并在游戏“设置 → 素材来源与许可”中如实标注。若要替换为另一份有授权的音乐，只需替换 `assets/bgm/classic-bgm.mp3` 并更新清单。

调研过程、候选项目筛选、版本差异与取舍记录在 [`docs/research.md`](./docs/research.md)。第三方许可摘要见 [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)。

## 工程结构

```text
index.html                 页面与语义结构
styles.css                 桌面/移动端样式
src/core.js                纯规则引擎（与渲染无关）
src/renderer.js            Canvas 棋盘、原版帧动画与伤害显示
src/storage.js             localStorage 存档、备份与设置
src/audio.js               BGM / 音效池与浏览器音频解锁
src/modal.js               对话框、选择框、面板与焦点管理
src/app.js                 游戏应用、输入、寻路和界面状态
src/main.js                启动与资源预载
data/                      原版地图、怪物、道具、NPC、事件数据
assets/classic/            155 张经典 PNG
assets/audio/              7 个原版音效
assets/bgm/                经典 H5 魔塔 BGM
tests/                     规则、存档、内容、回放与浏览器验收
verification/              最近一次自动验收结果与截图
```

存档只保存动态状态与各层差异，不重复保存静态地图。完整 50 层通关存档约 19 KB，远小于浏览器存储配额。

## 验证

无需安装依赖即可运行 Node 测试：

```bash
npm test
```

当前包含 20 项测试：

- 固定上游数据数量、文件哈希、许可证、全部引用图片和 7 个音效完整性；
- 战斗、先手、十字架倍率、致死保护、商店、拾取倍率、事件存档锁和状态校验；
- 自动档、备份、3 个手动档位、配额异常、存储禁用和设置持久化；
- **来源工程 1660 步通关回放**，逐步对比 1660 个审计后状态，最终到 50F，HP 21023 / 攻 418 / 防 517 / 金 1195 / 步数 9297；
- 通关存档的紧凑序列化、校验与完整往返。

浏览器验收需要本机 Chrome/Chromium 与 `playwright-core`（已列为 devDependency）：

```bash
npm install
npm run serve
# 另开终端
npm run test:e2e
```

`tests/browser-e2e.mjs` 会实际验证：155 张图片加载、点击解锁音乐并推进 BGM、键盘移动、点击交互与音效、自动寻路、手动存档/读取、刷新续玩、怪物手册、道具袋、设置持久化、商店选择、原版事件对白分页、通关面板、坏自动档备份恢复、禁用 `localStorage` 的降级、1660 步通关状态在浏览器内恢复到 50F，以及 390px 手机布局无溢出和触控方向键可操作。最近一次结果和截图在 `verification/`。
