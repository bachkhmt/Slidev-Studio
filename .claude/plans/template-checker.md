# Plan: template checker (T2)

Design (approved): `docs/superpowers/specs/2026-12-25-template-checker-design.md`. Read it first.

## Facts measured before planning
- pdfjs-dist 5.4 gives per-item text positions and, via `getOperatorList`, paths (`constructPath` args[2] = min/max box in user space; CTM must be tracked) for all three producers: pdfTeX (reference), xdvipdfmx, Chromium.
- Same rule may be a stroked line (TeX), a thin filled rect (pdfTeX, Chromium), split per table cell (Chromium), or a stroked rectangle (frames). White fills and `endPath` clips are noise. Chromium sets line width through `setGState`.
- LaTeX template is within 0.7 pt of the reference; Markdown is up to 125 pt off.
- `@napi-rs/canvas` (via pdfjs-dist) and `esbuild` (via vite) are already installed. No new dependency.
- Reading several PDFs concurrently in one Node process makes pdf.js fail: read sequentially.

## Files
| File | Role |
|---|---|
| `tests/fixtures/report-references/dl-assignment.pdf` | Copy of the original PDF (both DL previews are the same bytes) |
| `scripts/template-check/model.ts` | `readPdf(file): PdfModel`: pages with size, text lines (text, x, right, baseline y, size, per-character bold/italic, family, segment starts), rules (merged, centre line + thickness + colour), images |
| `scripts/template-check/compare.ts` | `comparePdfs(reference, actual): Finding[]`, pure |
| `scripts/template-check/inspect.ts` | Internal checks, pure: missing text, outside margins/frame, overlapping text, unresolved references, contents page numbers |
| `scripts/template-check/cases.ts` | Per template: the reference case plus stress cases `letters`, `long-cover`, `wide`, `references`; each edits the scaffolded source and lists its internal checks |
| `scripts/template-check/generate.ts` | Electron main entry (hidden): real `Scaffolder` + `ReportManager` for every case, writes PDFs and a result list |
| `scripts/template-check/report.ts` | HTML report with reference, current and overlay PNG per page (`@napi-rs/canvas`) |
| `scripts/check-templates.mjs` | Bundles with esbuild, runs Electron, then compares, prints the summary, exits 1 on any error |
| `tests/templateCheck.test.ts` | Unit tests of model, compare and inspect |
| `package.json` | script `check:templates` |

Everything generated goes under `.cache/template-check/` (already git-ignored), including the app data dir (`SLIDEV_STUDIO_TEST_DATA_DIR`), so the user's `~/.slidev-studio` is never written.

## Rules
- Finding = `{ level: 'error' | 'warning', page, kind, message }`.
- Lines are paired per page by text without whitespace, nearest first. Leader dots are ignored in the text. An unpaired line is `text-missing` / `text-extra`; if the unpaired text of the page concatenates to the same string, only the wrapping differs and nothing is reported.
- Position error over 1 pt on left, right or baseline; also each segment start (table cells) when both PDFs have a boundary there. Size error over 0.2 pt. Bold/italic difference is an error.
- Rules and images are paired nearest-first within the page; unpaired is an error, position/size over 1 pt is an error; thickness and colour are warnings. Font family (Nimbus Roman = TeX Gyre Termes) is a warning.
- Page count and page size (over 1 pt) are errors.

## Acceptance criteria
1. Unit tests build small PDFs and each defect yields exactly its kind: shifted table column (3 pt), missing character, size change, extra page, missing rule, moved image, bold lost. An identical PDF yields none; a rule drawn as stroke vs thin fill vs split pieces yields none.
2. Inspect tests: text past the margin, overlapping text, `??`, wrong contents page each caught; a clean page yields none.
3. `npm run check:templates`: `dl-assignment-report` reference case has 0 errors; `dl-assignment-markdown` reports the measured differences (table edges about -87.7/+125.3 pt, cover "MAJOR" about 75 pt) and the command exits 1. Stress findings are reported as they are, not tuned away; each is checked by eye.
4. Missing Tectonic or a compile failure is reported as an error for that case, not a crash or a pass.
5. HTML report opens and shows overlays (viewed by eye).
6. Full test suite, typecheck, lint green.

## Out of scope
Fixing the templates, BK and slide templates, CI, in-app UI.

## Order
model + tests, compare + tests, inspect + tests, cases + generate, runner + report, run on both templates, full gate, reviewer.

## Amendments after plan-critic (these win over the text above)
1. `generate.ts` keeps Electron alive with a `window-all-closed` listener and writes one result per planned case. The runner fails on a missing/incomplete result list, non-zero exit, timeout (5 min) or an empty PDF.
2. The runner sets `NODE_ENV=test`, `SLIDEV_STUDIO_TEST_DATA_DIR`, `SLIDEV_STUDIO_TEST_TECTONIC`, `SLIDEV_STUDIO_TEST_TEX_CACHE`, clears `SLIDEV_STUDIO_CONFIG_DIR`, passes `--user-data-dir`. `generate.ts` asserts `dataDir()` is inside the run folder before it loads the scaffolder (the store writes at import).
3. No wrapping exemption: the DL reference has no wrapped paragraph. It comes back, limited to body paragraphs, when a template needs it.
4. A `warning` from `ReportManager` (lost glyphs) is an error.
5. Each segment start is compared through the character's position, so a missing column boundary still shows. Lines found on another page are one `text-moved` finding per page pair.
6. Fresh `.cache/template-check/run/` each time. No esbuild `keepNames`.
7. `tsconfig.node.json` includes `scripts/template-check/**/*`.

Extra acceptance criteria:
- 7. `text` order: swapped Vietnamese letters are caught. 200-character title + 6 students keeps a one-page cover inside the frame; multi-page table stays inside the margins with every row; figure/table numbers are right.
- 8. Exit 0 when every case passes; an incomplete run exits 1; `~/.slidev-studio` is byte-identical before and after.
- 9. A deliberately broken copy of the real LaTeX template (wider table, lost glyph font) is caught end to end.
