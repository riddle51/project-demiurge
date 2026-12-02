"use strict";

const byId = (id) => document.getElementById(id);
const initial = JSON.parse(byId("workspace-data").textContent);
const viewLabels = {
  overview: ["模拟总览", ""],
  events: ["事件归档", "按类别或关键词查看整条运行记录。"],
  rules: ["规则注册表", "检查工艺配方、首次登记与复用记录。"],
  experiments: ["实验结果", "查看 R1 批量扫描的实际测量与回放结果。"],
};
const actionNames = {
  idle: "空闲", wait: "等待", move: "移动", gather: "采集", drop: "放下", take: "拿取",
  craft: "制作", sleep: "睡眠", eat: "进食", give: "交付", read: "读取", write: "刻写",
  observe: "观察", speak: "讲话", dead: "已死亡", invalid: "非法行动",
};
const reasons = {
  provider_rejected: "Provider 拒绝提案", inaccessible: "不可访问", insufficient_material: "物料不足",
  not_ready: "行动尚未就绪", invalid_action: "行动格式无效", fixed_registry: "配方不在固定规则集中",
  invalid_dream: "Dream 格式或预算不符合要求", starvation: "饥饿", depleted: "资源耗尽",
};
const translations = {
  grass: "草地", forest: "森林", rock: "岩地", water: "水域", wood: "木材", food: "食物",
  stone: "石料", fiber: "纤维", stone_hatchet: "石斧", woven_carrier: "编织提篮",
  field_note: "野外笔记",
};
const studyNames = {
  "long-valley": "长程 Valley", "long-resume": "长程恢复", "multi-seed": "多种子",
  "fixed-rules": "固定规则", "dream-comparison": "Dream 对照", "malformed-actions": "非法行动",
  "contention": "资源争用", "registry-growth": "规则增长", "shortages": "资源短缺",
};
const labels = {
  adjudication_requested: "提交工艺候选", adjudication_rejected: "工艺提案被拒绝", rule_registered: "规则已注册",
  rule_reused: "复用已登记规则", craft_started: "开始制作", craft_completed: "制作完成", craft_interrupted: "制作中断",
  capability_used: "使用工具能力", written: "刻写笔记", read: "读取笔记", dream: "Dream 压缩",
  sleep_recovered: "睡眠结束", speech_sent: "发出消息", speech_delivered: "收到消息", speech_undelivered: "消息未送达",
  gathered: "采集资源", regenerated: "资源再生", moved: "移动", ate: "进食", transferred: "转移物品",
  perceived: "收到局部观察", action: "行动结算", action_refused: "行动被拒绝", runtime_paused: "认知暂停",
  provider_failure: "Provider 异常", starved: "居民饿死",
};
const major = new Set(["rule_registered", "rule_reused", "craft_completed", "capability_used",
  "written", "read", "dream", "adjudication_rejected", "speech_delivered", "starved", "craft_interrupted"]);
const ruleKinds = new Set(["rule_registered", "rule_reused", "adjudication_requested", "adjudication_rejected",
  "craft_started", "craft_completed", "craft_interrupted"]);
const mindKinds = new Set(["perceived", "dream", "sleep_recovered", "speech_delivered", "runtime_paused", "provider_failure"]);
const palette = ["#17866c", "#6658ad", "#3b789d", "#b8793c", "#a94a75"];
const PAGE_SIZE = 22;

const iconPaths = {
  brand: "M12 2 21 7 21 17 12 22 3 17 3 7ZM3 7l9 5 9-5m-9 5v10m-5-12 10-5",
  dashboard: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  list: "M8 5h13M8 12h13M8 19h13M3 5h.5M3 12h.5M3 19h.5",
  box: "M12 3 21 8v9l-9 5-9-5V8zm0 10v9m-9-14 9 5 9-5m-13-3 9 5",
  flask: "M9 3h6m-5 0v7l-5 8a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-8V3M8 15h8",
  layers: "M12 3 21 8l-9 5-9-5zm-9 9 9 5 9-5m-18 4 9 5 9-5",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4v5l3 2",
  people: "M14 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2m17 0v-2a4 4 0 0 0-3-4m-8-4a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm7-8a4 4 0 0 1 0 8",
  moon: "M20 15.1A8.5 8.5 0 0 1 9 4a8.7 8.7 0 1 0 11 11.1z",
  upload: "M12 15V3M8 7l4-4 4 4M4 14v6h16v-6",
  download: "M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4",
  plus: "M12 4v16M4 12h16",
  back: "M5 5v14m14-14L8 12l11 7z",
  next: "M19 5v14M5 5l11 7-11 7z",
  play: "M8 5l12 7-12 7z",
  pause: "M9 5v14m6-14v14",
  close: "m6 6 12 12M18 6 6 18",
  note: "M5 3h10l4 4v14H5zm10 0v5h4M8 12h8m-8 4h8",
  map: "M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zm6-3v15m6-12v15",
};

function icon(name) {
  const canvas = document.createElement("canvas");
  canvas.dataset.icon = name;
  paintIcon(canvas);
  return canvas;
}

function paintIcon(canvas) {
  canvas.setAttribute("aria-hidden", "true");
  canvas.width = canvas.height = 48;
  const ctx = canvas.getContext("2d");
  ctx.scale(2, 2);
  ctx.strokeStyle = getComputedStyle(canvas).color || "#255a46";
  ctx.lineWidth = 1.55;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke(new Path2D(iconPaths[canvas.dataset.icon] || iconPaths.note));
}

