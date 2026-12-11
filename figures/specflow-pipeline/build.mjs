// SpecFlow 写审流水线：把 execution.pipeline（一写一审、固定提交审查、release: implemented、返修优先与 rechecks）
// 以及 lease 续期 / 超期提醒画成一台双轨台面机器。
// 用法：node figures/specflow-pipeline/build.mjs [--preview]
// 产物：src/figures/specflow-pipeline.html；--preview 另写两份独立预览页（深色、浅色）。
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as k from "../kit/iso-kit.mjs";

const { slabOf, solidSvg, lineSvg, dotsSvg, planOutline, insetPlan, iso, lineOnTop, translateAlong, depthOf } = k;
const HERE = dirname(fileURLToPath(import.meta.url));

const WIDTH = 640;
const HEIGHT = 340;
const PLATE = { x: -172, y: -96, w: 322, d: 160, r: 8 };
const PLATE_H = 10;
const FOOT_H = 5;
// 审查侧的独立台面（worktree）
const SUB = { x: -56, y: -92, w: 198, d: 82, r: 4 };

// 模型常量：构建脚本与页面脚本共用同一份。
const C = {
  WY: 18, RY: -22, BY: 0, RISE: 2,
  HOME: -140, GATE: -114, PRESS: -76, XF: -34, GAUGE: 10, SLOT: [48, 70, 92],
  DECK: 6, DR: 8, LEVEL: 18, BLANK: 16, NOMINAL: 12, TOL: 0.4, MAX: 2,
  RAM_UP: 26, PLG_UP: 26.5, PER_TURN: 10, DIAL_R: 16, DIAL_TOP: 57,
  GZ_UP: 44, PUSH: 24, PUSH_FACE: 9, TRAY_IN: 20,
  GATE_LIFT: 20.6, SHUT_LIFT: 22, RIDER_STEP: 12, RENEW_STEP: 5.5, METER: 12,
  KEYA: [-114, 54], KEYB: [128, -30], KEY_Z: 8.2,
  DIAL: [103, 42], PANEL_Z: 8, PX: 92, PY: 32,
};

const P = k.fitProjection(
  [
    ...k.boxCorners(PLATE, -PLATE_H - FOOT_H, 0),
    [C.HOME - 14, C.WY - 14, 67], [C.HOME + 14, C.WY + 14, 67],
    [C.PRESS, C.WY + 8, 68], [C.XF, -53, 70], [C.XF, 44, 70],
  ],
  WIDTH,
  HEIGHT,
  { pad: 22, azimuth: 58 },
);

const at = (point) => iso(point, P);
const S = (paths, style) => solidSvg(paths, style);
const L = (d, style) => lineSvg(d, style);
const D = (points, style) => dotsSvg(points, style);
const box = (x, y, w, d, r = 0.5) => ({ x, y, w, d, r });
const slab = (plan, z, h, steps = 3, bevel = 0) => slabOf(plan, z, h, P, steps, bevel);
const cyl = (x, y, r, z, h, steps = 24, bevel = 0) => k.cylinder(x, y, r, z, h, P, steps, bevel);
const poly = (points) => k.pathOf(points.map(at), true);
const part = (name, body, extra = "") => `<g data-part="${name}"${extra}>${body}</g>`;
const layer = (name) => `<g data-layer="${name}"></g>`;

// ---------- 页面与构建共用的纯函数（会被 toString 内联进页面） ----------

function blockSvg(index, height, mark) {
  const plan = { x: -8, y: -8, w: 16, d: 16, r: 1.5 };
  const top = C.DECK + height;
  const pips = [[[0, 0]], [[-2.6, 0], [2.6, 0]], [[-3.6, 0], [0, 0], [3.6, 0]]][index];
  return (
    solidSvg(slabOf(plan, C.DECK, height, P, 3, 0.5), { tone: "hi", crease: "lo" }) +
    lineSvg(planOutline(insetPlan(plan, 2.4), top, P, 3), { tone: "faint" }) +
    (mark ? lineSvg(k.ring(0, 0, 5.6, top, P, 28), { tone: "lit" }) + dotsSvg([iso([5.6, 0, top], P), iso([-5.6, 0, top], P)], { size: 0.45, tone: "hi" }) : "") +
    dotsSvg(pips.map(([x, y]) => iso([x, y, top], P)), { size: 0.75, tone: "hi" })
  );
}

function needleD(turn) {
  const angle = turn * Math.PI * 2;
  const x = C.GAUGE, y = C.RY;
  const reach = C.DIAL_R - 4;
  return lineOnTop([x - Math.sin(angle) * 3, y + Math.cos(angle) * 3], [x + Math.sin(angle) * reach, y - Math.cos(angle) * reach], C.DIAL_TOP + 0.2, P);
}

function keyD(centre, turned, z) {
  const angle = (turned * Math.PI) / 2;
  return lineOnTop(centre, [centre[0] + Math.sin(angle) * 2.9, centre[1] - Math.cos(angle) * 2.9], z + C.KEY_Z + 0.05, P);
}

function dialD(angle) {
  const [x, y] = C.DIAL;
  return lineOnTop([x, y], [x + Math.sin(angle) * 5, y - Math.cos(angle) * 5], C.PANEL_Z + 1.25, P);
}

function rodSvg(gz) {
  return solidSvg(k.cylinder(C.XF, 0, 1.5, gz + 3, Math.max(0.5, 59 - gz - 3), P, 16), { tone: "mid", crease: "none" });
}

