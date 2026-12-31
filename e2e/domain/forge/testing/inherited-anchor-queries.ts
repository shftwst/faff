// Test support: the four GraphQL queries faff's merge gate sends to read an inherited anchor, copied
// as literal text. parse-command.test.ts checks each against the query the committed reader sends.

export const BASE_QUERY = "query FaffInheritedBase($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){number baseRefName baseRef{name target{__typename ... on Commit{oid}}}}}}";

export const BASE_STACKED_QUERY =
  "query FaffInheritedBaseStacked($owner:String!,$name:String!,$number:Int!,$rebaseRef:String!){repository(owner:$owner,name:$name){pullRequest(number:$number){number baseRefName baseRef{name target{__typename ... on Commit{oid}}}} rebaseRef:ref(qualifiedName:$rebaseRef){target{__typename ... on Commit{oid}}}}}";

export const OBJECT_QUERY =
  "query FaffInheritedAnchor($owner:String!,$name:String!,$mergeBase:GitObjectID!,$expression:String!){repository(owner:$owner,name:$name){mergeBase:object(oid:$mergeBase){__typename} anchor:object(expression:$expression){__typename}}}";

export const OBJECT_STACKED_QUERY =
  "query FaffInheritedAnchorStacked($owner:String!,$name:String!,$mergeBase:GitObjectID!,$expression:String!,$rebaseExpression:String!){repository(owner:$owner,name:$name){mergeBase:object(oid:$mergeBase){__typename} anchor:object(expression:$expression){__typename} rebaseAnchor:object(expression:$rebaseExpression){__typename}}}";

/** The argument lists of `gh` as the reader builds them for a pull request and a merge base. */
export const baseArguments = (number: number, rebaseBranch: string | undefined = undefined): readonly string[] => [
  "api", "graphql", "-f", "owner=fixture", "-f", "name=timer-kit", "-F", `number=${number}`,
  ...(rebaseBranch === undefined ? [] : ["-f", `rebaseRef=refs/heads/${rebaseBranch}`]),
  "-f", `query=${rebaseBranch === undefined ? BASE_QUERY : BASE_STACKED_QUERY}`,
];

export const objectArguments = (mergeBase: string, anchorPath: string, rebase: { readonly commit: string } | undefined = undefined): readonly string[] => [
  "api", "graphql", "-f", "owner=fixture", "-f", "name=timer-kit", "-f", `mergeBase=${mergeBase}`, "-f", `expression=${mergeBase}:${anchorPath}`,
  ...(rebase === undefined ? [] : ["-f", `rebaseExpression=${rebase.commit}:${anchorPath}`]),
  "-f", `query=${rebase === undefined ? OBJECT_QUERY : OBJECT_STACKED_QUERY}`,
];
