const fs = require('fs');
const http = require('http');
const path = require('path');
const { google } = require('googleapis');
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
  const client = new google.auth.OAuth2(creds.client_id, creds.client_secret, REDIRECT_URI);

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

async function getCalendarEvents() {
  const status = getAuthStatus();
  if (status !== 'connected') return { status, items: [] };

  const auth = createOAuthClient();
  const calendar = google.calendar({ version: 'v3', auth });
  const now = new Date();
  const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const res = await calendar.events.list({
    calendarId: 'primary',
    timeMin: now.toISOString(),
    timeMax: nextWeek.toISOString(),
    maxResults: 10,
    singleEvents: true,
    orderBy: 'startTime'
  });

  const items = (res.data.items || []).map((ev) => ({
    title: ev.summary || '(No title)',
    start: ev.start?.dateTime || ev.start?.date || ''
  }));
  return { status: 'ok', items };
}

async function getTasks(requestedListId) {
  const status = getAuthStatus();
  if (status !== 'connected') return { status, lists: [], activeListId: null, items: [] };

  const auth = createOAuthClient();
  const tasksApi = google.tasks({ version: 'v1', auth });
  const listsRes = await tasksApi.tasklists.list({ maxResults: 20 });
  const lists = (listsRes.data.items || []).map((l) => ({ id: l.id, title: l.title }));

  const activeListId =
    (requestedListId && lists.some((l) => l.id === requestedListId) ? requestedListId : null) ||
    lists[0]?.id ||
    '@default';

  const res = await tasksApi.tasks.list({
    tasklist: activeListId,
    showCompleted: false,
    maxResults: 20
  });

  const items = (res.data.items || []).map((t) => ({
    id: t.id,
    listId: activeListId,
    title: t.title || '(Untitled)'
  }));

  return { status: 'ok', lists, activeListId, items };
}

async function completeTask(listId, taskId) {
  const auth = createOAuthClient();
  const tasksApi = google.tasks({ version: 'v1', auth });
  await tasksApi.tasks.patch({
    tasklist: listId,
    task: taskId,
    requestBody: { status: 'completed' }
  });
  return getTasks(listId);
}

async function addTask(listId, title) {
  const auth = createOAuthClient();
  const tasksApi = google.tasks({ version: 'v1', auth });
  await tasksApi.tasks.insert({
    tasklist: listId || '@default',
    requestBody: { title }
  });
  return getTasks(listId);
}

module.exports = { getAuthStatus, signIn, signOut, getCalendarEvents, getTasks, completeTask, addTask };