// 一个 change、三个 spec：spec 1 声明 release: implemented，spec 2 依赖 spec 1，spec 3 依赖 spec 2。
// 每一步列出依次执行的动作组；组内动作同时进行。状态名与规则取自 src/state.ts、src/next.ts、src/commands/execute.ts。
function buildSteps() {
  const steps = [];
  const cur = { W: C.HOME, R: C.XF, ram: C.RAM_UP, gy: C.BY, gz: C.GZ_UP, plg: C.PLG_UP, push: 0, keyA: 0, gate: 0, keyB: 0, shut: 0, tray: 0, att: 0, leaseW: 0, leaseR: 0, meter: 0, renew: 0, over: 0, recheck: 0 };
  const blk = [0, 1, 2].map((i) => ({ loc: "m" + i, h: C.BLANK, mark: 0 }));
  const sp = ["todo", "todo", "todo"];
  const T = (key, value) => ["to", key, value];
  const apply = (action) => {
    const [kind, a, b] = action;
    if (kind === "to" || kind === "lin") cur[a] = b;
    if (kind === "loc") blk[a].loc = b;
    if (kind === "mark") blk[a].mark = b;
    if (kind === "press") { blk[a].h = b; cur.ram = C.DECK + b; }
  };
  const add = (phase, note, groups = [], states = {}, dwell = 0.6) => {
    groups.forEach((group) => group.forEach(apply));
    Object.entries(states).forEach(([i, value]) => (sp[i] = value));
    steps.push({ phase, note, dwell, groups, sp: [...sp], end: { S: { ...cur }, B: blk.map((b) => ({ ...b })) } });
  };
  const h = (i) => blk[i].h;
  const take = (i) => [[["loc", i, "W"], ...[0, 1, 2].filter((j) => j > i && blk[j].loc[0] === "m").map((j) => ["loc", j, "m" + (j - i - 1)])]];
  const stamp = (i) => [[T("W", C.XF), T("gy", C.WY)], [T("gz", C.DECK + h(i))], [["mark", i, 1]], [["wait", 0.4]]];
  const lift = (i) => [[["loc", i, "G"]], [T("gz", C.GZ_UP)]];
  const lower = (i, y, deck, loc) => [[T("gy", y)], [T("gz", deck + h(i))], [["loc", i, loc]], [T("gz", C.GZ_UP)]];
  const pick = (i, y, deck) => [[T("gy", y)], [T("gz", deck + h(i))], ...lift(i)];
  const toTray = (i) => [[T("R", C.SLOT[i])], [["loc", i, "P"]], [T("push", 1)], [["loc", i, "T"]], [T("push", 0)]];

  add("planning", "规划中：planner 拆出 3 个 spec，spec 1 声明 release: implemented", [], {}, 1.1);
  add("awaiting_plan_approval", "计划连同 release 声明一起等人批准", [], {}, 1.2);
  add("executing", "人转动钥匙批准计划，闸门升起；spec 1 就绪", [[T("keyA", 1)], [T("gate", 1)]], { 0: "ready" });
  add("executing", "派发 implementer：spec 1 取得唯一的写位 lease", [[T("leaseW", 1), T("meter", 1)], ...take(0), [T("W", C.PRESS)], [["press", 0, 13.6]]], { 0: "implementing" });
  add("executing", "实现完成：校验写入范围后导入，spec 1 → reviewing", [[T("ram", C.RAM_UP), T("leaseW", 0), T("meter", 0)]], { 0: "reviewing" });
  add("executing", "specflow commit：只提交这个任务被接受的文件，盖上提交戳", stamp(0));
  add("executing", "spec 1 移上 worktree 台面，reviewer 固定在这次提交上；spec 2 不等 QA 就放行", [...lift(0), ...lower(0, C.RY, C.DR, "R")], { 1: "ready" });
  add("executing", "一写一审同时进行：spec 2 在主工作区实现，spec 1 在 worktree 里审查", [[T("leaseW", 1), T("meter", 1), T("leaseR", 1), T("W", C.HOME), T("R", C.GAUGE), T("gy", C.BY)], ...take(1), [T("W", C.PRESS), T("plg", C.DR + h(0))], [["press", 1, 12.2]]], { 1: "implementing" }, 0.9);
  add("executing", "QA 打回（偏差 +1.6）：spec 1 → repairing，修复 1/2；返修排在新工作之前，但要等写位空出", [[T("plg", C.PLG_UP), T("leaseR", 0), T("att", 1)], [T("R", C.XF)]], { 0: "repairing" }, 1.2);
  add("executing", "spec 2 照常做完并导入；提交、盖戳", [[T("ram", C.RAM_UP), T("leaseW", 0), T("meter", 0)], ...stamp(1)], { 1: "reviewing" });
  add("executing", "审查按依赖顺序：spec 2 先上缓冲台，等 spec 1 通过；spec 1 回到主工作区", [...lift(1), ...lower(1, C.BY, C.DECK, "B"), ...pick(0, C.RY, C.DR), ...lower(0, C.WY, C.DECK, "W")], {}, 0.6);
  add("executing", "派发修复轮：只改 QA 报告列出的问题", [[T("leaseW", 1), T("meter", 1), T("W", C.PRESS)], [["press", 0, 12.1]], [["mark", 0, 0]]], { 0: "implementing" });
  add("executing", "修复导入并提交；spec 2 是在旧版 spec 1 上做的，记下 rechecks", [[T("ram", C.RAM_UP), T("leaseW", 0), T("meter", 0), T("recheck", 1)], ...stamp(0), ...lift(0), ...lower(0, C.RY, C.DR, "R")], { 0: "reviewing" });
  add("executing", "复审 spec 1：偏差 +0.1，在公差内，QA 通过", [[T("leaseR", 1), T("R", C.GAUGE), T("gy", C.BY)], [T("plg", C.DR + h(0))], [["wait", 0.5]]], { 0: "qa_passed" }, 0.9);
  add("executing", "spec 1 推入托盘，等待归档", [[T("plg", C.PLG_UP), T("leaseR", 0), T("att", 0)], ...toTray(0)]);
  add("executing", "轮到 spec 2：reviewer 同时复核它对返修后 spec 1 的使用", [[T("R", C.XF)], ...pick(1, C.BY, C.DECK), ...lower(1, C.RY, C.DR, "R"), [T("leaseR", 1), T("R", C.GAUGE), T("gy", C.BY)], [T("plg", C.DR + h(1))]], {}, 0.9);
  add("executing", "QA 通过，清除 rechecks；spec 3 依赖 spec 2，直到这时才放行", [[T("plg", C.PLG_UP), T("leaseR", 0), T("recheck", 0)], ...toTray(1)], { 1: "qa_passed", 2: "ready" });
  add("executing", "派发 spec 3；lease 期限是无人观察时的上限", [[T("leaseW", 1), T("meter", 1), T("W", C.HOME), T("R", C.XF)], ...take(2), [T("W", C.PRESS)], [["press", 2, 12.0]], [["lin", "meter", 0, 3]]], { 2: "implementing" });
  add("executing", "lease 到期，hc 报告 worker 仍在运行：续期，计数 1", [[T("meter", 1), T("renew", 1)], [["lin", "meter", 0, 3]]]);
  add("executing", "超过 lease 期限仍在运行（past its lease 1×）：可能卡住，reconcile 只通知主控一次", [[T("over", 1)]], {}, 1.8);
  add("executing", "人用 hc read 查看：做完了却没写结果；hc send 提醒后，结果导入", [[T("ram", C.RAM_UP)], [T("over", 0), T("leaseW", 0), T("renew", 0)]], { 2: "reviewing" });
  add("executing", "提交、盖戳，移上 worktree 台面", [...stamp(2), ...lift(2), ...lower(2, C.RY, C.DR, "R")]);
  add("executing", "审查 spec 3：一次通过", [[T("leaseR", 1), T("R", C.GAUGE), T("gy", C.BY), T("W", C.HOME)], [T("plg", C.DR + h(2))], [["wait", 0.5]]], { 2: "qa_passed" }, 0.9);
  add("executing", "spec 3 推入托盘", [[T("plg", C.PLG_UP), T("leaseR", 0)], ...toTray(2), [T("R", C.XF)]]);
  add("awaiting_archive_approval", "全部 qa_passed：validate 预演合并，等人批准归档", [], {}, 1.4);
  add("archived", "人转动第二把钥匙：托盘滑进柜子，Delta Spec 合并进 System Spec", [[T("keyB", 1)], [T("shut", 1)], [T("tray", 1)], [T("shut", 0)]], {}, 2.6);
  return steps;
}

// ---------- 静态几何 ----------

function floor() {
  const out = [`<path class="iso-halo" d="${k.haloOf(PLATE, -PLATE_H - FOOT_H, PLATE_H, P)}"/>`];
  const feet = k.corners(PLATE, 22).sort((a, b) => depthOf([...a, 0], P) - depthOf([...b, 0], P));
  for (const [x, y] of feet) {
    out.push(S(cyl(x, y, 7, -PLATE_H - FOOT_H, 1.6, 28), { tone: "lo" }));
    out.push(S(cyl(x, y, 5.4, -PLATE_H - FOOT_H + 1.6, FOOT_H - 1.6, 28), { tone: "mid" }));
  }
  out.push(S(slab(PLATE, -PLATE_H, PLATE_H, 8, 1.6), { tone: "mid" }));
  out.push(L(planOutline(insetPlan(PLATE, 5), 0, P), { tone: "lo" }));
  const screws = k.corners(PLATE, 10);
  out.push(L(screws.map(([x, y]) => k.ring(x, y, 2.2, 0, P, 16)).join(""), { tone: "lo" }));
  out.push(D(screws.map(([x, y]) => at([x, y, 0])), { size: 0.5 }));
  // 主工作区轨道旁的位置刻度尺
  const strip = box(-104, C.WY + 11.4, 78, 3.6, 0.6);
  out.push(S(slab(strip, 0, 0.6), { tone: "lo", crease: "none" }));
  const ticks = k.topTicks(strip.x + 3, strip.x + strip.w - 3, 4, 5, strip.y + 0.2, 0.6, [1.4, 2.6], P);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  // 铭牌
  const label = box(-160, -84, 34, 12, 1);
  out.push(S(slab(label, 0, 0.8, 4), { tone: "lo", crease: "none" }));
  out.push(L(planOutline(insetPlan(label, 1.6), 0.8, P, 3), { tone: "faint" }));
  out.push(L([[20, -80], [26, -77], [14, -74]].map(([w, y]) => lineOnTop([label.x + 4, y], [label.x + 4 + w, y], 0.8, P)).join(""), { tone: "lo", free: true }));
  out.push(D([at([label.x + 2, -78, 0.8]), at([label.x + label.w - 2, -78, 0.8])], { size: 0.45 }));
  // worktree 台面：独立的一块薄板，四角螺钉，前沿刻字
  out.push(S(slab(SUB, 0, C.RISE, 4, 0.4), { tone: "mid" }));
  out.push(L(planOutline(insetPlan(SUB, 3.5), C.RISE, P, 4), { tone: "faint" }));
  const subScrews = k.corners(SUB, 7);
  out.push(L(subScrews.map(([x, y]) => k.ring(x, y, 1.8, C.RISE, P, 16)).join(""), { tone: "lo" }));
  out.push(D(subScrews.map(([x, y]) => at([x, y, C.RISE])), { size: 0.45 }));
  out.push(k.faceTextSvg(k.topMatrix([112, -14.5], C.RISE, P, "x"), "worktree", { size: 4.1, tone: "lo" }));
  return out.join("");
}

