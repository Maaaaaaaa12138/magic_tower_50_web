# 魔塔 50 层资料与素材调研

调研日期：2026-12-19。目标是找到一套能够完整复刻经典 50 层、包含图片/文本/音乐，并且每一项资源都能追溯许可的来源，而不是只参考数值后重新绘制。

## 候选来源与筛选

| 项目 | 观察 | 结论 |
|---|---|---|
| [yunny0/magic-tower-50-remaster](https://github.com/yunny0/magic-tower-50-remaster) @ `4a1ccc5` | MIT；0F–50F、34 怪物、32 道具、39 NPC、27 事件、6 类门；155 张经典 PNG、7 个音效；附带 1660 步通关审计和逐步状态报告。其第三方声明将地图数据、经典图片和音效追溯到 MIT 的 tacthgin/MagicTower。 | **主数据与素材来源** |
| [tacthgin/MagicTower](https://github.com/tacthgin/MagicTower) @ `651515b` | MIT；经典 50 层内容的直接上游。 | **溯源依据** |
| [ckcz123/mota-js](https://github.com/ckcz123/mota-js) @ `3efb548` | BSD-3-Clause；HTML5 魔塔样板，仓库随附 `project/bgms/bgm.mp3`。 | **经典 H5 BGM 来源** |
| [m8705/MAGIC-TOWER-JS](https://github.com/m8705/MAGIC-TOWER-JS) | 仓库许可为 GPL-3.0，但 README 明确写明图片来自网络、非作者所有、仅供学习；仅完成前 10 层事件。 | 排除素材；不把“可查看”当作可再分发 |
| [orochitian/mota](https://github.com/orochitian/mota) / [justinmzt/mota](https://github.com/justinmzt/mota) | 无仓库许可，README 声明素材来自百度贴吧或网络。 | 排除素材 |
| [JockerLUO/mota50-wechat](https://github.com/JockerLUO/mota50-wechat) | GPL-3.0；使用大量 CC0 替代美术，不是原版图片。 | 仅用于理解数据考证方法，不复制其 GPL 地图或替代美术 |
| [xdw-h/mota-50](https://github.com/xdw-h/mota-50) | 保存 H5 魔塔广场的 2026 复刻；README 明确说明引擎 BSD 许可不覆盖原塔地图、剧情和音画，也不授予整体再分发许可。 | 不作为素材包 |

## 采用的经典规则

公开数据和通关审计交叉确认了以下基准：

- 主塔 1F–50F，完整原版流程另含 0F 地下室；棋盘 11×11。
- 角色使用 HP、攻击、防御、金币与三色钥匙，没有经验和等级。
- 勇者通常先手；普攻每回合伤害为 `max(攻击 - 防御, 0)`，攻击次数向上取整，玩家承受的反击回合数通常为攻击次数减一；特殊先手、十字架倍率、地图魔法和首击规则会修改该计算。
- 药水与宝石按 `clamp(ceil(floor / 10), 1, 5)` 成长。
- 祭坛价格序列为 `20, 40, 80, 140, 220...`，四档区间为 4/12/32/46 层；生命收益随购买次数增长，攻防收益随区域倍率增长。
- 特殊系统包括暗墙、机关白墙、怪物门、地图魔法、神圣盾免疫、炸弹、镐、地震卷轴、冰冻魔法、楼层传送、上下楼器与 24F→50F 剧情传送。

规则实现逐句对照主来源的 GameCore 行为移植到 `src/core.js`。由于主来源已经提供完整通关审计，本工程把整条 1660 步路线作为规则回归，而不只测试零散公式。

## 文本与素材完整性

- `data/` 下的怪物、道具、门、NPC、事件、规则和楼层 JSON 保持原文件内容，不润色、不改写。
- `assets/classic/` 的 155 张 PNG 保持原文件字节。
- `assets/audio/` 的 7 个 MP3 保持原文件字节。
- `SOURCE_MANIFEST.json` 记录每个文件的来源、提交号和 SHA-256；`tests/content.test.mjs` 每次测试都会重新计算哈希。
- 运行时只读取工程本地文件，不请求上述 GitHub 仓库。

## 背景音乐说明

经典 50 层归档中可核实为原版的是 7 个音效。remaster 仓库里的两首 `tower_*.wav` 在该仓库说明中明确是“项目原创生成音乐，不使用 Flash 样本或旋律”，因此没有把它们当作原版音乐使用。

为了同时满足“包含音乐”和“来源可追溯”，本工程采用 `ckcz123/mota-js` 仓库在 BSD-3-Clause 下随附的 `project/bgms/bgm.mp3` 作为经典 H5 魔塔 BGM。游戏内来源页明确写明来源，不把它描述为 Flash 独立原曲。若后续获得另一份有授权的原版 BGM，只需替换 `assets/bgm/classic-bgm.mp3` 并重新生成清单。

## 复刻边界

- 采用原版 0F–50F 数据与原版机制，不额外设计关卡。
- 网页布局按现代桌面/手机重新实现，但游戏内地图图块、角色、怪物、道具、NPC、对白、音效分类和音乐均使用上述原版资源。
- 没有接入原 Flash 播放器外框，也没有实现联网排行、云存档或账号。