function el(tag, text, css) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  if (css) node.className = css;
  return node;
}
function text(id, value) { byId(id).textContent = value; }
function name(value) { return translations[value] || value || "—"; }
function coord(value) { return value ? "(" + value.join(", ") + ")" : "—"; }
function count(value) { return Intl.NumberFormat("zh-CN").format(value); }
function share(value) { return typeof value === "number" ? (value * 100).toFixed(1) + "%" : "—"; }
function category(event) { return ruleKinds.has(event.kind) ? "rule" : mindKinds.has(event.kind) ? "mind" : "world"; }
function formatActor(id) { return id ? id.charAt(0).toUpperCase() + id.slice(1) : "Kernel"; }
function title(event) { return event.kind === "dream" && !event.ok ? "Dream 压缩失败" : labels[event.kind] || event.kind; }
function JSONView(value) { return el("pre", JSON.stringify(value, null, 2), "raw-detail"); }

let data, trace, archive, residents, subject, tile, terrainBase, scopedObservation, hasCompact, frameAt;
let playback = null;
let local = false;
let tick = 0;
let activeView = "overview";
let archivePage = 0;
let expandedEvent = null;
let disclosure = new Set();

function validateTrace(item) {
  const validPosition = (value) => Array.isArray(value) && value.length === 2 && value.every(Number.isInteger);
  const entries = (value) => value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : [];
  const coordinates = (value) => validPosition(value) && value[0] >= 0 && value[1] >= 0
    && value[0] < item.terrain[0].length && value[1] < item.terrain.length;
  const validResource = (value) => value && coordinates(value.position) && typeof value.type === "string"
    && Number.isInteger(value.amount);
  const validObject = (value) => value && typeof value.id === "string" && typeof value.type === "string"
    && (value.position == null || coordinates(value.position));
  const firstFrame = Array.isArray(item?.frames) ? item.frames[0] : null;
  const ids = entries(firstFrame?.residents).map(([id]) => id);
  const validEvent = (event, index) => {
    if (event?.tick !== index || typeof event.kind !== "string") return false;
    if (event.kind === "perceived") {
      const view = event.observation;
      return view && coordinates(view.self?.position) && Array.isArray(view.tiles) &&
        view.tiles.every((row) => coordinates(row?.position)) && Array.isArray(view.residents) &&
        view.residents.every((actor) => ids.includes(actor?.id) && coordinates(actor.position)) &&
        Array.isArray(view.resources) && view.resources.every(validResource) &&
        Array.isArray(view.items) && view.items.every(validObject);
    }
    if (event.kind === "rule_registered" || event.kind === "rule_reused") {
      return typeof event.rule?.id === "string" && Array.isArray(event.rule.inputs) &&
        event.rule.inputs.every((row) => row && typeof row.type === "string") && Array.isArray(event.rule.steps);
    }
    return true;
  };
  if (!item || item.version !== 1 || !Number.isInteger(item.ticks) || item.ticks < 1 ||
      typeof item.scenario?.name !== "string" || !item.modes || !Array.isArray(item.terrain) ||
      !item.terrain.length || !Array.isArray(item.terrain[0]) || !item.terrain[0].length ||
      !item.terrain.every((line) => Array.isArray(line) && line.length === item.terrain[0].length) ||
      !firstFrame || !ids.length || item.ticks !== item.frames.length - 1 ||
      !item.frames.every((frame, index) => frame?.tick === index && frame.runtime &&
        ids.every((id) => frame.residents?.[id]?.id === id && coordinates(frame.residents[id].position)
          && Number.isInteger(frame.runtime[id]?.budget_bytes)) &&
        Array.isArray(frame.events) && frame.events.every((event) => validEvent(event, index)) &&
        Array.isArray(frame.resources) && frame.resources.every(validResource) &&
        Array.isArray(frame.items) && frame.items.every(validObject))) {
    throw new Error("请选择 Demiurge 导出的完整 trace.json。");
  }
}

function loadRecord(bundle, source) {
  validateTrace(bundle.trace);
  pause();
  data = bundle;
  trace = bundle.trace;
  archive = trace.frames.flatMap((frame) => frame.events);
  residents = Object.keys(trace.frames[0].residents);
  subject = residents[0];
  const teaching = archive.find((event) => event.kind === "read" && event.inscription);
  tick = teaching?.tick ?? archive.find((event) => event.kind === "capability_used")?.tick ?? 0;
  frameAt = trace.frames[tick];
  tile = [...frameAt.residents[subject].position];
  local = false;
  terrainBase = null;
  disclosure.clear();
  archivePage = 0;
  expandedEvent = null;
  text("source", source);
  byId("timeline").max = trace.ticks;
  const markers = byId("timeline-dots");
  markers.replaceChildren();
  const marked = new Set(["rule_registered", "written", "read", "adjudication_rejected", "rule_reused"]);
  for (const event of archive.filter((row) => marked.has(row.kind))) {
    const button = el("button", "", "timeline-marker");
    button.title = "Tick " + event.tick + " · " + title(event);
    button.setAttribute("aria-label", button.title);
    button.style.left = (100 * event.tick / trace.ticks) + "%";
    button.addEventListener("click", () => seek(event.tick, true));
    markers.append(button);
  }
  text("timeline-max", trace.ticks);
  switchView("overview");
}

function switchView(view) {
  if (!Object.hasOwn(viewLabels, view)) return;
  if (view !== "overview") pause();
  activeView = view;
  document.querySelectorAll(".view").forEach((section) => { section.hidden = section.id !== "view-" + view; });
  for (const button of document.querySelectorAll(".navigation button")) {
    const current = button.dataset.view === view;
    button.classList.toggle("active", current);
    if (current) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  }
  text("page-title", viewLabels[view][0]);
  text("breadcrumb", viewLabels[view][0]);
  text("page-subtitle", view === "overview" ? trace.scenario.name + " · Seed " + trace.seed + " · " + trace.ticks + " ticks" : viewLabels[view][1]);
  render();
}

