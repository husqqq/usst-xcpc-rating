import type { BlogOverviewResponse, BlogProfile, ModuleKey } from '../types.ts'

export function authorSpaceBasePath(authorKey: string): string {
  return `/u/${encodeURIComponent(authorKey)}`
}

export function categoryHref(category: string, spaceBase?: string): string {
  const encoded = encodeURIComponent(category)
  if (spaceBase && spaceBase.trim()) {
    return `${spaceBase.replace(/\/+$/, '')}/categories?category=${encoded}`
  }
  return `/categories?name=${encoded}`
}

export function tagHref(tag: string, spaceBase?: string): string {
  const encoded = encodeURIComponent(tag)
  if (spaceBase && spaceBase.trim()) {
    return `${spaceBase.replace(/\/+$/, '')}/tags?tag=${encoded}`
  }
  return `/tags?name=${encoded}`
}

export function canVisitAuthorArchives(
  isOwner: boolean,
  space: { profile?: Pick<BlogProfile, 'theme_config'> | null } | null | undefined
): boolean {
  if (isOwner) return true
  if (!space || !space.profile) return false
  const modules: Partial<Record<ModuleKey, boolean>> | undefined = space.profile.theme_config?.visible_modules
  return modules?.archives !== false
}

export function resolvePlazaDirectoryAuthorCount(
  overview: Pick<BlogOverviewResponse, 'total_authors' | 'directory_authors'> | null | undefined
): number {
  if (!overview) return 0
  return overview.directory_authors ?? overview.total_authors ?? 0
}

export function shouldShowPlazaAuthorsSection(
  overview: Pick<BlogOverviewResponse, 'total_authors' | 'directory_authors' | 'top_authors'> | null | undefined
): boolean {
  if (!overview) return false
  return resolvePlazaDirectoryAuthorCount(overview) > 0 || overview.top_authors.length > 0
}
