// Compare GitHub's immutable account ID, never a login in a commit, PR body or label.
export const PROTOCOL_OWNER = 84518844;

interface Review {
  user: { id: number } | null;
  state: string;
  commit_id: string;
  body?: string | null;
}

// REST returns reviews oldest first. A dismissal or request for changes
// invalidates an earlier decision. Issue comments are never considered.
export function ownerApproved(reviews: Review[], author: number, head: string): boolean {
  if (!/^[a-f0-9]{40}$/.test(head)) return false;
  let approved = false;
  for (const review of reviews) {
    if (review.user?.id !== PROTOCOL_OWNER || review.state === "PENDING") continue;
    if (review.state === "COMMENTED") {
      // GitHub disallows self-approval. Only an explicit review of this
      // exact revision counts for an owner-authored release.
      if (author !== PROTOCOL_OWNER || !/^\/approve-protocol [a-f0-9]{40}$/.test(review.body?.trim() ?? "")) continue;
      approved = review.commit_id === head && review.body?.trim() === `/approve-protocol ${head}`;
    } else {
      approved = review.state === "APPROVED" && review.commit_id === head;
    }
  }
  return approved;
}

export function changesRelease(files: { path: string; previous?: string; status?: string }[]): boolean {
  function protectedPath(path: string) {
    return /^protocol\/(?:protocol\.txt(?:\.minisig)?|SHA256SUMS|versions(?:\/.*)?|signing-keys\.json|sphincs-protocol\.pub|allowed_signers)$/.test(path)
      || /^site\/(?:public|src\/pages)\/(?:swarm\/)?protocol(?:-.*)?\.txt(?:\/.*|\..*)?$/.test(path);
  }
  return files.some(f => protectedPath(f.path) || (f.previous ? protectedPath(f.previous) : f.status === "renamed"));
}
