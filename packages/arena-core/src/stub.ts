// C0 placeholder for functions the core slice implements.
export function todo(name: string, ...args: unknown[]): never {
  void args;
  throw new Error(`${name}: not implemented`);
}