function seek(value, stop = false) {
  if (stop) pause();
  tick = Math.max(0, Math.min(trace.ticks, value));
  if (tick === trace.ticks) pause();
  render();
}

function focusEvent(event) {
  if (event.resident && residents.includes(event.resident)) subject = event.resident;
  if (Array.isArray(event.position)) tile = [...event.position];
  else tile = [...trace.frames[event.tick].residents[subject].position];
  seek(event.tick, true);
  switchView("overview");
}

function pause() {
  if (playback !== null) window.clearInterval(playback);
  playback = null;
  const button = byId("play");
  button.setAttribute("aria-label", "播放");
  button.querySelector("canvas").dataset.icon = "play";
  paintIcon(button.querySelector("canvas"));
}

function play() {
  if (playback !== null) { pause(); return; }
  if (tick === trace.ticks) seek(0);
  const button = byId("play");
  button.setAttribute("aria-label", "暂停");
  button.querySelector("canvas").dataset.icon = "pause";
  paintIcon(button.querySelector("canvas"));
  playback = window.setInterval(() => seek(tick + 1), 510 / Number(byId("speed").value));
}

function drawIcons() { document.querySelectorAll("canvas[data-icon]").forEach(paintIcon); }

function surface(canvas) {
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(width * pixelRatio));
  canvas.height = Math.max(1, Math.round(height * pixelRatio));
  const ctx = canvas.getContext("2d");
  ctx.scale(pixelRatio, pixelRatio);
  return {ctx, width, height};
}

function randomAt(x, y, index) {
  const raw = Math.sin(131.72 * (x + 1) + 17.37 * (y + 1) + 97.62 * index) * 24630.3;
  return raw - Math.floor(raw);
}
function colorAt(colors, x, y) { return colors[Math.floor(randomAt(x, y, 1) * colors.length)]; }

function polygon(ctx, fill, points) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  points.forEach(([x, y], index) => index ? ctx.lineTo(x, y) : ctx.moveTo(x, y));
  ctx.closePath();
  ctx.fill();
}

const colorsByTerrain = {
  grass: ["#739e6d", "#6b965f", "#779e69", "#689363", "#719763", "#81a674"],
  forest: ["#3e765d", "#48795d", "#568463", "#4a7e60", "#417157"],
  rock: ["#818979", "#91998a", "#798879", "#879184"],
  water: ["#448293", "#528f9d", "#47899a", "#4d8994"],
};

function drawTerrain(ctx, width, height) {
  const rows = trace.terrain.length, columns = trace.terrain[0].length;
  const cellW = width / columns, cellH = height / rows;
  ctx.fillStyle = "#78986f";
  ctx.fillRect(0, 0, width, height);
  for (const [y, row] of trace.terrain.entries()) {
    for (const [x, type] of row.entries()) {
      const originX = x * cellW, originY = y * cellH;
      ctx.fillStyle = colorAt(colorsByTerrain[type] || colorsByTerrain.grass, x, y);
      ctx.fillRect(originX, originY, cellW + 1, cellH + 1);
      ctx.save();
      ctx.beginPath();
      ctx.rect(originX, originY, cellW, cellH);
      ctx.clip();
      if (type === "forest") {
        for (let j = 0; j < 4; j++) {
          const a = originX + cellW * (.14 + .72 * randomAt(x, y, j + 5));
          const b = originY + cellH * (.44 + .57 * randomAt(x, y, j + 25));
          const h = cellH * (.37 + .22 * randomAt(x, y, j + 15));
          const w = h * .45;
          ctx.fillStyle = "#4b5c44";
          ctx.fillRect(a - .05 * h, b - .1 * h, .1 * h, .2 * h);
          polygon(ctx, j % 2 ? "#275345" : "#2e6250", [[a, b - h], [a + w, b - .05 * h], [a - w, b]]);
          polygon(ctx, "#579076", [[a, b - h], [a, b], [a - w * .68, b - .04 * h]]);
        }
      } else if (type === "rock") {
        for (let j = 0; j < 4; j++) {
          const a = originX + cellW * (.13 + .72 * randomAt(x, y, j + 15));
          const b = originY + cellH * (.24 + .6 * randomAt(x, y, j + 25));
          const h = cellH * (.13 + .19 * randomAt(x, y, j + 35));
          polygon(ctx, "#636e64", [[a - h, b], [a - h * .5, b - h], [a + h * .35, b - h],
            [a + h, b - h * .2], [a + h * .4, b + h * .22]]);
          polygon(ctx, "#adb1a0", [[a - h * .64, b - h * .05], [a - h * .44, b - h * .85], [a + h * .33, b - h * .85],
            [a + h * .66, b - h * .11]]);
        }
      } else if (type === "water") {
        for (let j = 0; j < 5; j++) {
          const a = originX + randomAt(x, y, j + 50) * cellW;
          const b = originY + randomAt(x, y, j + 60) * cellH;
          ctx.fillStyle = j % 2 ? "#8ab9b54a" : "#255f7a44";
          ctx.fillRect(a, b, 4 + cellW * .19, 1.15);
        }
      } else {
        for (let j = 0; j < 6; j++) {
          const a = originX + randomAt(x, y, j + 5) * cellW;
          const b = originY + randomAt(x, y, j + 35) * cellH;
          ctx.strokeStyle = j % 2 ? "#c1ce8c72" : "#3e78466c";
          ctx.beginPath();
          ctx.moveTo(a - 2, b - 2);
          ctx.lineTo(a, b);
          ctx.lineTo(a + 1, b - 3);
          ctx.stroke();
        }
      }
      ctx.restore();
      ctx.strokeStyle = "#21462d38";
      ctx.lineWidth = 1;
      ctx.strokeRect(originX + .5, originY + .5, cellW, cellH);
    }
  }
}

