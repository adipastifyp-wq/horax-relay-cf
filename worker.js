const reply = (code, body = null) => new Response(body, { status: code, headers: { 'Content-Type': 'application/json' } });
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');

export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    let key = path.match(/^\/mcp\/([0-9a-f]{64})$/)?.[1];
    if (!key) {
      const secret = req.headers.get('x-device-secret');
      if (!path.startsWith('/device') || !secret || secret.length < 32) return reply(404);
      key = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret)));
    }
    return env.ROOM.get(env.ROOM.idFromName(key)).fetch(req);
  }
};

// Satu Room per kunci: AI menaruh permintaan, HP mengambilnya.
export class Room {
  constructor() { this.queue = []; this.waiting = new Map(); this.poll = null; this.seen = 0; }
  next() {
    if (this.poll && this.queue.length) this.poll(reply(200, JSON.stringify(this.queue.shift())));
  }
  async fetch(req) {
    const path = new URL(req.url).pathname;
    const body = req.method === 'POST' ? await req.text() : '';
    if (body.length > 5e6) return reply(413);
    if (path.startsWith('/mcp/')) {
      if (req.method !== 'POST') return reply(405);
      if (Date.now() - this.seen > 40000) return reply(503, '{"error":"HP tidak tersambung"}');
      let msg;
      try { msg = JSON.parse(body); } catch { return reply(400); }
      if (msg.id === undefined) return reply(202);
      if (this.queue.length >= 20) return reply(429);
      const id = crypto.randomUUID();
      return new Promise(resolve => {
        const done = res => { clearTimeout(timer); this.waiting.delete(id); resolve(res); };
        const timer = setTimeout(() => { this.queue = this.queue.filter(j => j.id !== id); done(reply(504)); }, 30000);
        this.waiting.set(id, done);
        this.queue.push({ id, body, auth: req.headers.get('authorization') || '' });
        this.next();
      });
    }
    this.seen = Date.now();
    if (req.method === 'GET' && path === '/device') {
      this.poll?.(reply(204));
      return new Promise(resolve => {
        const done = res => { clearTimeout(timer); this.poll = null; resolve(res); };
        const timer = setTimeout(() => done(reply(204)), 25000);
        this.poll = done;
        this.next();
      });
    }
    const done = req.method === 'POST' && this.waiting.get(path.slice('/device/'.length));
    if (!done) return reply(404);
    done(body === '401' ? reply(401) : reply(200, body));
    return reply(200);
  }
}
