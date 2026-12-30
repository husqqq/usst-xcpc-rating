import { normalizeApiBase, type AssetUrlEnv } from './assetUrl.ts'

export function resolveCliBaseUrl(env: AssetUrlEnv, windowOrigin: string): string {
  return new URL(normalizeApiBase(env.apiBase, env.baseUrl) || '/', windowOrigin).href.replace(/\/+$/, '')
}

export function toolSnippets(url: string, token = '<YOUR_API_KEY>') {
  return {
    login: `usst-blog login --url "${url}"`,
    cli: JSON.stringify({ url, token, timeout: 30 }, null, 2),
    typora: 'usst-blog upload',
    mcp: JSON.stringify({
      mcpServers: {
        'usst-blog': {
          command: 'usst-blog-mcp',
          args: [],
          env: { USST_BLOG_URL: url, USST_BLOG_TOKEN: token },
        },
      },
    }, null, 2),
  }
}