function at(position, other) { return position && other && position[0] === other[0] && position[1] === other[1]; }

function selectTile(position) {
  tile = position;
  const source = local ? scopedObservation?.residents || [] : Object.values(frameAt.residents).filter((actor) => actor.alive);
  const here = source.find((actor) => at(position, actor.position));
  if (here?.id && subject !== here.id) {
    subject = here.id;
    disclosure.clear();
  }
  render();
}

function drawMap() {
  const canvas = byId("world-map");
  const {ctx, width, height} = surface(canvas);
  if (!width || !height) return;
  const rows = trace.terrain.length, columns = trace.terrain[0].length;
  const cellW = width / columns, cellH = height / rows;
  if (!terrainBase || terrainBase.width !== canvas.width || terrainBase.height !== canvas.height) {
    terrainBase = document.createElement("canvas");
    terrainBase.width = canvas.width;
    terrainBase.height = canvas.height;
    const painter = terrainBase.getContext("2d");
    painter.scale(canvas.width / width, canvas.height / height);
    drawTerrain(painter, width, height);
  }
  ctx.drawImage(terrainBase, 0, 0, width, height);
  const scoped = local ? scopedObservation : null;
  if (local) {
    const visible = new Set((scoped?.tiles || []).map((row) => row.position.join("/")));
    ctx.fillStyle = "#203b32";
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < columns; x++) {
        if (visible.has(x + "/" + y)) continue;
        ctx.fillRect(x * cellW, y * cellH, cellW + 1, cellH + 1);
        ctx.strokeStyle = "#3b564b";
        ctx.lineWidth = .6;
        ctx.strokeRect(x * cellW + .3, y * cellH + .3, cellW, cellH);
      }
    }
  }
  const resources = local ? (scoped?.resources || []) : frameAt.resources;
  const objects = local ? (scoped?.items || []) : frameAt.items;
  const resourceCounts = new Map();
  for (const resource of resources) {
    if (resource.amount < 1) continue;
    const key = resource.position.join("/");
    const offset = resourceCounts.get(key) || 0;
    resourceCounts.set(key, offset + 1);
    const x = (resource.position[0] + .16) * cellW + offset * .16 * cellW;
    const y = (resource.position[1] + .22) * cellH;
    ctx.beginPath();
    ctx.arc(x, y, Math.max(2, Math.min(3.6, cellH * .115)), 0, 2 * Math.PI);
    ctx.fillStyle = resource.type === "fiber" ? "#d0df88" : "#ffd58c";
    ctx.fill();
    ctx.strokeStyle = "#533f21";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  for (const item of objects.filter((row) => row.position)) {
    const x = (item.position[0] + .82) * cellW;
    const y = (item.position[1] + .78) * cellH;
    polygon(ctx, "#eff7ca", [[x, y - 4], [x + 4, y], [x, y + 4], [x - 4, y]]);
  }
  const figures = local ? [...(scoped?.residents || []), ...(scoped?.self ? [scoped.self] : [])]
    : Object.values(frameAt.residents).filter((actor) => actor.alive);
  const group = new Map();
  for (const actor of figures) {
    const key = actor.position.join("/");
    if (!group.has(key)) group.set(key, []);
    group.get(key).push(actor);
  }
  for (const actors of group.values()) {
    actors.forEach((actor, index) => {
      const size = Math.min(9, cellH * .33);
      const x = (actor.position[0] + .5) * cellW + (index - (actors.length - 1) / 2) * size * 1.55;
      const y = (actor.position[1] + .55) * cellH;
      ctx.beginPath();
      ctx.arc(x, y, size + (actor.id === subject ? 2.6 : 1), 0, 2 * Math.PI);
      ctx.fillStyle = actor.id === subject ? "#edfff2" : "#ebf5ed";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(x, y, size, 0, 2 * Math.PI);
      ctx.fillStyle = palette[Math.max(0, residents.indexOf(actor.id)) % palette.length];
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.font = "750 " + Math.max(7, size * 1.2) + "px system-ui";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(actor.id[0].toUpperCase(), x, y + 0.5);
    });
  }
  ctx.strokeStyle = "#e8fadd";
  ctx.lineWidth = 2;
  ctx.strokeRect(tile[0] * cellW + 2, tile[1] * cellH + 2, cellW - 4, cellH - 4);
  const tileVisible = !local || scoped?.tiles?.some((row) => at(row.position, tile));
  const tileSummary = tileVisible ? [name(trace.terrain[tile[1]]?.[tile[0]]),
    ...resources.filter((row) => at(row.position, tile)).map((row) => name(row.type) + " " + row.amount),
    ...objects.filter((row) => at(row.position, tile)).map((row) => name(row.type))].join(" · ") : "视野之外";
  text("map-selection", tileSummary);
  text("map-coordinates", "格点 " + coord(tile));
  text("map-caption-title", local ? formatActor(subject) + " 的观察" : trace.scenario.name + " · 全局记录");
  text("map-subtitle", columns + " × " + rows + " 格 · " + (local ? "最近观察" : "客观状态"));
  byId("map-world").setAttribute("aria-pressed", String(!local));
  byId("map-local").setAttribute("aria-pressed", String(local));
}

function latest(kind, actor) {
  return archive.findLast((event) => event.tick <= tick && event.kind === kind && event.resident === actor);
}

function avatar(id) {
  const item = el("span", id[0], "avatar");
  item.style.background = palette[residents.indexOf(id) % palette.length];
  item.setAttribute("aria-hidden", "true");
  return item;
}

function selectResident(id) {
  if (id !== subject) disclosure.clear();
  subject = id;
  tile = [...frameAt.residents[id].position];
  render();
  const selected = byId("roster").querySelector('[aria-pressed="true"]');
  selected?.focus({preventScroll: true});
}

