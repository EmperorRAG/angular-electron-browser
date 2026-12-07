/**
 * WHATWG `URL` exists in both runtimes the contract runs in (Chromium and Node). It is declared here, and only for
 * `contract/tsconfig.json`, so the contract type-checks with neither DOM nor Node types. Nothing imports this file:
 * the UI and the main process get `URL` from their own libraries.
 */
declare class URL {
  constructor(input: string, base?: string);
  static canParse(input: string, base?: string): boolean;
  readonly origin: string;
  hash: string;
  host: string;
  hostname: string;
  href: string;
  password: string;
  pathname: string;
  port: string;
  protocol: string;
  search: string;
  username: string;
  toString(): string;
}
