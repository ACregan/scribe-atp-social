import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { handleClientMetadata } from './routes/clientMetadata.js';
import { handleRecommend, handleRecommendPost } from './routes/recommend.js';
import { handleSubscribe, handleSubscribePost } from './routes/subscribe.js';
import { handleUnsubscribe, handleUnsubscribePost } from './routes/unsubscribe.js';
import { handleShare, handleSharePost } from './routes/share.js';
import { handleInitiate } from './routes/initiate.js';
import { handleCallback } from './routes/callback.js';
import { handleStatus } from './routes/status.js';
import { handleEvents } from './routes/events.js';
import { handleCounts } from './routes/counts.js';
import { handleFollowers } from './routes/followers.js';
import { getSessionId } from './auth.js';
import { verifyFormToken } from './session.js';
import { errorPage } from './views.js';

export const app = new Hono();

// Routes that write to the reader's repo.
const WRITE_PATHS = new Set(['/recommend', '/follow', '/unfollow', '/subscribe', '/unsubscribe', '/share']);

// Cross-site request forgery: a write must come from a confirm page this
// service served. Every form here posts to its own origin, so a cross-site
// POST is refused outright, and a write POST from a signed-in reader must
// carry the page's form token. Without a session the route answers "Session
// not found" and writes nothing.
app.use('*', async (c, next) => {
  if (c.req.method === 'POST') {
    if (c.req.header('sec-fetch-site') === 'cross-site') {
      return c.text('Forbidden', 403);
    }
    if (WRITE_PATHS.has(c.req.path)) {
      const sessionId = getSessionId(c);
      if (sessionId) {
        const body = await c.req.parseBody();
        if (!verifyFormToken(typeof body.csrf === 'string' ? body.csrf : '', sessionId)) {
          return c.html(errorPage('This page has expired. Please close this window and try again.'), 403);
        }
      }
    }
  }
  await next();
  // No page here may be framed by another site (clickjacking).
  c.header('Content-Security-Policy', "frame-ancestors 'none'");
  c.header('X-Frame-Options', 'DENY');
});

app.get('/client-metadata.json', handleClientMetadata);
app.get('/recommend', handleRecommend);
app.post('/recommend', handleRecommendPost);
// /follow and /unfollow are the paths (ADR 0097 decision 12). /subscribe and
// /unsubscribe stay for older SDK versions and DMs already sent.
app.get('/follow', handleSubscribe);
app.post('/follow', handleSubscribePost);
app.get('/unfollow', handleUnsubscribe);
app.post('/unfollow', handleUnsubscribePost);
app.get('/subscribe', handleSubscribe);
app.post('/subscribe', handleSubscribePost);
app.get('/unsubscribe', handleUnsubscribe);
app.post('/unsubscribe', handleUnsubscribePost);
app.get('/share', handleShare);
app.post('/share', handleSharePost);
app.post('/initiate', handleInitiate);
app.get('/callback', handleCallback);

app.get('/status/:token', handleStatus);
app.get('/events', handleEvents);
app.get('/followers', handleFollowers);
// Open to any website (ADR 0097 decision 5): the counts are public totals,
// and /counts is rate-limited per IP.
app.use('/counts', cors({ origin: '*' }));
app.get('/counts', handleCounts);
app.get('/health', (c) => c.json({ ok: true }));