function meter(label, value, max, warm) {
  const item = el("div", null, "stat-box");
  const header = el("div");
  header.append(el("span", label), el("b", value + " / " + max));
  const fill = el("div", null, warm ? "meter warm" : "meter");
  const bar = el("i");
  bar.style.width = Math.min(100, Math.max(0, 100 * value / Math.max(1, max))) + "%";
  fill.append(bar);
  item.append(header, fill);
  return item;
}

function stateDisclosure(key, label, hint, parts) {
  const result = el("details", null, "disclosure");
  result.open = disclosure.has(key);
  const summary = el("summary", label);
  if (hint) summary.append(el("span", hint, "tag"));
  result.append(summary, ...parts);
  result.addEventListener("toggle", () => {
    if (result.open) disclosure.add(key);
    else disclosure.delete(key);
  });
  return result;
}

function drawResident(observedEvent) {
  text("roster-count", residents.length + " 位居民");
  const roster = byId("roster");
  if (!roster.children.length || roster.dataset.roster !== residents.join("/")) {
    roster.dataset.roster = residents.join("/");
    roster.replaceChildren(...residents.map((id) => {
      const button = el("button");
      button.dataset.resident = id;
      button.append(avatar(id), el("span", formatActor(id)));
      button.addEventListener("click", () => selectResident(id));
      return button;
    }));
  }
  for (const button of roster.children) button.setAttribute("aria-pressed", String(button.dataset.resident === subject));
  const resident = frameAt.residents[subject];
  const agent = frameAt.runtime[subject];
  const header = el("div", null, "resident-head");
  const residentId = el("div", null, "resident-id");
  const identity = el("div");
  identity.append(el("strong", formatActor(subject)), el("small", "位置 " + coord(resident.position) + " · " + (actionNames[resident.action] || resident.action)));
  residentId.append(avatar(subject), identity);
  const status = el("div", null, "status-pill" + (resident.alive && !agent.paused ? "" : " off"));
  status.append(el("span"), document.createTextNode(!resident.alive ? "已死亡" : agent.paused ? "认知暂停" : resident.action === "sleep" ? "睡眠中" : "存活"));
  header.append(residentId, status);
  const stats = el("div", null, "resident-stats");
  const body = trace.scenario.body || {};
  stats.append(meter("饥饿", resident.hunger, body.starvation || 100, true),
    meter("疲劳", resident.fatigue, body.max_fatigue || 100, false));

  const pack = el("div", null, "resident-group");
  pack.append(el("h3", "背包 · " + resident.load + " / " + resident.capacity));
  const stuff = frameAt.items.filter((item) => item.holder === subject);
  const list = el("div", null, "inventory");
  for (const item of stuff) {
    const button = el("button", name(item.type) + " ×" + item.qty);
    button.title = "查看 " + item.id + " 的来源与流转";
    button.addEventListener("click", () => openObject(item));
    list.append(button);
  }
  if (!stuff.length) list.append(el("span", "空"));
  pack.append(list);
  const seen = scopedObservation;
  const observationParts = seen ? [
    el("p", "可见格子 " + seen.tiles.length + " · 居民 " + seen.residents.map((actor) => formatActor(actor.id)).join("、")),
    el("p", "资源 " + (seen.resources.map((item) => name(item.type) + " " + item.amount).join(" · ") || "无")),
    el("p", "物品 " + (seen.items.map((item) => name(item.type)).join(" · ") || "无")),
  ] : [el("p", "到此时刻尚未记录观察。")];

  const compactParts = hasCompact ? [
    el("p", hasCompact.ok ? "压缩前 " + count(hasCompact.before_bytes) + " B · 压缩后 " + count(hasCompact.after_bytes) + " B"
      : (reasons[hasCompact.reason] || hasCompact.reason) + " · Epoch 保留"),
    el("p", "前一段 Dream"), el("pre", hasCompact.previous_dream || "（空）", "raw-detail"),
    el("p", hasCompact.ok ? "新 Dream" : "失败后仍保留"), el("pre", hasCompact.dream || hasCompact.previous_dream || "（空）", "raw-detail"),
  ] : [el("p", "到此时刻尚未记录 Dream。")];

  const request = (data.requests || []).findLast((row) => row.operation === "decide" && row.resident === subject && row.tick <= tick);
  const components = [header, stats, pack,
    stateDisclosure("observe", "局部观察", observedEvent ? "Tick " + observedEvent.tick : "", observationParts),
    stateDisclosure("dream", "Wake / Dream", "Epoch " + agent.epoch, compactParts),
    stateDisclosure("context", "完整 Context", request ? "Tick " + request.tick : "", request ? [JSONView(request.input)] :
      [el("p", "此轨迹没有附带重建后的 Provider 请求。")])];
  byId("resident-detail").replaceChildren(...components);
}

