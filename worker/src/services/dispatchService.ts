import { errAsync, okAsync, ResultAsync } from 'neverthrow';
import { z } from 'zod';

import { WORKER_MESSAGES } from '@/constants/messages';
import { type WorkerEnv } from '@/schemas/env';
import { createGitHubAppJwt } from '@/utils/githubAppJwt';

const GITHUB_API_BASE = 'https://api.github.com';
const GITHUB_API_VERSION = '2022-11-28';
const USER_AGENT = 'hnmc-cron-worker/1.0';

const installationTokenResponseSchema = z.object({
  token: z.string().min(1),
});

export type FetchLike = typeof fetch;

function buildGitHubHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
    'User-Agent': USER_AGENT,
    'Content-Type': 'application/json',
  };
}

function fetchInstallationToken(
  appId: string,
  installationId: string,
  privateKeyPem: string,
  fetchFn: FetchLike,
): ResultAsync<string, Error> {
  return createGitHubAppJwt(appId, privateKeyPem).andThen((jwt) => {
    const url = `${GITHUB_API_BASE}/app/installations/${installationId}/access_tokens`;

    return ResultAsync.fromPromise(
      (async () => {
        const res = await fetchFn(url, {
          method: 'POST',
          headers: buildGitHubHeaders(jwt),
        });
        if (!res.ok) {
          const text = await res.text();
          throw new Error(`GitHub App トークン取得エラー (${res.status}): ${text}`);
        }

        const json: unknown = await res.json();
        const parsed = installationTokenResponseSchema.safeParse(json);
        if (!parsed.success) {
          throw new Error(`GitHub App トークンレスポンス不正: ${parsed.error.message}`);
        }
        return parsed.data.token;
      })(),
      (error) => (error instanceof Error ? error : new Error(String(error))),
    );
  });
}

function resolveGitHubAuthToken(env: WorkerEnv, fetchFn: FetchLike): ResultAsync<string, Error> {
  if (env.GITHUB_APP_ID && env.GITHUB_APP_INSTALLATION_ID && env.GITHUB_APP_PRIVATE_KEY) {
    return fetchInstallationToken(
      env.GITHUB_APP_ID,
      env.GITHUB_APP_INSTALLATION_ID,
      env.GITHUB_APP_PRIVATE_KEY,
      fetchFn,
    );
  }

  if (env.GITHUB_TOKEN) {
    return okAsync(env.GITHUB_TOKEN);
  }

  return errAsync(new Error(WORKER_MESSAGES.ENV_INVALID));
}

/**
 * GitHub REST API の workflow_dispatch エンドポイントを叩いて Actions を起動する
 */
export function dispatchWorkflow(env: WorkerEnv, fetchFn: FetchLike = fetch): ResultAsync<void, Error> {
  const url = `${GITHUB_API_BASE}/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/actions/workflows/${env.GITHUB_WORKFLOW_ID}/dispatches`;
  console.log(WORKER_MESSAGES.DISPATCH_START(env.GITHUB_OWNER, env.GITHUB_REPO, env.GITHUB_WORKFLOW_ID));

  return resolveGitHubAuthToken(env, fetchFn).andThen((token) =>
    ResultAsync.fromPromise(
      (async () => {
        const res = await fetchFn(url, {
          method: 'POST',
          headers: buildGitHubHeaders(token),
          body: JSON.stringify({ ref: env.GITHUB_REF }),
        });

        if (!res.ok) {
          const errorText = await res.text();
          throw new Error(WORKER_MESSAGES.DISPATCH_FAILED(res.status, errorText));
        }

        console.log(WORKER_MESSAGES.DISPATCH_SUCCESS);
      })(),
      (error) => (error instanceof Error ? error : new Error(String(error))),
    ),
  );
}

/**
 * 起動失敗時に Discord へアラート通知を送信し、サイレント失敗を防ぐ
 */
export function notifyDispatchError(
  webhookUrl: string,
  detail: string,
  fetchFn: FetchLike = fetch,
): ResultAsync<void, Error> {
  const payload = {
    embeds: [
      {
        title: WORKER_MESSAGES.ERROR_EMBED_TITLE,
        description: `${WORKER_MESSAGES.ERROR_EMBED_DESCRIPTION}\n\`\`\`\n${detail.slice(0, 1500)}\n\`\`\``,
        color: 0xef4444,
      },
    ],
  };

  return ResultAsync.fromPromise(
    (async () => {
      const res = await fetchFn(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        throw new Error(`Discord通知送信エラー (${res.status})`);
      }
    })(),
    (error) => (error instanceof Error ? error : new Error(String(error))),
  );
}
