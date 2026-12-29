// Adds files of this computer to the chat: the backend seals them part by part,
// then a message announces each one. How they reach the other person is in
// transfers.ts.

import { fileKind } from "@shared/files";
import { api } from "../api";
import type { Message } from "../types";

/** The backend seals blocks of this size, and a part has to consist of whole ones. */
const PART = 64 * (64 * 1024 - 16);
const MEASURE_MS = 4000;

/** Width and height of a picture or a video, so its place can be kept free. */
async function measure(file: File): Promise<{ width?: number; height?: number }> {
  const kind = fileKind(file.name);
  if (kind !== "picture" && kind !== "video") return {};
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve) => {
      window.setTimeout(() => resolve({}), MEASURE_MS);
      if (kind === "picture") {
        const image = new Image();
        image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
        image.onerror = () => resolve({});
        image.src = url;
      } else {
        const video = document.createElement("video");
        video.preload = "metadata";
        video.onloadedmetadata = () => resolve({ width: video.videoWidth, height: video.videoHeight });
        video.onerror = () => resolve({});
        video.src = url;
      }
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Send one file. Returns its message, or null when it was cancelled. */
export async function sendFile(
  file: File,
  replyTo: string | undefined,
  cancelled: () => boolean,
  onPart: (part: number) => void,
  /** Of a voice message: how long it is. */
  voice?: number
): Promise<Message | null> {
  const size = voice === undefined ? await measure(file) : { voice };
  const id = await api.addFile(file.size);
  try {
    for (let at = 0; at < file.size && !cancelled(); at += PART) {
      let part: ArrayBuffer;
      try {
        part = await file.slice(at, at + PART).arrayBuffer();
      } catch {
        // A folder looks like a file until it is read.
        throw `“${file.name}” could not be read. Folders cannot be sent.`;
      }
      await api.addFilePart(id, part);
      onPart(Math.min(1, (at + PART) / file.size));
    }
    if (!cancelled()) return await api.sendFile({ id, name: file.name, ...size, replyTo });
  } catch (err) {
    await api.cancelFile(id).catch(() => undefined);
    throw err;
  }
  await api.cancelFile(id);
  return null;
}
