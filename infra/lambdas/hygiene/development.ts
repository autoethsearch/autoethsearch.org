import type { GitHubClient } from "../lib/github.ts";
import type { TrustedConfig } from "./adapters.ts";
import type { PrDetails } from "./handler.ts";

// Read from the pinned repository through the existing installation. No team or admin permission.
export const developmentQuery = `query($n:Int!,$after:String){
  repository(owner:"autoethsearch",name:"autoethsearch.org"){
    databaseId ref(qualifiedName:"refs/heads/main"){target{oid}}
    pullRequest(number:$n){
      state isDraft baseRefName baseRefOid headRefName headRefOid changedFiles
      headRepository{databaseId} author{login ... on User{databaseId}}
      commits(first:100,after:$after){totalCount pageInfo{hasNextPage endCursor} nodes{commit{oid signature{isValid state signer{databaseId}}}}}
      latestOpinionatedReviews(first:100){pageInfo{hasNextPage} nodes{state}}
    }
  }
}`;

interface Snapshot {
  repository: {
    databaseId: number;
    ref: { target: { oid: string } };
    pullRequest: {
      state: string; isDraft: boolean; headRepository: { databaseId: number };
      baseRefName: string; baseRefOid: string; headRefName: string; headRefOid: string; changedFiles: number;
      author: { login: string; databaseId: number };
      commits: { totalCount: number; pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { commit: { oid: string; signature: {
        isValid: boolean; state: string; signer: { databaseId: number } | null;
      } | null } }[] };
      latestOpinionatedReviews: { pageInfo: { hasNextPage: boolean }; nodes: { state: string }[] };
    };
  };
}

export async function signedMaintainerHead(gh: Pick<GitHubClient, "repo" | "graphql">,
  trusted: Pick<TrustedConfig, "sha" | "governance">, pr: PrDetails, commits: string[] = [pr.head_sha]): Promise<boolean> {
  if (gh.repo !== "autoethsearch/autoethsearch.org" || !pr.sameRepository || pr.state !== "open"
    || !trusted.governance.maintainers.some(m => !m.unverified && m.id === pr.author_id && m.login === pr.author_login)) return false;
  // The PR target can be a feature branch. Its contents never determine the trusted roster.
  const target = pr.developmentBase;
  if (!target?.ref || !/^[0-9a-f]{40}$/.test(target.sha) || (target.ref === "main" && target.sha !== trusted.sha)) return false;
  // Every commit in the REST listing must be signed by this maintainer, even across pages.
  const remaining = new Set(commits);
  if (!remaining.has(pr.head_sha) || remaining.size !== commits.length) return false;
  try {
    let after: string | null = null;
    while (remaining.size) {
      const snapshot: Snapshot = await gh.graphql<Snapshot>(developmentQuery, { n: pr.number, after });
      const { repository } = snapshot;
      const p = repository.pullRequest;
      const reviews = p.latestOpinionatedReviews;
      if (repository.databaseId !== 1494257570 || p.headRepository.databaseId !== repository.databaseId
        || repository.ref.target.oid !== trusted.sha || p.baseRefOid !== target.sha || p.baseRefName !== target.ref
        || p.state !== "OPEN" || p.isDraft !== false || p.changedFiles !== pr.changed_files
        || p.author.databaseId !== pr.author_id || p.author.login !== pr.author_login
        || p.headRefName !== pr.head_ref || p.headRefOid !== pr.head_sha || p.commits.totalCount !== commits.length
        || reviews.pageInfo.hasNextPage !== false || !reviews.nodes.every(r => r.state === "APPROVED")
        || !p.commits.nodes.length) return false;
      for (const { commit } of p.commits.nodes) {
        const sig = commit.signature;
        if (!remaining.delete(commit.oid) || sig?.isValid !== true || sig.state !== "VALID"
          || sig.signer?.databaseId !== pr.author_id) return false;
      }
      if (p.commits.pageInfo.hasNextPage === false) return remaining.size === 0;
      after = p.commits.pageInfo.endCursor;
      if (!after) return false;
    }
    return false;
  } catch {
    // Incomplete GitHub evidence preserves the ordinary review path.
    return false;
  }
}
