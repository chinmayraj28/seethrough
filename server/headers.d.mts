export const shellCsp: string;
export const frameCsp: string;
export const common: Record<string, string>;
export const shell: Record<string, string>;
export const frame: Record<string, string>;
export const assets: Record<string, string>;
export function allowlist(...hosts: string[]): string;
export function headersFor(path: string, host: string): Record<string, string>;