function description(event) {
  const who = formatActor(event.resident);
  const showReason = reasons[event.reason] || event.reason;
  const recipe = (inputs) => (inputs || []).map((input) => name(input.type) + " ×" + input.qty).join(" + ");
  switch (event.kind) {
    case "rule_registered":
    case "rule_reused": return who + " · " + name(event.rule?.output_type) + " · v" + event.rule?.version;
    case "adjudication_requested": return who + " · " + recipe(event.request?.inputs) + " · " + (event.request?.steps || []).join(" → ");
    case "adjudication_rejected": return who + " · " + showReason;
    case "craft_completed": return who + " · " + name(event.ledger?.output_type) + " · " + event.item;
    case "craft_started": return who + " · " + recipe(event.inputs) + " · 在 Tick " + event.due + " 完成";
    case "craft_interrupted": return who + " · " + showReason + " · 退回 " + recipe(event.inputs);
    case "capability_used": return who + " · " + (event.capability === "cutting" ? "切割" : event.capability) + " · 增益 +" + event.bonus;
    case "dream": return who + (event.ok ? " · Epoch " + event.epoch_before + " → " + event.epoch_after : " · " + showReason);
    case "written":
    case "read": return who + " · " + (event.inscription?.text || "空白载体");
    case "action": return who + " · " + (actionNames[event.action?.kind] || event.action?.kind) + " · " + (event.result?.ok ? "成功" : reasons[event.result?.reason] || event.result?.reason);
    case "gathered": return who + " · " + name(event.resource) + " ×" + event.quantity;
    case "regenerated": return name(event.resource) + " +" + event.amount + " · " + coord(event.position);
    case "speech_sent":
    case "speech_delivered": return who + " · " + (event.text || event.message?.text || "—");
    default: return [who, showReason, Array.isArray(event.position) ? coord(event.position) : ""].filter(Boolean).join(" · ");
  }
}

function eventNode(event, full = false) {
  const row = el("div", null, "event-row");
  const kind = category(event);
  const glyph = kind === "mind" ? "moon" : kind === "rule" ? "box" : event.kind === "written" || event.kind === "read" ? "note" : "map";
  const marker = el("div", null, "event-badge " + (kind === "mind" ? "violet" : kind === "rule" ? "amber" : "teal"));
  marker.append(icon(glyph));
  const main = el("div", null, "event-main");
  const subjectButton = el("button", title(event), "event-title");
  const inspected = full && expandedEvent === event;
  if (full) subjectButton.setAttribute("aria-expanded", String(inspected));
  subjectButton.addEventListener("click", () => {
    if (!full) focusEvent(event);
    else { expandedEvent = inspected ? null : event; render(); }
  });
  main.append(subjectButton, el("small", description(event)));
  const timestamp = el("button", "T" + event.tick, "event-tick");
  timestamp.title = "跳到 Tick " + event.tick;
  timestamp.addEventListener("click", () => focusEvent(event));
  row.append(marker, main, timestamp);
  if (inspected) {
    const details = el("div", null, "event-detail");
    const call = (data.requests || []).find((request) => request.tick === event.tick && request.resident === event.resident
      && (category(event) === "rule" ? request.operation === "adjudicate" : event.kind === "dream" && request.operation === "compact"));
    details.append(JSONView(call ? {event, provider: call} : event));
    row.append(details);
  }
  return row;
}

function openObject(item) {
  pause();
  const records = archive.filter((event) => {
    if (event.tick > tick) return false;
    if (event.item === item.id || event.released?.includes(item.id)) return true;
    const action = event.kind === "action" && event.result?.ok ? event.action : null;
    return action && (action.item === item.id || action.inputs?.some((input) => input.item === item.id));
  }).reverse();
  text("object-title", name(item.type) + " · " + item.id);
  text("object-status", "截至 Tick " + tick + " · " + (item.holder ? "持有人 " + formatActor(item.holder) : "位置 " + coord(item.position)));
  const target = byId("object-events");
  const rows = records.map((event) => {
    const row = eventNode(event);
    row.addEventListener("click", () => byId("object-dialog").close());
    return row;
  });
  target.replaceChildren(...(rows.length ? rows : [el("p", "尚无流转事件。", "empty")]));
  byId("object-dialog").showModal();
}

function drawArchive() {
  const filter = byId("event-type").value;
  const query = byId("event-search").value.trim().toLowerCase();
  const events = archive.filter((event) => (filter === "all" || (filter === "major" ? major.has(event.kind) : category(event) === filter))
    && (!query || [title(event), event.kind, description(event), event.signature || ""].some((value) => value.toLowerCase().includes(query)))).reverse();
  const pages = Math.max(1, Math.ceil(events.length / PAGE_SIZE));
  archivePage = Math.min(archivePage, pages - 1);
  const rows = events.slice(archivePage * PAGE_SIZE, (archivePage + 1) * PAGE_SIZE);
  byId("archive-events").replaceChildren(...(rows.length ? rows.map((event) => eventNode(event, true)) : [el("p", "没有匹配的事件。", "empty")]));
  text("archive-count", count(events.length) + " 条匹配记录");
  text("archive-page", (archivePage + 1) + " / " + pages);
  byId("archive-prev").disabled = archivePage === 0;
  byId("archive-next").disabled = archivePage >= pages - 1;
}

function initialRules() {
  const starting = data.initial_rules || [];
  return starting.map((rule) => ({tick: 0, kind: "rule_registered", signature: rule.signature, rule: {
    id: rule.id, version: rule.version, inputs: rule.inputs.map(([type, qty]) => ({type, qty})),
    steps: rule.steps, output_type: rule.output.type,
  }}));
}

function ruleCountAt(until) {
  const rules = new Set(initialRules().map((event) => event.signature));
  for (const event of archive) {
    if (event.tick > until) break;
    if (event.kind === "rule_registered" || event.kind === "rule_reused") rules.add(event.signature);
  }
  return rules.size;
}

