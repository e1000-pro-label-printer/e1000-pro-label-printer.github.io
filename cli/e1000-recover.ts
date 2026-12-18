// E1000 PRO — try to revive a frozen printer (no reply to 1F 11 07 after a print) without
// a power-cycle, by poking the USB CDC-ACM line only. See freeze-research.md.
// Each step is followed by a status query; stops at the first step that gets a reply.
//
// Usage (printer must be frozen first, e.g. after printing "A"):
//   node cli/e1000-recover.ts [--port PATH] [--step N]   # --step: run only step N
// Without --port the printer is found by its USB id (0d28:ccdd).

import { setTimeout as sleep } from "node:timers/promises";
import { SerialPort } from "serialport";
import { describeReply, hex, STATUS_QUERY } from "../src/e1000-job.ts";
import { findPort } from "../src/find-port.ts";

const args = process.argv.slice(2);
const opt = (n: string) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
let PORT: string;
try {
  PORT = opt("port") ?? (await findPort());
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
const ONLY = opt("step") === undefined ? undefined : Number(opt("step"));

let port!: SerialPort;
let rx: Buffer[] = [];
let t0 = performance.now();
const cb = (res: () => void, rej: (e: Error) => void) => (e?: Error | null) => (e ? rej(e) : res());
const open = async (baudRate = 115200) => {
  port = new SerialPort({ path: PORT, baudRate, autoOpen: false });
  port.on("data", (d: Buffer) => {
    rx.push(d);
    console.log(`  rx +${((performance.now() - t0) / 1000).toFixed(3)}s  ${d.toString("hex")}`);
  });
  await new Promise<void>((res, rej) => port.open(cb(res, rej)));
};
const close = () => new Promise<void>((res) => (port.isOpen ? port.close(() => res()) : res()));
const set = (o: Parameters<SerialPort["set"]>[0]) =>
  new Promise<void>((res, rej) => port.set(o, cb(res, rej)));
const baud = (baudRate: number) =>
  new Promise<void>((res, rej) => port.update({ baudRate }, cb(res, rej)));

const query = async (label: string) => {
  rx = [];
  t0 = performance.now();
  port.write(Buffer.from(STATUS_QUERY)); // no drain: a stalled endpoint would block it
  await sleep(1500);
  const st = new Uint8Array(Buffer.concat(rx));
  console.log(`status ${label}:`, st.length ? `${hex(st)} (${describeReply(st)})` : "no reply");
  return st.length > 0;
};

const steps: [string, () => Promise<void>][] = [
  [
    "close + reopen port",
    async () => {
      await close();
      await sleep(500);
      await open();
    },
  ],
  [
    "DTR/RTS low 500 ms, then high",
    async () => {
      await set({ dtr: false, rts: false });
      await sleep(500);
      await set({ dtr: true, rts: true });
    },
  ],
  [
    "break 250 ms",
    async () => {
      await set({ brk: true });
      await sleep(250);
      await set({ brk: false });
    },
  ],
  [
    "baud 9600, then back to 115200",
    async () => {
      await baud(9600);
      await sleep(200);
      await baud(115200);
    },
  ],
  [
    "close, reopen at 9600, close, reopen at 115200",
    async () => {
      await close();
      await open(9600);
      await sleep(200);
      await close();
      await open();
    },
  ],
];
if (ONLY !== undefined && !steps[ONLY - 1]) {
  console.error(`--step must be 1..${steps.length}`);
  process.exit(1);
}

await open();
try {
  if (await query("before")) {
    console.log('printer answers, not frozen — print something first (e.g. "A"), then run again');
    process.exit(0);
  }
  for (const [n, [name, run]] of steps.entries()) {
    if (ONLY !== undefined && n + 1 !== ONLY) continue;
    console.log(`step ${n + 1}/${steps.length}: ${name}`);
    try {
      await run();
    } catch (e) {
      console.log(`  error: ${(e as Error).message}`);
      if (!port.isOpen) await open();
    }
    if (await query(`after step ${n + 1}`)) {
      console.log(`RESULT: revived by step ${n + 1} "${name}"`);
      process.exit(0);
    }
  }
  console.log("RESULT: no step revived the printer, power-cycle it");
} finally {
  await close();
}
