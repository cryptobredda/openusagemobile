/** Coordinates refresh generations with destructive local-state cleanup. */
export class RefreshCoordinator {
  private generation = 0;
  private cleanupDepth = 0;

  startRefresh(): number | null {
    if (this.cleanupDepth > 0) return null;
    this.generation += 1;
    return this.generation;
  }

  invalidate(): number {
    this.generation += 1;
    return this.generation;
  }

  isCurrent(generation: number): boolean {
    return this.cleanupDepth === 0 && generation === this.generation;
  }

  beginCleanup(discardLastGood: () => void): void {
    this.cleanupDepth += 1;
    this.generation += 1;
    // Discard synchronously, before the caller can begin any asynchronous storage removal.
    discardLastGood();
  }

  endCleanup(): void {
    this.cleanupDepth = Math.max(0, this.cleanupDepth - 1);
  }

  get cleanupActive(): boolean {
    return this.cleanupDepth > 0;
  }
}