const CAB = box(30, -84, 80, 28, 2);
const CAB_H = 46;
const FACE = -56;
const OPEN = { x0: 35, x1: 105, z0: 1.5 + C.RISE, z1: 22 + C.RISE };

function cabinet() {
  const z0 = C.RISE;
  const out = [];
  out.push(S(slab(CAB, z0, CAB_H, 4, 1), { tone: "mid", inner: L(k.sideSeam(CAB, z0 + 25, P, 4), { tone: "faint" }) }));
  out.push(L(planOutline(box(34, -80, 72, 20, 1.5), z0 + CAB_H, P, 3), { tone: "faint" }));
  out.push(D(k.corners(CAB, 7).map(([x, y]) => at([x, y, z0 + CAB_H])), { size: 0.45 }));
  out.push(S(slab(box(36, FACE, 68, 0.8, 0.2), z0 + 28, 5, 2), { tone: "lo", crease: "none" }));
  const { x0, x1, z0: oz0, z1 } = OPEN;
  const back = FACE - 26;
  const opening = [[x0, FACE, oz0], [x1, FACE, oz0], [x1, FACE, z1], [x0, FACE, z1]];
  out.push(`<clipPath id="sp-hole"><path d="${poly(opening)}"/></clipPath>`);
  out.push(
    `<g clip-path="url(#sp-hole)"><path class="sp-cav" d="${poly(opening)}"/>` +
      `<path class="sp-cav-wall" d="${poly([[x0, FACE, oz0], [x0, FACE, z1], [x0, back, z1], [x0, back, oz0]])}"/>` +
      `<path class="sp-cav-floor" d="${poly([[x0, FACE, oz0], [x1, FACE, oz0], [x1, back, oz0], [x0, back, oz0]])}"/></g>`,
  );
  out.push(L(poly(opening), { tone: "lo" }));
  out.push(`<clipPath id="sp-open"><path d="${slabOf(box(x0 - 0.6, FACE, x1 - x0 + 1.2, 120, 0), oz0 - 0.9, z1 - oz0 + 0.8, P, 1).fill}"/></clipPath>`);
  return out.join("");
}

const guide = (x) => S(slab(box(x, FACE, 2, 2.2, 0.3), C.RISE, CAB_H, 2), { tone: "mid", crease: "none" });

function shutter() {
  const z = C.RISE;
  return (
    S(slab(box(34.5, FACE + 0.4, 71, 1.4, 0.2), z + 1.5, 21.5, 2), { tone: "mid" }) +
    S(slab(box(66, FACE + 1.8, 8, 1.2, 0.3), z + 10, 2.4, 2), { tone: "mid", crease: "none" }) +
    D([[40, 12], [100, 12], [40, 20], [100, 20]].map(([x, zz]) => at([x, FACE + 1.8, z + zz])), { size: 0.45 })
  );
}

const TRAY = box(36, -54, 68, 18, 1);

function tray() {
  const z = C.RISE;
  const ty = C.RY - 23;
  const out = [S(slab(TRAY, z + 1.6, 4.4, 3, 0.4), { tone: "mid" })];
  out.push(L(C.SLOT.map((x) => planOutline(box(x - 8.4, ty - 8.4, 16.8, 16.8, 1.5), C.DR, P, 3)).join(""), { tone: "faint" }));
  for (const x of [64, 74.4]) out.push(S(slab(box(x, -36, 1.6, 2.4, 0.3), z + 3, 1.6, 2), { tone: "mid", crease: "none" }));
  out.push(S(slab(box(63, -33.8, 14, 1.4, 0.5), z + 2.6, 2.4, 2), { tone: "mid" }));
  return out.join("");
}

// 压床：implementer，主工作区里唯一的写位
function pressBack() {
  const x = C.PRESS, y = C.WY - 35;
  const base = box(x - 9, y - 9, 18, 18, 2);
  return (
    S(slab(base, 0, 6, 4, 0.6), { tone: "mid" }) +
    D(k.corners(base, 3).map(([px, py]) => at([px, py, 6])), { size: 0.45 }) +
    S(cyl(x, y, 4, 6, 52, 28), { tone: "mid", crease: "none" }) +
    L([22, 40].map((z) => k.sideArc(x, y, 4, z, P, 16)).join(""), { tone: "faint" })
  );
}

function ram() {
  const x = C.PRESS, y = C.WY;
  return S(cyl(x, y, 6.2, C.RAM_UP, 2.4, 28, 0.4), { tone: "hi", crease: "lo" }) + S(cyl(x, y, 3, C.RAM_UP + 2.4, 24, 20), { tone: "hi", crease: "none" });
}

function pressFront() {
  const x = C.PRESS, y = C.WY;
  const arm = box(x - 5.5, y - 41, 11, 49, 2.5);
  return (
    S(cyl(x, y, 5.2, 31, 27, 32), { tone: "mid", crease: "none" }) +
    L(k.knurl(x, y, 5.2, 31, 34.5, 30, P), { tone: "lo" }) +
    L([34.5, 54].map((z) => k.sideArc(x, y, 5.2, z, P, 20)).join(""), { tone: "faint" }) +
    S(slab(arm, 58, 7, 4, 0.7), { tone: "mid" }) +
    D([y - 22, y - 12].map((py) => at([x, py, 65])), { size: 0.45 }) +
    S(cyl(x, y - 35, 2.6, 65, 1.6, 20), { tone: "mid" }) +
    S(cyl(x, y, 3.6, 65, 3, 24), { tone: "mid" }) +
    L(k.knurl(x, y, 3.6, 65, 68, 22, P), { tone: "lo" })
  );
}

// lease 灯：持有 lease 时亮
const lamp = (name, x, y, z, r = 2.2) =>
  S(cyl(x, y, r + 0.9, z, 0.8, 20), { tone: "mid" }) + part(name, S(cyl(x, y, r, z + 0.8, 3, 20, 0.3), { tone: "mid", crease: "lo", className: "sp-lamp" }));

