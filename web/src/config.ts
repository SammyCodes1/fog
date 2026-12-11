import { isAddress, type Address } from "viem";

export const CUSDT = "0x4E7B06D78965594eB5EF5414c357ca21E1554491" as const;
export const UNDERLYING = "0xa7dA08FafDC9097Cc0E7D4f113A61e31d7e8e9b0" as const;
export const ENTRY = 10_000_000n;
export const SHIELD = 100_000_000n;
export const MINT = 100_000_000n;
export const ZERO = `0x${"0".repeat(64)}` as const;

const deployed = "0x65c98466e42D729a75Ae584e1e2c29E0396AA886";
const raw = import.meta.env.VITE_FOG_ADDRESS || deployed;

export const FOG: Address | null = isAddress(raw) ? raw : null;

export const TAKE = ["", "1.30×", "1.80×", "2.70×", "4.00×", "6.20×"] as const;

export const STATUS = ["None", "Funding", "Playing", "Stepping", "Bust", "Cashed", "Refunded"] as const;

export function isHandle(value: string): value is `0x${string}` {
  return /^0x[0-9a-fA-F]{64}$/.test(value) && value.toLowerCase() !== ZERO;
}

export function formatCusdt(amount: bigint): string {
  const negative = amount < 0n;
  const value = negative ? -amount : amount;
  const whole = value / 1_000_000n;
  const frac = (value % 1_000_000n).toString().padStart(6, "0").slice(0, 2);
  return `${negative ? "−" : ""}${whole}.${frac}`;
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function mineCells(coeffA: number, coeffB: number): number[] {
  const cells: number[] = [];
  for (let index = 0; index < 20; index += 1) {
    cells.push((coeffA * index + coeffB) & 63);
  }
  return cells;
}
