# Import an Overleaf .zip as a LaTeX project

## Behaviour
Home screen button "Nhập .zip từ Overleaf" (card row and empty state). Main process shows the file dialog
(renderer passes no path). The archive is extracted to a new folder beside the zip (`name`, else `name (2)`…),
registered with `addProjectFromFolder(dest, false)` and opened. Cancel does nothing.

## Design
- New `electron/services/zipImport.ts`: `extractLatexZip(zipPath, validate): Promise<string>` returns the folder.
  - fflate `unzipSync` (already a dependency). Archive <= 100 MB (lstat/stat before reading).
  - In `filter`: entries <= 5000; sum of max(size, originalSize) <= 300 MB. This also bounds memory.
  - Reject the whole archive: absolute path, a `..` segment, backslash, `:`, NUL/control characters.
  - Skip the entry: `.git`/`git~N` (case-insensitive, trailing dots/spaces), `__MACOSX`, `.DS_Store`, `.studio-*`,
    directory entries. Empty and `.` segments are dropped.
  - Reject any file named `HEAD` (git repository layout, including the `commondir` form).
  - Strip a single common top folder.
  - Write into staging `<parent>/.studio-import-<uuid>` with flag `wx` (case collisions fail), then validate
    (`validate(staging)` must return `valid && kind === 'latex'`), then rename to a free final name (lstat check right before; an existing empty folder also counts as taken).
    Final name is the sanitized zip basename (no leading `.`/`-`, no control or reserved characters).
  - `importLatexZip(zip, store)` also registers; if registering fails, the folder this import made is removed.
  - EACCES/EROFS get a clear message. A crash can leave one staging folder beside the zip (accepted).
  - A bundled `studio-report.json` may choose the main file (same trust as opening a folder).
  - Any failure removes staging; the zip is never modified. Messages in Vietnamese.
- `electron/ipc/projects.ipc.ts`: `projects:importZip` -> dialog (filter zip) -> extract -> register; null on cancel (renderer ignores null).
- `electron/preload.ts`, `src/env.d.ts`, `src/ipc-client.ts`, `src/pages/HomeDashboard.tsx`: `importZip`, button,
  disabled while importing, error shown in the existing banner.
- README step 3 mentions the button.

## Acceptance criteria -> check
1. Flat and single-folder zips import with main.tex and subfolders — unit test + GUI.
2. Traversal/absolute/backslash entries write nothing anywhere — unit test.
3. `.git`, `__MACOSX`, `.studio-*` not extracted; bare-repo layout rejected — unit test.
4. Non-LaTeX, corrupt or over-limit zip: clear error, no folder left — unit test (limits injectable) + GUI.
5. Existing folder is never overwritten — unit test.
6. Imported project compiles with Cmd+Enter — GUI in Space.

## Not doing
Drag and drop, password zips, choosing the destination, exporting zip, async extraction.