// 千分表：reviewer，在 worktree 台面上
function gaugeBack() {
  const x = C.GAUGE, y = C.RY - 35, z = C.RISE;
  const base = box(x - 9, y - 9, 18, 18, 2);
  return (
    S(slab(base, z, 6, 4, 0.6), { tone: "mid" }) +
    D(k.corners(base, 3).map(([px, py]) => at([px, py, z + 6])), { size: 0.45 }) +
    S(cyl(x, y, 3.2, z + 6, 40, 24), { tone: "mid", crease: "none" }) +
    L([20, 34].map((h) => k.sideArc(x, y, 3.2, z + h, P, 16)).join(""), { tone: "faint" }) +
    S(slab(box(x - 7, y - 7, 14, 14, 2.5), z + 46, 10, 4, 0.6), { tone: "mid" }) +
    S(cyl(x, y, 3.2, z + 56, 8, 24), { tone: "mid", crease: "none" }) +
    S(cyl(x, y, 3.8, z + 64, 1.6, 24), { tone: "mid" }) +
    S(slab(box(x + 7, y - 1.4, 3, 2.8, 0.8), z + 49, 4, 2), { tone: "mid", crease: "none" }) +
    S(cyl(x + 11.4, y, 2.6, z + 48, 6, 18), { tone: "mid" }) +
    L(k.knurl(x + 11.4, y, 2.6, z + 48, z + 54, 18, P), { tone: "lo" }) +
    lamp("leaseR", x - 3.4, y + 3.4, z + 56, 1.9)
  );
}

function plunger() {
  return S(cyl(C.GAUGE, C.RY, 2.4, C.PLG_UP, 2, 16), { tone: "hi", crease: "lo" }) + S(cyl(C.GAUGE, C.RY, 1.3, C.PLG_UP + 2, 22, 14), { tone: "hi", crease: "none" });
}

function gaugeFront(body) {
  const x = C.GAUGE, y = C.RY, z = C.RISE;
  const top = C.DIAL_TOP;
  const R = C.DIAL_R;
  const out = [];
  out.push(S(slab(box(x - 3, y - 28, 6, 13, 1.5), z + 48.5, 4, 3, 0.4), { tone: "mid" }));
  out.push(body);
  out.push(S(cyl(x, y, 2.8, z + 30, 16, 20), { tone: "mid" }));
  out.push(L(k.sideArc(x, y, 2.8, z + 34, P, 12), { tone: "lo" }));
  out.push(S(cyl(x, y, R, z + 46, 9, 64, 0.8), { tone: "hi", crease: "lo" }));
  out.push(L(k.knurl(x, y, R, top - 3.4, top, 84, P, 0.3), { tone: "lo" }));
  out.push(L(k.sideArc(x, y, R, top - 3.4, P, 40), { tone: "faint" }));
  out.push(L(k.ring(x, y, R - 2.2, top, P, 64), { tone: "lo" }));
  const ticks = k.radialTicks(x, y, R - 3, 50, 5, top, [1.3, 2.6], P);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  const span = (C.TOL / C.PER_TURN) * Math.PI * 2;
  const arc = Array.from({ length: 9 }, (_, i) => -span + (i / 8) * span * 2).map((a) => [x + Math.sin(a) * (R - 6.4), y - Math.cos(a) * (R - 6.4)]);
  out.push(L(k.onTop(arc, top, P), { tone: "hi" }));
  out.push(L([-span, span].map((a) => lineOnTop([x + Math.sin(a) * (R - 6.4), y - Math.cos(a) * (R - 6.4)], [x + Math.sin(a) * (R - 3), y - Math.cos(a) * (R - 3)], top, P)).join(""), { tone: "hi" }));
  out.push(S(slab(box(x + R - 1, y - 2.4, 5, 4.8, 1.2), z + 48, 5, 3), { tone: "mid" }));
  out.push(S(slab(box(x + R + 3.6, y - 3.2, 2.6, 6.4, 1.2), z + 47.2, 6.6, 3), { tone: "mid" }));
  out.push(L(k.ring(x, y, 1.6, top, P, 16), { tone: "mid" }));
  out.push(`<path data-part="needle" class="iso-line" data-tone="lit" data-free="start" d="${needleD((C.PLG_UP - C.DR - C.NOMINAL) / C.PER_TURN)}" style="stroke-width:1.1"/>`);
  return out.join("");
}

// 料仓塔
const TOWER = 12.6;
const towerPost = (sx, sy) =>
  S(slab(box(C.HOME + sx * TOWER - 2.2, C.WY + sy * TOWER - 2.2, 4.4, 4.4, 0.6), 0, 1, 2), { tone: "lo", crease: "none" }) +
  S(slab(box(C.HOME + sx * TOWER - 1.2, C.WY + sy * TOWER - 1.2, 2.4, 2.4, 0.4), 1, 63, 2), { tone: "mid", crease: "none" });
const towerBarX = (sy, z) => S(slab(box(C.HOME - TOWER - 1.2, C.WY + sy * TOWER - 1.2, TOWER * 2 + 2.4, 2.4, 0.5), z, 2.4, 2), { tone: "mid" });
const towerBarY = (sx, z) => S(slab(box(C.HOME + sx * TOWER - 1.2, C.WY - TOWER - 1.2, 2.4, TOWER * 2 + 2.4, 0.5), z, 2.4, 2), { tone: "mid" });
const towerBack = () => towerPost(-1, -1) + towerPost(1, -1) + towerBarX(-1, 30) + towerBarY(-1, 30);
const towerFront = () => towerPost(-1, 1) + towerPost(1, 1) + towerBarX(-1, 64) + towerBarY(-1, 64) + towerBarY(1, 64) + towerBarX(1, 64);

// 计划闸门
const gatePost = (sy) =>
  S(slab(box(C.GATE - 2.5, C.WY + (sy > 0 ? 16 : -21), 5, 5, 0.6), 0, 1.2, 2), { tone: "lo", crease: "none" }) +
  S(slab(box(C.GATE - 1.5, C.WY + (sy > 0 ? 17 : -20), 3, 3, 0.5), 1.2, 44.8, 2, 0.3), { tone: "mid" });

function gatePlate() {
  return (
    S(slab(box(C.GATE - 0.8, C.WY - 15.5, 1.6, 31, 0.2), 3.4, 20, 2), { tone: "mid" }) +
    D([[-11, 8], [11, 8], [-11, 19], [11, 19]].map(([y, z]) => at([C.GATE + 0.8, C.WY + y, z])), { size: 0.45 })
  );
}

const gateBeam = () => S(slab(box(C.GATE - 2.5, C.WY - 21.5, 5, 43, 1), 46, 4, 3, 0.5), { tone: "mid" }) + D([-18.5, 18.5].map((y) => at([C.GATE, C.WY + y, 50])), { size: 0.45 });

function rails(y0, x0, x1, z) {
  const out = [];
  for (const y of [y0 - 9, y0 + 5]) {
    out.push(S(slab(box(x0, y, x1 - x0, 4, 1), z, 3, 3, 0.4), { tone: "mid" }));
    const n = Math.round((x1 - x0) / 50);
    out.push(D(Array.from({ length: n + 1 }, (_, i) => at([x0 + 6 + ((x1 - x0 - 12) * i) / n, y + 2, z + 3])), { size: 0.4 }));
  }
  for (const x of [x0 - 5, x1]) {
    out.push(S(slab(box(x, y0 - 12, 5, 24, 1.2), z, 7, 3, 0.5), { tone: "mid" }));
    out.push(D([at([x + 2.5, y0 - 8, z + 7]), at([x + 2.5, y0 + 8, z + 7])], { size: 0.45 }));
  }
  return out.join("");
}

function carriage(x0, y0, deck, pointer) {
  const plan = box(x0 - 11, y0 - 11, 22, 22, 2);
  const z = deck - 3;
  return (
    S(slab(plan, z, 3, 4, 0.5), { tone: "mid" }) +
    S(slab(box(x0 - 8.5, y0 + 9, 17, 2.2, 0.4), z - 1.4, 4.4, 2), { tone: "mid" }) +
    (pointer ? S(slab(box(x0 - 1.4, y0 + 11.2, 2.8, 1.8, 0.3), z, 2.2, 2), { tone: "hi", crease: "lo" }) + D([at([x0, y0 + 12.1, z + 2.2])], { size: 0.45 }) : "") +
    L(planOutline(box(x0 - 8.6, y0 - 8.6, 17.2, 17.2, 1.8), deck, P, 3), { tone: "faint" }) +
    D(k.corners(plan, 1.8).map(([x, y]) => at([x, y, deck])), { size: 0.4 })
  );
}

