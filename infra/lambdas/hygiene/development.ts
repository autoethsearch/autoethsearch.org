import type { GitHubClient } from "../lib/github.ts";
import type { TrustedConfig } from "./adapters.ts";
import type { PrDetails } from "./handler.ts";

// Read from the pinned repository through the existing installation. No team or admin permission.
export const developmentQuery = `query($n:Int!){
  repository(owner:"leansphincs",name:"sphincs.review"){
    databaseId ref(qualifiedName:"refs/heads/main"){target{oid}}
    pullRequest(number:$n){
      state isDraft baseRefName baseRefOid headRefName headRefOid changedFiles
      headRepository{databaseId} author{login ... on User{databaseId}}
      commits(last:1){totalCount nodes{commit{oid signature{isValid state signer{databaseId}}}}}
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
      commits: { totalCount: number; nodes: { commit: { oid: string; signature: {
        isValid: boolean; state: string; signer: { databaseId: number } | null;
      } | null } }[] };
      latestOpinionatedReviews: { pageInfo: { hasNextPage: boolean }; nodes: { state: string }[] };
    };
  };
}

export async function signedMaintainerHead(gh: Pick<GitHubClient, "repo" | "graphql">,
  trusted: Pick<TrustedConfig, "sha" | "governance">, pr: PrDetails): Promise<boolean> {
  if (gh.repo !== "leansphincs/sphincs.review" || !pr.sameRepository || pr.state !== "open"
    || !trusted.governance.maintainers.some(m => !m.unverified && m.id === pr.author_id && m.login === pr.author_login)) return false;
  try {
    const { repository } = await gh.graphql<Snapshot>(developmentQuery, { n: pr.number });
    const p = repository.pullRequest;
    const commit = p.commits.nodes[0]?.commit;
    const sig = commit?.signature;
    const reviews = p.latestOpinionatedReviews;
    return repository.databaseId === 1494257570 && p.headRepository.databaseId === repository.databaseId
      && repository.ref.target.oid === trusted.sha && p.baseRefOid === trusted.sha && p.baseRefName === "main"
      && p.state === "OPEN" && p.isDraft === false && p.changedFiles === pr.changed_files
      && p.author.databaseId === pr.author_id && p.author.login === pr.author_login
      && p.headRefName === pr.head_ref && p.headRefOid === pr.head_sha && p.commits.totalCount === 1
      && commit?.oid === pr.head_sha && sig?.isValid === true && sig.state === "VALID"
      && sig.signer?.databaseId === pr.author_id && reviews.pageInfo.hasNextPage === false
      && reviews.nodes.every(r => r.state === "APPROVED");
  } catch {
    // Incomplete GitHub evidence preserves the ordinary review path.
    return false;
  }
}
