import { activeBaselinePins } from "./data.ts";

/** All orientation links follow a pinned path. Never silently link to a moving branch. */
export function sourcePin(path: string) {
  return activeBaselinePins().find(({ data }) => data.repo === "ethereum/lean-sphincs" && Object.hasOwn(data.paths ?? {}, path))?.data;
}

export function source(path: string) {
  const pin = sourcePin(path);
  return pin ? `https://github.com/${pin.repo}/blob/${pin.commit}/${path}` : "/baseline/";
}
