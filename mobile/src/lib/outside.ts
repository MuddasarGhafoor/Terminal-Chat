// While the person picks a file or a folder, a window of Android covers the app. That is
// no reason to lock the chat as fast as when somebody leaves it.

let open = 0;

export async function outside<T>(task: Promise<T>): Promise<T> {
  open++;
  try {
    return await task;
  } finally {
    // The app comes back to the front at about the same time.
    setTimeout(() => open--, 1000);
  }
}

export const isPicking = () => open > 0;
