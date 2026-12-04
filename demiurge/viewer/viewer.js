"use strict";

const trace = JSON.parse(document.getElementById("recording").textContent);
const byId = (id) => document.getElementById(id);
const frames = trace.frames;
const archive = frames.flatMap((frame) => frame.events);
const agents = Object.keys(frames[0].residents);
const latestKind = (kind, id, tick) => archive.findLast((event) =>
  event.kind === kind && event.resident === id && event.tick <= tick);
const caption = (text) => text ? String(text).replaceAll("_", " ") : "";
const point = (value) => value ? value.join(", ") : "";
const samePoint = (first, second) => first && second && first[0] === second[0] && first[1] === second[1];
const modeName = (value) => ({offline_script: "Offline script", offline_fixture: "Offline fixture",
  configured_text: "Configured text model"})[value] || caption(value);
let tick = archive.find((event) => event.kind === "capability_used")?.tick ?? 0;
let selected = agents[0];
let tile = frames[0].residents[selected]?.position || [0, 0];
let timer = null;

function node(tag, content, className) {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
}

function textLine(label, value) {
  const element = node("p");
  element.append(node("b", label + " "), document.createTextNode(value));
  return element;
}

function showEmpty(container, message) {
  const inline = container.tagName === "DIV" && container.id === "perception";
  const tag = ["UL", "OL"].includes(container.tagName) ? "li" : "p";
  container.replaceChildren(node(tag, message, inline ? "subtle" : "empty"));
}

const cells = [];
const map = byId("map");
map.style.setProperty("--columns", trace.terrain[0].length);
byId("map-size").textContent = trace.terrain[0].length + " × " + trace.terrain.length + " tiles";
for (const [y, row] of trace.terrain.entries()) {
  for (const [x, terrain] of row.entries()) {
    const button = node("button", "", "cell " + terrain);
    button.type = "button";
    button.addEventListener("click", () => {
      tile = [x, y];
      const occupant = Object.values(frames[tick].residents).find((resident) =>
        resident.alive && samePoint(resident.position, tile));
      if (occupant) {
        selected = occupant.id;
        byId("resident").value = selected;
      }
      render();
    });
    const resources = node("span", "", "resource-bits");
    const residents = node("span");
    const items = node("span", "", "ground-count");
    button.append(resources, residents, items);
    map.append(button);
    cells.push({button, resources, residents, items, position: [x, y], terrain});
  }
}
for (const material of ["grass", "forest", "rock", "water", "food", "wood", "stone", "fiber"]) {
  const entry = node("span");
  entry.append(node("i", "", material), document.createTextNode(caption(material)));
  byId("legend").append(entry);
}
for (const id of agents) {
  const option = node("option", id);
  option.value = id;
  byId("resident").append(option);
}
byId("resident").disabled = agents.length === 0;
byId("scenario-title").textContent = trace.scenario.name;
byId("run-description").textContent =
  trace.version >= 2 ? "Inspect the recorded world, then follow what each Creature could see."
    : "Inspect the recorded world, then follow what each resident could see.";
byId("seed").textContent = trace.seed;
byId("duration").textContent = trace.ticks + " ticks";
const offline = trace.modes.resident === "offline_script" && trace.modes.dream === "offline_script"
  && trace.modes.demiurge === "offline_fixture";
const anyText = Object.values(trace.modes).includes("configured_text");
byId("mode").textContent = offline ? "Offline fixture" : anyText ? "Text adapter recording" : "Injected providers";
byId("footer-mode").textContent = offline
  ? "Scripted residents · Fixture adjudication · Recorded engineering demonstration"
  : "Resident " + modeName(trace.modes.resident) + " · Dream " + modeName(trace.modes.dream) +
    " · Demiurge " + modeName(trace.modes.demiurge);
byId("hash").textContent = trace.final_world_hash.slice(0, 16);
byId("hash").title = trace.final_world_hash;
byId("timeline").max = trace.ticks;

