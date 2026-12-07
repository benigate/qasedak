import { Account, Client, ID, Permission, Query, Role, Storage, TablesDB, Users } from "node-appwrite";
import { createHash, randomInt, randomUUID } from "node:crypto";

const DATABASE_ID = "6b12c83a003a05ee947d";
const USERS = "users";
const DANDELIONS = "dandelions";
const ENCOUNTERS = "encounters";
const CONNECTIONS = "connections";
const BADGES = "badges";
const BLOCKS = "blocks";
const WALLETS = "wallets";
const MATCHING = "matching_profiles";
const MESSAGES = "messages";
const MEDIA = "media";
const INVENTORY = "inventory";
const REWARD_CLAIMS = "reward_claims";
const SECURITY_EVENTS = "security_events";
const SUPPORT_TICKETS = "support_tickets";
const ADULT_GATE_CUTOFF = "2026-12-06T10:31:03.836Z";
const MEDIA_BUCKET = "qasedak-media";
const MEDIA_LIMITS = { photo: 2, audio: 2, voice: 2, video: 1 };
const STARTER_COSMETIC_CATALOG = Object.freeze({
  "avatar:starter": { itemType: "avatar", itemName: "First Dandelion" },
  "frame:dawn": { itemType: "frame", itemName: "Dawn Ring" },
  "frame:ancient": { itemType: "frame", itemName: "Ancient Crest" }
});
const COSMETIC_CATALOG = Object.freeze({
  ...STARTER_COSMETIC_CATALOG,
  "avatar:meadow": { itemType: "avatar", itemName: "Meadow Blossom" },
  "avatar:celestial": { itemType: "avatar", itemName: "Celestial Crown" }
});
const STARTER_BACKGROUND_CATALOG = Object.freeze({
  aurora: "Dream aurora", moon: "Silver moon", forest: "Mystic forest",
  nebula: "Violet nebula", dawn: "First light", ocean: "Quiet ocean"
});
const BACKGROUND_CATALOG = Object.freeze({
  ...STARTER_BACKGROUND_CATALOG, petals: "Petals", nebula: "Royal Nebula"
});
const STARTING_SEEDS = 3;
const ENCOUNTER_HOURS = 48;
const SACRIFICE_HOURS = 24;

const json = (res, data, status = 200) => res.json(data, status);
const pairKey = (a, b) => [a, b].sort().join(":");
const now = () => new Date();
const ageFromBirthDate = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ""))) return null;
  const [year, month, day] = String(value).split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  const today = new Date();
  let age = today.getUTCFullYear() - year;
  if (today.getUTCMonth() < month - 1 || (today.getUTCMonth() === month - 1 && today.getUTCDate() < day)) age--;
  return age;
};
const addHours = (date, hours) => new Date(date.getTime() + hours * 3600000).toISOString();
const isCompatible = (a, b) => {
  const ap = a || {};
  const bp = b || {};
  const aLikesB = ap.interestedGender === "both" || ap.interestedGender === bp.gender;
  const bLikesA = bp.interestedGender === "both" || bp.interestedGender === ap.gender;
  return Boolean(ap.gender && bp.gender && aLikesB && bLikesA);
};

