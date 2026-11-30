import type { CapturedRequest, RelayAttempt } from "./types.js";

export type StoreEvent = { type: "captured" | "updated"; id: string } | { type: "cleared" };

/** The last `capacity` requests, in memory. Listeners hear about every change. */
export class RequestStore {
  private readonly requests = new Map<string, CapturedRequest>();
  private readonly listeners = new Set<(event: StoreEvent) => void>();

  constructor(private readonly capacity: number) {}

  add(request: CapturedRequest): void {
    this.requests.set(request.id, request);
    while (this.requests.size > this.capacity) {
      const oldest = this.requests.keys().next().value;
      if (oldest === undefined) break;
      this.requests.delete(oldest);
    }
    this.emit({ type: "captured", id: request.id });
  }

  get(id: string): CapturedRequest | undefined {
    return this.requests.get(id);
  }

  /** Newest first. */
  list(): CapturedRequest[] {
    return [...this.requests.values()].reverse();
  }

  /** Records a relay attempt; a request evicted meanwhile is ignored. */
  addRelay(id: string, attempt: RelayAttempt): void {
    const request = this.requests.get(id);
    if (request === undefined) return;
    request.relays.push(attempt);
    this.emit({ type: "updated", id });
  }

  clear(): void {
    this.requests.clear();
    this.emit({ type: "cleared" });
  }

  subscribe(listener: (event: StoreEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: StoreEvent): void {
    for (const listener of this.listeners) listener(event);
  }
}