// 缓冲台：已提交、等待按依赖顺序审查的 spec
function buffer() {
  const x = C.XF, y = C.BY;
  const plan = box(x - 9, y - 8, 18, 16, 1.5);
  return (
    S(slab(box(x - 11, y - 9.5, 22, 19, 1.5), 0, 1.2, 3), { tone: "lo", crease: "none" }) +
    D(k.corners(box(x - 11, y - 9.5, 22, 19), 1.4).map(([px, py]) => at([px, py, 1.2])), { size: 0.4 }) +
    S(slab(plan, 1.2, C.DECK - 1.2, 4, 0.5), { tone: "mid" }) +
    L(planOutline(insetPlan(plan, 1.2), C.DECK, P, 3), { tone: "faint" })
  );
}

// rechecks 指示：缓冲台旁的小灯柱
const recheckPost = () => {
  const x = C.XF + 14, y = C.BY + 5;
  return S(cyl(x, y, 2.4, 0, 1, 18), { tone: "lo" }) + S(cyl(x, y, 0.9, 1, 4, 12), { tone: "mid", crease: "none" }) + part("recheck", S(cyl(x, y, 1.6, 5, 2.2, 18, 0.3), { tone: "mid", crease: "lo", className: "sp-lamp" }));
};

// 龙门抓手：盖提交戳，并把块在主工作区、缓冲台与 worktree 之间搬运
const BEAM = { y0: -53, y1: 44, z: 62 };
const gantryLeg = (y, z0) =>
  S(slab(box(C.XF - 5, y - 4, 10, 8, 1), z0, 1.4, 3), { tone: "lo", crease: "none" }) +
  D([at([C.XF - 3.6, y, z0 + 1.4]), at([C.XF + 3.6, y, z0 + 1.4])], { size: 0.4 }) +
  S(slab(box(C.XF - 2, y - 2, 4, 4, 0.6), z0 + 1.4, BEAM.z - z0 - 1.4, 2, 0.3), { tone: "mid" });

function gantryBeam() {
  return (
    S(slab(box(C.XF - 3, BEAM.y0, 6, BEAM.y1 - BEAM.y0, 1), BEAM.z, 4, 3, 0.5), { tone: "mid" }) +
    D([BEAM.y0 + 3, BEAM.y1 - 3].map((y) => at([C.XF, y, BEAM.z + 4])), { size: 0.45 }) +
    L(lineOnTop([C.XF, BEAM.y0 + 7], [C.XF, BEAM.y1 - 7], BEAM.z + 4, P), { tone: "faint" }) +
    D([at([C.XF, BEAM.y0 + 7, BEAM.z + 4]), at([C.XF, BEAM.y1 - 7, BEAM.z + 4])], { size: 0.35 })
  );
}

// 抓手拆成两半：远侧手指画在块后面，压板和近侧手指画在块前面
const gripperBack = () => S(slab(box(C.XF - 10.5, -3, 1.6, 6, 0.3), C.GZ_UP - 7, 7, 2), { tone: "mid", crease: "none" });
function gripper() {
  const x = C.XF, z = C.GZ_UP;
  return (
    S(slab(box(x - 10.5, -4, 21, 8, 1), z, 3, 3, 0.4), { tone: "mid" }) +
    S(slab(box(x + 8.9, -3, 1.6, 6, 0.3), z - 7, 7, 2), { tone: "mid", crease: "none" }) +
    D([at([x - 7.5, 0, z + 3]), at([x + 7.5, 0, z + 3])], { size: 0.4 })
  );
}

function headSvg() {
  const x = C.XF;
  return (
    S(slab(box(x - 7, -6, 14, 12, 1.5), 59, 10, 4, 0.6), { tone: "mid" }) +
    L(planOutline(insetPlan(box(x - 7, -6, 14, 12, 1.5), 1.6), 69, P, 3), { tone: "faint" }) +
    D([at([x - 4.5, -3.5, 69]), at([x + 4.5, 3.5, 69])], { size: 0.4 })
  );
}

// 推杆把通过 QA 的块推上托盘
const RODS = [59, 81];
function pusher() {
  const y = C.RY + C.PUSH_FACE, z = C.DR + 0.4;
  return (
    S(slab(box(36, y, 68, 3, 1), z, 5, 3, 0.4), { tone: "mid" }) +
    D([42, 70, 98].map((x) => at([x, y + 1.5, z + 5])), { size: 0.4 }) +
    RODS.map((x) => S(slab(box(x - 1.2, y + 3, 2.4, 41, 0.4), z + 1.3, 2.4, 2), { tone: "hi", crease: "none" })).join("")
  );
}

function actuators() {
  const out = [];
  const y0 = C.RY + 27;
  for (const x of RODS) {
    const body = box(x - 5, y0, 10, 27, 1.5);
    out.push(S(slab(box(x - 4.5, y0 + 2, 9, 4, 0.5), 0, 3, 2), { tone: "lo", crease: "none" }));
    out.push(S(slab(box(x - 4.5, y0 + 20, 9, 4, 0.5), 0, 3, 2), { tone: "lo", crease: "none" }));
    out.push(S(slab(box(x - 2.4, y0 - 1.6, 4.8, 1.6, 0.4), 6.5 + C.RISE, 4.8, 2), { tone: "mid" }));
    out.push(S(slab(body, 3, 13, 4, 0.6), { tone: "mid" }));
    out.push(L(planOutline(insetPlan(body, 2), 16, P, 3), { tone: "faint" }));
    out.push(D([at([x, y0 + 4.5, 16]), at([x, y0 + 22.5, 16])], { size: 0.5 }));
  }
  return out.join("");
}

// 修复计数：qa_attempts，上限 2
function counter() {
  const x = C.GAUGE + 6, y = C.WY - 12;
  const strip = box(x - 24, y, 40, 9, 1);
  const ticks = k.topTicks(x - 16, x + 8, C.RIDER_STEP, 1, strip.y + 0.2, 1, [3, 3], P);
  return (
    S(slab(strip, 0, 1, 3), { tone: "lo", crease: "none" }) +
    L(ticks.major + ticks.minor, { tone: "mid" }) +
    S(slab(box(x - 21.5, y + 5.5, 35, 2, 0.5), 1, 1.2, 2), { tone: "mid", crease: "none" }) +
    S(slab(box(x - 22.4, y + 4.5, 2, 4, 0.5), 1, 3.5, 2), { tone: "mid" }) +
    S(slab(box(x + 11.6, y + 4.5, 2, 4, 0.5), 1, 3.5, 2), { tone: "mid" })
  );
}

function rider() {
  const x = C.GAUGE + 6 - 16, y = C.WY - 12;
  return S(slab(box(x - 3, y + 4, 6, 5, 1), 1, 4.6, 3, 0.4), { tone: "hi", crease: "lo" }) + L(lineOnTop([x, y + 4], [x, y + 9], 5.6, P), { tone: "hi" });
}

function keyBox(centre, name, z0) {
  const [cx, cy] = centre;
  const plan = box(cx - 7, cy - 6, 14, 12, 1.5);
  return (
    S(slab(plan, z0, 6, 3, 0.6), { tone: "mid" }) +
    L(planOutline(insetPlan(plan, 1.6), z0 + 6, P, 3), { tone: "faint" }) +
    D([at([cx - 5, cy + 4, z0 + 6]), at([cx + 5, cy - 4, z0 + 6])], { size: 0.45 }) +
    S(cyl(cx, cy, 3.4, z0 + 6, C.KEY_Z - 6, 28), { tone: "hi", crease: "lo" }) +
    L(k.knurl(cx, cy, 3.4, z0 + 6, z0 + C.KEY_Z, 22, P), { tone: "lo" }) +
    `<path data-part="${name}" class="iso-line" data-tone="hi" data-free="end" d="${keyD(centre, 0, z0)}" style="stroke-width:1"/>` +
    D([at([cx, cy, z0 + C.KEY_Z])], { size: 0.6, tone: "hi" })
  );
}

