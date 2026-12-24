/** Whether a write failed as its folder is not to be written in: read-only, or not the user's.
 *  Electron gives the main process's error as text, with the system's code in it. */
export const isNotWritable = (error) => /\b(?:EACCES|EPERM|EROFS)\b/.test(error?.message);
