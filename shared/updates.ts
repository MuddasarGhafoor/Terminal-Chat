// New versions are on the release page of the project. The app looks there only when the
// person asks for it, and installs nothing by itself.

const REPOSITORY = "MuddasarGhafoor/Terminal-Chat";
export const DOWNLOAD_PAGE = `https://github.com/${REPOSITORY}/releases/latest`;

export const UPDATES_HINT = "Asks GitHub for the newest version, and only when you press the button.";

const WAIT_MS = 15_000;

export interface UpdateAnswer {
  text: string;
  /** There is something to download. */
  newer: boolean;
}

const numbers = (version: string) => version.replace(/^v/i, "").split(/[.+-]/).slice(0, 3).map(Number);

export function isNewer(version: string, than: string): boolean {
  const [a, b] = [numbers(version), numbers(than)];
  const at = [0, 1, 2].find((i) => (a[i] || 0) !== (b[i] || 0));
  return at !== undefined && (a[at] || 0) > (b[at] || 0);
}

/** `builtIn`: the app was made for one person, with the account inside. */
export async function lookForUpdate(current: string, builtIn = false): Promise<UpdateAnswer> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT_MS);
  try {
    const answer = await fetch(`https://api.github.com/repos/${REPOSITORY}/releases/latest`, { signal: stop.signal });
    if (answer.status === 404) return { text: "There is no release yet.", newer: false };
    if (!answer.ok) return { text: "GitHub did not answer. Try again later.", newer: false };
    const { tag_name: tag } = (await answer.json()) as { tag_name?: unknown };
    if (typeof tag !== "string" || !/^v?\d+\.\d+/.test(tag)) return { text: "There is no release yet.", newer: false };
    const version = tag.replace(/^v/i, "");
    if (!isNewer(version, current)) return { text: `You have the newest version, ${current}.`, newer: false };
    if (!builtIn) return { text: `Version ${version} is available. You have ${current}.`, newer: true };
    return {
      text: `Version ${version} is available. This app was made for you, with your account inside, so ask whoever made it for the new one.`,
      newer: false,
    };
  } catch {
    return { text: "GitHub could not be reached. Are you online?", newer: false };
  } finally {
    clearTimeout(timer);
  }
}
