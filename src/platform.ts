// The system the app runs on, as the preload reports it.

/** macOS: ⌘ shortcuts, the window's own title bar, and texts that name the Mac (key + "_MAC"). */
export const IS_MAC = typeof window !== 'undefined' && window.electronAPI?.platform === 'darwin';

/** Linux: texts that would otherwise name Windows have their own version (key + "_LINUX"). */
export const IS_LINUX = typeof window !== 'undefined' && window.electronAPI?.platform === 'linux';

/** The suffix of this system's own version of a text, if it has one. */
export const TEXT_SUFFIX = IS_MAC ? '_MAC' : IS_LINUX ? '_LINUX' : '';

/** How a shortcut reads on this system: "⌘V" on a Mac, "Ctrl V" elsewhere. */
export const shortcut = (key: string) => (IS_MAC ? `⌘${key}` : `Ctrl ${key}`);
