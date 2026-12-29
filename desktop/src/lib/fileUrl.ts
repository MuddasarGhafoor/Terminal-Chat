import { convertFileSrc } from "@tauri-apps/api/core";

/** Where the window gets the contents of a file from (see files.rs). */
export const fileUrl = (id: string) => convertFileSrc(id, "tcfile");