function drawRegistry() {
  const output = byId("registry-list");
  const rules = new Map(initialRules().map((event) => [event.signature, {registered: event, uses: []}]));
  for (const event of archive) {
    if (!["rule_registered", "rule_reused"].includes(event.kind)) continue;
    if (!rules.has(event.signature)) rules.set(event.signature, {registered: null, uses: []});
    const row = rules.get(event.signature);
    if (event.kind === "rule_registered") row.registered = event;
    else row.uses.push(event);
  }
  text("registry-count", rules.size + " 条工艺");
  text("registry-mode", trace.scenario.rule_mode === "fixed" ? "固定规则" : "开放裁定");
  output.replaceChildren(...[...rules.values()].map(({registered, uses}) => {
    const event = registered || uses[0];
    const entry = el("div", null, "registry-entry");
    entry.append(el("h3", name(event.rule.output_type) + " · v" + event.rule.version),
      el("p", event.rule.id + " · " + event.rule.inputs.map((input) => name(input.type) + " ×" + input.qty).join(" + ")
        + " · " + event.rule.steps.join(" → ")));
    const nav = el("div", null, "registry-links");
    const first = el("button", registered ? "登记 T" + registered.tick : "首次观察到复用 T" + event.tick, "event-tick");
    first.addEventListener("click", () => focusEvent(event));
    nav.append(first);
    for (const use of uses) {
      const badge = el("button", "复用 T" + use.tick + " · " + formatActor(use.resident), "event-tick");
      badge.addEventListener("click", () => focusEvent(use));
      nav.append(badge);
    }
    entry.append(nav);
    return entry;
  }));
  if (!rules.size) output.append(el("p", "当前轨迹没有登记或复用记录。", "empty"));
  const judgments = archive.filter((event) => ["adjudication_requested", "adjudication_rejected", "rule_registered"].includes(event.kind)).reverse();
  const target = byId("judgments");
  target.replaceChildren(...(judgments.length ? judgments.map((event) => eventNode(event, true)) :
    [el("p", "当前轨迹没有提交过工艺候选。", "empty")]));
}

function drawExperiments() {
  const table = byId("experiment-list");
  if (table.children.length) return;
  text("experiment-count", initial.experiments.length + " 项离线实验 · 基于记录回放");
  for (const row of initial.experiments) {
    const tr = el("tr");
    const label = studyNames[row.study] || row.study;
    const study = el("button", label);
    study.title = row.case;
    study.addEventListener("click", () => {
      const detail = byId("experiment-detail");
      detail.hidden = false;
      detail.replaceChildren(el("h3", label + " · " + row.case),
        el("p", "种子 " + row.seed + " · " + count(row.ticks) + " ticks · 状态哈希 " + row.state_hash),
        el("p", "运行 " + row.runtime_s?.toFixed(2) + " s · 回放 " + row.replay_s?.toFixed(2) + " s · 压缩记录 " + count(row.log_bytes) + " B"),
        el("p", "不变量违规 " + row.invariant_violations + " · 合法探针成功率 " + share(row.legal_probe_success_rate)
          + " · 非法请求拒绝率 " + share(row.illegal_refusal_rate) + " · Dream " + row.dreams));
    });
    const first = el("td");
    first.append(study);
    const cells = [row.seed, count(row.ticks), count(row.events), row.rule_count, row.alive, row.replay_verified ? "通过" : row.status];
    tr.append(first, ...cells.map((value) => el("td", value)));
    table.append(tr);
  }
}

function plotContext() {
  const {ctx, width, height} = surface(byId("context-chart"));
  if (!width || !height) return;
  const budget = trace.scenario.context || {};
  const high = budget.input_limit || 8192;
  const soft = budget.soft_limit || 6100;
  const left = 35, right = width - 13, top = 12, bottom = height - 17;
  const x = (value) => left + (right - left) * value / trace.ticks;
  const y = (value) => bottom - (bottom - top) * Math.min(Math.max(value, 0), high) / high;
  ctx.font = "11px system-ui";
  ctx.textAlign = "left";
  ctx.fillStyle = "#5b7066";
  ctx.strokeStyle = "#e4ece7";
  ctx.beginPath();
  for (const value of [0, high / 2, high]) {
    const atY = y(value);
    ctx.moveTo(left, atY);
    ctx.lineTo(right, atY);
    ctx.fillText(Math.round(value / 1024) + "k", 7, atY + 3);
  }
  ctx.stroke();
  ctx.fillText("0", left, height - 4);
  ctx.textAlign = "right";
  ctx.fillText(String(trace.ticks), right, height - 4);
  ctx.beginPath();
  ctx.strokeStyle = "#b09153";
  ctx.setLineDash([4, 3]);
  ctx.moveTo(left, y(soft));
  ctx.lineTo(right, y(soft));
  ctx.stroke();
  ctx.setLineDash([]);
  const series = trace.frames.map((frame) => frame.runtime[subject]?.budget_bytes || 0);
  function line() {
    series.forEach((used, i) => i ? ctx.lineTo(x(i), y(used)) : ctx.moveTo(x(i), y(used)));
  }
  ctx.beginPath();
  line();
  ctx.lineTo(right, bottom);
  ctx.lineTo(left, bottom);
  ctx.closePath();
  const fill = ctx.createLinearGradient(0, top, 0, bottom);
  fill.addColorStop(0, "#79b89b55");
  fill.addColorStop(1, "#b8ddc626");
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.beginPath();
  ctx.strokeStyle = "#237456";
  ctx.lineWidth = 1.5;
  line();
  ctx.stroke();
  ctx.beginPath();
  ctx.strokeStyle = "#3d866bb0";
  ctx.lineWidth = 1;
  ctx.moveTo(x(tick), top);
  ctx.lineTo(x(tick), bottom);
  ctx.stroke();
  ctx.beginPath();
  ctx.fillStyle = "#176650";
  ctx.arc(x(tick), y(series[tick]), 3.8, 0, 2 * Math.PI);
  ctx.fill();
  text("chart-subtitle", formatActor(subject) + " · 软预算 " + count(soft) + " B");
  text("chart-amount", count(series[tick]) + " B");
}

