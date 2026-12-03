// The timeline page: one ribbon for the day and a log of the stretches of work.
"use strict";
(() => {
  const { startOfDay, addDays, fmt, clock, el, load, pieces, sectionLevels, programName } = AW;

  const SLOT = 60000;        // the day is divided into slots of one minute
  const MIN_ACTIVE = 15000;  // a slot counts as work when it has this much activity
  const BRIDGE_SLOTS = 3;    // a pause up to this long inside one line of work is ignored
  const SHORT_SLOTS = 2;     // a visit to another line up to this long joins its neighbour
  const AWAY_MIN = 10;       // pauses from this many minutes are shown in the log
  const LINE_COLORS = 8;
  const state = { day: startOfDay(new Date()), focus: null };

  // ---- Lines of work -------------------------------------------------------
  // A line is the name a person gives to what they were doing: a Claude
  // section, a Claude Project, a Chrome profile, or a program.
  function lineOf(piece) {
    if (piece.kind === "claude") {
      const label = piece.label;
      if (!label) return { id: "claude", name: "Claude", kind: "Claude", item: "Conversation not identified" };
      const item = label.title || "Untitled";
      if (label.tab === "Chat") {
        const name = label.project || "Chats outside a Project";
        return { id: "chat:" + name, name, kind: "Claude Chat", item };
      }
      const levels = sectionLevels(label.section);
      const name = levels.length ? levels.join(" › ") : "Code sessions outside a section";
      return { id: "code:" + name, name, kind: "Claude Code", item };
    }
    if (piece.kind === "chrome") {
      const label = piece.label;
      if (!label) return { id: "chrome", name: "Chrome", kind: "Chrome", item: piece.domain || piece.page };
      return {
        id: "chrome:" + (label.folder || label.profile), name: label.profile,
        kind: label.account ? "Chrome, " + label.account : "Chrome", item: piece.domain || piece.page,
      };
    }
    const name = programName(piece);
    return { id: "app:" + name, name, kind: "Program", item: piece.data.title || name };
  }

  // ---- Stretches -----------------------------------------------------------
  function compact(runs) {
    const out = [];
    for (const run of runs) {
      const last = out[out.length - 1];
      if (last && last.id === run.id) last.b = run.b;
      else out.push({ ...run });
    }
    return out;
  }
  const size = run => run.b - run.a;

  // Turn the pieces into stretches: periods in which one line of work led.
  function stretches(list, from, to) {
    const count = Math.max(0, Math.ceil((to - from) / SLOT));
    const slots = Array.from({ length: count }, () => new Map());
    const lines = new Map();
    for (const piece of list) {
      const line = lineOf(piece);
      piece.line = line;
      if (!lines.has(line.id)) lines.set(line.id, { id: line.id, name: line.name, kind: line.kind, ms: 0 });
      for (let t = piece.s; t < piece.e;) {
        const i = Math.floor((t - from) / SLOT);
        const end = Math.min(piece.e, from + (i + 1) * SLOT);
        slots[i].set(line.id, (slots[i].get(line.id) || 0) + end - t);
        t = end;
      }
    }
    let runs = compact(slots.map((slot, i) => {
      let best = null, bestMs = 0, total = 0;
      for (const [id, ms] of slot) { total += ms; if (ms > bestMs) { best = id; bestMs = ms; } }
      return { id: total >= MIN_ACTIVE ? best : null, a: i, b: i + 1 };
    }));

    for (let pass = 0; pass < 500; pass++) {
      let changed = false;
      // A short pause between two runs of the same line belongs to that line.
      runs.forEach((run, i) => {
        const prev = runs[i - 1], next = runs[i + 1];
        if (run.id === null && prev && next && prev.id !== null && prev.id === next.id && size(run) <= BRIDGE_SLOTS) {
          run.id = prev.id; changed = true;
        }
      });
      runs = compact(runs);
      // The shortest visit to another line joins the longer run beside it.
      let pick = -1;
      runs.forEach((run, i) => {
        if (run.id === null || size(run) > SHORT_SLOTS) return;
        const prev = runs[i - 1], next = runs[i + 1];
        const beside = [prev, next].some(n => n && n.id !== null && size(n) > size(run));
        if (beside && (pick < 0 || size(run) < size(runs[pick]))) pick = i;
      });
      if (pick >= 0) {
        const prev = runs[pick - 1], next = runs[pick + 1];
        const options = [prev, next].filter(n => n && n.id !== null);
        runs[pick].id = options.sort((x, y) => size(y) - size(x))[0].id;
        runs = compact(runs);
        changed = true;
      }
      if (!changed) break;
    }

    const result = runs.filter(run => run.id !== null).map(run => ({
      line: lines.get(run.id), s: from + run.a * SLOT, e: Math.min(from + run.b * SLOT, to), items: new Map(),
    }));
    // What happened inside each stretch.
    let j = 0;
    for (const piece of list) {
      while (j < result.length && result[j].e <= piece.s) j++;
      for (let k = j; k < result.length && result[k].s < piece.e; k++) {
        if (result[k].line.id !== piece.line.id) continue;
        const ms = Math.min(piece.e, result[k].e) - Math.max(piece.s, result[k].s);
        if (ms > 0) result[k].items.set(piece.line.item, (result[k].items.get(piece.line.item) || 0) + ms);
      }
    }
    for (const stretch of result) stretch.line.ms += stretch.e - stretch.s;
    return { result, lines: [...lines.values()].filter(l => l.ms > 0).sort((a, b) => b.ms - a.ms) };
  }

  // Each line keeps the same colour from day to day where possible.
  function assignColors(lines) {
    const taken = new Set();
    for (const line of lines) {
      let hash = 0;
      for (const ch of line.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
      line.color = 0;
      for (let step = 0; step < LINE_COLORS; step++) {
        const candidate = 1 + (hash + step) % LINE_COLORS;
        if (!taken.has(candidate)) { taken.add(candidate); line.color = candidate; break; }
      }
    }
  }
  const bg = line => `var(--l${line.color})`;
  const on = line => `var(--o${line.color})`;

  // ---- Time scale ----------------------------------------------------------
  // A sitting is a run of stretches with pauses shorter than one hour. The
  // ribbon gives each sitting a share of the width and each long pause a
  // narrow band, so a night between two sittings does not take the space.
  const HOUR = 3600000, HALF = 1800000;
  function buildScale(result, from) {
    let sittings = [];
    for (const stretch of result) {
      const last = sittings[sittings.length - 1];
      if (last && stretch.s - last.e < HOUR) last.e = stretch.e;
      else sittings.push({ s: stretch.s, e: stretch.e });
    }
    for (const sitting of sittings) {
      sitting.a = Math.floor((sitting.s - from) / HALF) * HALF + from;
      sitting.b = Math.ceil((sitting.e - from) / HALF) * HALF + from;
    }
    if (sittings.length === 1) {
      const only = sittings[0];
      while (only.b - only.a < 2 * HOUR) only.b += HALF;
    }
    const pauseWidth = sittings.length > 1 ? Math.min(4, 24 / (sittings.length - 1)) : 0;
    const available = 100 - pauseWidth * (sittings.length - 1);
    const total = sittings.reduce((sum, s) => sum + s.b - s.a, 0);
    const raw = sittings.map(s => Math.max(0.12, (s.b - s.a) / total));
    const rawTotal = raw.reduce((sum, r) => sum + r, 0);
    let x = 0;
    sittings.forEach((sitting, i) => {
      sitting.x = x;
      sitting.w = (raw[i] / rawTotal) * available;
      x += sitting.w + pauseWidth;
    });
    const pos = t => {
      for (const sitting of sittings) {
        if (t < sitting.a) return sitting.x;
        if (t <= sitting.b) return sitting.x + ((t - sitting.a) / (sitting.b - sitting.a)) * sitting.w;
      }
      return 100;
    };
    return { sittings, pos };
  }

  // ---- Rendering -----------------------------------------------------------
  const $ = id => document.getElementById(id);
  let summary = [];

  function showReadout(parts) {
    $("readout").replaceChildren(...parts);
  }
  function stretchReadout(stretch) {
    const swatch = el("span", "swatch");
    swatch.style.background = bg(stretch.line);
    return [swatch, el("b", "", stretch.line.name),
      el("span", "", clock(stretch.s) + " to " + clock(stretch.e)), el("span", "", fmt((stretch.e - stretch.s) / 1000))];
  }

  function applyFocus() {
    const view = $("view");
    view.classList.toggle("dimmed", state.focus !== null);
    for (const node of view.querySelectorAll("[data-line]")) node.classList.toggle("keep", node.dataset.line === state.focus);
    for (const button of $("lines").children) button.setAttribute("aria-pressed", String(button.dataset.line === state.focus));
  }

  function render({ result, lines }, from, to) {
    const ribbon = $("ribbon"), axis = $("axis"), log = $("log"), legend = $("lines");
    if (!result.length) {
      const isToday = state.day.getTime() === startOfDay(new Date()).getTime();
      const empty = el("div", "empty", isToday ? "No activity recorded today yet." : "No activity recorded on this day. ");
      if (!isToday) { const back = el("button", "", "Go to today"); back.onclick = () => $("today").click(); empty.append(back); }
      ribbon.hidden = axis.hidden = legend.hidden = true;
      log.replaceChildren(empty);
      summary = [];
      showReadout(summary);
      return;
    }
    ribbon.hidden = axis.hidden = legend.hidden = false;
    if (state.focus && !lines.some(l => l.id === state.focus)) state.focus = null;

    const { sittings, pos } = buildScale(result, from);

    const blocks = result.map((stretch, i) => {
      const block = el("button", "block");
      block.style.cssText = `left:${pos(stretch.s)}%;width:${pos(stretch.e) - pos(stretch.s)}%;background:${bg(stretch.line)};color:${on(stretch.line)}`;
      block.dataset.line = stretch.line.id;
      block.setAttribute("aria-label", `${stretch.line.name}, ${clock(stretch.s)} to ${clock(stretch.e)}, ${fmt((stretch.e - stretch.s) / 1000)}`);
      block.append(el("span", "text", stretch.line.name), el("span", "dur", fmt((stretch.e - stretch.s) / 1000)));
      return block;
    });
    // A long pause takes a narrow hatched band, so the work keeps the space.
    const pauses = sittings.slice(1).map((sitting, i) => {
      const before = sittings[i];
      const pause = el("div", "pause");
      pause.style.left = before.x + before.w + "%";
      pause.style.width = sitting.x - before.x - before.w + "%";
      const hours = (sitting.s - before.e) / HOUR;
      pause.append(el("span", "", hours >= 1 ? Math.round(hours) + "h" : Math.round(hours * 60) + "m"));
      pause.title = "Away for " + fmt((sitting.s - before.e) / 1000);
      return pause;
    });
    ribbon.replaceChildren(...pauses, ...blocks);
    const last = sittings[sittings.length - 1];
    if (Date.now() < last.b && Date.now() - to < 120000) {
      const now = el("div", "now");
      now.style.left = pos(Date.now()) + "%";
      ribbon.append(now);
    }

    // Time marks: as fine as the width of each sitting allows.
    const width = ribbon.clientWidth || 1100;
    const ticks = [];
    let lastLabel = null;
    for (const sitting of sittings) {
      const pxPerHour = (sitting.w / 100) * width / ((sitting.b - sitting.a) / HOUR);
      const step = (pxPerHour >= 260 ? 0.25 : pxPerHour >= 130 ? 0.5 : pxPerHour >= 62 ? 1 : pxPerHour >= 31 ? 2 : 4) * HOUR;
      let first = true;
      for (let t = Math.ceil((sitting.a - from) / step) * step + from; t <= sitting.b; t += step) {
        const tick = el("div", "tick");
        tick.style.left = pos(t) + "%";
        const label = el("span", "", clock(t));
        tick.append(label);
        // Two time labels that would touch: the start of a sitting keeps its label.
        const px = (pos(t) / 100) * width;
        if (lastLabel && px - lastLabel.px < 48) {
          if (first) lastLabel.node.remove(); else label.remove();
        }
        if (label.parentNode) lastLabel = { node: label, px };
        first = false;
        ticks.push(tick);
      }
    }
    axis.replaceChildren(...ticks);

    legend.replaceChildren(...lines.map(line => {
      const button = el("button", "line");
      button.dataset.line = line.id;
      button.title = line.kind;
      const swatch = el("span", "swatch");
      swatch.style.background = bg(line);
      button.append(swatch, el("span", "name", line.name), el("span", "time", fmt(line.ms / 1000)));
      button.onclick = () => { state.focus = state.focus === line.id ? null : line.id; applyFocus(); };
      return button;
    }));

    const rows = [];
    const entries = result.map((stretch, i) => {
      const previous = result[i - 1];
      if (previous && stretch.s - previous.e >= AWAY_MIN * 60000)
        rows.push(el("li", "away", "Away for " + fmt((stretch.s - previous.e) / 1000)));
      const entry = el("li", "entry");
      entry.dataset.line = stretch.line.id;
      const when = el("div", "when");
      when.append(el("b", "", clock(stretch.s)), " to " + clock(stretch.e));
      const rail = el("div", "rail");
      rail.style.background = bg(stretch.line);
      const body = el("div", "body");
      body.append(el("div", "name", stretch.line.name));
      if (stretch.line.kind !== stretch.line.name) body.append(el("div", "kind", stretch.line.kind));
      const items = [...stretch.items].sort((a, b) => b[1] - a[1]).filter(([name]) => name !== stretch.line.name).slice(0, 4);
      if (items.length) {
        const list = el("ul", "items");
        for (const [name, ms] of items) {
          const item = el("li", "", name);
          item.title = name;
          item.append(el("i", "", fmt(ms / 1000)));
          list.append(item);
        }
        body.append(list);
      }
      entry.append(when, rail, body, el("div", "dur", fmt((stretch.e - stretch.s) / 1000)));
      rows.push(entry);
      return entry;
    });
    log.replaceChildren(...rows);

    // The ribbon and the log point at each other.
    result.forEach((stretch, i) => {
      const block = blocks[i], entry = entries[i];
      const enter = () => { block.classList.add("hot"); entry.classList.add("hot"); showReadout(stretchReadout(stretch)); };
      const leave = () => { block.classList.remove("hot"); entry.classList.remove("hot"); showReadout(summary); };
      for (const node of [block, entry]) { node.addEventListener("mouseenter", enter); node.addEventListener("mouseleave", leave); }
      block.addEventListener("focus", enter);
      block.addEventListener("blur", leave);
      block.onclick = () => {
        const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
        entry.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
        entry.classList.remove("flash");
        void entry.offsetWidth;
        entry.classList.add("flash");
      };
    });

    const worked = result.reduce((sum, s) => sum + s.e - s.s, 0);
    summary = [el("b", "", fmt(worked / 1000)), el("span", "", "at the PC, from " + clock(result[0].s) + " to " + clock(result[result.length - 1].e))];
    showReadout(summary);
    applyFocus();
  }

  // ---- Loading -------------------------------------------------------------
  let requestNumber = 0;
  async function refresh() {
    const today = startOfDay(new Date());
    $("day").textContent = state.day.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
    $("next").disabled = state.day >= today;
    const mine = ++requestNumber;
    try {
      const loaded = await load(state.day, 1);
      if (mine !== requestNumber) return;
      const built = stretches(pieces(loaded, false), loaded.from, loaded.to);
      assignColors(built.lines);
      render(built, loaded.from, loaded.to);
      $("status").className = "";
      $("status").textContent = "Updated " + clock(Date.now());
    } catch (error) {
      $("status").className = "error";
      $("status").textContent = "The timeline could not read the data from ActivityWatch: " + error.message;
    }
  }
  function go(day) { state.day = day; refresh(); }
  $("prev").onclick = () => go(addDays(state.day, -1));
  $("next").onclick = () => go(addDays(state.day, 1));
  $("today").onclick = () => go(startOfDay(new Date()));
  setInterval(() => { if (state.day.getTime() === startOfDay(new Date()).getTime()) refresh(); }, 60000);
  refresh();
})();
