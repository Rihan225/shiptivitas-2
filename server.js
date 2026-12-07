import express from 'express';
import Database from 'better-sqlite3';

const app = express();
app.use(express.json());

const db = new Database('./clients.db');
const VALID_STATUSES = ['backlog', 'in-progress', 'complete'];
const getAllClients = () => db.prepare(
  `SELECT * FROM clients
   ORDER BY CASE status
     WHEN 'backlog' THEN 0
     WHEN 'in-progress' THEN 1
     WHEN 'complete' THEN 2
     ELSE 3 END, priority ASC, id ASC`
).all();

/**
 * Move a client to a lane/priority, shifting other clients to keep
 * priorities unique, contiguous and 1-based in each affected lane.
 * All updates are atomic: a failed statement rolls back the whole move.
 */
const moveClient = db.transaction((clientId, requestedStatus, requestedPriority) => {
  const all = getAllClients();
  const moving = all.find(client => client.id === clientId);
  if (!moving) throw new Error('Client not found');

  const oldStatus = moving.status;
  const newStatus = requestedStatus === undefined ? oldStatus : requestedStatus;
  const remaining = all.filter(client => client.id !== clientId);
  const destination = remaining.filter(client => client.status === newStatus);

  let insertAt;
  if (requestedPriority !== undefined) {
    insertAt = Math.min(requestedPriority - 1, destination.length);
  } else if (newStatus === oldStatus) {
    // A status-only no-op (or an empty body) must not change the order.
    insertAt = all.filter(client => client.status === oldStatus)
      .findIndex(client => client.id === clientId);
  } else {
    // Without a priority, put a cross-lane move at the bottom.
    insertAt = destination.length;
  }
  destination.splice(insertAt, 0, { ...moving, status: newStatus });

  const update = db.prepare('UPDATE clients SET status = ?, priority = ? WHERE id = ?');
  for (const status of new Set([oldStatus, newStatus])) {
    const lane = status === newStatus
      ? destination
      : remaining.filter(client => client.status === status);
    lane.forEach((client, index) => update.run(status, index + 1, client.id));
  }
  return getAllClients();
});

app.get('/', (req, res) => res.status(200).json({
  message: 'SHIPTIVITY API. Read documentation to see API docs',
}));

app.get('/api/v1/clients', (req, res) => {
  const { status } = req.query;
  if (status !== undefined && !VALID_STATUSES.includes(status)) {
    return res.status(400).json({
      message: 'Invalid status provided.',
      long_message: 'Status must be backlog, in-progress, or complete.',
    });
  }
  const clients = getAllClients();
  return res.status(200).json(status === undefined
    ? clients : clients.filter(client => client.status === status));
});

app.get('/api/v1/clients/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ message: 'Invalid id provided.' });
  }
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
  if (!client) return res.status(404).json({ message: 'Client not found.' });
  return res.status(200).json(client);
});

app.put('/api/v1/clients/:id', (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    return res.status(400).json({ message: 'Invalid id provided.' });
  }
  if (!db.prepare('SELECT id FROM clients WHERE id = ?').get(id)) {
    return res.status(404).json({ message: 'Client not found.' });
  }
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return res.status(400).json({ message: 'A JSON object is required.' });
  }
  const { status, priority } = body;
  if (status !== undefined && !VALID_STATUSES.includes(status)) {
    return res.status(400).json({
      message: 'Invalid status provided.',
      long_message: 'Status must be backlog, in-progress, or complete.',
    });
  }
  if (priority !== undefined && (!Number.isSafeInteger(priority) || priority < 1)) {
    return res.status(400).json({
      message: 'Invalid priority provided.',
      long_message: 'Priority must be a positive integer.',
    });
  }
  try {
    return res.status(200).json(moveClient(id, status, priority));
  } catch (error) {
    console.error('Could not save client movement:', error);
    return res.status(500).json({ message: 'Could not save client movement.' });
  }
});

const server = app.listen(3001, () => console.log('app running on port 3001'));
const shutdown = () => server.close(() => {
  db.close();
  process.exit(0);
});
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
