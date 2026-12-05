import { Client, Query, TablesDB, Users } from "node-appwrite";

const DATABASE_ID = "6b12c83a003a05ee947d";
const USERS_TABLE = "users";
const json = (res, body, status = 200) => res.json(body, status);

export default async ({ req, res, error }) => {
  try {
    const body = req.bodyJson || (req.bodyRaw ? JSON.parse(req.bodyRaw) : {});
    const username = String(body.username || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!/^[a-z0-9_]{3,30}$/.test(username) || password.length < 8) {
      return json(res, { error: "نام کاربری یا گذرواژه درست نیست." }, 400);
    }

    const key = req.headers["x-appwrite-key"];
    if (!key) return json(res, { error: "Login service is not configured." }, 503);
    const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
    const projectId = process.env.APPWRITE_FUNCTION_PROJECT_ID;
    const adminClient = new Client().setEndpoint(endpoint).setProject(projectId).setKey(key);
    const tables = new TablesDB(adminClient);
    const users = new Users(adminClient);

    const matches = await tables.listRows({
      databaseId: DATABASE_ID,
      tableId: USERS_TABLE,
      queries: [Query.equal("username", [username]), Query.limit(2)],
      total: false
    });
    if (matches.rows.length !== 1) {
      return json(res, { error: "نام کاربری یا گذرواژه درست نیست." }, 401);
    }

    const appUser = await users.get({ userId: matches.rows[0].appwriteUserId });
    const response = await fetch(endpoint + "/account/sessions/email", {
      method: "POST",
      headers: {
        "X-Appwrite-Project": projectId,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ email: appUser.email, password })
    });
    const session = await response.json();
    if (!response.ok) {
      return json(res, { error: response.status === 401
        ? "نام کاربری یا گذرواژه درست نیست."
        : "ورود انجام نشد؛ دوباره تلاش کن." }, response.status === 429 ? 429 : 401);
    }
    // Appwrite may omit optional session fields in some API responses.
    // A successful HTTP response is sufficient proof that the credentials were accepted.
    if (!session || typeof session !== "object") {
      return json(res, { error: "پاسخ سرویس ورود قابل خواندن نبود." }, 502);
    }
    // The server verifies the supplied password first. Return the email only
    // after successful authentication so the browser SDK can establish its
    // own persistent session and cookie.
    return json(res, { email: appUser.email });
  } catch (e) {
    error("Username login failed: " + (e?.message || String(e)));
    return json(res, { error: "ورود انجام نشد؛ نام کاربری و گذرواژه را بررسی کن." }, 500);
  }
};