function drawMap(frame, perceived) {
  const sight = perceived?.observation.tiles || [];
  for (const cell of cells) {
    const {button, resources, residents, items, position, terrain} = cell;
    const at = (entity) => samePoint(entity.position, position);
    const nodes = frame.resources.filter(at);
    const ground = frame.items.filter(at);
    const occupants = Object.values(frame.residents).filter((resident) => resident.alive && at(resident));
    resources.replaceChildren(...nodes.filter((entry) => entry.amount > 0).map((entry) => node("i", "", entry.type)));
    residents.textContent = occupants.map((resident) => resident.id[0].toUpperCase()).join("·");
    items.textContent = ground.length ? "◇" + ground.length : "";
    button.classList.toggle("in-sight", sight.some(at));
    button.classList.toggle("selected", samePoint(tile, position));
    button.setAttribute("aria-pressed", String(samePoint(tile, position)));
    const details = [terrain, ...nodes.map((entry) => entry.type + " " + entry.amount),
      ...occupants.map((resident) => resident.id), ...ground.map((item) => item.label)];
    button.title = point(position) + " · " + details.join(" · ");
    button.setAttribute("aria-label", button.title);
    if (samePoint(tile, position)) byId("tile-details").textContent = "Tile " + button.title;
  }
}

function drawResident(frame, perceived) {
  const stats = byId("resident-stats");
  const inventory = byId("inventory");
  const perception = byId("perception");
  const body = frame.residents[selected];
  if (!body) {
    stats.replaceChildren();
    inventory.replaceChildren();
    showEmpty(perception, "No resident in this recording.");
    return;
  }
  const runtime = frame.runtime[selected];
  const status = !body.alive ? "Dead" : runtime.paused ? "Paused" : caption(body.action);
  const fields = [["Hunger", body.hunger], ["Fatigue", body.fatigue], ["Load", body.load + " / " + body.capacity],
    ["Action", status]];
  stats.replaceChildren(...fields.map(([label, value]) => {
    const target = node("div", "", "stat");
    target.append(node("span", label), node("b", value));
    return target;
  }));
  const own = frame.items.filter((item) => item.holder === selected);
  inventory.replaceChildren(...(own.length ? own.map((item) => node("li",
    item.label + " ×" + item.qty + (item.durability === null ? "" : " · dur. " + item.durability)))
    : [node("li", "Empty")]));
  byId("perception-tick").textContent = perceived ? "Tick " + perceived.tick : "Waiting";
  if (!perceived) {
    showEmpty(perception, "No observation has reached this resident yet.");
    return;
  }
  const view = perceived.observation;
  const delivery = frames[perceived.tick].events.filter((event) =>
    event.kind === "speech_delivered" && event.resident === selected);
  const lastRecall = frames[perceived.tick].events.find((event) =>
    event.kind === "read" && event.resident === selected);
  const details = [
    textLine("Position", point(view.self.position) + " · " + view.tiles.length + " tiles"),
    textLine("Resources", view.resources.map((entry) => entry.type + " " + entry.amount + (entry.id ? " · " + entry.id : "") + " (" + point(entry.position) + ")").join(" · ") || "None"),
    textLine(trace.version >= 2 ? "Creatures" : "People", view.residents.map((entry) => entry.id + " (" + point(entry.position) + ")").join(" · ") || "None"),
    textLine("Ground items", view.items.map((item) => item.label + (trace.version >= 2 ? " · " + item.id : "") + " (" + point(item.position) + ")").join(" · ") || "None"),
  ];
  for (const event of delivery) details.push(textLine("Heard from " + event.message.from, event.message.text));
  if (lastRecall?.inscription) details.push(textLine("Read · " + lastRecall.inscription.author, lastRecall.inscription.text));
  perception.replaceChildren(...details);
}

const milestones = new Set(["rule_registered", "rule_reused", "craft_completed", "capability_used", "written",
  "read", "dream", "adjudication_rejected", "runtime_paused", "starved", "speech_sent", "speech_delivered"]);
const ruleEvents = new Set(["adjudication_requested", "adjudication_rejected", "rule_registered", "rule_reused",
  "craft_started", "craft_completed", "capability_used"]);
const agentEvents = new Set(["perceived", "dream", "sleep_recovered", "runtime_paused", "speech_delivered",
  "provider_failure", "feedback_deferred"]);
const materials = (inputs) => inputs.map((entry) => entry.qty + " " + entry.type).join(" + ");

