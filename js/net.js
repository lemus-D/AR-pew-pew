// PeerJS (WebRTC) transport. One phone hosts; the others connect to it (star
// topology). The host is authoritative for health, kills and respawns.
//
// By default the free public PeerJS broker is used only to make the initial
// connection. To use your own broker add ?peerHost=…&peerPort=…&peerPath=…&peerSecure=0
// to the URL (run one with `npx peerjs --port 9000`).

const PREFIX = 'arpewpew-v1-';

function peerOptions() {
  const q = new URLSearchParams(location.search);
  const opts = { debug: 1 };
  if (q.get('peerHost')) {
    opts.host = q.get('peerHost');
    opts.port = Number(q.get('peerPort') || 9000);
    opts.path = q.get('peerPath') || '/';
    opts.secure = q.get('peerSecure') !== '0';
  }
  return opts;
}

export function randomCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  return Array.from({ length: 4 }, () => A[Math.floor(Math.random() * A.length)]).join('');
}

function openPeer(id) {
  return new Promise((resolve, reject) => {
    const peer = id ? new Peer(id, peerOptions()) : new Peer(peerOptions());
    const t = setTimeout(() => reject(new Error('Could not reach the connection server. Check your internet.')), 12000);
    peer.on('open', () => { clearTimeout(t); resolve(peer); });
    peer.on('error', (e) => {
      clearTimeout(t);
      if (e.type === 'unavailable-id') reject(new Error('Room code already in use, try again.'));
      else reject(new Error(e.message || String(e)));
    });
  });
}

export class HostNet {
  // onMessage(peerId, msg), onLeave(peerId)
  constructor({ onMessage, onLeave }) {
    this.onMessage = onMessage; this.onLeave = onLeave;
    this.conns = new Map();
  }
  async open(code) {
    this.code = code;
    this.peer = await openPeer(PREFIX + code);
    this.id = this.peer.id;
    this.peer.on('connection', (conn) => {
      conn.on('open', () => this.conns.set(conn.peer, conn));
      conn.on('data', (msg) => this.onMessage(conn.peer, msg));
      const gone = () => { if (this.conns.delete(conn.peer)) this.onLeave(conn.peer); };
      conn.on('close', gone);
      conn.on('error', gone);
    });
    // Lost the broker (not the players): try to stay reachable for rejoins.
    this.peer.on('disconnected', () => { try { this.peer.reconnect(); } catch {} });
  }
  send(peerId, msg) { const c = this.conns.get(peerId); if (c && c.open) c.send(msg); }
  broadcast(msg) { for (const c of this.conns.values()) if (c.open) c.send(msg); }
  kick(peerId, msg) { this.send(peerId, msg); setTimeout(() => this.conns.get(peerId)?.close(), 300); }
  close() { try { this.peer?.destroy(); } catch {} }
}

export class ClientNet {
  constructor({ onMessage, onClose }) { this.onMessage = onMessage; this.onClose = onClose; }
  async open(code) {
    this.peer = await openPeer(null);
    this.id = this.peer.id;
    await new Promise((resolve, reject) => {
      const conn = this.peer.connect(PREFIX + code, { reliable: true });
      const t = setTimeout(() => reject(new Error('Room not found. Check the code.')), 12000);
      this.peer.on('error', (e) => {
        if (e.type === 'peer-unavailable') { clearTimeout(t); reject(new Error('Room not found. Check the code.')); }
      });
      conn.on('open', () => { clearTimeout(t); this.conn = conn; resolve(); });
      conn.on('data', (msg) => this.onMessage(msg));
      conn.on('close', () => this.onClose());
    });
  }
  send(msg) { if (this.conn?.open) this.conn.send(msg); }
  close() { try { this.peer?.destroy(); } catch {} }
}
