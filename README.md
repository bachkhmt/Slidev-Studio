<div align="center">

<img src="build/icon.png" alt="Slidev Studio logo" width="96" height="96" />

# Slidev Studio

**Slides and academic reports, written and built on your own computer.**

A desktop app for [Slidev](https://sli.dev/) presentations and LaTeX or Markdown reports.

[![CI](https://github.com/bachkhmt/Slidev-Studio/actions/workflows/ci.yml/badge.svg)](https://github.com/bachkhmt/Slidev-Studio/actions/workflows/ci.yml)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-555)
![Electron](https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-2ea44f)](CONTRIBUTING.md)

[Download](https://github.com/bachkhmt/Slidev-Studio/releases) ·
[Quick start](#quick-start) ·
[Report a bug](https://github.com/bachkhmt/Slidev-Studio/issues) ·
[Contribute](CONTRIBUTING.md)

<br />

<img src="docs/images/latex-workspace.png" alt="LaTeX workspace: file tree and outline, source editor, compiled PDF" width="860" />

</div>

## Table of contents

- [About](#about)
- [Features](#features)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Architecture](#architecture)
- [Development](#development)
- [Known limitations](#known-limitations)
- [Contributing](#contributing)
- [Security](#security)
- [License](#license)

## About

Slidev Studio is for students, lecturers and teams who prepare presentations and reports. You write in Markdown or LaTeX, see the result next to your text, and export a file to hand in or present. Projects are ordinary folders on your disk, and the app needs no account or server of its own.

> [!NOTE]
> The interface is in Vietnamese. Button names in this document are written as they appear on screen, with an English translation.

## Features

| | |
| :--- | :--- |
| **Slidev presentations** | Live preview, presenter mode, `Alt + Click` on a slide to jump to its source. Export to PDF, PNG, PPTX, Markdown or a static website. |
| **LaTeX reports** | Import an Overleaf `.zip`, compile with `Cmd/Ctrl + Enter`, jump between PDF and source (SyncTeX), outline across files, command completion, clickable error log. |
| **Markdown reports** | A4 preview and PDF export. |
| **Templates** | 14 starting points for slides, reports and teamwork. |
| **Collaboration** | Give each member a section, then sync and open a pull request on GitHub from the app. |
| **AI agents** | A local [MCP](https://modelcontextprotocol.io/) server for Claude, Codex, Gemini, Cursor, VS Code, OpenCode and others. Write access is off by default. |

## Installation

### Installers

Download the latest version from [GitHub Releases](https://github.com/bachkhmt/Slidev-Studio/releases). If no release is listed yet, [run from source](#development).

| System | File | First launch |
| :--- | :--- | :--- |
| macOS 13+ | `-arm64.dmg` (Apple silicon) or `-x64.dmg` (Intel) | Drag into Applications, open once, then **System Settings → Privacy & Security → Open Anyway** |
| Windows x64 | `.exe` | In the SmartScreen dialog choose **More info → Run anyway** |
| Linux x64 | `.AppImage` | `chmod +x`, then run |

The installers are not signed with a certificate yet, which is why your system asks for confirmation.

### Optional tools

| To use | Install |
| :--- | :--- |
| Slidev slides | [Node.js](https://nodejs.org/) 22.12 or newer (includes npm) |
| LaTeX reports | Nothing. **Cài bộ biên dịch** (install compiler) downloads [Tectonic](https://tectonic-typesetting.github.io/); the first compile needs internet |
| pdfLaTeX, XeLaTeX, LuaLaTeX | TeX Live with `latexmk` |
| The `BK_style2_md` template | [Pandoc](https://pandoc.org/installing.html) |
| Cloning and teamwork | Git |

## Quick start

### Write a report from Overleaf

1. In Overleaf, download the project source as a `.zip`.
2. Click **Nhập .zip từ Overleaf** (import Overleaf .zip) and pick the file. It is extracted into a new folder next to the `.zip`.
3. Press `Cmd/Ctrl + Enter` to compile. `main.tex` is the main file by default; change it under **Tệp chính**.
4. Double-click the PDF to reach the source line, or use **Tới PDF** (go to PDF) for the other direction.

The editor suggests an engine from the main file (including a leading `% !TeX program = xelatex` directive). **Bộ biên dịch** and the TeX Live selector remember your choices per project. Installed versions are detected from PATH, MacTeX, and standard year directories under `~/texlive`, `/usr/local/texlive` or the Windows drive's `texlive` folder. The selected directory needs both the engine and `latexmk`. Restart Studio after installing a distribution.

TeX Live builds run manually after approval. Studio keeps successful `latexmk` outputs in `~/.slidev-studio/latexmk-cache`, separately for each project, main file, engine and installation. Use **Biên dịch từ đầu** after changing packages or fonts, or if the output looks stale. A failed or cancelled run leaves the previous preview in place. Tectonic starts with fresh auxiliary files each time and reuses its package downloads.

Output can differ from Overleaf because TeX versions, fonts and packages differ. Use a matching Biber for projects that use biblatex. Studio disables project `latexmkrc` and shell escape. The bundled Vietnamese templates use the T5 encoding and TeX Gyre Termes under pdfLaTeX. Existing copies of these templates are unchanged.

### Make slides

Choose **Tạo dự án mới** (new project) to start from a template, **Mở thư mục có sẵn** (open a folder) or **Clone từ Git** (clone from Git).

### Connect an AI agent

Click **Kết nối MCP** (connect MCP), turn the server on, pick your client, click **Tự động cài** (set up automatically) and restart the client. Enable **Cho phép agent ghi** (allow agent writes) only if the agent should edit files.

### Work as a team

Follow the [git-collab setup guide](electron/templates/git-collab/README.md) (Vietnamese).

## Architecture

```mermaid
flowchart LR
  UI["Interface<br/>React, Monaco, PDF.js"] <-->|IPC| Main["Electron main process"]
  Agent["AI client"] -->|STDIO shim| MCP["MCP server<br/>127.0.0.1"]
  MCP --> Main
  Main --> Slidev["Slidev dev server"]
  Main --> TeX["Tectonic / TeX Live"]
  Main --> Git["Git and GitHub"]
  Main --> Disk[("Project folders")]
```

```text
electron/   main process: IPC, services, MCP server, templates
src/        React + TypeScript interface
shared/     types used by both
tests/      Vitest unit tests and Playwright end-to-end tests
scripts/    build, test and benchmark tools
docs/       technical notes
```

## Development

Requires Node.js 22.12 or newer and Git.

```bash
git clone https://github.com/bachkhmt/Slidev-Studio.git
cd Slidev-Studio
npm ci
npm run dev
```

| Task | Command |
| :--- | :--- |
| Lint, type-check and test | `npm run lint && npm run typecheck && npm test` |
| End-to-end tests | `npm run test:desktop:prepare && npm run test:e2e` |
| Compare report templates with the original PDFs | `npm run check:templates` |
| Package (run on the matching system) | `npm run build:mac`, `npm run build:win` or `npm run build:linux` |

Further reading, in Vietnamese: [desktop releases](docs/release.md), [preview debugging](docs/preview-debug.md), [teamwork with Git](HUONG_DAN_LAM_VIEC_NHOM_GIT.md) and the [verification report](reports/implementation.md).

## Known limitations

- The interface is available in Vietnamese only.
- There is no project-wide search or spell checking yet.
- Zip import accepts up to 100 MB (300 MB unpacked), without passwords.
- Installers are not code-signed.

## Contributing

Bug reports and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before you start.

## Security

LaTeX documents can read files on your computer, so compile only projects you trust with TeX Live. The app asks for confirmation before using it and turns shell escape off.

If you find a vulnerability, do not post the details publicly. Open an issue asking the maintainer for a private channel.

## License

Released under the [MIT License](LICENSE). Dependencies and bundled third-party themes keep their own licenses.