function describe(event) {
  const who = event.resident ? event.resident + " · " : "";
  switch (event.kind) {
    case "adjudication_requested":
      return [who + "Demiurge request", materials(event.request.inputs) + " · " + event.request.steps.join(" → ") +
        (event.request.intent ? " · " + event.request.intent : "")];
    case "adjudication_rejected":
      return [who + "Proposal refused", caption(event.reason) + " · " + modeName(event.source)];
    case "rule_registered":
    case "rule_reused":
      return [who + (event.kind === "rule_registered" ? "Rule registered" : "Registry hit"),
        event.rule.id + " · v" + event.rule.version + " · " + caption(event.rule.output_type)];
    case "craft_started":
      return [who + "Craft queued", materials(event.inputs) + " · due tick " + event.due];
    case "craft_completed":
      return [who + "Craft completed", caption(event.ledger.output_type) + " · " + event.item + " · " +
        event.ledger.input_units + " in / " + event.ledger.output_units + " out / " + event.ledger.loss_units + " lost"];
    case "capability_used":
      return [who + caption(event.capability) + " applied", "+" + event.bonus + " units · " + event.item +
        (event.durability === undefined ? "" : " · durability " + event.durability)];
    case "written":
    case "read":
      return [who + (event.kind === "written" ? "Wrote an inscription" : "Read an inscription"), event.inscription
        ? event.inscription.author + " · " + event.inscription.text : "Blank item"];
    case "dream":
      return [who + (event.ok ? "Dream compacted" : "Dream failed"), event.ok
        ? "Epoch " + event.epoch_before + " → " + event.epoch_after + " · " + event.before_bytes + " → " + event.after_bytes + " B"
        : "Attempt " + event.attempt + " · " + caption(event.reason)];
    case "sleep_recovered":
      return [who + "Woke from sleep", "Fatigue " + event.fatigue_before + " → " + event.fatigue_after];
    case "speech_sent": return [who + "Spoke to " + event.to, event.text];
    case "speech_delivered": return [who + "Heard " + event.message.from, event.message.text];
    case "gathered": return [who + "Gathered " + event.resource, event.quantity + " units · remaining " + event.remaining];
    case "regenerated": return ["Resource regenerated", event.resource + " +" + event.amount + " at " + point(event.position)];
    case "moved": return [who + "Moved", point(event.before) + " → " + point(event.position)];
    case "ate": return [who + "Ate one ration", "Hunger " + event.hunger];
    case "transferred": return [who + "Transferred an item", event.item + " · " + (event.holder ?? point(event.position))];
    case "perceived": return [who + "Received local observation", "Epoch " + event.epoch + " · " + event.budget_bytes + " B"];
    case "action": return [who + caption(event.action.kind), event.result.ok
      ? "Ready at tick " + event.ready_at + (event.forced ? " · budget sleep" : "")
      : caption(event.result.reason)];
    case "action_refused": return [who + "Action refused", caption(event.action) + " · " + caption(event.reason)];
    default: return [who + caption(event.kind), caption(event.reason)];
  }
}

function drawArchive() {
  const events = byId("events");
  const filter = byId("event-filter").value;
  const retained = archive.filter((event) => event.tick <= tick &&
    (filter === "all" || (filter === "milestones" && milestones.has(event.kind))
      || (filter === "rule" && ruleEvents.has(event.kind)) || (filter === "agent" && agentEvents.has(event.kind))
      || (filter === "world" && !ruleEvents.has(event.kind) && !agentEvents.has(event.kind))));
  if (!retained.length) {
    showEmpty(events, "No matching events up through this tick.");
    return;
  }
  const previousScroll = events.scrollTop;
  events.replaceChildren(...retained.reverse().map((event) => {
    const [title, details] = describe(event);
    const item = node("li");
    const button = node("button", "", "event");
    button.type = "button";
    const right = node("span");
    right.append(node("span", title, "event-title"));
    if (details) right.append(node("span", details, "details"));
    button.append(node("span", "T " + event.tick, "event-tick"), right);
    button.addEventListener("click", () => {
      if (event.resident) {
        selected = event.resident;
        byId("resident").value = selected;
        tile = frames[event.tick].residents[selected].position;
      }
      seek(event.tick);
    });
    item.append(button);
    return item;
  }));
  events.scrollTop = previousScroll;
}

