// One Durable Object per limited key (route + IP). Its storage is strongly consistent,
// so a burst of requests cannot slip past the count the way KV reads can.
export class RateLimiter {
  constructor(private state: DurableObjectState) {}

  async fetch(request: Request): Promise<Response> {
    const { max, windowSeconds } = (await request.json()) as { max: number; windowSeconds: number };
    const now = Date.now();
    const stored = await this.state.storage.get<{ start: number; count: number }>('window');
    const w = stored && now - stored.start < windowSeconds * 1000 ? stored : { start: now, count: 0 };
    if (w.count >= max) return Response.json({ allowed: false, remaining: 0 });
    w.count += 1;
    await this.state.storage.put('window', w);
    return Response.json({ allowed: true, remaining: max - w.count });
  }
}
