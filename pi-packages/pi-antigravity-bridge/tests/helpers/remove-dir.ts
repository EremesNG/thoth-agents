import fs from "node:fs";

/** Remove a fixture directory that a SessionStore may still be writing to.
 *  An entry created mid-removal fails once with ENOTEMPTY; the retry finds a
 *  complete list, because no further write can start while this call blocks. */
export function removeDir(dir: string): void {
	fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 });
}
