// Non-blocking counting semaphore. Extraction acquires immediately or fails
// (the API returns 503 + Retry-After instead of queueing).

export class Semaphore {
  private inUse = 0

  constructor(readonly max: number) {}

  tryAcquire(): boolean {
    if (this.inUse >= this.max) return false
    this.inUse += 1
    return true
  }

  release(): void {
    if (this.inUse > 0) this.inUse -= 1
  }
}
