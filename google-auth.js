const fs = require('fs');
const http = require('http');
const path = require('path');
const { OAuth2Client } = require('google-auth-library');
const { app, shell } = require('electron');

const SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/tasks'
];
const REDIRECT_URI = 'http://127.0.0.1:42813/callback';

function getCredentialsPath() {
  return path.join(__dirname, 'google-credentials.json');
}

function getTokenPath() {
  return path.join(app.getPath('userData'), 'google-token.json');
}

function createOAuthClient() {
  const credPath = getCredentialsPath();
  if (!fs.existsSync(credPath)) return null;
  const raw = JSON.parse(fs.readFileSync(credPath, 'utf8'));
  const creds = raw.installed || raw.web;
  const client = new OAuth2Client(creds.client_id, creds.client_secret, REDIRECT_URI);

  const tokenPath = getTokenPath();
  if (fs.existsSync(tokenPath)) {
    client.setCredentials(JSON.parse(fs.readFileSync(tokenPath, 'utf8')));
  }

  client.on('tokens', (tokens) => {
    const existing = fs.existsSync(tokenPath) ? JSON.parse(fs.readFileSync(tokenPath, 'utf8')) : {};
    fs.writeFileSync(tokenPath, JSON.stringify({ ...existing, ...tokens }, null, 2));
  });

  return client;
}

function getAuthStatus() {
  if (!fs.existsSync(getCredentialsPath())) return 'no-credentials';
  return fs.existsSync(getTokenPath()) ? 'connected' : 'signed-out';
}

function signOut() {
  const tokenPath = getTokenPath();
  if (fs.existsSync(tokenPath)) fs.unlinkSync(tokenPath);
  return 'signed-out';
}

function signIn() {
  return new Promise((resolve, reject) => {
    const client = createOAuthClient();
    if (!client) return reject(new Error('Missing google-credentials.json'));

    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url, REDIRECT_URI);
        if (url.pathname !== '/callback') return;
        const code = url.searchParams.get('code');
        if (!code) throw new Error('No code received');

        const { tokens } = await client.getToken(code);
        fs.writeFileSync(getTokenPath(), JSON.stringify(tokens, null, 2));

        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<h2 style="font-family:sans-serif;text-align:center;margin-top:60px;">Connected! You can close this tab and return to your widgets.</h2>');
        server.close();
        resolve(true);
      } catch (err) {
        res.writeHead(500);
        res.end('Sign-in failed. Please try again.');
        server.close();
        reject(err);
      }
    });

    server.listen(42813, '127.0.0.1', () => {
      const authUrl = client.generateAuthUrl({
        access_type: 'offline',
        prompt: 'consent',
        scope: SCOPES
      });
      shell.openExternal(authUrl);
    });
  });
}

async function googleFetch(url, options = {}) {
  const auth = createOAuthClient();
  if (!auth) return { expired: true };
  try {
    const { token } = await auth.getAccessToken();
    const res = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    if (res.status === 401) {
      signOut();
      return { expired: true };
    }
    return { ok: res.ok, data: await res.json() };
  } catch (err) {
    // Gracefully clear expired 7-day Google test tokens without throwing errors
    if (/invalid_grant|expired|revoked/i.test(String(err?.message || err))) {
      signOut();
      return { expired: true };
    }
    return { ok: false, data: {} };
  }
}

async function getCalendarEvents() {
  const status = getAuthStatus();
  if (status !== 'connected') return { status, items: [] };

  const now = new Date();
  const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const url =
    `https://www.googleapis.com/calendar/v3/calendars/primary/events` +
    `?timeMin=${encodeURIComponent(now.toISOString())}` +
    `&timeMax=${encodeURIComponent(nextWeek.toISOString())}` +
    `&maxResults=10&singleEvents=true&orderBy=startTime`;

  const res = await googleFetch(url);
  if (res.expired) return { status: 'signed-out', items: [] };

  const items = (res.data?.items || []).map((ev) => ({
    title: ev.summary || '(No title)',
    start: ev.start?.dateTime || ev.start?.date || ''
  }));
  return { status: 'ok', items };
}

async function getTasks(requestedListId) {
  const status = getAuthStatus();
  if (status !== 'connected') return { status, lists: [], activeListId: null, items: [] };

  const listsRes = await googleFetch('https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=20');
  if (listsRes.expired) return { status: 'signed-out', lists: [], activeListId: null, items: [] };

  const lists = (listsRes.data?.items || []).map((l) => ({ id: l.id, title: l.title }));
  const activeListId =
    (requestedListId && lists.some((l) => l.id === requestedListId) ? requestedListId : null) ||
    lists[0]?.id ||
    '@default';

  const res = await googleFetch(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(activeListId)}/tasks?showCompleted=false&maxResults=20`
  );
  if (res.expired) return { status: 'signed-out', lists: [], activeListId: null, items: [] };

  const items = (res.data?.items || []).map((t) => ({
    id: t.id,
    listId: activeListId,
    title: t.title || '(Untitled)'
  }));
  return { status: 'ok', lists, activeListId, items };
}

async function completeTask(listId, taskId) {
  await googleFetch(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
    { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) }
  );
  return getTasks(listId);
}

async function addTask(listId, title) {
  await googleFetch(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(listId || '@default')}/tasks`,
    { method: 'POST', body: JSON.stringify({ title }) }
  );
  return getTasks(listId);
}

module.exports = { getAuthStatus, signIn, signOut, getCalendarEvents, getTasks, completeTask, addTask };