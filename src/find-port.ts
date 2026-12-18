// Serial port autodetection for the Node CLI. Kept out of e1000-job.ts so the browser bundle
// does not pull in serialport.

import { SerialPort } from "serialport";

export const VENDOR_ID = "0d28";
export const PRODUCT_ID = "ccdd";

export interface ListedPort {
  path: string;
  vendorId?: string;
  productId?: string;
}

/** Path of the one connected E1000 PRO (USB 0d28:ccdd). Throws on none or several. */
export async function findPort(
  list: () => Promise<ListedPort[]> = () => SerialPort.list()
): Promise<string> {
  const all = await list();
  // Windows reports upper-case ids
  const hits = all.filter(
    (p) => p.vendorId?.toLowerCase() === VENDOR_ID && p.productId?.toLowerCase() === PRODUCT_ID
  );
  // macOS lists one device as /dev/tty.X and /dev/cu.X: keep cu.X
  const paths = hits
    .map((p) => p.path)
    .filter(
      (p) => !(p.startsWith("/dev/tty.") && hits.some((q) => q.path === `/dev/cu.${p.slice(9)}`))
    );
  if (!paths.length)
    throw new Error(
      `no E1000 found (USB ${VENDOR_ID}:${PRODUCT_ID}); connected serial ports: ${all.map((p) => p.path).join(", ") || "none"}`
    );
  if (paths.length > 1)
    throw new Error(`several E1000 found: ${paths.join(", ")}; use --port PATH`);
  return paths[0];
}
