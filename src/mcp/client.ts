// Thin HTTP client for the PlanBrowser API. MCP tools go through the running
// server rather than reading `downloads/` directly, so one process stays the
// single owner of downloads, flags and background scans. It also means the same
// tools work against a server on another machine (e.g. a Docker instance).
export class PlanBrowserClient {
  constructor(
    readonly baseUrl: string,
    private readonly token?: string,
  ) {}

  async get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }

  async post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, body);
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetch(new URL(path, this.baseUrl), {
        method,
        headers: {
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (err) {
      throw new Error(`Could not reach PlanBrowser at ${this.baseUrl}. Is it running? (${(err as Error).message})`, {
        cause: err,
      });
    }

    if (!res.ok) {
      throw new Error(`PlanBrowser API returned ${res.status} for ${path}: ${await errorMessage(res)}`);
    }
    return (await res.json()) as T;
  }
}

async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === 'string') {
      return body.error;
    }
  } catch {
    // Fall back to the status text.
  }
  return res.statusText || 'request failed';
}
