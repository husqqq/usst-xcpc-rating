import { normalizeApiBase, type AssetUrlEnv } from './assetUrl.ts'

export const CLI_WHEEL_FILENAME = 'usst_blog_cli-0.1.0-py3-none-any.whl'

export function resolveCliBaseUrl(env: AssetUrlEnv, windowOrigin: string): string {
  return new URL(normalizeApiBase(env.apiBase, env.baseUrl) || '/', windowOrigin).href.replace(/\/+$/, '')
}

export function resolveCliWheelUrl(env: AssetUrlEnv, windowOrigin: string): string {
  const basePath = (env.baseUrl || '/').trim().replace(/\/?$/, '/')
  return new URL(`${basePath}downloads/${CLI_WHEEL_FILENAME}`, windowOrigin).href
}

export function toolSnippets(url: string, token = '<YOUR_API_KEY>', wheelUrl?: string) {
  const pkgTarget = wheelUrl || `${url}/downloads/${CLI_WHEEL_FILENAME}`
  return {
    pipInstall: `pip install -i https://pypi.tuna.tsinghua.edu.cn/simple "${pkgTarget}"`,
    uvInstall: `uv tool install --index-url https://pypi.tuna.tsinghua.edu.cn/simple "${pkgTarget}"`,
    login: `usst-blog login --url "${url}"`,
    pushExample: `usst-blog whoami\nusst-blog push ./文章.md`,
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
