import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { isNetworkPath } from "@t3tools/shared/path";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { liveDataPath } from "../attachmentPaths.ts";
import { makeIsServerInternalPath } from "../auth/serverInternalPaths.ts";
import { readUnlinkedFile } from "./unlinkedFile.ts";

const MAX_DATA_KIB = 256;

const StoredLiveData = Schema.fromJsonString(
  Schema.Struct({ source: Schema.String, json: Schema.String }),
);
type StoredLiveData = typeof StoredLiveData.Type;
const decodeStored = Schema.decodeUnknownEffect(StoredLiveData);
const encodeStored = Schema.encodeEffect(StoredLiveData);
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

export class HtmlRenderDataFileError extends Schema.TaggedError<HtmlRenderDataFileError>()(
  "HtmlRenderDataFileError",
  { path: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {
  override get message(): string {
    return `${this.path} is not a readable JSON data file. Write the first value before you render, and pass an absolute path to a regular .json file of at most ${MAX_DATA_KIB} KiB.`;
  }
}

/** The file can be swapped after publish, so every read repeats every check. */
export const readSource = Effect.fn("LiveData.readSource")(function* (source: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const isServerInternalPath = yield* makeIsServerInternalPath;
  const unreadable = new HtmlRenderDataFileError({ path: source });
  const fail = (cause: unknown) => new HtmlRenderDataFileError({ path: source, cause });
  if (!path.isAbsolute(source) || source.includes("\0") || isNetworkPath(source)) {
    return yield* unreadable;
  }
  const realPath = yield* fileSystem.realPath(source).pipe(Effect.mapError(fail));
  if (!/\.json$/i.test(realPath) || (yield* isServerInternalPath(realPath))) {
    return yield* unreadable;
  }
  const file = yield* readUnlinkedFile(realPath, MAX_DATA_KIB * 1024).pipe(Effect.mapError(fail));
  if (file === null || "tooLarge" in file) return yield* unreadable;
  yield* decodeJson(file.text).pipe(Effect.mapError(fail));
  return file.text;
});

/** Makes the published page at `attachmentPath` follow `source`, starting from `json`. */
export const follow = Effect.fn("LiveData.follow")(function* (
  attachmentPath: string,
  stored: StoredLiveData,
) {
  yield* writeFileStringAtomically({
    filePath: liveDataPath(attachmentPath),
    contents: yield* encodeStored(stored),
  });
});

/**
 * The newest good value. A missing, half-written or refused file keeps the last one, so an old
 * thread still shows how the job ended after its data file is gone.
 */
export const latest = Effect.fn("LiveData.latest")(function* (attachmentPath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  const stored = yield* fileSystem
    .readFileString(liveDataPath(attachmentPath))
    .pipe(Effect.flatMap(decodeStored), Effect.option);
  if (Option.isNone(stored)) return null;
  const { source, json: previous } = stored.value;
  const json = yield* readSource(source).pipe(Effect.orElseSucceed(() => previous));
  if (json !== previous) {
    yield* follow(attachmentPath, { source, json }).pipe(
      Effect.catch((cause) => Effect.logWarning("Could not save a page's live data.", { cause })),
    );
  }
  const version = (yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(json))).slice(
    0,
    32,
  );
  return { json, version };
});
