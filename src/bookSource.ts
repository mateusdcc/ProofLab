export const defaultMarketplaceRepository = "mateusdcc/prooflab-marketplace"

const repositoryPattern = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\/[A-Za-z0-9_.-]{1,100}$/

export function githubRepository(value: unknown) {
  if (typeof value !== "string" || !repositoryPattern.test(value) || /\/\.{1,2}$/.test(value)) return undefined
  return value.toLowerCase()
}

export function parseMarketplaceSource(value: string) {
  const slug = value.trim().replace(/^(?:https:\/\/)?github\.com\//i, "").replace(/\/$/, "")
  return githubRepository(slug)
}
