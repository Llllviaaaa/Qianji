/** Serialize only mutations of the same key. A failed operation must not poison the next one. */
export class CredentialWrites {
  private readonly writes = new Map<string, Promise<void>>();

  pending(key: string) {
    return this.writes.get(key);
  }

  run(key: string, write: () => Promise<void>): Promise<void> {
    const previous = this.writes.get(key) ?? Promise.resolve();
    const operation = previous.then(write, write);
    this.writes.set(key, operation);
    const finish = () => {
      if (this.writes.get(key) === operation) this.writes.delete(key);
    };
    void operation.then(finish, finish);
    return operation;
  }
}
