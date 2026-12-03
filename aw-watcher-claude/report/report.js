// The report page: time per Claude section, Chrome profile and program.
"use strict";
(() => {
  const { startOfDay, addDays, fmt, el, load, pieces, sectionLevels, programName } = AW;
  const LEAF_LIMIT = 12; // rows shown per group before the rest is added up
  const state = { start: startOfDay(new Date()), days: 1, countIdle: false };

  // ---- Trees ---------------------------------------------------------------
  function newNode(name) { return { name, secs: 0, children: new Map() }; }
  function addPath(root, path, secs) {
    let node = root;
    node.secs += secs;
    for (const part of path) {
      if (!node.children.has(part)) node.children.set(part, newNode(part));
      node = node.children.get(part);
      node.secs += secs;
    }
  }
  function renderTree(container, root, color) {
    container.replaceChildren();
    if (root.secs < 1) { container.append(el("div", "empty", "No time recorded in this period.")); return; }
    renderChildren(container, root, root.secs, color, 0);
  }
  function renderChildren(container, node, total, color, depth) {
    const kids = [...node.children.values()].filter(k => k.secs >= 1).sort((a, b) => b.secs - a.secs);
    const allLeaves = kids.every(k => k.children.size === 0);
    const shown = allLeaves ? kids.slice(0, LEAF_LIMIT) : kids;
    for (const kid of shown) container.append(renderNode(kid, total, color, depth));
    if (shown.length < kids.length) {
      const rest = kids.slice(shown.length);
      const more = row(rest.length + " more", rest.reduce((a, k) => a + k.secs, 0), total, color, false);
      more.classList.add("leaf", "more");
      container.append(more);
    }
  }
  function row(name, secs, total, color, hasChildren) {
    const r = el("div", "row");
    const n = el("div", "name");
    if (hasChildren) n.append(el("span", "caret", "▶"));
    const text = el("span", "text", name);
    text.title = name;
    n.append(text);
    const bar = el("div", "bar"), fill = el("i");
    fill.style.width = Math.max(1, (secs / total) * 100) + "%";
    fill.style.background = color;
    bar.append(fill);
    r.append(n, bar, el("div", "time", fmt(secs)));
    return r;
  }
  function renderNode(node, total, color, depth) {
    if (node.children.size === 0) {
      const leaf = row(node.name, node.secs, total, color, false);
      leaf.classList.add("leaf", "depth" + depth);
      return leaf;
    }
    const details = el("details", "depth" + depth);
    details.open = depth === 0;
    const summary = el("summary");
    summary.append(row(node.name, node.secs, total, color, true));
    const children = el("div", "children");
    renderChildren(children, node, total, color, depth + 1);
    details.append(summary, children);
    return details;
  }

  // ---- Paths for the three groups ------------------------------------------
  function claudePath(label) {
    if (!label) return ["Conversation not identified"];
    const title = label.title || "Untitled";
    if (label.tab === "Chat") return ["Chat", label.project || "Chats outside a Project", title];
    const levels = sectionLevels(label.section);
    return [...(levels.length ? levels : ["Code sessions outside a section"]), title];
  }
  function chromePath(piece) {
    const label = piece.label;
    const profile = !label ? "Profile not identified"
      : label.account ? label.profile + "  ·  " + label.account : label.profile;
    return [profile, piece.domain || "Other pages", piece.page];
  }

  function build(loaded) {
    const claude = newNode("Claude"), chrome = newNode("Chrome"), other = newNode("Other");
    for (const p of pieces(loaded, state.countIdle)) {
      const secs = (p.e - p.s) / 1000;
      if (p.kind === "claude") addPath(claude, claudePath(p.label), secs);
      else if (p.kind === "chrome") addPath(chrome, chromePath(p), secs);
      else addPath(other, [programName(p), p.data.title || "Untitled"], secs);
    }
    return { claude, chrome, other };
  }

  function render(trees) {
    const total = trees.claude.secs + trees.chrome.secs + trees.other.secs;
    const cards = [
      ["Tracked time", total, null], ["Claude", trees.claude.secs, "var(--claude)"],
      ["Chrome", trees.chrome.secs, "var(--chrome)"], ["Other programs", trees.other.secs, "var(--other)"],
    ];
    document.getElementById("summary").replaceChildren(...cards.map(([label, secs, color]) => {
      const card = el("div", "card"), l = el("div", "label");
      if (color) { const dot = el("span", "dot"); dot.style.background = color; l.append(dot); }
      l.append(label);
      card.append(l, el("div", "value", fmt(secs)));
      return card;
    }));
    document.getElementById("split").replaceChildren(...cards.slice(1).map(([, secs, color]) => {
      const part = el("div");
      part.style.width = (total ? (secs / total) * 100 : 0) + "%";
      part.style.background = color;
      return part;
    }));
    for (const [id, color] of [["claude", "var(--claude)"], ["chrome", "var(--chrome)"], ["other", "var(--other)"]]) {
      renderTree(document.getElementById(id), trees[id], color);
      document.getElementById(id + "-total").textContent = fmt(trees[id].secs);
    }
  }

  function periodText() {
    const opts = { weekday: "short", day: "numeric", month: "short", year: "numeric" };
    const first = state.start.toLocaleDateString(undefined, opts);
    if (state.days === 1) return first;
    return first + " – " + addDays(state.start, state.days - 1).toLocaleDateString(undefined, opts);
  }

  let latest = null, requestNumber = 0;
  async function refresh() {
    const status = document.getElementById("status");
    document.getElementById("period").textContent = periodText();
    const mine = ++requestNumber;
    try {
      const loaded = await load(state.start, state.days);
      if (mine !== requestNumber) return;
      latest = loaded;
      render(build(latest));
      status.className = "";
      status.textContent = "Updated " + new Date().toLocaleTimeString();
    } catch (error) {
      status.className = "error";
      status.textContent = "The report could not read the data from ActivityWatch: " + error.message;
    }
  }

  document.getElementById("prev").onclick = () => { state.start = addDays(state.start, -state.days); refresh(); };
  document.getElementById("next").onclick = () => { state.start = addDays(state.start, state.days); refresh(); };
  document.getElementById("today").onclick = () => {
    state.start = addDays(startOfDay(new Date()), state.days === 7 ? -6 : 0); refresh();
  };
  for (const input of document.querySelectorAll("input[name=days]")) {
    input.onchange = () => {
      const end = addDays(state.start, state.days); // keep the last day of the period
      state.days = Number(input.value);
      state.start = addDays(end, -state.days);
      refresh();
    };
  }
  document.getElementById("idle").onchange = e => { state.countIdle = e.target.checked; if (latest) render(build(latest)); };
  setInterval(() => { if (addDays(state.start, state.days) > new Date()) refresh(); }, 60000);
  refresh();
})();
