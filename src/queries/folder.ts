/** Whether a path is the given folder or file, or lies under it. Slashes around `folder` do not matter; without a folder every path matches. */
export function folderFilter(folder: string | undefined): (path: string) => boolean {
  const text = folder ?? '';
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === '/') start++;
  while (end > start && text[end - 1] === '/') end--;
  const wanted = text.slice(start, end);
  return (path) => !wanted || path === wanted || path.startsWith(`${wanted}/`);
}