// lease 面板：reconcile 定时器表盘、写位 lease 剩余量、续期计数、超期信标
const PANEL = box(C.PX, C.PY, 46, 20, 1.5);
function panel() {
  const z = C.PANEL_Z;
  const [dx, dy] = C.DIAL;
  const out = [];
  out.push(S(slab(PANEL, 0, z, 3, 0.6), { tone: "mid", inner: L(k.sideSeam(PANEL, 3, P, 3), { tone: "faint" }) }));
  out.push(D([at([PANEL.x + 2, PANEL.y + 2, z]), at([PANEL.x + PANEL.w - 2, PANEL.y + 2, z]), at([PANEL.x + 2, PANEL.y + PANEL.d - 2, z]), at([PANEL.x + PANEL.w - 2, PANEL.y + PANEL.d - 2, z])], { size: 0.4 }));
  // reconcile 定时器
  out.push(S(cyl(dx, dy, 7, z, 1.2, 40, 0.3), { tone: "hi", crease: "lo" }));
  const ticks = k.radialTicks(dx, dy, 6.4, 12, 3, z + 1.2, [0.9, 1.6], P);
  out.push(L(ticks.minor, { tone: "lo" }), L(ticks.major, { tone: "mid" }));
  out.push(`<path data-part="dial" class="iso-line" data-tone="lit" data-free="end" d="${dialD(0)}" style="stroke-width:0.9"/>`);
  out.push(D([at([dx, dy, z + 1.2])], { size: 0.55, tone: "mid" }));
  // lease 剩余量槽
  const slot = box(C.PX + 23, C.PY + 3, 16, 4, 1.2);
  out.push(S(slab(slot, z, 0.4, 3), { tone: "lo", crease: "none" }));
  out.push(L(k.topTicks(slot.x + 1, slot.x + slot.w - 1, 3.5, 2, slot.y + 4.2, z + 0.4, [0.9, 1.4], P).major, { tone: "faint" }));
  // 续期计数槽
  const track = box(C.PX + 23, C.PY + 12.5, 16, 4, 1.2);
  out.push(S(slab(track, z, 0.4, 3), { tone: "lo", crease: "none" }));
  out.push(L(k.topTicks(track.x + 2, track.x + 2 + C.RENEW_STEP * 2 + 0.01, C.RENEW_STEP, 1, track.y + 4.2, z + 0.4, [1.4, 1.4], P).major, { tone: "mid" }));
  // 超期信标底座
  out.push(S(cyl(C.PX + 42.5, C.PY + 10, 2.8, z, 0.8, 20), { tone: "mid" }));
  return out.join("");
}

const meterSvg = () => S(slab(box(C.PX + 23.8, C.PY + 3.3, 2.4, 3.4, 0.4), C.PANEL_Z + 0.4, 2, 2), { tone: "hi", crease: "lo" });
const renewSvg = () => S(slab(box(C.PX + 23.8, C.PY + 12.8, 2.4, 3.4, 0.4), C.PANEL_Z + 0.4, 2, 2), { tone: "hi", crease: "lo" });
const beaconSvg = () => S(cyl(C.PX + 42.5, C.PY + 10, 2.1, C.PANEL_Z + 0.8, 4.5, 20, 0.4), { tone: "mid", crease: "lo", className: "sp-lamp" });

const wires = () =>
  k.wireSvg(at([C.KEYA[0] + 7, C.KEYA[1], 0]), at([C.GATE + 2.5, C.WY + 18.5, 0]), { via: [at([C.KEYA[0] + 7, C.WY + 18.5, 0])], tone: "lo" }) +
  k.wireSvg(at([C.KEYB[0] - 7, C.KEYB[1] - 4, C.RISE]), at([110, -66, C.RISE]), { via: [at([116, C.KEYB[1] - 4, C.RISE]), at([116, -66, C.RISE])], tone: "lo" });

// ---------- 组装（由远及近） ----------

const STEPS = buildSteps();
const blocks = [0, 1, 2].map((i) => `<g data-block="${i}"><g data-move transform="${translateAlong(P, [C.HOME, C.WY, C.LEVEL * i])}">${blockSvg(i, C.BLANK, 0)}</g></g>`).join("");

const svg = k.figureSvg({
  width: WIDTH,
  height: HEIGHT,
  label:
    "一台双轨台面机器，演示 SpecFlow 的写审流水线。左前方是主工作区：料仓里叠着三块 spec 毛坯，人转动第一把钥匙批准计划后，唯一的写位滑车把毛坯送到压床下实现。实现导入后，龙门抓手落下盖上提交戳，再把块搬到右后方抬高的 worktree 台面，由另一台滑车送到千分表下审查；同一时刻压床已经在做下一块。被打回的块排在新工作之前回到压床，等候审查的块放在中间的缓冲台上，按依赖顺序审查。右前方的面板显示写位 lease 剩余量、续期次数和超期信标，reconcile 定时器只在有 lease 时转动。三块都通过后，人转动第二把钥匙，托盘滑进归档柜。",
  body: [
    floor(),
    wires(),
    cabinet(),
    guide(32.4),
    part("shutter", shutter(), ' data-copy="back"'),
    guide(105.6),
    gaugeBack(),
    gantryLeg(-48, C.RISE),
    `<g clip-path="url(#sp-open)">${part("tray", tray() + layer("T"))}</g>`,
    rails(C.RY, -48, 106, C.RISE),
    part("rcar", carriage(C.XF, C.RY, C.DR, false)),
    layer("R"),
    part("shutter", shutter(), ' data-copy="front" style="display:none"'),
    gaugeFront(part("plunger", plunger())),
    part("pusher", pusher()),
    buffer(),
    layer("B"),
    recheckPost(),
    pressBack(),
    towerBack(),
    gatePost(-1),
    rails(C.WY, -154, -20, 0),
    part("wcar", carriage(C.HOME, C.WY, C.DECK, true)),
    `<g data-layer="W">${blocks}</g>`,
    towerFront(),
    part("gate", gatePlate()),
    gatePost(1),
    gateBeam(),
    part("ram", ram()),
    pressFront(),
    lamp("leaseW", C.PRESS, C.WY - 26, 65, 2.2),
    gantryLeg(40, 0),
    gantryBeam(),
    part("gripB", gripperBack()),
    layer("G"),
    `<g data-part="rod">${rodSvg(C.GZ_UP)}</g>`,
    part("gripper", gripper()),
    part("head", headSvg()),
    actuators(),
    counter(),
    part("rider", rider()),
    keyBox(C.KEYA, "keyA", 0),
    keyBox(C.KEYB, "keyB", C.RISE),
    panel(),
    part("meter", meterSvg()),
    part("renew", renewSvg()),
    part("over", beaconSvg()),
  ],
});

// ---------- 页面脚本 ----------