function drawDream(frame) {
  const target = byId("dream");
  const runtime = frame.runtime[selected];
  const event = latestKind("dream", selected, tick);
  byId("dream-epoch").textContent = runtime ? "Epoch " + runtime.epoch : "";
  if (!event) {
    showEmpty(target, "No compact event for this resident yet.");
    return;
  }
  const columns = node("div", "", "dream-columns");
  for (const [label, value] of [["Previous text", event.previous_dream],
    ["After compact", event.ok ? event.dream : event.previous_dream]]) {
    const column = node("div");
    column.append(node("h3", label), node("div", value || "No dream text", "dream-text"));
    columns.append(column);
  }
  const note = "Tick " + event.tick + " · " + event.before_bytes + " → " + event.after_bytes + " B · " +
    (event.ok ? event.forced ? "budget sleep" : "resident sleep" : caption(event.reason));
  target.replaceChildren(columns, node("p", note, "subtle dream-note"));
}

function drawRules() {
  const target = byId("rules");
  const records = archive.filter((event) => event.tick <= tick && event.kind === "rule_registered");
  byId("rule-count").textContent = records.length + (records.length === 1 ? " rule" : " rules");
  if (!records.length) {
    showEmpty(target, "No registered rules yet.");
    return;
  }
  target.replaceChildren(...records.map((event) => {
    const reuse = archive.filter((use) => use.tick <= tick && use.kind === "rule_reused" && use.signature === event.signature);
    const item = node("li", "", "rule");
    item.append(node("p", caption(event.rule.output_type) + " · v" + event.rule.version),
      node("p", event.rule.id + " · registered tick " + event.tick + " · " + reuse.length + " reuse"),
      node("p", materials(event.rule.inputs) + " · " + event.rule.steps.join(" → ") + " · " + modeName(event.source)));
    return item;
  }));
}

function drawBudget(frame) {
  const canvas = byId("budget-chart");
  const options = trace.scenario.context;
  const runtime = frame.runtime[selected];
  if (!runtime) return;
  byId("budget-now").textContent = runtime.budget_bytes.toLocaleString() + " B";
  byId("budget-note").textContent = "UTF-8 JSON byte proxy · soft " + options.soft_limit.toLocaleString() +
    " B · hard " + options.input_limit.toLocaleString() + " B";
  const {width, height} = canvas.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(width * ratio));
  canvas.height = Math.max(1, Math.round(height * ratio));
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  const left = 36, top = 9, right = width - 12, bottom = height - 19;
  const x = (value) => left + (right - left) * value / trace.ticks;
  const y = (value) => bottom - (bottom - top) * value / options.input_limit;
  ctx.font = "10px system-ui";
  ctx.fillStyle = "#a4b2a5";
  ctx.strokeStyle = "#35423b";
  ctx.beginPath();
  for (const value of [0, options.input_limit / 2, options.input_limit]) {
    const baseline = y(value);
    ctx.moveTo(left, baseline); ctx.lineTo(right, baseline);
    ctx.fillText(Math.round(value / 1024) + "k", 4, baseline + 3);
  }
  ctx.stroke();
  ctx.fillText("0", left, height - 3);
  ctx.fillText(String(trace.ticks), right - String(trace.ticks).length * 6, height - 3);
  ctx.strokeStyle = "#947451";
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(left, y(options.soft_limit)); ctx.lineTo(right, y(options.soft_limit));
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = "#a6ceb0";
  ctx.beginPath();
  for (const [index, entry] of frames.entries()) {
    const method = index === 0 ? "moveTo" : "lineTo";
    ctx[method](x(index), y(entry.runtime[selected].budget_bytes));
  }
  ctx.stroke();
  ctx.strokeStyle = "#e8b872";
  ctx.beginPath();
  ctx.moveTo(x(tick), top); ctx.lineTo(x(tick), bottom);
  ctx.stroke();
  ctx.fillStyle = "#e8b872";
  ctx.beginPath();
  ctx.arc(x(tick), y(runtime.budget_bytes), 3.1, 0, Math.PI * 2);
  ctx.fill();
}

const researchRequests = trace.research_requests;

