// Bundle from a reviewed release. No requests, credentials or application database.
// node autoresearch/edge/build.mjs > worker.mjs
// node autoresearch/edge/build.mjs --routes
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadCatalog} from '../validate.mjs';
import {createFallback} from './homepage.mjs';

export function publicCatalog() {
  // Exclude the task body, communication channels, assignment policy and user data.
  return loadCatalog().map(({id, name, summary, revision, repository, version = 1, tasks}) => ({
    id, name, summary, revision, repository, version,
    tasks: tasks.map(({id, title, kind, dependsOn}) => ({id, title, kind, dependsOn})),
  }));
}

export function build() {
  const renderer = readFileSync(new URL('./homepage.mjs', import.meta.url), 'utf8');
  return renderer + '\nexport default {fetch:createFallback(' + JSON.stringify(publicCatalog()) + ').fetch};\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === '--routes') {
    console.log(JSON.stringify(createFallback(publicCatalog()).patterns));
  } else {
    process.stdout.write(build());
  }
}
