import { Account, Client, Query, TablesDB } from 'node-appwrite';

const ENDPOINT = 'https://fra.cloud.appwrite.io/v1';
const DATABASE_ID = '6b12c83a003a05ee947d';
const MESSAGES_TABLE = 'messages';

export default async ({ req, res, error }) => {
  const userJwt = req.headers['x-appwrite-user-jwt'];
  const ephemeralKey = req.headers['x-appwrite-key'];

  if (!userJwt || !ephemeralKey) {
    return res.json({ error: 'Authentication required.' }, 401);
  }

  try {
    // Validate the caller's JWT and derive identity from Appwrite, never from input.
    const userClient = new Client()
      .setEndpoint(ENDPOINT)
      .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
      .setJWT(userJwt);
    const user = await new Account(userClient).get();

    // The function's ephemeral key has only rows.read scope. It is never sent to the browser.
    const dataClient = new Client()
      .setEndpoint(ENDPOINT)
      .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
      .setKey(ephemeralKey);
    const tables = new TablesDB(dataClient);

    const [sent, received] = await Promise.all([
      tables.listRows({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE,
        queries: [Query.equal('senderId', [user.$id]), Query.orderDesc('$createdAt'), Query.limit(100)],
        total: false
      }),
      tables.listRows({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE,
        queries: [Query.equal('receiverId', [user.$id]), Query.orderDesc('$createdAt'), Query.limit(100)],
        total: false
      })
    ]);

    const unique = new Map();
    for (const row of [...sent.rows, ...received.rows]) {
      // Defense in depth: never return a row unless the authenticated user is a participant.
      if (row.senderId === user.$id || row.receiverId === user.$id) {
        unique.set(row.$id, {
          $id: row.$id,
          $createdAt: row.$createdAt,
          senderId: row.senderId,
          receiverId: row.receiverId,
          senderUsername: row.senderUsername,
          receiverUsername: row.receiverUsername,
          body: row.body
        });
      }
    }

    const rows = [...unique.values()]
      .sort((a, b) => new Date(b.$createdAt) - new Date(a.$createdAt))
      .slice(0, 100);

    return res.json({ rows });
  } catch (e) {
    error('Inbox request failed: ' + (e?.message || String(e)));
    return res.json({ error: 'Could not load inbox.' }, 500);
  }
};