function itemIds(event) {
  const ids = [];
  if (typeof event.item === "string") ids.push(event.item);
  if (Array.isArray(event.released)) ids.push(...event.released);
  if (event.kind === "action" && event.result.ok) {
    if (event.action.item) ids.push(event.action.item);
    if (event.action.inputs) ids.push(...event.action.inputs.map((input) => input.item));
  }
  return ids;
}

function drawResearch() {
  if (!researchRequests) return;
  const scope = byId("research-scope").value;
  const selector = byId("research-object");
  const summary = byId("research-summary");
  const detail = byId("research-detail");
  selector.hidden = scope !== "object";
  let data = null;

  if (scope === "object") {
    const events = archive.filter((event) => event.tick <= tick && itemIds(event).length);
    const ids = new Set(frames[0].items.map((item) => item.id));
    for (const event of events) itemIds(event).forEach((id) => ids.add(id));
    const previous = selector.value;
    selector.replaceChildren(...Array.from(ids).sort().map((id) => node("option", id)));
    if (ids.has(previous)) selector.value = previous;
    const id = selector.value;
    data = {
      initial: frames[0].items.find((item) => item.id === id) ?? null,
      at_tick: frames[tick].items.find((item) => item.id === id) ?? null,
      events: events.filter((event) => itemIds(event).includes(id)),
    };
    summary.textContent = "World records through tick " + tick;
  } else if (scope === "rule") {
    data = researchRequests.filter((request) => request.operation === "adjudicate" && request.tick <= tick)
      .map((request) => ({...request, resolution: frames[request.tick].events.find((event) =>
        event.resident === request.resident && ["rule_registered", "adjudication_rejected"].includes(event.kind))}));
    summary.textContent = "Recorded candidates and Kernel decisions through tick " + tick;
  } else {
    const compact = scope === "dream";
    const call = researchRequests.findLast((request) => request.tick <= tick && request.resident === selected
      && request.operation === (compact ? "compact" : "decide"));
    if (call) {
      data = compact ? {...call, resolution: frames[call.tick].events.find((event) =>
        event.kind === "dream" && event.resident === selected)} : call.input;
    }
    summary.textContent = call ? selected + " · last " + call.operation + " request at tick " + call.tick
      : "No matching request through tick " + tick;
  }
  detail.textContent = data === null ? "" : JSON.stringify(data, null, 2);
}

if (researchRequests) {
  byId("research-panel").hidden = false;
  byId("research-scope").addEventListener("change", drawResearch);
  byId("research-object").addEventListener("change", drawResearch);
}

function render() {
  const frame = frames[tick];
  const perceived = latestKind("perceived", selected, tick);
  byId("timeline").value = tick;
  byId("tick").textContent = tick;
  byId("start").disabled = tick === 0;
  byId("back").disabled = tick === 0;
  byId("next").disabled = tick === trace.ticks;
  drawMap(frame, perceived);
  drawResident(frame, perceived);
  drawBudget(frame);
  drawArchive();
  drawDream(frame);
  drawRules();
  drawResearch();
}

function pause() {
  if (timer !== null) window.clearInterval(timer);
  timer = null;
  byId("play").replaceChildren(node("span", "▸"), document.createTextNode(" Play"));
  byId("play").setAttribute("aria-label", "Play");
}

function seek(at) {
  tick = Math.min(trace.ticks, Math.max(0, at));
  if (tick === trace.ticks) pause();
  render();
}

byId("start").addEventListener("click", () => { pause(); seek(0); });
byId("back").addEventListener("click", () => { pause(); seek(tick - 1); });
byId("next").addEventListener("click", () => { pause(); seek(tick + 1); });
byId("play").addEventListener("click", () => {
  if (timer !== null) { pause(); return; }
  if (tick === trace.ticks) seek(0);
  byId("play").replaceChildren(node("span", "Ⅱ"), document.createTextNode(" Pause"));
  byId("play").setAttribute("aria-label", "Pause");
  timer = window.setInterval(() => seek(tick + 1), 280);
});
byId("timeline").addEventListener("input", (event) => { pause(); seek(Number(event.target.value)); });
byId("resident").addEventListener("change", (event) => {
  selected = event.target.value;
  tile = frames[tick].residents[selected].position;
  render();
});
byId("event-filter").addEventListener("change", drawArchive);
window.addEventListener("resize", () => drawBudget(frames[tick]));
render();
