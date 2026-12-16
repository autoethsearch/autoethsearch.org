# Ethereum Autoresearch preview

This branch is an interactive design proposal. [Architecture](ARCHITECTURE.md) covers the path to live assignments. [Contributing](CONTRIBUTING.md) explains how to propose a project by pull request.

## Run locally

Use Node 22 from the repository root. The preview has no package installation step.

```sh
node autoresearch/validate.mjs
node --test autoresearch/*.test.mjs
node autoresearch/serve.mjs
```

Open [the preview](http://127.0.0.1:4577/). The server binds to loopback and reads the catalog once at startup. Restart it after editing a manifest. A hosted preview represents the deployed branch commit and needs a fresh deployment for new files.

## Try it

1. Choose **Join all projects** and try another assignment. Each available project has the same chance per draw, so repeats are possible.
2. Choose **Join leanXMSS** to stay within its three sample questions. Inspect the pinned source or copy a private, read-only prompt.
3. Simulate an acceptance. **My points** keeps a separate total for each project in the browser. Complete all three questions to see an empty project queue. The pool still offers leanSPHINCS work. Reset the demo to start over.
4. Open **Propose a project**. Hegota is a paused example outside the registry.

The website issues no leases, publishes no answers and grants no real points. The demo counts only its current sample tasks. Real history, independent decisions and score reversals belong to the production ledger described in the plan. The preview uses the existing fonts and artwork in `site/src/assets/`.
