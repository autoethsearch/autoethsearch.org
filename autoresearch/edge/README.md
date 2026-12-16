# Public outage directory

The independent Worker serves a small, read-only snapshot of the reviewed project catalog if the origin returns a server error or the tunnel is down. It keeps the 503 status, sets a retry delay and disables indexing and storage. Public pages show the saved project versions, pinned sources, question titles and prerequisites. They omit task instructions, assignment availability, personal activity and live results. Account, approval, API, agent instructions and every write stay with the application.

From the verified release, run these commands to produce a self-contained JavaScript module and its route list.

```sh
node --test autoresearch/edge.test.mjs
node autoresearch/edge/build.mjs > worker.mjs
node autoresearch/edge/build.mjs --routes
```

Upload the generated file as the main module for the existing Autoethsearch homepage fallback Worker. Keep the existing HTTPS homepage binding and add the listed public routes for this zone only. The task wildcards are scoped to one project each. Only exact task paths in the snapshot receive fallback pages. Use no catch-all domain route, credentials or bindings. Verify the homepage, board and a task URL against the healthy site.

Rebuild and redeploy after approved catalog changes. Update route bindings as projects are added or removed. The Worker never fetches snapshots from visitors or stores live responses. A newer task is unavailable during an outage until the next snapshot release. To revert, restore the previous Worker version and its matching route list.
