# Contributing to Slidev Studio

Thank you for helping. Issues and pull requests can be written in English or Vietnamese.

## Reporting a bug

Open an [issue](https://github.com/bachkhmt/Slidev-Studio/issues) with:

- your operating system and app version,
- the steps that reproduce the problem,
- what you expected and what happened, with a screenshot or log if you have one.

Remove private content from documents and logs before attaching them.

## Setting up

You need Node.js 22.12 or newer and Git.

```bash
git clone https://github.com/bachkhmt/Slidev-Studio.git
cd Slidev-Studio
npm ci
npm run dev
```

## Making a change

1. Branch from `main`. For a large change, open an issue first so we can agree on the approach.
2. Keep the pull request to one topic.
3. Add a test that fails without your change.
4. Run the checks CI runs:

   ```bash
   npm run lint && npm run typecheck && npm test && npm run build
   ```

5. In the pull request, say what changed, why, and how you verified it. Include a screenshot for interface changes.

## Conventions

- Interface text is in Vietnamese. Code, comments and identifiers are in English.
- Format with Prettier (`npm run format` rewrites the whole repository, so format only the files you touched).
- The renderer reaches the system only through the preload API. Check paths and inputs in the main process.
- Do not commit build output, local configuration or secrets.
