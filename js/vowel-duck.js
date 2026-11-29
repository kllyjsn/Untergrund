const RAMP = 0.004;
export const UKG_VOWEL_DUCK = { depth: -5.25, attack: 0.01, release: 0.01 };

export class VowelKeys {
  constructor(engine) {
    this.engine = engine;
    this.notes = [];
    this.buses = new Set();
    this.pending = new Set();
    this.windows = [];
    this.vox = [{ at: -Infinity, on: this.voxOn() }];
  }

  voxOn() {
    const s = this.engine.state;
    return (s.params?.vox?.level ?? 1) > 0 && !s.mutes?.vox && (!Object.values(s.solos || {}).some(Boolean) || !!s.solos.vox);
  }

  audibility(at, fade = Infinity) {
    const now = this.engine.ctx.currentTime;
    if (at == null && this.vox.some(e => e.at > now)) return;
    at ??= now;
    const on = this.voxOn(), before = this.vox.filter(e => e.at <= at).at(-1)?.on;
    if (on === before && (on || fade === Infinity)) return;
    this.vox = [...this.vox.filter(e => e.at < at), { at, on, fade }];
    this.update();
  }

  add(t, length, release, source, track) {
    if (this.engine.realtime) this.audibility();
    const note = { t, end: t + length + release * 5, release: t + length + release * 2, track };
    this.notes.push(note);
    if (source) {
      const stop = source.stop.bind(source);
      source.stop = (at = 0) => {
        const result = stop(at);
        if (at < note.end) { note.end = Math.max(note.t, at); this.update(); }
        return result;
      };
    }
    this.update();
  }

  attach(bus) {
    this.buses.add(bus);
    if (this.engine.realtime) bus.schedule(this.windows, this.engine.ctx.currentTime);
    else { this.pending.add(bus); this.dirty = true; }
  }

  update() {
    this.dirty = true;
    if (this.engine.realtime) this.flush();
  }

  flush() {
    if (!this.dirty) return;
    const now = this.engine.ctx.currentTime, spans = [];
    this.notes = this.notes.filter(n => n.end + UKG_VOWEL_DUCK.attack > now);
    const from = this.notes.reduce((a, n) => Math.min(a, n.t), now);
    const last = this.vox.findLastIndex(e => e.at <= from);
    if (last > 0) this.vox = this.vox.slice(last);
    for (const n of this.notes) {
      if (n.end <= n.t) continue;
      if (n.track !== 'vox') spans.push([n.t, n.end, n.release]);
      else {
        let sounding = false;
        for (let i = 0; i < this.vox.length; i++) {
          const e = this.vox[i], next = this.vox[i + 1]?.at ?? Infinity;
          const end = e.on ? n.end : sounding ? Math.min(n.end, e.at + (e.fade ?? Infinity)) : e.at;
          const a = Math.max(n.t, e.at), b = Math.min(end, next);
          if (b > a) spans.push([a, b, Math.min(n.release, b)]);
          sounding = n.t < next && end > next;
        }
      }
    }
    const merged = [];
    for (const [a, b, r] of spans.sort((a, b) => a[0] - b[0])) {
      const last = merged.at(-1);
      if (last && a <= last[1]) { last[1] = Math.max(last[1], b); last[2] = Math.max(last[2], r); }
      else merged.push([a, b, r]);
    }
    const windows = merged.filter(w => w[1] > now);
    this.dirty = false;
    const changed = JSON.stringify(windows) !== JSON.stringify(this.windows);
    this.windows = windows;
    for (const bus of changed ? this.buses : this.pending) bus.schedule(windows, now);
    this.pending.clear();
  }
}

export class VowelDuck {
  constructor(engine, out) {
    this.filters = Array.from({ length: 4 }, () => engine.filter('highshelf', 1600));
    this.filters.reduce((a, b) => a.connect(b)).connect(out);
    this.input = this.filters[0];
  }

  schedule(windows, now) {
    const { depth, attack, release: recovery } = UKG_VOWEL_DUCK;
    for (const f of this.filters) {
      const p = f.gain;
      let value = 0;
      for (const [a, b, release = b - RAMP] of windows) if (a <= now && now < b) {
        const ramp = Math.min(attack, (b - a) / 2);
        const tail = b - Math.max(a + ramp, Math.min(release, b - recovery));
        value = depth * Math.min(1, (now - a) / ramp, (b - now) / tail);
      }
      p.cancelScheduledValues(now);
      p.setValueAtTime(value, now);
      for (const [a, b, release = b - RAMP] of windows) {
        if (b <= now) continue;
        const ramp = Math.min(attack, (b - a) / 2);
        if (a > now) p.setValueAtTime(0, a);
        if (a + ramp > now) p.linearRampToValueAtTime(depth, a + ramp);
        const releaseAt = Math.max(a + ramp, Math.min(release, b - recovery));
        if (releaseAt > now) p.setValueAtTime(depth, releaseAt);
        p.linearRampToValueAtTime(0, b);
      }
    }
  }
}

export function vowelWindows(windows, start, end, now, release = end - RAMP) {
  const sorted = [...windows.filter((w) => w[1] > now), [start, end, release]].sort((a, b) => a[0] - b[0]), merged = [];
  for (const [a, b, r = b - RAMP] of sorted) {
    const last = merged.at(-1);
    if (last && a <= last[1]) { last[1] = Math.max(last[1], b); last[2] = Math.max(last[2], r); }
    else merged.push([a, b, r]);
  }
  return merged;
}