function drawOverview() {
  frameAt = trace.frames[tick];
  const current = Object.values(frameAt.residents);
  const dreamEvents = archive.filter((event) => event.tick <= tick && event.kind === "dream" && event.ok);
  const reuses = archive.filter((event) => event.tick <= tick && event.kind === "rule_reused").length;
  const observed = latest("perceived", subject);
  scopedObservation = observed?.observation;
  hasCompact = latest("dream", subject);
  byId("timeline").value = tick;
  byId("back").disabled = tick === 0;
  byId("next").disabled = tick === trace.ticks;
  text("metric-tick", tick + " / " + trace.ticks);
  text("metric-tick-note", "记录时间轴");
  text("metric-living", current.filter((actor) => actor.alive).length + " / " + current.length);
  text("metric-living-note", Object.values(frameAt.runtime).filter((agent) => agent.paused).length + " 位认知暂停");
  text("metric-dream", dreamEvents.length);
  text("metric-dream-note", "成功压缩次数");
  text("metric-rules", ruleCountAt(tick));
  text("metric-rules-note", "已复用 " + reuses + " 次");
  drawMap();
  drawResident(observed);
  plotContext();
  const latestEvents = archive.filter((event) => event.tick <= tick && major.has(event.kind)).slice(-3).reverse();
  byId("recent-events").replaceChildren(...(latestEvents.length ? latestEvents.map((event) => eventNode(event)) :
    [el("p", "此时刻前暂无关键事件。", "empty")]));
}

function render() {
  if (activeView === "overview") drawOverview();
  else if (activeView === "events") drawArchive();
  else if (activeView === "rules") drawRegistry();
  else drawExperiments();
}

function notice(message, error = false) {
  const banner = byId("notice");
  banner.hidden = !message;
  banner.classList.toggle("error", error);
  banner.textContent = message;
}

function download(payload, filename) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], {type: "application/json"}));
  const link = el("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

window.addEventListener("resize", () => { if (trace && activeView === "overview") { drawMap(); plotContext(); } });
document.querySelectorAll("button[data-view]").forEach((button) =>
  button.addEventListener("click", () => switchView(button.dataset.view)));
byId("back").addEventListener("click", () => seek(tick - 1, true));
byId("next").addEventListener("click", () => seek(tick + 1, true));
byId("play").addEventListener("click", play);
byId("timeline").addEventListener("input", (event) => seek(Number(event.target.value), true));
byId("speed").addEventListener("change", () => { if (playback !== null) { pause(); play(); } });
byId("map-world").addEventListener("click", () => { local = false; render(); });
byId("map-local").addEventListener("click", () => { local = true; render(); });

const map = byId("world-map");
map.addEventListener("click", (event) => {
  const rect = map.getBoundingClientRect();
  const x = Math.floor((event.clientX - rect.left) / rect.width * trace.terrain[0].length);
  const y = Math.floor((event.clientY - rect.top) / rect.height * trace.terrain.length);
  if (trace.terrain[y]?.[x] !== undefined) selectTile([x, y]);
});
map.addEventListener("keydown", (event) => {
  const directions = {ArrowDown: [0, 1], ArrowUp: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0]};
  if (event.key === "Enter") { event.preventDefault(); selectTile(tile); return; }
  if (!Object.hasOwn(directions, event.key)) return;
  event.preventDefault();
  const [dx, dy] = directions[event.key];
  const x = Math.max(0, Math.min(trace.terrain[0].length - 1, tile[0] + dx));
  const y = Math.max(0, Math.min(trace.terrain.length - 1, tile[1] + dy));
  tile = [x, y];
  drawMap();
});

for (const input of ["event-search", "event-type"]) {
  byId(input).addEventListener("input", () => { archivePage = 0; expandedEvent = null; drawArchive(); });
}
byId("archive-prev").addEventListener("click", () => { archivePage--; drawArchive(); });
byId("archive-next").addEventListener("click", () => { archivePage++; drawArchive(); });
byId("default-run").addEventListener("click", () => { notice(""); loadRecord(initial, "已录制 · 离线"); });
byId("export").addEventListener("click", () => download(trace, "demiurge-" + trace.seed + "-trace.json"));
byId("metrics-export").addEventListener("click", () => download(initial.experiments, "demiurge-r1-metrics.json"));
byId("import").addEventListener("click", () => byId("import-file").click());
byId("import-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  try {
    if (file.size > 32_000_000) throw new Error("请选择小于 32 MB 的完整 trace.json。");
    loadRecord({trace: JSON.parse(await file.text())}, "已导入 · 本地");
    notice("已加载 " + file.name);
  } catch (error) {
    notice(error.message || "无法读取轨迹。", true);
  } finally { event.target.value = ""; }
});

const dialog = byId("run-dialog");
byId("object-close").addEventListener("click", () => byId("object-dialog").close());
byId("run-ticks").max = initial.max_ticks;
byId("new-run").addEventListener("click", () => {
  if (!initial.live) {
    notice("离线文件可回放与导入轨迹。启动 python -m demiurge.web serve 后可在 Web 界面新建模拟。");
    return;
  }
  pause();
  byId("run-error").hidden = true;
  dialog.showModal();
});
for (const button of ["run-close", "run-cancel"]) byId(button).addEventListener("click", () => dialog.close());
byId("run-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = byId("run-submit");
  button.disabled = true;
  button.textContent = "正在运行…";
  byId("run-error").hidden = true;
  try {
    const response = await fetch("/api/run", {method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({seed: byId("run-seed").valueAsNumber, ticks: byId("run-ticks").valueAsNumber,
        rule_mode: byId("run-mode").value})});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "模拟运行失败。");
    loadRecord(result, "新生成 · 离线");
    dialog.close();
    notice("已生成 Seed " + trace.seed + " 的 " + trace.ticks + "-tick 轨迹。");
  } catch (error) {
    text("run-error", error.message || "模拟运行失败。");
    byId("run-error").hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = "运行模拟";
  }
});

drawIcons();
loadRecord(initial, "已录制 · 离线");
