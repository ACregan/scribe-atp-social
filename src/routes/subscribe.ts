import type { Context } from 'hono';
import { Agent } from '@atproto/api';
import { getSessionDid, formTokenFor } from '../auth.js';
import { followedPublication } from '../utils/graphRecords.js';
import { websiteMatches } from '../websiteCheck.js';
import { oauthClient } from '../oauth.js';
import { completionTokens, actionEvents } from '../db.js';
import { handleForm, confirmPage, alreadyActioned, successPage, errorPage } from '../views.js';

async function getAgentAndHandle(did: string): Promise<{ agent: Agent; handle: string } | null> {
  try {
    const session = await oauthClient.restore(did);
    const agent = new Agent(session);
    const desc = await agent.com.atproto.repo.describeRepo({ repo: did });
    return { agent, handle: desc.data.handle };
  } catch {
    return null;
  }
}

async function hasExistingSubscription(agent: Agent, did: string, publicationUri: string): Promise<boolean> {
  try {
    let cursor: string | undefined;
    do {
      const res = await agent.com.atproto.repo.listRecords({
        repo: did,
        collection: 'site.standard.graph.subscription',
        limit: 100,
        cursor,
      });
      if (res.data.records.some((r) => followedPublication(r.value) === publicationUri)) {
        return true;
      }
      cursor = res.data.cursor;
    } while (cursor);
    return false;
  } catch {
    return false;
  }
}

export async function handleSubscribe(c: Context) {
  const publicationUri = c.req.query('publication') ?? '';
  const origin = c.req.query('origin') ?? '';
  const title = c.req.query('title') ?? '';
  const token = c.req.query('token') || undefined;

  if (!await websiteMatches({ origin, publicationUri })) {
    return c.text("This button isn't on its Publication's website.", 403);
  }
  if (!publicationUri.startsWith('at://')) {
    return c.text('Invalid publication URI', 400);
  }

  const did = await getSessionDid(c);

  if (!did) {
    return c.html(
      handleForm({
        heading: title ? `Follow ${title}` : 'Follow',
        subtitle: 'Sign in with your Bluesky account to follow.',
        action: 'subscribe',
        uri: publicationUri,
        origin,
        title,
        token,
      })
    );
  }

  const result = await getAgentAndHandle(did);
  if (!result) {
    c.header('Set-Cookie', `scribe_session=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Lax`);
    return c.html(
      handleForm({
        heading: title ? `Follow ${title}` : 'Follow',
        subtitle: 'Sign in with your Bluesky account to follow.',
        action: 'subscribe',
        uri: publicationUri,
        origin,
        title,
        token,
        error: 'Your session expired. Please sign in again.',
      })
    );
  }

  const { agent, handle } = result;

  if (await hasExistingSubscription(agent, did, publicationUri)) {
    if (token) await completionTokens.store(token, 'subscribe');
    return c.html(alreadyActioned({ action: 'subscribe', title, origin }));
  }

  return c.html(confirmPage({ action: 'subscribe', handle, uri: publicationUri, origin, title, token, csrf: formTokenFor(c) }));
}

export async function handleSubscribePost(c: Context) {
  const body = await c.req.parseBody();
  const publicationUri = (body.publication as string) ?? '';
  const origin = (body.origin as string) ?? '';
  const token = (body.token as string) || undefined;

  if (!await websiteMatches({ origin, publicationUri })) {
    return c.text("This button isn't on its Publication's website.", 403);
  }
  if (!publicationUri.startsWith('at://')) {
    return c.text('Invalid publication URI', 400);
  }

  const did = await getSessionDid(c);
  if (!did) {
    return c.html(errorPage('Session not found. Please close this window and try again.'));
  }

  const result = await getAgentAndHandle(did);
  if (!result) {
    return c.html(errorPage('Session expired. Please close this window and try again.'));
  }

  const { agent } = result;

  if (await hasExistingSubscription(agent, did, publicationUri)) {
    if (token) await completionTokens.store(token, 'subscribe');
    return c.html(alreadyActioned({ action: 'subscribe', title: '', origin }));
  }

  try {
    await agent.com.atproto.repo.createRecord({
      repo: did,
      collection: 'site.standard.graph.subscription',
      record: {
        $type: 'site.standard.graph.subscription',
        publication: publicationUri,
        createdAt: new Date().toISOString(),
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return c.html(errorPage(`Could not create record: ${message}`));
  }

  await actionEvents.log({ actionType: 'subscribe', publicationUri, origin, did });
  if (token) await completionTokens.store(token, 'subscribe');

  return c.html(successPage({ action: 'subscribe', origin }));
}
