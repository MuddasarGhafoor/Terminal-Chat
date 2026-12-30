import { convertFileSrc } from "@tauri-apps/api/core";
import { demoFileUrl } from "../demo";

/** Where the window gets the contents of a file from (see files.rs). */
export const fileUrl = (id: string) => demoFileUrl(id) ?? convertFileSrc(id, "tcfile");