const live = `{
const P = ${JSON.stringify(P)};
const C = ${JSON.stringify(C)};
${blockSvg.toString()}
${needleD.toString()}
${keyD.toString()}
${dialD.toString()}
${rodSvg.toString()}
${buildSteps.toString()}
const k = { cylinder, ring, slabOf, planOutline, insetPlan };
const root = document.querySelector('[data-figure="specflow-pipeline"]');
const stage = root.querySelector(".iso-stage");
const svg = stage.querySelector("svg");
const all = (name) => [...svg.querySelectorAll('[data-part="' + name + '"]')];
const one = (name) => all(name)[0];
const el = {};
for (const name of ["wcar", "rcar", "ram", "plunger", "needle", "pusher", "gate", "keyA", "keyB", "rider", "tray", "rod", "gripper", "gripB", "head", "meter", "renew", "over", "leaseW", "leaseR", "recheck", "dial"]) el[name] = one(name);
el.shutters = all("shutter");
const layers = {};
for (const node of svg.querySelectorAll("[data-layer]")) layers[node.dataset.layer] = node;
const readout = root.querySelector("[data-readout]");
const stepLine = root.querySelector("[data-step]");
const still = matchMedia("(prefers-reduced-motion: reduce)");
const steps = buildSteps();
const INSTANT = new Set(["leaseW", "leaseR", "over", "recheck"]);
const TAU = { W: 0.15, R: 0.15, gy: 0.13, gz: 0.1, ram: 0.11, plg: 0.1, push: 0.15, keyA: 0.11, keyB: 0.11, gate: 0.15, shut: 0.15, tray: 0.18, att: 0.12, meter: 0.1, renew: 0.12 };
const EPS = { W: 0.25, R: 0.25, gy: 0.2, gz: 0.1, ram: 0.05, plg: 0.04, push: 0.008, keyA: 0.02, keyB: 0.02, gate: 0.012, shut: 0.012, tray: 0.008, att: 0.01, meter: 0.01, renew: 0.01 };
let S = {}, B = [], dialA = 0;
let idx = 0, gi = 0, acts = null, dwell = 0, calm = false;
let frame = 0, last = 0, visible = false, touring = !still.matches, idleTimer = 0;
const go = (value, target, tau, dt, eps) => {
  if (calm || value === target) return target;
  const next = value + (target - value) * (1 - Math.exp(-dt / tau));
  return Math.abs(target - next) < eps ? target : next;
};
function snap(i) {
  const end = steps[i].end;
  S = { ...end.S };
  B = end.B.map((b, j) => ({ ...b, locked: true, x: 0, y: 0, z: 0, drawn: "" }));
  B.forEach((b, j) => { const t = targetOf(b, j); b.x = t[0]; b.y = t[1]; b.z = t[2]; });
  gi = steps[i].groups.length;
  acts = null;
}
function targetOf(b, i) {
  const l = b.loc;
  if (l[0] === "m") return [C.HOME, C.WY, C.DECK + C.LEVEL * Number(l[1])];
  if (l === "W") return [S.W, C.WY, C.DECK];
  if (l === "R") return [S.R, C.RY, C.DR];
  if (l === "B") return [C.XF, C.BY, C.DECK];
  if (l === "G") return [C.XF, S.gy, S.gz - b.h];
  if (l === "P") return [C.SLOT[i], C.RY + Math.min(0, C.PUSH_FACE - C.PUSH * S.push - 8), C.DR];
  return [C.SLOT[i], C.RY - 23 - C.TRAY_IN * S.tray, C.DR];
}
function startGroup() {
  const group = steps[idx].groups[gi];
  acts = group.map((a) => ({ a, t: 0, from: a[0] === "lin" ? S[a[1]] : 0, applied: false }));
}
function stepGroup(dt) {
  let done = true;
  for (const x of acts) {
    const [kind, p, q, r] = x.a;
    if (kind === "to") {
      S[p] = INSTANT.has(p) ? q : go(S[p], q, TAU[p], dt, EPS[p]);
      if (S[p] !== q) done = false;
    } else if (kind === "lin") {
      x.t = calm ? 1 : Math.min(1, x.t + dt / r);
      S[p] = x.from + (q - x.from) * x.t;
      if (x.t < 1) done = false;
    } else if (kind === "loc") {
      if (!x.applied) { B[p].loc = q; B[p].locked = false; x.applied = true; }
      if (!B[p].locked) done = false;
    } else if (kind === "mark") {
      B[p].mark = q;
    } else if (kind === "press") {
      const z = C.DECK + q;
      S.ram = go(S.ram, z, TAU.ram, dt, EPS.ram);
      B[p].h = Math.max(q, Math.min(B[p].h, S.ram - C.DECK));
      if (S.ram !== z) done = false; else B[p].h = q;
    } else if (kind === "wait") {
      x.t += dt;
      if (!calm && x.t < p) done = false;
    }
  }
  return done;
}
function advance(dt) {
  const st = steps[idx];
  if (gi < st.groups.length) {
    if (!acts) startGroup();
    if (stepGroup(dt)) { gi += 1; acts = null; }
  }
  B.forEach((b, i) => {
    const t = targetOf(b, i);
    if (b.locked) { b.x = t[0]; b.y = t[1]; b.z = t[2]; return; }
    const tau = b.loc[0] === "m" ? 0.12 : 0.07;
    b.x = go(b.x, t[0], tau, dt, 0.02); b.y = go(b.y, t[1], tau, dt, 0.02); b.z = go(b.z, t[2], tau, dt, 0.02);
    if (Math.hypot(b.x - t[0], b.y - t[1], b.z - t[2]) < 0.3) b.locked = true;
  });
  if (S.leaseW > 0.5 || S.leaseR > 0.5) dialA += dt * (calm ? 0 : 1.4);
  return gi >= st.groups.length && B.every((b) => b.locked);
}
const lit = (node, on) => node.querySelectorAll(".sp-lamp").forEach((n) => n.toggleAttribute("data-lit", on));
let lastLamps = "";
function draw() {
  const move = (node, by) => node.setAttribute("transform", translateAlong(P, by));
  move(el.wcar, [S.W - C.HOME, 0, 0]);
  move(el.rcar, [S.R - C.XF, 0, 0]);
  move(el.ram, [0, 0, S.ram - C.RAM_UP]);
  move(el.plunger, [0, 0, S.plg - C.PLG_UP]);
  el.needle.setAttribute("d", needleD((S.plg - C.DR - C.NOMINAL) / C.PER_TURN));
  move(el.pusher, [0, -C.PUSH * S.push, 0]);
  move(el.gate, [0, 0, C.GATE_LIFT * S.gate]);
  el.keyA.setAttribute("d", keyD(C.KEYA, S.keyA, 0));
  el.keyB.setAttribute("d", keyD(C.KEYB, S.keyB, C.RISE));
  move(el.rider, [C.RIDER_STEP * S.att, 0, 0]);
  move(el.renew, [C.RENEW_STEP * S.renew, 0, 0]);
  move(el.meter, [C.METER * S.meter, 0, 0]);
  move(el.tray, [0, -C.TRAY_IN * S.tray, 0]);
  move(el.head, [0, S.gy, 0]);
  move(el.gripper, [0, S.gy, S.gz - C.GZ_UP]);
  move(el.gripB, [0, S.gy, S.gz - C.GZ_UP]);
  el.rod.innerHTML = rodSvg(S.gz);
  move(el.rod, [0, S.gy, 0]);
  el.dial.setAttribute("d", dialD(dialA));
  const lamps = [S.leaseW, S.leaseR, S.over, S.recheck].map((v) => (v > 0.5 ? 1 : 0)).join("");
  if (lamps !== lastLamps) { lastLamps = lamps; lit(el.leaseW, S.leaseW > 0.5); lit(el.leaseR, S.leaseR > 0.5); lit(el.over, S.over > 0.5); lit(el.recheck, S.recheck > 0.5); }
  el.shutters.forEach((node) => {
    move(node, [0, 0, C.SHUT_LIFT * S.shut]);
    node.style.display = (node.dataset.copy === "front") === S.tray > 0.5 ? "" : "none";
  });
  const homes = { W: [], R: [], B: [], G: [], T: [] };
  B.forEach((b, i) => {
    const key = b.h.toFixed(2) + ":" + b.mark;
    const wrap = svg.querySelector('[data-block="' + i + '"]');
    const inner = wrap.firstElementChild;
    if (key !== b.drawn) { inner.innerHTML = blockSvg(i, b.h, b.mark); b.drawn = key; }
    move(inner, [b.x, b.y, b.z - C.DECK]);
    const l = b.loc[0] === "m" ? "W" : b.loc === "P" ? "R" : b.loc;
    homes[l].push([depthOf([b.x, b.y, b.z], P), wrap]);
  });
  for (const [name, list] of Object.entries(homes)) {
    list.sort((p, q) => p[0] - q[0]);
    const host = layers[name];
    const now = [...host.children];
    if (list.length !== now.length || list.some(([, w], i) => now[i] !== w)) list.forEach(([, w]) => host.appendChild(w));
  }
  const text = readoutText();
  if (readout.textContent !== text) readout.textContent = text;
}
function readoutText() {
  const st = steps[idx];
  const busy = st.sp.map((s, i) => [s, i]).filter(([s]) => s !== "todo" && s !== "qa_passed").map(([s, i]) => "spec " + (i + 1) + " " + s);
  let text = st.phase + (busy.length ? " · " + busy.join(" · ") : "");
  if (S.att > 0.5) text += " · 修复 " + Math.round(S.att) + "/" + C.MAX;
  if (S.plg < C.PLG_UP - 4) { const dev = S.plg - C.DR - C.NOMINAL; text += " · 偏差 " + (dev >= 0 ? "+" : "") + dev.toFixed(1); }
  return text;
}
function announce() {
  const st = steps[idx];
  stepLine.textContent = "步骤 " + (idx + 1) + "/" + steps.length + " · " + st.note;
  stage.setAttribute("aria-valuenow", String(idx + 1));
  stage.setAttribute("aria-valuetext", st.phase + "：" + st.note);
}
function goTo(next) {
  if (next === idx) return;
  if (next === idx + 1) { snap(idx); gi = 0; idx = next; }
  else { idx = next; snap(idx); svg.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 260, easing: "ease-out" }); }
  dwell = 0;
  announce();
  run();
}
let settled = false;
function tick(now) {
  const dt = last ? Math.min((now - last) / 1000, 1 / 30) : 1 / 60;
  last = now;
  calm = still.matches;
  settled = advance(dt);
  draw();
  if (touring && settled) {
    dwell += dt;
    if (dwell >= steps[idx].dwell) goTo((idx + 1) % steps.length);
  }
  frame = 0;
  const leased = S.leaseW > 0.5 || S.leaseR > 0.5;
  if (visible && (touring || !settled || (leased && !calm))) frame = requestAnimationFrame(tick);
}
function run() { if (!frame && visible) { last = 0; frame = requestAnimationFrame(tick); } }
function hold() {
  touring = false;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { touring = !still.matches; dwell = 0; run(); }, 5000);
}
const take = (next) => { hold(); goTo(next); run(); };
new IntersectionObserver((entries) => { visible = entries[entries.length - 1].isIntersecting; if (visible) run(); }, { rootMargin: "120px 0px" }).observe(stage);
stage.addEventListener("click", () => take((idx + 1) % steps.length));
stage.addEventListener("pointermove", (event) => { if (event.pointerType === "mouse") hold(); });
stage.addEventListener("keydown", (event) => {
  let next = null;
  if (event.key === "ArrowRight" || event.key === "ArrowDown" || event.key === " " || event.key === "Enter") next = (idx + 1) % steps.length;
  if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = Math.max(0, idx - 1);
  if (event.key === "Home") next = 0;
  if (event.key === "End") next = steps.length - 1;
  if (next === null) return;
  event.preventDefault();
  take(next);
});
snap(0);
announce();
draw();
window.__sp = { steps, get idx() { return idx; }, goTo: take, get settled() { return settled; } };
}`;

