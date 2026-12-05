import { Client, TablesDB, Query } from "node-appwrite";

const DATABASE_ID = "6b12c83a003a05ee947d";
const MESSAGES_TABLE = "messages";

export default async ({ req, res, error }) => {
  const userJwt = req.headers["x-appwrite-user-jwt"];
  const ephemeralKey = req.headers["x-appwrite-key"];

  if (!userJwt || !ephemeralKey) {
    return res.json({ error: "Authentication required." }, 401);
  }

  try {
    // Validate the session JWT and derive identity only from Appwrite.
    const identityClient = new Client()
      .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
      .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
      .setJWT(userJwt);

    const { Account } = await import("node-appwrite");
    const user = await new Account(identityClient).get();
    if (!user.emailVerification) {
      return res.json({ error: "Email verification required." }, 403);
    }

    // Use the function's narrowly-scoped ephemeral key only after identity
    // validation. Never accept a user ID from the request body.
    const privilegedClient = new Client()
      .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
      .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
      .setKey(ephemeralKey);

    const tablesDB = new TablesDB(privilegedClient);
    const result = await tablesDB.listRows({
      databaseId: DATABASE_ID,
      tableId: MESSAGES_TABLE,
      queries: [
        Query.or([
          Query.equal("senderId", [user.$id]),
          Query.equal("receiverId", [user.$id])
        ]),
        Query.orderDesc("$createdAt"),
        Query.limit(100)
      ],
      total: false
    });

    // Return only the fields the inbox UI needs; do not leak future columns.
    const rows = result.rows
      .filter(row => row.senderId === user.$id || row.receiverId === user.$id)
      .map(row => ({
        $id: row.$id,
        $createdAt: row.$createdAt,
        senderId: row.senderId,
        receiverId: row.receiverId,
        senderUsername: row.senderUsername,
        receiverUsername: row.receiverUsername,
        body: row.body
      }));

    return res.json({ rows });
  } catch (e) {
    error("Inbox request failed: " + (e?.message || String(e)));
    return res.json({ error: "Could not load messages." }, 500);
  }
};
