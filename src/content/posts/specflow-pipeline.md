---
title: SpecFlow 新版：一写一审的流水线
description: 新版 SpecFlow 让下一个 spec 的实现和上一个 spec 的审查同时进行。这台双轨机器演示它怎么做到只有一个 writer、不需要合并。
date: 2026-12-11
tags: [specflow, 工作流, 图解]
figure: specflow-pipeline
---

上面这台机器会自己运转，跑完一圈大约八十秒。点击它，或者聚焦后按 `→`，可以一步一步看；`←` 回退，`Home` 回到开头，`End` 跳到末尾。

[上一篇](/posts/specflow-as-a-machine/)画的是 SpecFlow 的默认模式：spec 一个接一个地实现、审查、通过，轨道上同一时刻只有一块。那台机器仍然准确。这一篇画的是之后加进 [SpecFlow-Protocol-Kit](https://github.com/TVTRayray/SpecFlow-Protocol-Kit) 的写审流水线（`execution.pipeline`）：spec 2 在主工作区里写的同时，spec 1 在另一个 git worktree 里被审查。另外还画了 worker 超过 lease 期限时 runtime 怎么处理。

## 怎么读这台机器

| 机器上的零件 | 协议里的概念 |
|---|---|
| 左前方的轨道、滑车和压床 | 主工作区。压床是 implementer，也是唯一的写位：同一时刻只有一个 spec 在写 |
| 龙门抓手落下时盖的圆戳 | `specflow commit --task`：只提交这个任务被接受的文件，状态文件随同一个提交写入，提交后工作区是干净的 |
| 右后方抬高的台面和千分表 | 审查用的 worktree。reviewer 固定在那次提交上检出，量的是提交，而不是主工作区里还在变化的文件 |
| 中间的缓冲台 | 已提交、正在等依赖通过 QA 的 spec。审查总是按依赖顺序进行 |
| 缓冲台旁的小灯 | `rechecks`：这个 spec 是在依赖返修之前做的，审查时要复核 |
| 压床和千分表顶上的灯 | 该工位的 worker 正持有 lease |
| 右前方面板：表盘、刻度槽、滑块、信标 | reconcile 定时器、写位 lease 的剩余时间、续期次数、"超过 lease 期限"的提醒 |
| 两把钥匙 | 计划和归档仍然都要人批准 |

## 一写一审，为什么不需要合并

流水线只允许一个 writer。审查者不改代码，只读一个固定的提交，所以两个 worker 并行，却不会有两份改动需要合并。代价是在交接处多了一道必经的工序：implementer 的结果导入后，必须先 `specflow commit`，runtime 才会派发下一个任务。这一步只提交该任务被接受的文件。如果用 `git add -A`，就会把另一个 worker 还没做完的改动一起提交。

一个 change 里同时在途的 spec 最多两个：一个占写位，一个在审查。

## 这一圈演示了什么

计划里 spec 2 依赖 spec 1，spec 3 依赖 spec 2。spec 1 声明了 `release: implemented`，意思是下游可以在它实现完、但还没通过 QA 时就开工。这个声明由人在批准计划时确认。

1. **提前放行。** spec 1 实现、提交，移上 worktree 台面。因为它声明了 `release: implemented`，spec 2 不等 spec 1 的审查结果就进入 `ready`。于是压床做 spec 2 的同时，千分表在量 spec 1。未经审查的实现最多只能叠一层：spec 1 自己的依赖必须已经全部通过。
2. **返修优先，但要等写位。** spec 1 被打回，进入 `repairing`。返修排在新工作之前，可写位正被 spec 2 占着，所以 spec 1 要等 spec 2 交还写位。已经开工的下游会照常做完；还没开工的下游会退回 `todo`。
3. **审查按依赖顺序。** spec 2 做完、提交，但它的审查必须等 spec 1 通过，所以先放上缓冲台。spec 1 回到压床返修。
4. **记下 rechecks。** 返修导入时，spec 2 是在旧版 spec 1 上做的，runtime 给它记下 `rechecks`。spec 1 复审通过后，轮到 spec 2 审查，reviewer 要额外确认它对返修后 spec 1 的用法仍然成立。通过后 `rechecks` 清除。
5. **spec 3 等到这时才放行。** spec 2 没有声明 `release: implemented`，所以 spec 3 要等 spec 2 通过 QA 才进入 `ready`。

## 做完却没写结果的 worker

spec 3 演示的是一次真实发生过的故障：worker 做完了，却一直没写结果文件，lease 被静默续期了九个小时。

- `lease_minutes` 是**没有人观察时**的期限。lease 到期时，如果 hc 报告 worker 还在运行，runtime 就续期，并记下续期次数，也就是面板上的滑块。
- 从到期那一刻起，这个 worker 就被当作"可能卡住"：`next` 给出一个 operator 动作，`brief` 标出 `past its lease 1×`。启用了 recovery 的定时 reconcile 会通知主控一次，相同情况不重复通知，也就是面板上亮起的信标。
- 卡住的 worker 不会自己发消息，所以需要定时器来唤醒主控。定时器由 systemd 用户单元驱动，只有在存在活跃 lease 时才真正运行 reconcile，所以表盘只在有灯亮着时转动。
- runtime 分不清"慢"和"卡住"，只负责提醒；由人用 `hc read` 查看终端，再决定是用 `hc send` 提醒，还是结束 worker 后续作。reconcile 从不替人批准、resolve 或提交。

## 这张图省略了什么

- 同一时刻最多两个 spec 在途，图里也只画了两条轨道。依赖返修时把尚未开工的下游退回 `todo`（`spec_withdrawn`）这一步，动线里没有出现。
- `blocked`、`decision_required`、取消和修复次数用尽，在[上一篇](/posts/specflow-as-a-machine/)的机器里画过，这里没有重复。
- 中断恢复的其他情况没有画：休眠、断网、重启后由 reconcile 自动导入结果、续作消失的 worker、接管派发了一半的 worker。lease 只计算机器醒着的时间。
- 执行当前 change 时提前规划下一个 change（`max_executing_changes: 1`）也没有画。
- 毛坯高 16、目标高 12、公差 ±0.4，以及 lease 时长和续期次数，都是示意值。状态名、放行与返修规则、提交和提醒的行为来自 runtime 源码（`src/state.ts`、`src/next.ts`、`src/commands/execute.ts`）与配置文档。

## 图是怎么做的

和上一篇一样，图用 [Anatomy](https://github.com/wheresryan22/anatomy) 的套件生成：一段构建期生成的内联 SVG，加上一段驱动它的脚本，没有外部请求。这次每一步写成依次执行的动作组，组内的动作同时进行，所以两台滑车可以一起走。前进时逐个播放动作组；回退和跳转时直接落到那一步结束时的姿态。千分表的读数取自测杆此刻的实际高度。
