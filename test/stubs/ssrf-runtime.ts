export function ssrfPolicyFromHttpBaseUrlAllowedHostname(baseUrl: string) {
  return { allowedHostnames: [new URL(baseUrl).hostname] };
}

export async function fetchWithSsrFGuard(params: {
  url: string;
  init?: RequestInit;
  timeoutMs?: number;
}): Promise<{ response: Response; finalUrl: string; release: () => Promise<void> }> {
  const controller = new AbortController();
  const timer = params.timeoutMs ? setTimeout(() => controller.abort(), params.timeoutMs) : undefined;
  const response = await fetch(params.url, { ...params.init, signal: controller.signal });
  return {
    response,
    finalUrl: params.url,
    release: async () => {
      if (timer) {
        clearTimeout(timer);
      }
    },
  };
}
