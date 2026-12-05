(() => {
  const $ = (selector) => document.querySelector(selector);
  const { Client, Account, TablesDB, Functions, ID, Query, Permission, Role } = window.Appwrite;
  const ENDPOINT = 'https://fra.cloud.appwrite.io/v1';
  const PROJECT_ID = '6b12c6680001cabf3bda';
  const DATABASE_ID = '6b12c83a003a05ee947d';
  const USERS_TABLE = 'users';
  const MESSAGES_TABLE = 'messages';

  const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID);
  const account = new Account(client);
  const tables = new TablesDB(client);
  const functions = new Functions(client);
  let currentUser = null;
  let currentProfile = null;
  let language = localStorage.getItem('q_lang') || 'fa';
  let realtimeUnsubscribe = null;
  let wheelRotation = 0;
  const fortunes = [
    'امروز به چیزی که آرامشت را می‌سازد فرصت بده.',
    'یک شروع کوچک می‌تواند مسیر تازه‌ای باز کند.',
    'رازهای خوب برای دل‌های صبور آشکار می‌شوند.',
    'شجاعت همیشه بلند و پرصدا نیست؛ گاهی فقط ادامه دادن است.',
    'امروز نشانه‌ای کوچک را جدی بگیر.',
    'رویاها با قدم‌های کوچک به جهان نزدیک می‌شوند.',
    'نور گاهی از همان جایی می‌آید که انتظارش را نداری.',
    'برای یک اتفاق خوب، جا باز کن.'
  ];

  function setNotice(selector, message, isError = false) {
    const element = $(selector);
    if (!element) return;
    element.textContent = message;
    element.classList.toggle('error', isError);
  }

  function show(view) {
    document.querySelectorAll('.view').forEach((item) => item.classList.toggle('active', item.id === view + 'View'));
    document.querySelectorAll('.bottom-nav button').forEach((button) => button.classList.toggle('selected', button.dataset.view === view));
    if (view === 'messages' && currentUser && currentUser.emailVerification) loadMessages();
  }

  function applyLanguage() {
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'fa' ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-fa]').forEach((element) => {
      element.textContent = element.dataset[language];
    });
    $('#messageInput').placeholder = language === 'fa' ? 'پیامت را اینجا بنویس...' : 'Write your message here...';
    $('#seedCount').textContent = '∞';
    renderMessages([]);
  }

  function explainError(error) {
    const message = String(error?.message || error || '');
    if (/user_already_exists|already exists/i.test(message)) return language === 'fa' ? 'این ایمیل قبلاً ثبت شده؛ وارد حساب شو.' : 'This email is already registered. Please sign in.';
    if (/invalid_credentials|user_invalid_credentials/i.test(message)) return language === 'fa' ? 'ایمیل یا گذرواژه درست نیست.' : 'Email or password is incorrect.';
    if (/password.*(length|short)|user_password_too_short/i.test(message)) return language === 'fa' ? 'گذرواژه باید حداقل ۸ نویسه باشد.' : 'Password must be at least 8 characters.';
    if (/database_not_found|table_not_found|column_not_found/i.test(message)) return language === 'fa' ? 'ساختار پایگاه داده هنوز آماده نیست؛ اجرای راه‌اندازی را بررسی می‌کنم.' : 'The database schema is not ready yet.';
    if (/missing.*permission|not authorized|unauthorized|user_unauthorized/i.test(message)) return language === 'fa' ? 'دسترسی Appwrite کامل تنظیم نشده است؛ باید تنظیمات دسترسی جدول‌ها اصلاح شود.' : 'Appwrite table permissions need configuration.';
    if (/failed to fetch|network/i.test(message)) return language === 'fa' ? 'ارتباط با سرویس برقرار نشد؛ اتصال اینترنت را بررسی کن.' : 'Could not reach the service. Check your connection.';
    return message || (language === 'fa' ? 'خطای نامشخصی رخ داد.' : 'Something went wrong.');
  }

  async function ensureProfile(user, displayName = user.name || 'Qasedak user', username = '') {
    const found = await tables.listRows({
      databaseId: DATABASE_ID,
      tableId: USERS_TABLE,
      queries: [Query.equal('appwriteUserId', [user.$id]), Query.limit(1)]
    });
    if (found.rows.length) return found.rows[0];
    const safeUsername = username || ('user_' + user.$id.slice(0, 8)).toLowerCase();
    return tables.createRow({
      databaseId: DATABASE_ID,
      tableId: USERS_TABLE,
      rowId: user.$id,
      data: {
        appwriteUserId: user.$id,
        displayName: displayName.slice(0, 80),
        username: safeUsername,
        uiLanguage: language,
        biography: ''
      },
      permissions: [
        Permission.read(Role.users()),
        Permission.update(Role.user(user.$id)),
        Permission.delete(Role.user(user.$id))
      ]
    });
  }

  function updateAccountUI() {
    const loggedIn = Boolean(currentUser);
    $('#authForms').classList.toggle('hidden', loggedIn);
    $('#logoutButton').classList.toggle('hidden', !loggedIn);
    $('#verifyButton').classList.toggle('hidden', !loggedIn || Boolean(currentUser.emailVerification));
    $('#bioPanel').classList.toggle('hidden', !loggedIn || !currentProfile);
    if (loggedIn && currentProfile) {
      $('#accountStatus').textContent = !currentUser.emailVerification
        ? (language === 'fa' ? 'حساب ساخته شده؛ برای فعال شدن، ایمیل خود را تأیید کن. پیام‌رسان تا آن زمان غیرفعال است.' : 'Account created. Verify your email to activate it. Messaging is disabled until then.')
        : (language === 'fa' ? 'وارد شدی: ' + currentProfile.displayName + '  ·  نام کاربری: @' + currentProfile.username : 'Signed in: ' + currentProfile.displayName + ' · Username: @' + currentProfile.username);
      $('#accountButton').textContent = '@' + currentProfile.username;
      $('#bioInput').value = currentProfile.biography || '';
      updateBioCount();
    } else {
      $('#bioPanel').classList.add('hidden');
      $('#accountStatus').textContent = language === 'fa' ? 'برای ارسال و دریافت پیام وارد شو یا حساب بساز.' : 'Sign in or create an account to send and receive messages.';
      $('#accountButton').textContent = language === 'fa' ? 'حساب کاربری' : 'Account';
    }
  }


  function countWords(value) {
    return value.trim() ? value.trim().split(/\\s+/u).length : 0;
  }

  function updateBioCount() {
    const count = countWords($('#bioInput').value);
    $('#bioWordCount').textContent = String(count);
    $('#bioWordCount').classList.toggle('error', count > 200);
  }

  async function saveBiography() {
    if (!currentUser || !currentProfile) return;
    const biography = $('#bioInput').value.trim();
    const words = countWords(biography);
    if (words > 200) {
      setNotice('#bioNotice', language === 'fa' ? 'بیوگرافی نباید بیشتر از ۲۰۰ کلمه باشد.' : 'Your biography must be 200 words or fewer.', true);
      return;
    }
    try {
      await tables.updateRow({
        databaseId: DATABASE_ID,
        tableId: USERS_TABLE,
        rowId: currentProfile.$id,
        data: { biography }
      });
      currentProfile = { ...currentProfile, biography };
      setNotice('#bioNotice', language === 'fa' ? 'بیوگرافی ذخیره شد.' : 'Biography saved.');
    } catch (error) {
      setNotice('#bioNotice', explainError(error), true);
    }
  }

  async function refreshSession() {
    try {
      currentUser = await account.get();
      currentProfile = await ensureProfile(currentUser);
      updateAccountUI();
      setupRealtime();
      if (currentUser.emailVerification) await loadMessages();
    } catch {
      currentUser = null;
      currentProfile = null;
      updateAccountUI();
    }
  }

  async function signup() {
    const displayName = $('#displayName').value.trim();
    const username = $('#username').value.trim().toLowerCase();
    const email = $('#emailInput').value.trim().toLowerCase();
    const password = $('#passwordInput').value;
    const age = Number($('#ageInput').value);
    const gender = $('#genderInput').value;
    const interestedGender = $('#interestInput').value;
    if (!displayName || !/^[a-z0-9_]{3,30}$/.test(username) || !email || password.length < 8 || !Number.isInteger(age) || age < 18 || age > 120 || !gender || !interestedGender) {
      setNotice('#authNotice', language === 'fa' ? 'همهٔ فیلدها را کامل کن؛ ثبت‌نام فقط برای افراد ۱۸ سال به بالا است.' : 'Complete all fields. Registration is for adults aged 18 or older only.', true);
      return;
    }
    try {
      setNotice('#authNotice', language === 'fa' ? 'در حال ساخت حساب...' : 'Creating account...');
      const existing = await tables.listRows({
        databaseId: DATABASE_ID,
        tableId: USERS_TABLE,
        queries: [Query.equal('username', [username]), Query.limit(1)]
      });
      if (existing.rows.length) throw new Error(language === 'fa' ? 'این نام کاربری قبلاً گرفته شده است.' : 'That username is already taken.');
      await account.create({ userId: ID.unique(), email, password, name: displayName });
      await account.createEmailPasswordSession({ email, password });
      await account.updatePrefs({ age, gender, interestedGender });
      currentUser = await account.get();
      currentProfile = await ensureProfile(currentUser, displayName, username);
      await account.createVerification({ url: location.origin + location.pathname });
      updateAccountUI();
      setupRealtime();
      setNotice('#authNotice', language === 'fa' ? 'حساب ساخته شد. لینک تأیید به ایمیلت فرستاده شد؛ صندوق ورودی و هرزنامه را بررسی کن.' : 'Account created. A verification link was sent to your email; check your inbox and spam folder.');
    } catch (error) {
      setNotice('#authNotice', explainError(error), true);
    }
  }

  async function login() {
    const email = $('#emailInput').value.trim().toLowerCase();
    const password = $('#passwordInput').value;
    if (!email || !password) {
      setNotice('#authNotice', language === 'fa' ? 'ایمیل و گذرواژه را وارد کن.' : 'Enter your email and password.', true);
      return;
    }
    try {
      setNotice('#authNotice', language === 'fa' ? 'در حال ورود...' : 'Signing in...');
      await account.createEmailPasswordSession({ email, password });
      currentUser = await account.get();
      currentProfile = await ensureProfile(currentUser);
      updateAccountUI();
      if (currentUser.emailVerification) {
        setupRealtime();
        await loadMessages();
        setNotice('#authNotice', language === 'fa' ? 'خوش برگشتی!' : 'Welcome back!');
      } else {
        setNotice('#authNotice', language === 'fa' ? 'ایمیلت هنوز تأیید نشده؛ از دکمهٔ ارسال دوبارهٔ ایمیل تأیید استفاده کن.' : 'Your email is not verified yet. Use Resend verification email.', true);
      }
    } catch (error) {
      setNotice('#authNotice', explainError(error), true);
    }
  }

  async function resendVerification() {
    if (!currentUser) return;
    try {
      await account.createVerification({ url: location.origin + location.pathname });
      setNotice('#authNotice', language === 'fa' ? 'لینک تازهٔ تأیید ایمیل ارسال شد.' : 'A new verification link has been sent.');
    } catch (error) {
      setNotice('#authNotice', explainError(error), true);
    }
  }

  async function processVerificationLink() {
    const params = new URLSearchParams(location.search);
    const userId = params.get('userId');
    const secret = params.get('secret');
    if (!userId || !secret) return;
    try {
      await account.updateVerification({ userId, secret });
      history.replaceState({}, document.title, location.pathname);
      setNotice('#authNotice', language === 'fa' ? 'ایمیل با موفقیت تأیید شد. حالا وارد حساب شو.' : 'Email verified successfully. You can now sign in.');
    } catch (error) {
      setNotice('#authNotice', language === 'fa' ? 'لینک تأیید معتبر نیست یا منقضی شده است. دوباره درخواست لینک بده.' : 'This verification link is invalid or expired. Request a new one.', true);
    }
  }

  async function logout() {
    try {
      await account.deleteSession({ sessionId: 'current' });
    } catch {}
    if (realtimeUnsubscribe) realtimeUnsubscribe();
    realtimeUnsubscribe = null;
    currentUser = null;
    currentProfile = null;
    updateAccountUI();
    renderMessages([]);
    setNotice('#authNotice', language === 'fa' ? 'از حساب خارج شدی.' : 'You have signed out.');
  }

  async function sendMessage() {
    if (!currentUser || !currentProfile) {
      show('account');
      setNotice('#authNotice', language === 'fa' ? 'برای ارسال پیام ابتدا وارد شو.' : 'Please sign in first.');
      return;
    }
    if (!currentUser.emailVerification) {
      show('account');
      setNotice('#authNotice', language === 'fa' ? 'برای فعال شدن پیام‌رسان ابتدا ایمیلت را تأیید کن.' : 'Verify your email to activate messaging.', true);
      return;
    }
    const username = $('#recipientInput').value.trim().toLowerCase();
    const body = $('#messageInput').value.trim();
    if (!/^[a-z0-9_]{3,30}$/.test(username)) {
      setNotice('#sendNotice', language === 'fa' ? 'نام کاربری گیرنده را درست وارد کن.' : 'Enter a valid recipient username.', true);
      return;
    }
    if (!body) {
      setNotice('#sendNotice', language === 'fa' ? 'اول پیامت را بنویس.' : 'Write a message first.', true);
      return;
    }
    if (body.length > 500) return;
    try {
      setNotice('#sendNotice', language === 'fa' ? 'در حال پیدا کردن گیرنده و ارسال...' : 'Finding recipient and sending...');
      const matches = await tables.listRows({
        databaseId: DATABASE_ID,
        tableId: USERS_TABLE,
        queries: [Query.equal('username', [username]), Query.limit(1)]
      });
      const recipient = matches.rows[0];
      if (!recipient) throw new Error(language === 'fa' ? 'این نام کاربری پیدا نشد.' : 'No account found with that username.');
      if (recipient.appwriteUserId === currentUser.$id) throw new Error(language === 'fa' ? 'نمی‌توانی به خودت پیام بفرستی!' : 'You cannot send a message to yourself.');
      await tables.createRow({
        databaseId: DATABASE_ID,
        tableId: MESSAGES_TABLE,
        rowId: ID.unique(),
        data: {
          senderId: currentUser.$id,
          receiverId: recipient.appwriteUserId,
          senderUsername: currentProfile.username,
          receiverUsername: recipient.username,
          body,
          messageLanguage: language,
          status: 'in_transit'
        },
        permissions: [
          Permission.read(Role.user(currentUser.$id)),
          Permission.read(Role.user(recipient.appwriteUserId))
        ]
      });
      $('#messageInput').value = '';
      $('#charCount').textContent = '0';
      setNotice('#sendNotice', language === 'fa' ? 'پیام با موفقیت به قاصدک سپرده شد.' : 'Your message has been sent.');
      await loadMessages();
    } catch (error) {
      setNotice('#sendNotice', explainError(error), true);
    }
  }

  function renderMessages(rows) {
    const list = $('#messageList');
    if (!list) return;
    list.replaceChildren();
    if (!currentUser) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = language === 'fa' ? 'برای دیدن پیام‌ها وارد حساب شو.' : 'Sign in to see your messages.';
      list.append(p);
      return;
    }
    if (!rows.length) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = language === 'fa' ? 'هنوز پیامی نداری. اولین پیام را بفرست.' : 'No messages yet. Send the first one.';
      list.append(p);
      return;
    }
    rows.forEach((message) => {
      const card = document.createElement('article');
      card.className = 'message-card';
      const heading = document.createElement('strong');
      const incoming = message.receiverId === currentUser.$id;
      heading.textContent = incoming
        ? (language === 'fa' ? 'از @' + message.senderUsername : 'From @' + message.senderUsername)
        : (language === 'fa' ? 'به @' + message.receiverUsername : 'To @' + message.receiverUsername);
      const body = document.createElement('p');
      body.textContent = message.body;
      const small = document.createElement('small');
      small.textContent = new Date(message.$createdAt).toLocaleString(language === 'fa' ? 'fa-IR' : 'en');
      card.append(heading, body, small);
      list.append(card);
    });
  }

  async function loadMessages() {
    if (!currentUser) return renderMessages([]);
    try {
      const sessionJwt = await account.createJWT();
      const execution = await functions.createExecution({
        functionId: 'qasedak-inbox',
        body: '',
        async: false,
        headers: { 'x-appwrite-user-jwt': sessionJwt.jwt }
      });
      if (execution.statusCode < 200 || execution.statusCode >= 300) {
        throw new Error('Inbox service returned HTTP ' + execution.statusCode);
      }
      const payload = JSON.parse(execution.responseBody || '{}');
      if (!Array.isArray(payload.rows)) throw new Error(payload.error || 'Invalid inbox response.');
      renderMessages(payload.rows);
    } catch (error) {
      setNotice('#authNotice', explainError(error), true);
    }
  }

  function setupRealtime() {
    if (realtimeUnsubscribe) realtimeUnsubscribe();
    if (!currentUser) return;
    try {
      realtimeUnsubscribe = client.subscribe('tablesdb.' + DATABASE_ID + '.tables.' + MESSAGES_TABLE + '.rows', () => loadMessages());
    } catch (error) {
      console.warn('Realtime subscription unavailable:', error);
    }
  }

  document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => {
    const view = button.dataset.view;
    if ((view === 'send' || view === 'messages') && (!currentUser || !currentUser.emailVerification)) {
      show('account');
      setNotice('#authNotice', !currentUser ? (language === 'fa' ? 'برای استفاده از پیام‌رسان وارد حساب شو.' : 'Sign in to use messaging.') : (language === 'fa' ? 'ابتدا ایمیلت را تأیید کن.' : 'Verify your email first.'), true);
      return;
    }
    show(view);
  }));
  document.querySelectorAll('[data-go]').forEach((button) => button.addEventListener('click', () => show(button.dataset.go)));
  $('#accountButton').addEventListener('click', () => show('account'));
  $('#languageButton').addEventListener('click', () => {
    language = language === 'fa' ? 'en' : 'fa';
    localStorage.setItem('q_lang', language);
    applyLanguage();
    updateAccountUI();
  });
  $('#signupButton').addEventListener('click', signup);
  $('#loginButton').addEventListener('click', login);
  $('#logoutButton').addEventListener('click', logout);
  $('#verifyButton').addEventListener('click', resendVerification);
  $('#bioInput').addEventListener('input', updateBioCount);
  $('#saveBioButton').addEventListener('click', saveBiography);
  $('#sendButton').addEventListener('click', sendMessage);
  $('#messageInput').addEventListener('input', (event) => { $('#charCount').textContent = event.target.value.length; });
  $('#seedCount').textContent = '∞';
  $('#spinButton').addEventListener('click', () => {
    const wheel = $('#fortuneWheel');
    const index = Math.floor(Math.random() * fortunes.length);
    wheelRotation += 1440 + (index * 45) + (Math.random() * 20 - 10);
    wheel.style.transform = 'rotate(' + wheelRotation + 'deg)';
    $('#wheelResult').textContent = language === 'fa' ? 'پیام امروزت: ' + fortunes[index] : 'Your message: ' + fortunes[index];
  });

  applyLanguage();
  updateAccountUI();
  processVerificationLink();
  refreshSession();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
  }
})();