export default async ({ req, res, error }) => {
  const jwt = req.headers["x-appwrite-user-jwt"];
  const key = req.headers["x-appwrite-key"];
  const body = req.bodyJson || (req.bodyRaw ? JSON.parse(req.bodyRaw) : {});
  const action = body.action;
  if (!key) return json(res, { error: "Service is not configured." }, 503);

  const serverClient = new Client()
    .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
    .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
    .setKey(key);
  const tables = new TablesDB(serverClient);
  const storage = new Storage(serverClient);

  try {
    // Username login is the only public action. Verify the password before
    // returning the private email needed by the browser SDK to create a session.
    if (action === "usernameLogin") {
      const username = String(body.username || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!/^[a-z0-9_]{3,30}$/.test(username) || password.length < 8) {
        return json(res, { error: "نام کاربری یا گذرواژه درست نیست." }, 400);
      }
      const matches = await tables.listRows({
        databaseId: DATABASE_ID, tableId: USERS,
        queries: [Query.equal("username", [username]), Query.limit(2)], total: false
      });
      if (matches.rows.length !== 1 || !matches.rows[0].appwriteUserId) {
        return json(res, { error: "نام کاربری یا گذرواژه درست نیست." }, 401);
      }
      const users = new Users(serverClient);
      const appUser = await users.get({ userId: matches.rows[0].appwriteUserId });
      const endpoint = process.env.APPWRITE_FUNCTION_API_ENDPOINT;
      const response = await fetch(endpoint + "/account/sessions/email", {
        method: "POST",
        headers: { "X-Appwrite-Project": process.env.APPWRITE_FUNCTION_PROJECT_ID,
          "Content-Type": "application/json" },
        body: JSON.stringify({ email: appUser.email, password })
      });
      if (!response.ok) {
        return json(res, { error: response.status === 429
          ? "تلاش‌های ورود بیش از حد مجاز است؛ کمی بعد دوباره تلاش کن."
          : "نام کاربری یا گذرواژه درست نیست." }, response.status === 429 ? 429 : 401);
      }
      const session = await response.json();
      if (!session || typeof session !== "object") return json(res, { error: "پاسخ سرویس ورود قابل خواندن نبود." }, 502);
      return json(res, { email: appUser.email });
    }

    if (action === "register") {
      const displayName = String(body.displayName || "").trim().slice(0, 80);
      const username = String(body.username || "").trim().toLowerCase();
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const birthDate = String(body.birthDate || "");
      const age = ageFromBirthDate(birthDate);
      const gender = String(body.gender || "");
      const interestedGender = String(body.interestedGender || "");
      const adultDeclaration = body.adultDeclaration === true;
      if (!Number.isInteger(age) || age < 18 || age > 120) {
        return json(res, { error: "تاریخ تولد معتبر وارد کن؛ ثبت‌نام فقط از ۱۸ سال به بالا ممکن است." }, 400);
      }
      if (!adultDeclaration) {
        return json(res, { error: "لطفاً تیک تأیید ۱۸ سال یا بیشتر را فعال کن." }, 400);
      }
      if (!displayName || !/^[a-z0-9_]{3,30}$/.test(username) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        || password.length < 12 || !gender || !interestedGender || String(body.website || "").trim()) {
        return json(res, { error: "اطلاعات ثبت‌نام کامل یا معتبر نیست." }, 400);
      }
      // Server-side honeypot and rate limits below protect registration without a browser CAPTCHA.
      const registrationNow = new Date();
      const emailHash = createHash("sha256").update(email).digest("hex");
      const forwardedIp = String(req.headers["x-forwarded-for"] || req.headers["x-real-ip"] || "").split(",")[0].trim();
      const rateSubjects = [{ eventType: "register_email", subjectHash: emailHash, maximum: 3, since: new Date(registrationNow.getTime() - 60 * 60 * 1000) }];
      if (forwardedIp) rateSubjects.push({ eventType: "register_ip", subjectHash: createHash("sha256").update(forwardedIp).digest("hex"), maximum: 10, since: new Date(registrationNow.getTime() - 60 * 60 * 1000) });
      for (const subject of rateSubjects) {
        const recent = await tables.listRows({ databaseId: DATABASE_ID, tableId: SECURITY_EVENTS,
          queries: [Query.equal("eventType", [subject.eventType]), Query.equal("subjectHash", [subject.subjectHash]), Query.greaterThan("$createdAt", subject.since.toISOString()), Query.limit(subject.maximum)], total: false });
        if (recent.rows.length >= subject.maximum) return json(res, { error: "تعداد درخواست‌های ثبت‌نام بیش از حد مجاز است؛ یک ساعت دیگر دوباره تلاش کن." }, 429);
      }
      await Promise.all(rateSubjects.map(subject => tables.createRow({ databaseId: DATABASE_ID, tableId: SECURITY_EVENTS, rowId: ID.unique(), data: { eventType: subject.eventType, subjectHash: subject.subjectHash }, permissions: [] })));
      const existing = await tables.listRows({ databaseId: DATABASE_ID, tableId: USERS,
        queries: [Query.equal("username", [username]), Query.limit(1)], total: false });
      if (existing.rows.length) return json(res, { error: "این نام کاربری قبلاً گرفته شده است." }, 409);
      const users = new Users(serverClient);
      let created;
      try {
        created = await users.create({ userId: ID.unique(), email, password, name: displayName });
        await users.updatePrefs({ userId: created.$id, prefs: { birthDate, age, gender, interestedGender, showBiography: true } });
        await tables.createRow({ databaseId: DATABASE_ID, tableId: REWARD_CLAIMS, rowId: ID.unique(),
          data: { userId: created.$id, rewardKey: "account:adult_registration", itemId: "birthdate:" + birthDate,
            source: "server_adult_declaration", status: "declared" }, permissions: [] });
      } catch (e) {
        if (created?.$id) { try { await users.delete({ userId: created.$id }); } catch {} }
        throw e;
      }
      return json(res, { ok: true });
    }

    if (!jwt) return json(res, { error: "Authentication required." }, 401);
    const identityClient = new Client()
      .setEndpoint(process.env.APPWRITE_FUNCTION_API_ENDPOINT)
      .setProject(process.env.APPWRITE_FUNCTION_PROJECT_ID)
      .setJWT(jwt);
    const account = new Account(identityClient);
    const user = await account.get();
    if (!user.emailVerification) return json(res, { error: "Email verification required." }, 403);
    const accountPrefs = await account.getPrefs();
    const eligibilityRows = await tables.listRows({ databaseId: DATABASE_ID, tableId: REWARD_CLAIMS,
      queries: [Query.equal("userId", [user.$id]), Query.equal("rewardKey", ["account:adult_registration"]), Query.limit(1)], total: false });
    let trustedBirthDate = eligibilityRows.rows[0]?.itemId?.startsWith("birthdate:")
      ? eligibilityRows.rows[0].itemId.slice(10) : "";
    if (!trustedBirthDate && new Date(user.$createdAt).getTime() < new Date(ADULT_GATE_CUTOFF).getTime()) {
      trustedBirthDate = String(accountPrefs.birthDate || "");
      const legacyAge = ageFromBirthDate(trustedBirthDate);
      if (!Number.isInteger(legacyAge) || legacyAge < 18 || legacyAge > 120) {
        return json(res, { error: "این حساب اطلاعات سنی معتبر برای استفاده از قاصدک ندارد." }, 403);
      }
      await tables.createRow({ databaseId: DATABASE_ID, tableId: REWARD_CLAIMS, rowId: ID.unique(),
        data: { userId: user.$id, rewardKey: "account:adult_registration", itemId: "birthdate:" + trustedBirthDate,
          source: "legacy_account_migration", status: "verified" }, permissions: [] });
    }
    const trustedAge = ageFromBirthDate(trustedBirthDate);
    if (!Number.isInteger(trustedAge) || trustedAge < 18 || trustedAge > 120) {
      return json(res, { error: "ثبت‌نام و استفاده از قاصدک فقط برای افراد ۱۸ سال به بالا مجاز است." }, 403);
    }
    if (action === "secureProfileRows") {
      const marker = await tables.listRows({ databaseId: DATABASE_ID, tableId: SECURITY_EVENTS,
        queries: [Query.equal("eventType", ["migration_complete"]), Query.equal("subjectHash", ["users_owner_acl_v1"]), Query.limit(1)], total: false });
      if (marker.rows.length) return json(res, { ok: true, alreadySecured: true });
      let cursor = "";
      let secured = 0;
      while (true) {
        const queries = [Query.limit(100)];
        if (cursor) queries.push(Query.cursorAfter(cursor));
        const page = await tables.listRows({ databaseId: DATABASE_ID, tableId: USERS, queries, total: false });
        const rows = page.rows || [];
        for (const row of rows) {
          const ownerId = String(row.appwriteUserId || "");
          if (!ownerId || row.$id !== ownerId) throw new Error("Cannot safely secure profile row " + row.$id + ": owner ID mismatch.");
          await tables.updateRow({ databaseId: DATABASE_ID, tableId: USERS, rowId: row.$id, data: {},
            permissions: [Permission.read(Role.user(ownerId)), Permission.update(Role.user(ownerId)), Permission.delete(Role.user(ownerId))] });
          secured++;
        }
        if (rows.length < 100) break;
        cursor = rows[rows.length - 1].$id;
      }
      try { await tables.createRow({ databaseId: DATABASE_ID, tableId: SECURITY_EVENTS, rowId: ID.unique(),
        data: { eventType: "migration_complete", subjectHash: "users_owner_acl_v1" }, permissions: [] }); }
      catch (e) { if (e?.code !== 409) throw e; }
      return json(res, { ok: true, secured });
    }
    const profile = await getProfile(user.$id);
    const wallet = await getWallet(user.$id);
    let adminGrant = await tables.getRow({ databaseId: DATABASE_ID, tableId: SECURITY_EVENTS,
      rowId: "admin-qasedak-support" }).catch(e => {
        if (e?.code === 404) return null;
        throw e;
      });
    // Admin eligibility is checked against the authenticated user's server-side profile,
    // never against a username supplied by the browser.
    const isNamedSupportAdmin = String(profile.username || "").trim().toLowerCase() === "benyaw67";
    if (isNamedSupportAdmin && (!adminGrant || adminGrant.eventType !== "admin_grant"
        || adminGrant.subjectHash !== user.$id)) {
      const grantData = { eventType: "admin_grant", subjectHash: user.$id };
      if (adminGrant) {
        adminGrant = await tables.updateRow({ databaseId: DATABASE_ID, tableId: SECURITY_EVENTS,
          rowId: "admin-qasedak-support", data: grantData });
      } else {
        try {
          adminGrant = await tables.createRow({ databaseId: DATABASE_ID, tableId: SECURITY_EVENTS,
            rowId: "admin-qasedak-support", data: grantData, permissions: [] });
        } catch (e) {
          if (e?.code !== 409) throw e;
          adminGrant = await tables.getRow({ databaseId: DATABASE_ID, tableId: SECURITY_EVENTS,
            rowId: "admin-qasedak-support" });
        }
      }
    }
    const isSupportAdmin = Boolean(adminGrant && adminGrant.eventType === "admin_grant"
      && adminGrant.subjectHash === user.$id);

    if (action === "supportCreate") {
      const subject = String(body.subject || "").trim().slice(0, 100);
      const message = String(body.message || "").trim().slice(0, 3000);
      if (subject.length < 3 || message.length < 10) {
        return json(res, { error: "موضوع و متن پیام را کامل وارد کن (حداقل ۱۰ نویسه)." }, 400);
      }
      const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const recent = await tables.listRows({ databaseId: DATABASE_ID, tableId: SUPPORT_TICKETS,
        queries: [Query.equal("userId", [user.$id]), Query.greaterThan("$createdAt", since), Query.limit(5)], total: false });
      if ((recent.rows || []).length >= 5) return json(res, { error: "در هر ساعت حداکثر ۵ درخواست پشتیبانی می‌توانی ثبت کنی." }, 429);
      const ticket = await tables.createRow({ databaseId: DATABASE_ID, tableId: SUPPORT_TICKETS, rowId: ID.unique(),
        data: { userId: user.$id, username: String(profile.username || "").slice(0, 30),
          subject, message, status: "open", adminReply: "" }, permissions: [] });
      return json(res, { ok: true, ticketId: ticket.$id });
    }

    if (action === "supportList") {
      const queries = isSupportAdmin
        ? [Query.orderDesc("$createdAt"), Query.limit(100)]
        : [Query.equal("userId", [user.$id]), Query.orderDesc("$createdAt"), Query.limit(50)];
      const result = await tables.listRows({ databaseId: DATABASE_ID, tableId: SUPPORT_TICKETS, queries, total: false });
      const rows = (result.rows || []).map(row => ({
        id: row.$id, username: isSupportAdmin ? row.username : undefined,
        subject: row.subject, message: row.message, status: row.status,
        adminReply: row.adminReply || "", repliedAt: row.repliedAt || "", createdAt: row.$createdAt
      }));
      return json(res, { ok: true, isAdmin: isSupportAdmin, rows });
    }

    if (action === "supportReply") {
      if (!isSupportAdmin) return json(res, { error: "اجازهٔ دسترسی به پنل مدیریت پشتیبانی را نداری." }, 403);
      const ticketId = String(body.ticketId || "");
      const reply = String(body.reply || "").trim().slice(0, 3000);
      if (!ticketId || reply.length < 2) return json(res, { error: "متن پاسخ را وارد کن." }, 400);
      const ticket = await tables.getRow({ databaseId: DATABASE_ID, tableId: SUPPORT_TICKETS, rowId: ticketId });
      const updated = await tables.updateRow({ databaseId: DATABASE_ID, tableId: SUPPORT_TICKETS, rowId: ticketId,
        data: { adminReply: reply, status: "answered", repliedAt: new Date().toISOString() } });
      return json(res, { ok: true, ticketId: updated.$id });
    }

    async function getProfile(userId) {
      return tables.getRow({ databaseId: DATABASE_ID, tableId: USERS, rowId: userId });
    }

    async function getVisibleProfile(userId) {
      const [row, prefs] = await Promise.all([
        getProfile(userId),
        new Users(serverClient).getPrefs({ userId }).catch(() => ({ showBiography: false }))
      ]);
      return { ...row, biography: prefs.showBiography === false ? "" : (row.biography || ""),
        age: prefs.showAge === false ? null : (Number.isFinite(Number(prefs.age)) ? Number(prefs.age) : null),
        profileBackground: Object.hasOwn(BACKGROUND_CATALOG, prefs.profileBackground) ? prefs.profileBackground : "aurora" };
    }

    async function getWallet(userId) {
      try {
        return await tables.getRow({ databaseId: DATABASE_ID, tableId: WALLETS, rowId: userId });
      } catch (e) {
        if (e?.code !== 404) throw e;
        try {
          return await tables.createRow({ databaseId: DATABASE_ID, tableId: WALLETS, rowId: userId,
            data: { userId, seedBalance: STARTING_SEEDS, seedDebt: 0 } });
        } catch (createError) {
          if (createError?.code === 409) return tables.getRow({ databaseId: DATABASE_ID, tableId: WALLETS, rowId: userId });
          throw createError;
        }
      }
    }

    async function syncMatchingProfile(userId, prefs) {
      try {
        return await tables.updateRow({ databaseId: DATABASE_ID, tableId: MATCHING, rowId: userId,
          data: { userId, gender: prefs.gender || "", interestedGender: prefs.interestedGender || "" } });
      } catch (e) {
        if (e?.code !== 404) throw e;
        try {
          return await tables.createRow({ databaseId: DATABASE_ID, tableId: MATCHING, rowId: userId,
            data: { userId, gender: prefs.gender || "", interestedGender: prefs.interestedGender || "" } });
        } catch (createError) {
          if (createError?.code === 409) return tables.updateRow({ databaseId: DATABASE_ID, tableId: MATCHING, rowId: userId,
            data: { gender: prefs.gender || "", interestedGender: prefs.interestedGender || "" } });
          throw createError;
        }
      }
    }

    async function getMatchingProfile(userId) {
      return tables.getRow({ databaseId: DATABASE_ID, tableId: MATCHING, rowId: userId });
    }

    async function runTransaction(operations) {
      const tx = await tables.createTransaction({ ttl: 60 });
      try {
        for (const operation of operations) {
          const args = { ...operation, transactionId: tx.$id };
          if (args.kind === "create") {
            delete args.kind;
            await tables.createRow(args);
          } else if (args.kind === "update") {
            delete args.kind;
            await tables.updateRow(args);
          }
        }
        await tables.updateTransaction({ transactionId: tx.$id, commit: true });
      } catch (e) {
        try { await tables.updateTransaction({ transactionId: tx.$id, rollback: true }); } catch {}
        throw e;
      }
    }

    async function listInventoryRows() {
      return tables.listRows({ databaseId: DATABASE_ID, tableId: INVENTORY,
        queries: [Query.equal("userId", [user.$id]), Query.orderAsc("$createdAt"), Query.limit(200)],
        total: false });
    }

    async function ensureStarterBackgrounds() {
      const current = await listInventoryRows();
      const owned = new Set((current.rows || []).map(row => row.itemId));
      for (const [backgroundId, itemName] of Object.entries(STARTER_BACKGROUND_CATALOG)) {
        const itemId = "background:" + backgroundId;
        if (owned.has(itemId)) continue;
        try {
          await tables.createRow({ databaseId: DATABASE_ID, tableId: INVENTORY, rowId: ID.unique(),
            data: { userId: user.$id, itemId, itemType: "background", itemName,
              source: "starter_grant", status: "owned" }, permissions: [] });
        } catch (e) {
          // The unique (userId, itemId) index protects concurrent first visits.
          if (e?.code !== 409) throw e;
        }
      }
      for (const [itemId, item] of Object.entries(STARTER_COSMETIC_CATALOG)) {
        if (owned.has(itemId)) continue;
        try {
          await tables.createRow({ databaseId: DATABASE_ID, tableId: INVENTORY, rowId: ID.unique(),
            data: { userId: user.$id, itemId, itemType: item.itemType, itemName: item.itemName,
              source: "starter_grant", status: "owned" }, permissions: [] });
        } catch (e) { if (e?.code !== 409) throw e; }
      }
      return listInventoryRows();
    }

    async function getEncounter(encounterId) {
      return tables.getRow({ databaseId: DATABASE_ID, tableId: ENCOUNTERS, rowId: encounterId });
    }

    async function findConnectionForEncounter(encounterId) {
      const found = await tables.listRows({ databaseId: DATABASE_ID, tableId: CONNECTIONS,
        queries: [Query.equal("encounterId", [encounterId]), Query.limit(1)], total: false });
      return found.rows[0] || null;
    }

    function participant(encounter, userId) {
      if (encounter.userAId === userId) return "A";
      if (encounter.userBId === userId) return "B";
      return null;
    }

    async function finishConnection(encounter, walletA, walletB, balancesAfter = null) {
      if (encounter.status === "connected" && encounter.connectionId) {
        return { connected: true, connectionId: encounter.connectionId, alreadyConnected: true };
      }
      const balanceA = balancesAfter?.a ?? Number(walletA.seedBalance || 0);
      const balanceB = balancesAfter?.b ?? Number(walletB.seedBalance || 0);
      if (balanceA < 1 || balanceB < 1) {
        await tables.updateRow({
          databaseId: DATABASE_ID, tableId: ENCOUNTERS, rowId: encounter.$id,
          data: { status: "awaiting_sacrifice" }
        });
        return { connected: false, needsSacrifice: true };
      }
      const connectionId = ID.unique();
      try {
        await runTransaction([
        { kind: "update", databaseId: DATABASE_ID, tableId: WALLETS, rowId: walletA.$id, data: { seedBalance: balanceA - 1 } },
        { kind: "update", databaseId: DATABASE_ID, tableId: WALLETS, rowId: walletB.$id, data: { seedBalance: balanceB - 1 } },
        { kind: "create", databaseId: DATABASE_ID, tableId: CONNECTIONS, rowId: connectionId,
          data: { userAId: encounter.userAId, userBId: encounter.userBId, encounterId: encounter.$id, status: "active" } },
        { kind: "update", databaseId: DATABASE_ID, tableId: ENCOUNTERS, rowId: encounter.$id,
          data: { status: "connected", connectionId, connectedAt: now().toISOString() } },
        { kind: "update", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: encounter.dandelionAId,
          data: { status: "completed", encounterId: encounter.$id } },
        { kind: "update", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: encounter.dandelionBId,
          data: { status: "completed", encounterId: encounter.$id } }
        ]);
      } catch (e) {
        // The unique encounter index is the final concurrency guard. If another
        // simultaneous approval already committed, return that connection and
        // never deduct either wallet a second time.
        if (e?.code === 409) {
          const existing = await findConnectionForEncounter(encounter.$id);
          if (existing) return { connected: true, connectionId: existing.$id, alreadyConnected: true };
        }
        throw e;
      }
      return { connected: true, connectionId };
    }

    async function expireEncounters() {
      // Combine encounter and gift expiry into one bounded query while preserving
      // their independent deadlines.
      const currentTime = now().toISOString();
      const pending = await tables.listRows({
        databaseId: DATABASE_ID, tableId: ENCOUNTERS,
        queries: [
          Query.or([Query.equal("userAId", [user.$id]), Query.equal("userBId", [user.$id])]),
          Query.or([
            Query.and([
              Query.equal("status", ["pending", "awaiting_sacrifice"]),
              Query.lessThan("expiresAt", currentTime)
            ]),
            Query.and([
              Query.equal("status", ["awaiting_sacrifice"]),
              Query.equal("sacrificeStatus", ["pending"]),
              Query.lessThan("sacrificeExpiresAt", currentTime)
            ])
          ]),
          Query.limit(100)
        ],
        total: false
      });
      for (const encounter of pending.rows) {
        const encounterExpired = encounter.expiresAt
          && new Date(encounter.expiresAt).getTime() < Date.now();
        const giftExpired = encounter.status === "awaiting_sacrifice"
          && encounter.sacrificeStatus === "pending"
          && encounter.sacrificeExpiresAt
          && new Date(encounter.sacrificeExpiresAt).getTime() < Date.now();
        if (giftExpired) {
          await tables.updateRow({ databaseId: DATABASE_ID, tableId: ENCOUNTERS, rowId: encounter.$id,
            data: { sacrificeStatus: "expired" } });
        }
        if (encounterExpired) {
          await runTransaction([
            { kind: "update", databaseId: DATABASE_ID, tableId: ENCOUNTERS, rowId: encounter.$id,
              data: { status: "expired" } },
            { kind: "update", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: encounter.dandelionAId,
              data: { status: "traveling", encounterId: "" } },
            { kind: "update", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: encounter.dandelionBId,
              data: { status: "traveling", encounterId: "" } }
          ]);
        }
      }
    }
    async function reconcileQueuedDandelion(prefs) {
      // Both people may already have paid for and released a dandelion while
      // an older terminal encounter prevented pairing. Reconcile that existing
      // queue on state reads; never deduct another seed for already-paid items.
      const mine = await tables.listRows({ databaseId: DATABASE_ID, tableId: DANDELIONS,
        queries: [Query.equal("senderId", [user.$id]), Query.equal("status", ["traveling"]),
          Query.orderAsc("$createdAt"), Query.limit(1)], total: false });
      if (!mine.rows.length) return false;
      const queue = await tables.listRows({ databaseId: DATABASE_ID, tableId: DANDELIONS,
        queries: [Query.equal("status", ["traveling"]), Query.notEqual("senderId", user.$id),
          Query.orderAsc("$createdAt"), Query.limit(100)], total: false });
      for (const candidate of queue.rows) {
        const blocked = await tables.listRows({ databaseId: DATABASE_ID, tableId: BLOCKS,
          queries: [Query.or([
            Query.and([Query.equal("blockerId", [user.$id]), Query.equal("blockedId", [candidate.senderId])]),
            Query.and([Query.equal("blockerId", [candidate.senderId]), Query.equal("blockedId", [user.$id])])
          ]), Query.limit(1)], total: false });
        if (blocked.rows.length) continue;
        const prior = await tables.listRows({ databaseId: DATABASE_ID, tableId: ENCOUNTERS,
          queries: [Query.equal("pairKey", [pairKey(user.$id, candidate.senderId)]), Query.limit(100)], total: false });
        if (prior.rows.some(item => ["pending", "awaiting_sacrifice", "connected"].includes(item.status))) continue;
        let otherPrefs;
        try { otherPrefs = await getMatchingProfile(candidate.senderId); } catch { continue; }
        if (!isCompatible(prefs, otherPrefs)) continue;
        const encounterId = ID.unique();
        const expiry = addHours(now(), ENCOUNTER_HOURS);
        await runTransaction([
          { kind: "update", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: mine.rows[0].$id,
            data: { status: "encounter", encounterId } },
          { kind: "update", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: candidate.$id,
            data: { status: "encounter", encounterId } },
          { kind: "create", databaseId: DATABASE_ID, tableId: ENCOUNTERS, rowId: encounterId,
            data: { pairKey: pairKey(user.$id, candidate.senderId), userAId: user.$id, userBId: candidate.senderId,
              dandelionAId: mine.rows[0].$id, dandelionBId: candidate.$id, status: "pending",
              likedA: false, likedB: false, expiresAt: expiry, sacrificeRequestedBy: "", sacrificeStatus: "" } }
        ]);
        return true;
      }
      return false;
    }

    if (action === "diagnostics") {
      const prefs = await account.getPrefs();
      await syncMatchingProfile(user.$id, prefs);
      const [ownRows, queue, ownMatching] = await Promise.all([
        tables.listRows({ databaseId: DATABASE_ID, tableId: DANDELIONS,
          queries: [Query.equal("senderId", [user.$id]), Query.orderDesc("$createdAt"), Query.limit(30)], total: false }),
        tables.listRows({ databaseId: DATABASE_ID, tableId: DANDELIONS,
          queries: [Query.equal("status", ["traveling"]), Query.notEqual("senderId", user.$id),
            Query.orderAsc("$createdAt"), Query.limit(100)], total: false }),
        getMatchingProfile(user.$id)
      ]);
      let compatible = 0, missingPreferences = 0, blocked = 0, seenBefore = 0;
      for (const row of queue.rows) {
        const otherPrefs = await getMatchingProfile(row.senderId).catch(() => null);
        if (!otherPrefs || !otherPrefs.gender || !otherPrefs.interestedGender) { missingPreferences++; continue; }
        if (!isCompatible(prefs, otherPrefs)) continue;
        const blockRows = await tables.listRows({ databaseId: DATABASE_ID, tableId: BLOCKS,
          queries: [Query.or([
            Query.and([Query.equal("blockerId", [user.$id]), Query.equal("blockedId", [row.senderId])]),
            Query.and([Query.equal("blockerId", [row.senderId]), Query.equal("blockedId", [user.$id])])
          ]), Query.limit(1)], total: false });
        if (blockRows.rows.length) { blocked++; continue; }
        const previous = await tables.listRows({ databaseId: DATABASE_ID, tableId: ENCOUNTERS,
          queries: [Query.equal("pairKey", [pairKey(user.$id, row.senderId)]), Query.limit(100)], total: false });
        // A declined or expired encounter is history, not a permanent ban.
        // Only an active/pending or already connected pair is excluded here;
        // blocks are handled independently above.
        if (previous.rows.some(item => ["pending", "awaiting_sacrifice", "connected"].includes(item.status))) {
          seenBefore++; continue;
        }
        compatible++;
      }
      return json(res, {
        ok: true, diagnostic: true,
        profile: { gender: ownMatching.gender || "", interestedGender: ownMatching.interestedGender || "",
          prefsGender: prefs.gender || "", prefsInterestedGender: prefs.interestedGender || "" },
        walletBalance: Number(wallet.seedBalance || 0),
        ownDandelions: ownRows.rows.map(r => ({ status: r.status, createdAt: r.$createdAt })),
        travelingQueueCount: queue.rows.length,
        compatibleCandidates: compatible, candidatesMissingPreferences: missingPreferences,
        excludedByBlock: blocked, excludedByPreviousEncounter: seenBefore,
        note: "Read-only diagnostic; it does not release a dandelion or deduct seeds."
      });
    }

    if (action === "inventory") {
      const inventory = await ensureStarterBackgrounds();
      const prefs = await account.getPrefs();
      return json(res, { ok: true, items: (inventory.rows || []).map(row => ({
        itemId: row.itemId, itemType: row.itemType, itemName: row.itemName,
        source: row.source, status: row.status, acquiredAt: row.$createdAt
      })), equippedBackground: BACKGROUND_CATALOG[prefs.profileBackground] ? prefs.profileBackground : "aurora",
        equippedAvatar: COSMETIC_CATALOG[prefs.profileAvatarStyle] ? prefs.profileAvatarStyle : null,
        equippedFrame: COSMETIC_CATALOG[prefs.profileFrame] ? prefs.profileFrame : null });
    }

    if (action === "equipBackground") {
      const itemId = String(body.itemId || "");
      const match = /^background:(aurora|moon|forest|nebula|dawn|ocean|petals)$/.exec(itemId);
      if (!match) return json(res, { error: "Unknown background item." }, 400);
      const backgroundId = match[1];
      const inventory = await ensureStarterBackgrounds();
      const isOwned = (inventory.rows || []).some(row =>
        row.itemId === itemId && row.itemType === "background" && row.status === "owned");
      if (!isOwned) return json(res, { error: "This background is not in your inventory." }, 403);
      const prefs = await account.getPrefs();
      await account.updatePrefs({ prefs: { ...prefs, profileBackground: backgroundId } });
      return json(res, { ok: true, profileBackground: backgroundId });
    }

    if (action === "equipCosmetic") {
      const itemId = String(body.itemId || "");
      const item = COSMETIC_CATALOG[itemId];
      if (!item) return json(res, { error: "Unknown cosmetic item." }, 400);
      const inventory = await ensureStarterBackgrounds();
      const isOwned = (inventory.rows || []).some(row => row.itemId === itemId && row.itemType === item.itemType && row.status === "owned");
      if (!isOwned) return json(res, { error: "This item is not in your inventory." }, 403);
      const prefs = await account.getPrefs();
      const field = item.itemType === "avatar" ? "profileAvatarStyle" : "profileFrame";
      await account.updatePrefs({ prefs: { ...prefs, [field]: itemId } });
      return json(res, { ok: true, itemId, itemType: item.itemType });
    }

    if (action === "wheelStatus") {
      const prefs = await account.getPrefs();
      const today = now().toISOString().slice(0, 10);
      const year = today.slice(0, 4);
      const birthday = trustedBirthDate;
      const age = ageFromBirthDate(birthday);
      const accountAgeDays = (now().getTime() - new Date(user.$createdAt).getTime()) / 86400000;
      const eligibleAdult = Number.isInteger(age) && age >= 18 && age <= 120;
      const isBirthday = eligibleAdult && accountAgeDays >= 30 && /^\d{4}-\d{2}-\d{2}$/.test(birthday) && birthday.slice(5) === today.slice(5);
      const [daily, birthdayClaim] = await Promise.all([
        tables.listRows({ databaseId: DATABASE_ID, tableId: REWARD_CLAIMS,
          queries: [Query.equal("userId", [user.$id]), Query.equal("rewardKey", ["wheel:daily:" + today]), Query.limit(1)], total: false }),
        tables.listRows({ databaseId: DATABASE_ID, tableId: REWARD_CLAIMS,
          queries: [Query.equal("userId", [user.$id]), Query.equal("rewardKey", ["wheel:birthday:" + year]), Query.limit(1)], total: false })
      ]);
      return json(res, { dailyAvailable: daily.rows.length === 0,
        birthdayAvailable: Boolean(isBirthday && birthdayClaim.rows.length === 0),
        birthdayConfigured: Boolean(birthday), isBirthday,
        seedBalance: Number(wallet.seedBalance || 0), dailyReset: "UTC" });
    }

    if (action === "spinDailyWheel" || action === "spinBirthdayLegendaryWheel") {
      const today = now().toISOString().slice(0, 10);
      const year = today.slice(0, 4);
      const birthday = trustedBirthDate;
      const age = ageFromBirthDate(birthday);
      const accountAgeDays = (now().getTime() - new Date(user.$createdAt).getTime()) / 86400000;
      const eligibleAdult = Number.isInteger(age) && age >= 18 && age <= 120;
      const isBirthday = eligibleAdult && accountAgeDays >= 30 && /^\d{4}-\d{2}-\d{2}$/.test(birthday) && birthday.slice(5) === today.slice(5);
      const isDaily = action === "spinDailyWheel";
      if (!eligibleAdult) return json(res, { error: "این قابلیت فقط برای افراد ۱۸ سال به بالا فعال است." }, 403);
      if (!isDaily && accountAgeDays < 30) return json(res, { error: "هدیه تولد پس از گذشت ۳۰ روز از ساخت حساب فعال می‌شود." }, 403);
      if (!isDaily && !isBirthday) return json(res, { error: "The birthday Legendary spin is available on your birthday only." }, 403);
      const rewardKey = isDaily ? "wheel:daily:" + today : "wheel:birthday:" + year;
      const previous = await tables.listRows({ databaseId: DATABASE_ID, tableId: REWARD_CLAIMS,
        queries: [Query.equal("userId", [user.$id]), Query.equal("rewardKey", [rewardKey]), Query.limit(1)], total: false });
      if (previous.rows.length) {
        const row = previous.rows[0];
        return json(res, { ok: true, alreadyUsed: true, wheel: isDaily ? "daily" : "legendary",
          prize: row.itemId, seedBalance: Number(wallet.seedBalance || 0) });
      }
      const legendaryPrizes = [
        "dandelions:5", "dandelions:10", "dandelions:20",
        "avatar:celestial", "background:nebula",
        "media_credit:audio:10", "media_credit:photo:10",
        "media_credit:voice:10", "media_credit:video:5"
      ];
      let prize = isDaily
        ? ["dandelions:1","dandelions:2","dandelions:3","avatar:meadow","background:petals","media_bonus:audio","media_bonus:photo","media_bonus:voice","nothing"][randomInt(0, 9)]
        : legendaryPrizes[randomInt(0, legendaryPrizes.length)];
      let prizeAmount = prize.startsWith("dandelions:") ? Number(prize.split(":")[1]) : 0;
      const isCosmeticPrize = ["avatar:meadow","background:petals","avatar:celestial","background:nebula"].includes(prize);
      const inventoryBefore = isCosmeticPrize ? await listInventoryRows() : null;
      if (inventoryBefore && inventoryBefore.rows.some(row => row.itemId === prize && row.status === "owned")) {
        prize = isDaily ? "dandelions:2" : "dandelions:5";
        prizeAmount = isDaily ? 2 : 5;
      }
      const newBalance = Number(wallet.seedBalance || 0) + prizeAmount;
      const claimId = createHash("sha256").update(user.$id + ":" + rewardKey).digest("hex").slice(0, 36);
      const operations = [];
      if (prizeAmount) operations.push({ kind: "update", databaseId: DATABASE_ID, tableId: WALLETS, rowId: wallet.$id, data: { seedBalance: newBalance } });
      operations.push({ kind: "create", databaseId: DATABASE_ID, tableId: REWARD_CLAIMS, rowId: claimId,
        data: { userId: user.$id, rewardKey, itemId: prize,
          source: isDaily ? "daily_wheel" : "birthday_legendary_wheel", status: "awarded" }, permissions: [] });
      if (["avatar:meadow","background:petals","avatar:celestial","background:nebula"].includes(prize)) {
        const isAvatar = prize.startsWith("avatar:");
        const names = { "avatar:meadow": "Meadow Blossom", "background:petals": "Petals",
          "avatar:celestial": "Celestial Crown", "background:nebula": "Royal Nebula" };
        operations.push({ kind: "create", databaseId: DATABASE_ID, tableId: INVENTORY,
          rowId: createHash("sha256").update(user.$id + ":" + prize).digest("hex").slice(0, 36),
          data: { userId: user.$id, itemId: prize, itemType: isAvatar ? "avatar" : "background",
            itemName: names[prize], source: isDaily ? "daily_wheel" : "birthday_legendary_wheel", status: "owned" }, permissions: [] });
      }
      const mediaCreditMatch = /^media_credit:(audio|photo|voice|video):(10|5)$/.exec(prize);
      if (mediaCreditMatch) {
        const mediaType = mediaCreditMatch[1];
        const quantity = Number(mediaCreditMatch[2]);
        for (let unit = 0; unit < quantity; unit++) {
          const creditKey = "wheel:media-credit:" + rewardKey + ":" + mediaType + ":" + unit;
          operations.push({ kind: "create", databaseId: DATABASE_ID, tableId: REWARD_CLAIMS,
            rowId: createHash("sha256").update(user.$id + ":" + creditKey).digest("hex").slice(0, 36),
            data: { userId: user.$id, rewardKey: creditKey, itemId: "media_credit:" + mediaType,
              source: "legendary_wheel_credit", status: "available" }, permissions: [] });
        }
      }
      try {
        await runTransaction(operations);
      } catch (e) {
        const existing = await tables.listRows({ databaseId: DATABASE_ID, tableId: REWARD_CLAIMS,
          queries: [Query.equal("userId", [user.$id]), Query.equal("rewardKey", [rewardKey]), Query.limit(1)], total: false });
        if (existing.rows.length) {
          const freshWallet = await getWallet(user.$id);
          return json(res, { ok: true, alreadyUsed: true, wheel: isDaily ? "daily" : "legendary",
            prize: existing.rows[0].itemId, seedBalance: Number(freshWallet.seedBalance || 0) });
        }
        throw e;
      }
      return json(res, { ok: true, wheel: isDaily ? "daily" : "legendary",
        prize, prizeAmount, seedBalance: newBalance });
    }

    // Expiry maintenance is needed only for encounter workflows. Skip it for
    // inbox, profile, inventory and other unrelated requests to reduce DB load.
    if (["state", "release", "block", "like", "decline", "requestSacrifice", "respondSacrifice"].includes(action)) {
      await expireEncounters();
    }

    if (action === "state") {
      const currentPrefs = await account.getPrefs();
      // Matching preferences are synchronized on release/diagnostics; state reads
      // should remain read-mostly and must not write the same row on every refresh.
      await reconcileQueuedDandelion(currentPrefs);
      const [encounters, connections, flying, badges] = await Promise.all([
        tables.listRows({ databaseId: DATABASE_ID, tableId: ENCOUNTERS,
          queries: [Query.or([Query.equal("userAId", [user.$id]), Query.equal("userBId", [user.$id])]),
            Query.orderDesc("$createdAt"), Query.limit(50)], total: false }),
        tables.listRows({ databaseId: DATABASE_ID, tableId: CONNECTIONS,
          queries: [Query.or([Query.equal("userAId", [user.$id]), Query.equal("userBId", [user.$id])]),
            Query.equal("status", ["active"]), Query.limit(100)], total: false }),
        tables.listRows({ databaseId: DATABASE_ID, tableId: DANDELIONS,
          queries: [Query.equal("senderId", [user.$id]), Query.equal("status", ["traveling"]), Query.limit(100)], total: false }),
        tables.listRows({ databaseId: DATABASE_ID, tableId: BADGES,
          queries: [Query.equal("userId", [user.$id]), Query.limit(100)], total: false })
      ]);
      const connectedProfiles = await Promise.all(connections.rows.map(async connection => {
        const otherId = connection.userAId === user.$id ? connection.userBId : connection.userAId;
        const p = await getVisibleProfile(otherId);
        return { connectionId: connection.$id, userId: otherId, username: p.username,
          displayName: p.displayName, biography: p.biography || "", age: p.age ?? null,
          profileBackground: p.profileBackground || "aurora" };
      }));
      const pending = encounters.rows.filter(e => ["pending", "awaiting_sacrifice"].includes(e.status));
      const encounterProfiles = await Promise.all(pending.map(async e => {
        const otherId = e.userAId === user.$id ? e.userBId : e.userAId;
        const p = await getVisibleProfile(otherId);
        return { encounterId: e.$id, userId: otherId, username: p.username, displayName: p.displayName,
          biography: p.biography || "", age: p.age ?? null, status: e.status, likedByMe: e.userAId === user.$id ? e.likedA : e.likedB,
          likedByThem: e.userAId === user.$id ? e.likedB : e.likedA,
          expiresAt: e.expiresAt, sacrificeRequestedBy: e.sacrificeRequestedBy || "",
          sacrificeStatus: e.sacrificeStatus || "" };
      }));
      return json(res, { seedBalance: Number(wallet.seedBalance || 0), seedDebt: Number(wallet.seedDebt || 0),
        travelingCount: flying.rows.length, encounters: encounterProfiles, connections: connectedProfiles,
        badges: badges.rows.map(b => ({ key: b.badgeKey, earnedAt: b.$createdAt })) });
    }

    if (action === "release") {
      if (Number(wallet.seedBalance || 0) < 1) return json(res, { error: "No dandelions left." }, 409);
      const queue = await tables.listRows({
        databaseId: DATABASE_ID, tableId: DANDELIONS,
        queries: [Query.equal("status", ["traveling"]), Query.notEqual("senderId", user.$id),
          Query.orderAsc("$createdAt"), Query.limit(100)], total: false
      });
      const candidates = [...queue.rows].sort(() => Math.random() - 0.5);
      const currentAccountPrefs = await account.getPrefs();
      await syncMatchingProfile(user.$id, currentAccountPrefs);
      let candidate = null;
      let candidateUser = null;
      let keyForPair = "";
      for (const row of candidates) {
        const candidatePair = pairKey(user.$id, row.senderId);
        const blocked = await tables.listRows({ databaseId: DATABASE_ID, tableId: BLOCKS,
          queries: [Query.or([
            Query.and([Query.equal("blockerId", [user.$id]), Query.equal("blockedId", [row.senderId])]),
            Query.and([Query.equal("blockerId", [row.senderId]), Query.equal("blockedId", [user.$id])])
          ]), Query.limit(1)], total: false });
        if (blocked.rows.length) continue;
        const prior = await tables.listRows({ databaseId: DATABASE_ID, tableId: ENCOUNTERS,
          queries: [Query.equal("pairKey", [candidatePair]), Query.limit(100)], total: false });
        // Permit another encounter after a declined or expired one.
        if (prior.rows.some(item => ["pending", "awaiting_sacrifice", "connected"].includes(item.status))) continue;
        try {
          const otherPrefs = await getMatchingProfile(row.senderId);
          const visibilityPrefs = await new Users(serverClient).getPrefs({ userId: row.senderId }).catch(() => ({ showInDiscovery: false }));
          if (visibilityPrefs.showInDiscovery === false) continue;
          if (!isCompatible(currentAccountPrefs, otherPrefs)) continue;
          candidate = row;
          candidateUser = await getProfile(row.senderId);
          keyForPair = candidatePair;
          break;
        } catch {}
      }
      const dandelionId = ID.unique();
      const encounterId = candidate ? ID.unique() : "";
      const expiry = addHours(now(), ENCOUNTER_HOURS);
      const ops = [
        { kind: "update", databaseId: DATABASE_ID, tableId: WALLETS, rowId: wallet.$id,
          data: { seedBalance: Number(wallet.seedBalance || 0) - 1 } },
        { kind: "create", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: dandelionId,
          data: { senderId: user.$id, status: candidate ? "encounter" : "traveling", encounterId,
            hopCount: 0, lastUserId: "" } }
      ];
      if (candidate) {
        ops.push({ kind: "update", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: candidate.$id,
          data: { status: "encounter", encounterId } });
        ops.push({ kind: "create", databaseId: DATABASE_ID, tableId: ENCOUNTERS, rowId: encounterId,
          data: { pairKey: keyForPair, userAId: user.$id, userBId: candidate.senderId,
            dandelionAId: dandelionId, dandelionBId: candidate.$id, status: "pending",
            likedA: false, likedB: false, expiresAt: expiry, sacrificeRequestedBy: "", sacrificeStatus: "" } });
      }
      await runTransaction(ops);
      return json(res, { ok: true, matched: Boolean(candidate), encounterId: encounterId || null,
        otherUsername: candidateUser ? (await getProfile(candidate.senderId)).username : null,
        seedBalance: Number(wallet.seedBalance || 0) - 1 });
    }

    if (action === "block") {
      const encounter = await getEncounter(body.encounterId);
      const side = participant(encounter, user.$id);
      if (!side || !["pending", "awaiting_sacrifice"].includes(encounter.status)) {
        return json(res, { error: "This encounter is no longer active." }, 409);
      }
      const otherId = side === "A" ? encounter.userBId : encounter.userAId;
      await runTransaction([
        { kind: "create", databaseId: DATABASE_ID, tableId: BLOCKS, rowId: ID.unique(),
          data: { blockerId: user.$id, blockedId: otherId, encounterId: encounter.$id } },
        { kind: "update", databaseId: DATABASE_ID, tableId: ENCOUNTERS, rowId: encounter.$id,
          data: { status: "blocked", declinedBy: user.$id } },
        { kind: "update", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: encounter.dandelionAId,
          data: { status: "traveling", encounterId: "" } },
        { kind: "update", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: encounter.dandelionBId,
          data: { status: "traveling", encounterId: "" } }
      ]);
      return json(res, { ok: true, blocked: true });
    }

    if (action === "like" || action === "decline") {
      const encounter = await getEncounter(body.encounterId);
      const side = participant(encounter, user.$id);
      if (!side || !["pending", "awaiting_sacrifice"].includes(encounter.status)) {
        return json(res, { error: "This encounter is no longer active." }, 409);
      }
      const otherLiked = side === "A" ? encounter.likedB : encounter.likedA;
      if (action === "decline") {
        const charge = otherLiked && Number(wallet.seedBalance || 0) > 0 ? 1 : 0;
        const ops = [
          { kind: "update", databaseId: DATABASE_ID, tableId: ENCOUNTERS, rowId: encounter.$id,
            data: { status: "declined", declinedBy: user.$id } },
          { kind: "update", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: encounter.dandelionAId,
            data: { status: "traveling", encounterId: "" } },
          { kind: "update", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: encounter.dandelionBId,
            data: { status: "traveling", encounterId: "" } }
        ];
        if (charge) ops.push({ kind: "update", databaseId: DATABASE_ID, tableId: WALLETS, rowId: wallet.$id,
          data: { seedBalance: Number(wallet.seedBalance) - 1 } });
        await runTransaction(ops);
        return json(res, { ok: true, declined: true, charged: charge, seedBalance: Number(wallet.seedBalance || 0) - charge });
      }
      const data = side === "A" ? { likedA: true } : { likedB: true };
      await tables.updateRow({ databaseId: DATABASE_ID, tableId: ENCOUNTERS, rowId: encounter.$id, data });
      // Re-read after the write so near-simultaneous likes can complete together.
      const updated = await getEncounter(encounter.$id);
      if (!(updated.likedA && updated.likedB)) return json(res, { ok: true, waiting: true });
      const a = await getWallet(updated.userAId);
      const b = await getWallet(updated.userBId);
      const result = await finishConnection(updated, a, b);
      return json(res, { ok: true, ...result });
    }

    if (action === "requestSacrifice") {
      const encounter = await getEncounter(body.encounterId);
      const side = participant(encounter, user.$id);
      if (!side || !["pending", "awaiting_sacrifice"].includes(encounter.status)) return json(res, { error: "Encounter unavailable." }, 409);
      const likedMe = side === "A" ? encounter.likedA : encounter.likedB;
      const likedOther = side === "A" ? encounter.likedB : encounter.likedA;
      if (!likedMe || !likedOther) return json(res, { error: "Both people must like each other first." }, 409);
      if (Number(wallet.seedBalance || 0) >= 1) return json(res, { error: "You already have enough dandelions." }, 409);
      if (encounter.sacrificeRequestedBy) return json(res, { error: "A sacrifice request was already made for this encounter." }, 409);
      const otherId = side === "A" ? encounter.userBId : encounter.userAId;
      const otherWallet = await getWallet(otherId);
      if (Number(otherWallet.seedBalance || 0) < 2) return json(res, { error: "The other person does not have enough dandelions to gift one and confirm." }, 409);
      await tables.updateRow({ databaseId: DATABASE_ID, tableId: ENCOUNTERS, rowId: encounter.$id,
        data: { status: "awaiting_sacrifice", sacrificeRequestedBy: user.$id,
          sacrificeExpiresAt: addHours(now(), SACRIFICE_HOURS), sacrificeStatus: "pending" } });
      return json(res, { ok: true, requested: true });
    }

    if (action === "respondSacrifice") {
      const encounter = await getEncounter(body.encounterId);
      const side = participant(encounter, user.$id);
      if (!side || encounter.status !== "awaiting_sacrifice" || encounter.sacrificeStatus !== "pending") {
        return json(res, { error: "No active sacrifice request." }, 409);
      }
      if (encounter.sacrificeRequestedBy === user.$id) return json(res, { error: "You cannot answer your own request." }, 403);
      if (now().getTime() > new Date(encounter.sacrificeExpiresAt).getTime()) return json(res, { error: "The sacrifice request has expired." }, 410);
      if (!body.accept) {
        await tables.updateRow({ databaseId: DATABASE_ID, tableId: ENCOUNTERS, rowId: encounter.$id,
          data: { sacrificeStatus: "declined" } });
        return json(res, { ok: true, accepted: false });
      }
      const donor = wallet;
      const receiver = await getWallet(encounter.sacrificeRequestedBy);
      if (Number(donor.seedBalance || 0) < 2) return json(res, { error: "You need at least two dandelions: one to gift and one to confirm." }, 409);
            const donorNewBalance = Number(donor.seedBalance) - 2;
      const receiverNewBalance = Number(receiver.seedBalance || 0);
      const connectionId = ID.unique();
      await runTransaction([
        { kind: "update", databaseId: DATABASE_ID, tableId: WALLETS, rowId: donor.$id,
          data: { seedBalance: donorNewBalance } },
        { kind: "update", databaseId: DATABASE_ID, tableId: WALLETS, rowId: receiver.$id,
          data: { seedBalance: receiverNewBalance } },
        { kind: "create", databaseId: DATABASE_ID, tableId: CONNECTIONS, rowId: connectionId,
          data: { userAId: encounter.userAId, userBId: encounter.userBId, encounterId: encounter.$id, status: "active" } },
        { kind: "update", databaseId: DATABASE_ID, tableId: ENCOUNTERS, rowId: encounter.$id,
          data: { status: "connected", connectionId, sacrificeStatus: "accepted", connectedAt: now().toISOString() } },
        { kind: "update", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: encounter.dandelionAId,
          data: { status: "completed", encounterId: encounter.$id } },
        { kind: "update", databaseId: DATABASE_ID, tableId: DANDELIONS, rowId: encounter.dandelionBId,
          data: { status: "completed", encounterId: encounter.$id } },
        { kind: "create", databaseId: DATABASE_ID, tableId: BADGES, rowId: ID.unique(),
          data: { userId: user.$id, badgeKey: "selfless", encounterId: encounter.$id } }
      ]);
      return json(res, { ok: true, accepted: true, connected: true, seedBalance: donorNewBalance });
    }

    if (action === "reserveMediaUpload") {
      const connectionId = String(body.connectionId || "");
      const mediaType = String(body.mediaType || "");
      const fileName = String(body.fileName || "").slice(0, 255);
      const mimeType = String(body.mimeType || "").split(";")[0].trim().toLowerCase().slice(0, 100);
      const fileSize = Number(body.fileSize || 0);
      const durationSeconds = Number(body.durationSeconds || 0);
      if (!Object.hasOwn(MEDIA_LIMITS, mediaType) || !connectionId || !fileName || !Number.isInteger(fileSize) || fileSize < 1 || fileSize > 50000000) {
        return json(res, { error: "Invalid media upload details. Maximum file size is 50 MB." }, 400);
      }
      const mimeAllowed = mediaType === "photo" ? /^image\/(jpeg|png|webp)$/i.test(mimeType)
        : mediaType === "video" ? /^video\/(mp4|webm|quicktime)$/i.test(mimeType)
        : /^audio\/(mpeg|mp4|ogg|wav|webm|x-wav|aac)$/i.test(mimeType);
      if (!mimeAllowed) return json(res, { error: "Unsupported media format." }, 400);
      if (mediaType === "video" && (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 60)) {
        return json(res, { error: "Videos must be 60 seconds or shorter." }, 400);
      }
      const connection = await tables.getRow({ databaseId: DATABASE_ID, tableId: CONNECTIONS, rowId: connectionId });
      if (connection.status !== "active" || ![connection.userAId, connection.userBId].includes(user.$id)) {
        return json(res, { error: "Media is available only in confirmed conversations." }, 403);
      }
      const today = new Date(); today.setUTCHours(0, 0, 0, 0);
      const usage = await tables.listRows({ databaseId: DATABASE_ID, tableId: MEDIA,
        queries: [Query.equal("ownerId", [user.$id]), Query.greaterThan("$createdAt", today.toISOString()), Query.limit(100)], total: false });
      const reservationExpiry = Date.now() - 30 * 60 * 1000;
      for (const row of usage.rows) {
        if (row.status === "reserved" && new Date(row.$createdAt).getTime() < reservationExpiry) {
          await tables.updateRow({ databaseId: DATABASE_ID, tableId: MEDIA, rowId: row.$id, data: { status: "expired" } });
        }
      }
      const used = usage.rows.filter(row => row.mediaType === mediaType
        && (row.status === "sent" || (row.status === "reserved" && new Date(row.$createdAt).getTime() >= reservationExpiry)));
      const todayKey = "wheel:daily:" + now().toISOString().slice(0, 10);
      const [dailyWheelClaim, creditRows] = await Promise.all([
        tables.listRows({ databaseId: DATABASE_ID, tableId: REWARD_CLAIMS,
          queries: [Query.equal("userId", [user.$id]), Query.equal("rewardKey", [todayKey]), Query.limit(1)], total: false }),
        tables.listRows({ databaseId: DATABASE_ID, tableId: REWARD_CLAIMS,
          queries: [Query.equal("userId", [user.$id]), Query.equal("itemId", ["media_credit:" + mediaType]),
            Query.equal("status", ["available"]), Query.limit(100)], total: false })
      ]);
      const bonus = dailyWheelClaim.rows[0]?.itemId === "media_bonus:" + mediaType ? 1 : 0;
      const credit = creditRows.rows[0] || null;
      const effectiveLimit = MEDIA_LIMITS[mediaType] + bonus;
      if (used.length >= effectiveLimit && !credit) {
        const labels = { photo: "photos", audio: "music/audio files", voice: "voice messages", video: "videos" };
        return json(res, { error: "Daily " + labels[mediaType] + " limit reached (" + effectiveLimit + ")." }, 429);
      }
      const reservationId = ID.unique();
      const uploadOperations = [{ kind: "create", databaseId: DATABASE_ID, tableId: MEDIA, rowId: reservationId,
        data: { ownerId: user.$id, recipientId: connection.userAId === user.$id ? connection.userBId : connection.userAId,
          connectionId, fileId: reservationId, mediaType, mimeType, fileName, fileSize,
          durationSeconds: mediaType === "video" ? durationSeconds : 0, status: "reserved" }, permissions: [] }];
      if (used.length >= effectiveLimit && credit) {
        uploadOperations.push({ kind: "update", databaseId: DATABASE_ID, tableId: REWARD_CLAIMS,
          rowId: credit.$id, data: { status: "consumed" } });
      }
      await runTransaction(uploadOperations);
      const remaining = Math.max(0, effectiveLimit - used.length - 1) + Math.max(0, creditRows.rows.length - (used.length >= effectiveLimit ? 1 : 0));
      return json(res, { ok: true, reservationId, recipientId: connection.userAId === user.$id ? connection.userBId : connection.userAId,
        remaining });
    }

    if (action === "cancelMediaUpload") {
      const reservationId = String(body.reservationId || "");
      const reservation = await tables.getRow({ databaseId: DATABASE_ID, tableId: MEDIA, rowId: reservationId });
      if (reservation.ownerId !== user.$id || reservation.status !== "reserved") return json(res, { error: "Upload reservation unavailable." }, 403);
      await tables.updateRow({ databaseId: DATABASE_ID, tableId: MEDIA, rowId: reservationId, data: { status: "cancelled" } });
      return json(res, { ok: true });
    }

    if (action === "sendMediaMessage") {
      const connectionId = String(body.connectionId || "");
      const reservationId = String(body.reservationId || "");
      const durationSeconds = Number(body.durationSeconds || 0);
      const reservation = await tables.getRow({ databaseId: DATABASE_ID, tableId: MEDIA, rowId: reservationId });
      if (reservation.ownerId !== user.$id || reservation.connectionId !== connectionId || reservation.status !== "reserved") {
        return json(res, { error: "Media reservation is invalid or expired." }, 403);
      }
      const connection = await tables.getRow({ databaseId: DATABASE_ID, tableId: CONNECTIONS, rowId: connectionId });
      if (connection.status !== "active" || ![connection.userAId, connection.userBId].includes(user.$id)) {
        return json(res, { error: "This conversation is no longer active." }, 403);
      }
      if (reservation.mediaType === "video" && (!Number.isInteger(durationSeconds) || durationSeconds < 1 || durationSeconds > 60)) {
        return json(res, { error: "Videos must be 60 seconds or shorter." }, 400);
      }
      const recipientId = connection.userAId === user.$id ? connection.userBId : connection.userAId;
      if (reservation.recipientId !== recipientId) return json(res, { error: "Media recipient mismatch." }, 403);
      const recipientProfile = await getProfile(recipientId);
      // Grant the other participant access from the trusted server SDK.
      await storage.updateFile({
        bucketId: MEDIA_BUCKET,
        fileId: reservation.fileId,
        permissions: [
          Permission.read(Role.user(user.$id)),
          Permission.read(Role.user(recipientId)),
          Permission.delete(Role.user(user.$id))
        ]
      });
      const messageId = ID.unique();
      const label = "[" + reservation.mediaType + "]";
      await runTransaction([
        { kind: "update", databaseId: DATABASE_ID, tableId: MEDIA, rowId: reservationId,
          data: { status: "sent", durationSeconds: reservation.mediaType === "video" ? durationSeconds : reservation.durationSeconds || 0 } },
        { kind: "create", databaseId: DATABASE_ID, tableId: MESSAGES, rowId: messageId,
          data: { senderId: user.$id, receiverId: recipientId, senderUsername: profile.username,
            receiverUsername: recipientProfile.username, body: label, messageLanguage: profile.uiLanguage || "fa",
            status: "sent", messageKind: "media", mediaFileId: reservation.fileId, mediaType: reservation.mediaType,
            mediaName: reservation.fileName, mediaSize: reservation.fileSize, mediaMimeType: reservation.mimeType,
            mediaDuration: reservation.mediaType === "video" ? durationSeconds : reservation.durationSeconds || 0 },
          permissions: [] }
      ]);
      return json(res, { ok: true, messageId });
    }

    if (action === "deleteMessage") {
      const messageId = String(body.messageId || "");
      if (!messageId) return json(res, { error: "Message ID is required." }, 400);
      let message;
      try { message = await tables.getRow({ databaseId: DATABASE_ID, tableId: MESSAGES, rowId: messageId }); }
      catch (e) { if (e?.code === 404) return json(res, { ok: true, alreadyDeleted: true }); throw e; }
      if (![message.senderId, message.receiverId].includes(user.$id)) {
        return json(res, { error: "You are not a participant in this message." }, 403);
      }
      if (message.mediaFileId) {
        try { await storage.deleteFile({ bucketId: MEDIA_BUCKET, fileId: message.mediaFileId }); }
        catch (e) { if (e?.code !== 404) throw e; }
        try { await tables.deleteRow({ databaseId: DATABASE_ID, tableId: MEDIA, rowId: message.mediaFileId }); }
        catch (e) { if (e?.code !== 404) throw e; }
      }
      await tables.deleteRow({ databaseId: DATABASE_ID, tableId: MESSAGES, rowId: messageId });
      return json(res, { ok: true, deletedForBoth: true });
    }

    if (action === "markRead") {
      const connectionId = String(body.connectionId || "");
      if (!connectionId) return json(res, { error: "Choose a conversation." }, 400);
      const connection = await tables.getRow({ databaseId: DATABASE_ID, tableId: CONNECTIONS, rowId: connectionId });
      if (connection.status !== "active" || ![connection.userAId, connection.userBId].includes(user.$id)) {
        return json(res, { error: "Messages are available only between connected people." }, 403);
      }
      const otherId = connection.userAId === user.$id ? connection.userBId : connection.userAId;
      const unread = await tables.listRows({
        databaseId: DATABASE_ID, tableId: MESSAGES,
        queries: [Query.equal("receiverId", [user.$id]), Query.equal("senderId", [otherId]), Query.notEqual("status", ["read"]), Query.limit(100)],
        total: false
      });
      for (const row of unread.rows || []) {
        await tables.updateRow({ databaseId: DATABASE_ID, tableId: MESSAGES, rowId: row.$id, data: { status: "read" } });
      }
      return json(res, { ok: true, markedRead: (unread.rows || []).length });
    }

    if (action === "inbox") {
      const result = await tables.listRows({
        databaseId: DATABASE_ID,
        tableId: MESSAGES,
        queries: [
          Query.or([
            Query.equal("senderId", [user.$id]),
            Query.equal("receiverId", [user.$id])
          ]),
          Query.orderAsc("$createdAt"),
          Query.limit(100)
        ],
        total: false
      });
      const messageRows = result.rows
        .filter(row => row.senderId === user.$id || row.receiverId === user.$id);
      // Media rows are the durable source of truth for uploaded files. Joining
      // them here also repairs older message rows whose media columns were not
      // returned by an earlier schema/deployment version.
      const mediaResult = await tables.listRows({
        databaseId: DATABASE_ID, tableId: MEDIA,
        queries: [Query.or([
          Query.equal("ownerId", [user.$id]),
          Query.equal("recipientId", [user.$id])
        ]), Query.equal("status", ["sent"]), Query.orderAsc("$createdAt"), Query.limit(100)],
        total: false
      });
      const mediaRows = mediaResult.rows || [];
      const usedMedia = new Set();
      const rows = messageRows.map(row => {
        let media = row.mediaFileId
          ? mediaRows.find(item => item.fileId === row.mediaFileId && item.status === "sent")
          : null;
        const marker = /^\\[(photo|video|audio|voice)\\]$/i.exec(String(row.body || "").trim());
        if (!media && marker) {
          const candidates = mediaRows.filter(item => !usedMedia.has(item.$id)
            && item.status === "sent"
            && item.ownerId === row.senderId && item.recipientId === row.receiverId
            && item.mediaType === marker[1].toLowerCase()
            && Math.abs(new Date(item.$createdAt).getTime() - new Date(row.$createdAt).getTime()) < 10 * 60 * 1000);
          candidates.sort((x, y) => Math.abs(new Date(x.$createdAt) - new Date(row.$createdAt))
            - Math.abs(new Date(y.$createdAt) - new Date(row.$createdAt)));
          media = candidates[0] || null;
        }
        if (media) usedMedia.add(media.$id);
        return {
          $id: row.$id, $createdAt: row.$createdAt,
          senderId: row.senderId, receiverId: row.receiverId,
          senderUsername: row.senderUsername, receiverUsername: row.receiverUsername,
          body: row.body, status: row.status || "sent",
          messageKind: row.messageKind || (media ? "media" : "text"),
          mediaFileId: row.mediaFileId || media?.fileId || "",
          mediaType: row.mediaType || media?.mediaType || "",
          mediaName: row.mediaName || media?.fileName || "",
          mediaSize: row.mediaSize || media?.fileSize || 0,
          mediaMimeType: row.mediaMimeType || media?.mimeType || "",
          mediaDuration: row.mediaDuration || media?.durationSeconds || 0
        };
      });
      return json(res, { ok: true, rows });
    }

    if (action === "sendMessage") {
      const connectionId = String(body.connectionId || "");
      const text = String(body.body || "").trim();
      if (!connectionId || !text || text.length > 500) return json(res, { error: "Choose a connection and write a message up to 500 characters." }, 400);
      const connection = await tables.getRow({ databaseId: DATABASE_ID, tableId: CONNECTIONS, rowId: connectionId });
      if (connection.status !== "active" || ![connection.userAId, connection.userBId].includes(user.$id)) {
        return json(res, { error: "Messages are available only between connected people." }, 403);
      }
      const recipientId = connection.userAId === user.$id ? connection.userBId : connection.userAId;
      const recipientProfile = await getProfile(recipientId);
      const message = await tables.createRow({
        databaseId: DATABASE_ID, tableId: MESSAGES, rowId: ID.unique(),
        data: { senderId: user.$id, receiverId: recipientId, senderUsername: profile.username,
          receiverUsername: recipientProfile.username, body: text, messageLanguage: profile.uiLanguage || "fa", status: "sent" },
        permissions: []
      });
      return json(res, { ok: true, messageId: message.$id });
    }

    return json(res, { error: "Unknown action." }, 400);
  } catch (e) {
    error("Qasedak core failed: " + (e?.message || String(e)));
    const message = e?.message || String(e);
    const status = e?.code === 404 ? 404 : e?.code === 409 ? 409 : 500;
    // Return a concise diagnostic to the signed-in caller so operational
    // failures can be identified without exposing credentials or request data.
    const diagnostic = status === 500
      ? ("Core error" + (e?.code ? " (" + e.code + ")" : "") + ": " + message.slice(0, 240))
      : message;
    return json(res, { error: diagnostic }, status);
  }
};
