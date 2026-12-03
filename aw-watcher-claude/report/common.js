// Code that the report page and the timeline page share: reading the data from
// ActivityWatch and joining window events with Claude and Chrome readings.
"use strict";
const AW = (() => {
  const API = "/api/0";
  const LABEL_PAD_MS = 6000; // a reading stays valid until the next reading, at most this long

  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) { const r = new Date(d); r.setDate(r.getDate() + n); return r; }
  function fmt(seconds) {
    const s = Math.round(seconds);
    if (s < 60) return s + "s";
    const m = Math.round(s / 60);
    if (m < 60) return m + "m";
    return Math.floor(m / 60) + "h " + String(m % 60).padStart(2, "0") + "m";
  }
  function clock(ms) {
    const d = new Date(ms);
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  // ---- Intervals -----------------------------------------------------------
  function toIntervals(events, from, to) {
    const out = [];
    for (const ev of events || []) {
      const start = new Date(ev.timestamp).getTime();
      const s = Math.max(start, from);
      const e = Math.min(start + ev.duration * 1000, to);
      if (e > s) out.push({ s, e, data: ev.data });
    }
    return out.sort((a, b) => a.s - b.s);
  }
  function mergeRanges(ranges) {
    const out = [];
    for (const r of ranges) {
      const last = out[out.length - 1];
      if (last && r.s <= last.e) last.e = Math.max(last.e, r.e);
      else out.push({ s: r.s, e: r.e });
    }
    return out;
  }
  // Keep only the parts of `items` that lie inside `ranges`.
  function clipTo(items, ranges) {
    const out = [];
    let j = 0;
    for (const it of items) {
      while (j < ranges.length && ranges[j].e <= it.s) j++;
      for (let k = j; k < ranges.length && ranges[k].s < it.e; k++) {
        const s = Math.max(it.s, ranges[k].s), e = Math.min(it.e, ranges[k].e);
        if (e > s) out.push({ s, e, data: it.data });
      }
    }
    return out;
  }
  // Give every part of each item the label that was recorded at that time.
  function attribute(items, labels) {
    const padded = labels.map((l, i) => {
      const next = labels[i + 1];
      return { s: l.s, e: Math.min(l.e + LABEL_PAD_MS, next ? Math.max(next.s, l.e) : Infinity), data: l.data };
    });
    const out = [];
    let j = 0;
    for (const it of items) {
      while (j < padded.length && padded[j].e <= it.s) j++;
      let cursor = it.s;
      for (let k = j; k < padded.length && padded[k].s < it.e; k++) {
        const s = Math.max(cursor, padded[k].s), e = Math.min(it.e, padded[k].e);
        if (s > cursor) out.push({ s: cursor, e: s, data: it.data, label: null });
        if (e > s) { out.push({ s, e, data: it.data, label: padded[k].data }); cursor = e; }
      }
      if (cursor < it.e) out.push({ s: cursor, e: it.e, data: it.data, label: null });
    }
    return out;
  }

  function domainMap(webEvents) {
    const map = new Map();
    for (const ev of webEvents) {
      try {
        const host = new URL(ev.data.url).hostname.replace(/^www\./, "");
        if (host && ev.data.title) map.set(ev.data.title, host);
      } catch (e) { /* skip pages without a web address */ }
    }
    return map;
  }

  // ---- Data ----------------------------------------------------------------
  let bucketsPromise;
  function getBuckets() {
    bucketsPromise = bucketsPromise || fetch(API + "/buckets/").then(r => r.json());
    return bucketsPromise;
  }
  async function load(start, days) {
    const from = start, to = addDays(start, days);
    const buckets = Object.keys(await getBuckets());
    const pick = prefix => buckets.filter(id => id.startsWith(prefix));
    const groups = {
      win: pick("aw-watcher-window_"), afk: pick("aw-watcher-afk_"),
      claude: pick("aw-watcher-claude_"), profile: pick("aw-watcher-chrome-profile_"), web: pick("aw-watcher-web"),
    };
    const lines = [], names = [];
    for (const [group, ids] of Object.entries(groups)) {
      ids.forEach((id, i) => { lines.push(`${group}${i} = query_bucket("${id}");`); names.push([group, group + i]); });
    }
    lines.push("RETURN = {" + names.map(([, v]) => `"${v}": ${v}`).join(", ") + "};");
    const response = await fetch(API + "/query/", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ timeperiods: [from.toISOString() + "/" + to.toISOString()], query: lines }),
    });
    if (!response.ok) throw new Error("ActivityWatch answered " + response.status);
    const result = (await response.json())[0];
    const data = { win: [], afk: [], claude: [], profile: [], web: [] };
    for (const [group, variable] of names) data[group].push(...(result[variable] || []));
    return { data, from: from.getTime(), to: Math.min(to.getTime(), Date.now()) };
  }

  // One list of what was on screen, in time order. Each piece has a kind:
  //   "claude" with label = the conversation reading (or null),
  //   "chrome" with label = the profile reading (or null), page and domain,
  //   "other"  for every other program.
  function pieces({ data, from, to }, countIdle) {
    let windows = toIntervals(data.win, from, to);
    if (!countIdle) {
      const active = mergeRanges(toIntervals(data.afk.filter(e => e.data.status === "not-afk"), from, to));
      windows = clipTo(windows, active);
    }
    const app = w => (w.data.app || "").toLowerCase();
    const domains = domainMap(data.web);
    const out = [];
    for (const p of attribute(windows.filter(w => app(w) === "claude.exe"), toIntervals(data.claude, from, to)))
      out.push({ ...p, kind: "claude" });
    for (const p of attribute(windows.filter(w => app(w) === "chrome.exe"), toIntervals(data.profile, from, to))) {
      const page = (p.data.title || "").replace(/ - Google Chrome$/, "") || "Untitled";
      out.push({ ...p, kind: "chrome", page, domain: domains.get(page) || "" });
    }
    // The lock screen is time away from the PC.
    for (const w of windows.filter(w => !["claude.exe", "chrome.exe", "lockapp.exe"].includes(app(w))))
      out.push({ ...w, label: null, kind: "other" });
    return out.sort((a, b) => a.s - b.s);
  }

  function sectionLevels(section) {
    return (section || "").split("|").map(s => s.trim()).filter(Boolean);
  }
  function programName(piece) {
    const name = (piece.data.app || "Unknown").replace(/\.exe$/i, "");
    return name.charAt(0).toUpperCase() + name.slice(1);
  }

  return { startOfDay, addDays, fmt, clock, el, load, pieces, sectionLevels, programName };
})();