// ---------- 卡片、样式与输出 ----------

const first = STEPS[0];
const body = k
  .plateHtml({
    fig: "Fig 2",
    title: "SpecFlow 写审流水线",
    hint: "点击或按 → 单步 · ← 回退",
    readout: first.phase,
    keys: [
      { mark: "lit", label: "亮灯：持有 lease 的 worker（压床是唯一写位，千分表是审查）" },
      { mark: "raised", label: "两把钥匙：计划与归档都要人批准" },
      { mark: "edge", label: "块顶的圆戳：specflow commit 记下的提交，reviewer 固定在它上面" },
      { mark: "dim", label: "抬高的 worktree 台面、缓冲台与 rechecks 灯，右前面板是 lease 与 reconcile" },
    ],
    caption: `一个 change 三个 spec：spec 1 声明 release: implemented，spec 2 依赖 spec 1，spec 3 依赖 spec 2。spec 1 实现、提交后移上 worktree 台面审查，同时压床开始做 spec 2。spec 1 被打回一次，返修排在新工作之前，但要等 spec 2 交还写位；spec 2 的审查要等 spec 1 通过，先放在缓冲台上，并因为建立在旧版 spec 1 上而记下 rechecks。spec 3 的 worker 做完却没写结果，lease 续期一次后超期，reconcile 只提醒一次，由人查看后处理。毛坯高 ${C.BLANK}、目标高 ${C.NOMINAL}、公差 ±${C.TOL} 与 lease 时长都是示意值。`,
    body: `<div class="iso-stage" tabindex="0" role="slider" aria-label="SpecFlow 写审流水线：右方向键或空格前进一步，左方向键回退，Home 回到开头" aria-valuemin="1" aria-valuemax="${STEPS.length}" aria-valuenow="1" aria-valuetext="${first.phase}：${first.note}">${svg}</div>`,
  })
  .replace('<figcaption class="iso-legend">', `<figcaption class="iso-legend"><span class="sp-step" data-step aria-live="polite">步骤 1/${STEPS.length} · ${first.note}</span>`);

const lightTokens = k.ISO_CSS.match(/\.iso\[data-theme="light"\]\{([^}]*)\}/)[1];
const spLight = "--sp-cav:#cdcdc9;--sp-cav-wall:#d8d8d4;--sp-cav-floor:#e4e4e0;";
const css = `${k.ISO_CSS}
.sp-fig{--sp-cav:#090909;--sp-cav-wall:#0c0c0c;--sp-cav-floor:#101010}
.sp-fig[data-theme="light"]{${spLight}}
@media (prefers-color-scheme:light){.iso.sp-fig:not([data-theme]){${lightTokens}${spLight}}}
.sp-fig .sp-cav{fill:var(--sp-cav)}
.sp-fig .sp-cav-wall{fill:var(--sp-cav-wall)}
.sp-fig .sp-cav-floor{fill:var(--sp-cav-floor)}
.sp-fig .iso-stage{cursor:pointer;touch-action:pan-y;outline:none;-webkit-tap-highlight-color:transparent}
.sp-fig .iso-stage:focus-visible{outline:1px solid var(--anatomy-muted);outline-offset:6px}
.sp-fig .sp-step{color:var(--anatomy-text);font-family:var(--anatomy-mono);font-size:12px}
`;

const kitSource = readFileSync(join(HERE, "..", "kit", "iso-kit.mjs"), "utf8");
const kitScript = kitSource.slice(0, kitSource.indexOf("const PAGE_CSS")).replace(/^export /gm, "");
const script = `<script type="module">${(kitScript + live).replace(/<\/(script)/gi, "<\\/$1")}</script>`;
const fragment = (theme) => `<div class="iso sp-fig" data-figure="specflow-pipeline"${theme ? ` data-theme="${theme}"` : ""}><style>${css}</style>${body}${script}</div>\n`;

const preview = (theme) =>
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>SpecFlow 写审流水线</title><style>*{box-sizing:border-box}body{margin:0;background:${theme === "light" ? "#fbfaf7" : "#151412"};font:16px/1.75 system-ui,sans-serif}main{max-width:720px;margin:0 auto;padding:40px 20px}</style></head><body><main>${fragment(theme)}</main></body></html>`;

if (process.argv.includes("--preview")) {
  writeFileSync(join(HERE, "specflow-pipeline.html"), preview("dark"));
  writeFileSync(join(HERE, "specflow-pipeline-light.html"), preview("light"));
}
const outDir = join(HERE, "..", "..", "src", "figures");
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "specflow-pipeline.html"), fragment(""));
console.log(`wrote ${STEPS.length} steps, fragment ${(Buffer.byteLength(fragment("")) / 1024).toFixed(1)} KB`);
