import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { openMediaFile } from "../assets/MediaFile.ts";

class UnlinkedFileReadError extends Schema.TaggedError<UnlinkedFileReadError>()(
  "UnlinkedFileReadError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Failed to read ${this.path}.`;
  }
}

/**
 * Reads a file the server opens on an agent's behalf. `realPath` is already resolved: a link or
 * FIFO swapped in since then is refused, and so is a second hard link, which could give any file
 * an accepted name. Null means refused.
 */
export const readUnlinkedFile = Effect.fn("readUnlinkedFile")(function* (
  realPath: string,
  maxBytes: number,
) {
  const file = yield* openMediaFile(realPath);
  if (file === null || file.info.nlink !== 1n) return null;
  if (file.info.size > BigInt(maxBytes)) return { tooLarge: Number(file.info.size) };
  // One read may return fewer bytes, so fill up to the checked size; growth past it is ignored.
  const text = yield* Effect.tryPromise({
    try: async () => {
      const buffer = Buffer.alloc(Number(file.info.size));
      let filled = 0;
      while (filled < buffer.length) {
        const { bytesRead } = await file.handle.read(buffer, filled, buffer.length - filled);
        if (bytesRead === 0) break;
        filled += bytesRead;
      }
      return buffer.toString("utf8", 0, filled);
    },
    catch: (cause) => new UnlinkedFileReadError({ path: realPath, cause }),
  });
  return { text };
}, Effect.scoped);
