// Authoritative match logic. Runs only on the host phone (or locally in practice).

export const RULES = {
  MAX_HP: 100,
  BODY_DMG: 25,          // 4 body shots
  HEAD_DMG: 50,          // 2 head shots
  RESPAWN_DELAY: 3000,   // ms dead before respawn is allowed
  SEEN_FRESH: 1500,      // visibility reports older than this are ignored
  REGEN_DELAY: 4000,     // ms without damage before health regenerates
  REGEN_PER_SEC: 25,
  MIN_SHOT_GAP: 180,     // anti-spam on the host
  TEAM_NAMES: ['Alpha', 'Bravo'],
};

export class HostGame {
  constructor({ broadcast, sendTo, kick, practice = false }) {
    this.broadcast = broadcast; this.sendTo = sendTo; this.kick = kick;
    this.practice = practice;
    this.players = new Map();
    this.seen = new Map();   // observerId -> { ids:Set, t }
    this.phase = practice ? 'playing' : 'lobby';
    this.mode = practice ? 'practice' : '1v1';
    this.limit = 10;
    this.winner = '';
    this.dirty = true;
    this.timer = setInterval(() => this.tick(), 100);
  }

  destroy() { clearInterval(this.timer); }

  newPlayer(id, { name, color, team }) {
    return {
      id, name: String(name || 'Player').slice(0, 12), color: color || 'any', team: team === 1 ? 1 : 0,
      hp: RULES.MAX_HP, alive: true, kills: 0, deaths: 0, diedAt: 0, killedBy: '',
      lastHurt: 0, lastShot: 0, spottedBy: [], bot: false,
    };
  }

  isOpponent(a, b) {
    if (!a || !b || a.id === b.id) return false;
    return this.mode !== 'teams' || a.team !== b.team;
  }

  handle(from, msg) {
    const me = this.players.get(from);
    switch (msg.t) {
      case 'join': {
        if (this.mode === '1v1' && this.players.size >= 2 && !me) {
          this.kick(from, { t: 'reject', reason: 'This 1v1 room is full.' });
          return;
        }
        this.players.set(from, this.newPlayer(from, msg));
        this.sendTo(from, { t: 'welcome', id: from });
        break;
      }
      case 'profile': {
        if (!me) return;
        if (msg.name != null) me.name = String(msg.name).slice(0, 12) || 'Player';
        if (msg.color != null) me.color = msg.color;
        if (msg.team != null) me.team = msg.team === 1 ? 1 : 0;
        break;
      }
      case 'settings': {   // host only (called locally)
        if (this.phase !== 'lobby') return;
        if (msg.mode) this.mode = msg.mode;
        if (msg.limit) this.limit = Math.max(1, Math.min(99, msg.limit | 0));
        break;
      }
      case 'start': {
        this.phase = 'playing'; this.winner = '';
        for (const p of this.players.values()) Object.assign(p, { hp: RULES.MAX_HP, alive: true, kills: 0, deaths: 0, killedBy: '', spottedBy: [] });
        this.broadcast({ t: 'event', kind: 'start' });
        break;
      }
      case 'lobby': { this.phase = 'lobby'; break; }
      case 'seen': {
        this.seen.set(from, { ids: new Set(msg.ids || []), t: Date.now() });
        return; // no state change by itself
      }
      case 'shoot': {
        const target = this.players.get(msg.target);
        const now = Date.now();
        if (this.phase !== 'playing' || !me || !me.alive || !target || !target.alive) return;
        if (!this.isOpponent(me, target)) return;
        if (now - me.lastShot < RULES.MIN_SHOT_GAP) return;
        me.lastShot = now;
        const dmg = msg.head ? RULES.HEAD_DMG : RULES.BODY_DMG;
        target.hp = Math.max(0, target.hp - dmg);
        target.lastHurt = now;
        this.broadcast({ t: 'event', kind: 'hit', shooter: me.id, target: target.id, dmg, head: !!msg.head });
        if (target.hp === 0) this.kill(me, target, !!msg.head);
        break;
      }
      default: return;
    }
    this.dirty = true;
  }

  kill(killer, victim, head) {
    victim.alive = false; victim.deaths++; victim.diedAt = Date.now(); victim.killedBy = killer.name;
    killer.kills++;
    this.broadcast({ t: 'event', kind: 'kill', killer: killer.id, victim: victim.id, head });
    this.checkEnd();
  }

  checkEnd() {
    if (this.practice) return;
    if (this.mode === 'teams') {
      const score = [0, 0];
      for (const p of this.players.values()) score[p.team] += p.kills;
      const w = score.findIndex((s) => s >= this.limit);
      if (w >= 0) this.end(`Team ${RULES.TEAM_NAMES[w]} wins`);
    } else {
      for (const p of this.players.values()) if (p.kills >= this.limit) return this.end(`${p.name} wins`);
    }
  }

  end(text) { this.phase = 'ended'; this.winner = text; this.dirty = true; }

  remove(id) {
    this.players.delete(id); this.seen.delete(id);
    this.dirty = true;
  }

  // Opponents (alive, recent report) whose camera currently sees player p.
  spotters(p) {
    const now = Date.now(), out = [];
    for (const [obsId, rep] of this.seen) {
      const obs = this.players.get(obsId);
      if (!obs || !obs.alive || !this.isOpponent(obs, p)) continue;
      if (now - rep.t <= RULES.SEEN_FRESH && rep.ids.has(p.id)) out.push(obsId);
    }
    return out;
  }

  tick() {
    const now = Date.now();
    if (this.phase === 'playing') {
      for (const p of this.players.values()) {
        if (p.alive) {
          if (p.hp < RULES.MAX_HP && now - p.lastHurt > RULES.REGEN_DELAY) {
            p.hp = Math.min(RULES.MAX_HP, p.hp + RULES.REGEN_PER_SEC / 10);
            this.dirty = true;
          }
          continue;
        }
        const spotted = this.spotters(p);
        if (spotted.join() !== p.spottedBy.join()) { p.spottedBy = spotted; this.dirty = true; }
        if (now - p.diedAt >= RULES.RESPAWN_DELAY && spotted.length === 0) {
          Object.assign(p, { alive: true, hp: RULES.MAX_HP, spottedBy: [], lastHurt: 0 });
          this.broadcast({ t: 'event', kind: 'respawn', id: p.id });
          this.dirty = true;
        }
      }
    }
    if (this.dirty) { this.dirty = false; this.broadcast(this.snapshot()); }
  }

  snapshot() {
    return {
      t: 'state', phase: this.phase, mode: this.mode, limit: this.limit, winner: this.winner,
      players: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, color: p.color, team: p.team, hp: Math.round(p.hp), alive: p.alive,
        kills: p.kills, deaths: p.deaths, diedAt: p.diedAt, killedBy: p.killedBy, spottedBy: p.spottedBy, bot: p.bot,
      })),
    };
  }
}
