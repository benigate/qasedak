(() => {
  const $ = (selector) => document.querySelector(selector);
  const { Client, Account, TablesDB, Functions, Storage, ID, Query, Permission, Role } = window.Appwrite;
  const ENDPOINT = 'https://fra.cloud.appwrite.io/v1';
  const PROJECT_ID = '6b12c6680001cabf3bda';
  const DATABASE_ID = '6b12c83a003a05ee947d';
  const USERS_TABLE = 'users';
  const MESSAGES_TABLE = 'messages';

  const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID);
  const account = new Account(client);
  const tables = new TablesDB(client);
  const functions = new Functions(client);
  const storage = new Storage(client);
  const MEDIA_BUCKET_ID = 'qasedak-media';
  let mediaRecorder = null;
  let voiceChunks = [];
  let pendingMedia = [];
  let currentUser = null;
  let currentProfile = null;
  let currentPrefs = {};
  let sessionRestorePending = true;
  let language = localStorage.getItem('q_lang') || 'fa';
  let realtimeUnsubscribe = null;
  let knownConnections = [];
  let activeConnectionId = '';
  let cachedMessages = [];
  let profileAccessMigrationAttempted = false;
  let turnstileWidgetId = null;
  let turnstileToken = '';

  function renderSignupTurnstile(forceRefresh = false) {
    const container = $('#signupTurnstile');
    if (!window.turnstile || !container || $('#signupPanel').classList.contains('hidden')) return;
    if (turnstileWidgetId !== null) {
      if (!forceRefresh) return;
      try { window.turnstile.remove(turnstileWidgetId); } catch (_) {}
      turnstileWidgetId = null;
      turnstileToken = '';
      container.replaceChildren();
    }
    try {
      turnstileWidgetId = window.turnstile.render(container, {
        sitekey: '0x4AAAAAAGirHZiPkVkD5Z4D',
        action: 'signup',
        theme: 'dark',
        language: language === 'fa' ? 'fa' : 'en',
        callback: (token) => {
          turnstileToken = token;
          setNotice('#authNotice', language === 'fa' ? 'تأیید ضدربات انجام شد؛ حالا می‌توانی حساب بسازی.' : 'Bot check passed. You can create your account.');
        },
        'expired-callback': () => {
          turnstileToken = '';
          if (turnstileWidgetId !== null) {
            try { window.turnstile.reset(turnstileWidgetId); } catch (_) {}
          }
        },
        'error-callback': (code) => {
          turnstileToken = '';
          const detail = code ? ' (' + String(code) + ')' : '';
          setNotice('#authNotice', language === 'fa'
            ? 'تأیید ضدربات با خطا روبه‌رو شد' + detail + '؛ دوباره تلاش کن.'
            : 'Bot verification failed' + detail + '. Please retry.', true);
          return true;
        }
      });
    } catch (error) {
      turnstileWidgetId = null;
      turnstileToken = '';
      setNotice('#authNotice', language === 'fa' ? 'بارگذاری آزمون ضدربات ممکن نشد؛ دوباره تلاش کن.' : 'Could not load bot verification. Please retry.', true);
    }
  }
  window.qasedakTurnstileReady = () => renderSignupTurnstile();

  function setNotice(selector, message, isError = false) {
    const element = $(selector);
    if (!element) return;
    element.textContent = message;
    element.classList.toggle('error', isError);
  }

  function show(view) {
    document.querySelectorAll('.view').forEach((item) => item.classList.toggle('active', item.id === view + 'View'));
    document.querySelectorAll('.bottom-nav button').forEach((button) => button.classList.toggle('selected', button.dataset.view === view));
    if (view === 'messages' && currentUser && currentUser.emailVerification) { loadMessages(); loadCoreState(); }
    if (view === 'wheel') loadWheelStatus();
    if (view === 'encounters' && currentUser && currentUser.emailVerification) loadCoreState();
  }

  function applyLanguage() {
    document.documentElement.lang = language;
    document.documentElement.dir = language === 'fa' ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-fa]').forEach((element) => {
      element.textContent = element.dataset[language];
    });
    $('#chatInput').placeholder = language === 'fa' ? 'پیامت را اینجا بنویس...' : 'Write your message here...';
    renderMessages([]);
    loadCoreState();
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
    try {
      return await tables.getRow({ databaseId: DATABASE_ID, tableId: USERS_TABLE, rowId: user.$id });
    } catch (error) {
      if (error?.code !== 404) throw error;
    }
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
        Permission.read(Role.user(user.$id)),
        Permission.update(Role.user(user.$id)),
        Permission.delete(Role.user(user.$id))
      ]
    });
  }

  const PROFILE_BACKGROUNDS = ['aurora', 'moon', 'forest', 'nebula', 'dawn', 'ocean', 'petals'];
  let wheelSoundEnabled = localStorage.getItem('q_wheel_sound') !== 'off';
  function updateWheelSoundToggle() { const b=$('#wheelSoundToggle'); if(!b)return; b.setAttribute('aria-pressed',String(wheelSoundEnabled)); b.textContent=language==='fa'?(wheelSoundEnabled?'🔊 صدای جشن: روشن':'🔇 صدای جشن: خاموش'):(wheelSoundEnabled?'🔊 Celebration sound: on':'🔇 Celebration sound: off'); }
  function playPrizeCelebration() {
    if(!wheelSoundEnabled)return; const AC=window.AudioContext||window.webkitAudioContext; if(!AC)return;
    try { const ctx=new AC(), now=ctx.currentTime, master=ctx.createGain(); master.gain.setValueAtTime(.0001,now); master.gain.exponentialRampToValueAtTime(.2,now+.05); master.gain.exponentialRampToValueAtTime(.0001,now+2.1); master.connect(ctx.destination);
      [523.25,659.25,783.99,1046.5].forEach((f,i)=>{const o=ctx.createOscillator(),g=ctx.createGain();o.type='triangle';o.frequency.value=f;g.gain.setValueAtTime(.0001,now+i*.13);g.gain.exponentialRampToValueAtTime(.4,now+i*.13+.04);g.gain.exponentialRampToValueAtTime(.0001,now+i*.13+.42);o.connect(g);g.connect(master);o.start(now+i*.13);o.stop(now+i*.13+.45);});
      const len=Math.floor(ctx.sampleRate*.48),buf=ctx.createBuffer(1,len,ctx.sampleRate),data=buf.getChannelData(0);for(let i=0;i<len;i++)data[i]=(Math.random()*2-1)*(1-i/len);const noise=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),boom=ctx.createGain();noise.buffer=buf;filter.type='lowpass';filter.frequency.setValueAtTime(1700,now);filter.frequency.exponentialRampToValueAtTime(130,now+.45);boom.gain.setValueAtTime(.65,now);boom.gain.exponentialRampToValueAtTime(.0001,now+.5);noise.connect(filter);filter.connect(boom);boom.connect(master);noise.start();noise.stop(now+.5);
      const bass=ctx.createOscillator(),bg=ctx.createGain();bass.type='sine';bass.frequency.setValueAtTime(120,now);bass.frequency.exponentialRampToValueAtTime(38,now+.45);bg.gain.setValueAtTime(.5,now);bg.gain.exponentialRampToValueAtTime(.0001,now+.48);bass.connect(bg);bg.connect(master);bass.start();bass.stop(now+.5);window.setTimeout(()=>ctx.close().catch(()=>{}),2500);
    } catch(_){}
  }

  // Original, endlessly evolving ambient score for Qasedak (Web Audio; no third-party track files).
  let ambientContext = null;
  let ambientMaster = null;
  let ambientVoices = [];
  let ambientTimer = null;
  let ambientChordIndex = 0;
  let ambientMuted = localStorage.getItem('q_ambient_muted') === 'true';
  let ambientMode = localStorage.getItem('q_ambient_mode') === 'vocal' ? 'vocal' : 'instrumental';
  const AMBIENT_CHORDS = [
    [110.00, 164.81, 220.00], [98.00, 146.83, 196.00],
    [130.81, 164.81, 196.00], [87.31, 130.81, 174.61]
  ];
  function updateAmbientButton() {
    const button = $('#ambientMusicToggle');
    if (button) {
      button.textContent = ambientMuted
        ? (language === 'fa' ? '🔊 صدا' : '🔊 Sound')
        : (language === 'fa' ? '🔇 میوت' : '🔇 Mute');
      button.setAttribute('aria-pressed', String(!ambientMuted));
      button.title = ambientMuted
        ? (language === 'fa' ? 'روشن کردن صدای موسیقی' : 'Turn music on')
        : (language === 'fa' ? 'قطع صدای موسیقی' : 'Mute music');
    }
    const instrumental = $('#ambientModeInstrumental');
    const vocal = $('#ambientModeVocal');
    if (instrumental) instrumental.setAttribute('aria-pressed', String(ambientMode === 'instrumental'));
    if (vocal) vocal.setAttribute('aria-pressed', String(ambientMode === 'vocal'));
  }
  function selectAmbientMode(mode) {
    ambientMode = mode === 'vocal' ? 'vocal' : 'instrumental';
    localStorage.setItem('q_ambient_mode', ambientMode);
    if (ambientMode === 'vocal') stopAmbientMusic();
    else if (!ambientMuted) startAmbientMusic();
    updateAmbientButton();
  }
  function startAmbientMusic() {
    if (ambientMuted || ambientMode !== 'instrumental') return;
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    try {
      if (!ambientContext) {
        ambientContext = new AudioCtor();
        ambientMaster = ambientContext.createGain();
        const limiter = ambientContext.createDynamicsCompressor();
        limiter.threshold.value = -18;
        limiter.knee.value = 12;
        limiter.ratio.value = 4;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.22;
        ambientMaster.gain.value = 0.0001;
        ambientMaster.connect(limiter);
        limiter.connect(ambientContext.destination);

        const padFilter = ambientContext.createBiquadFilter();
        padFilter.type = 'lowpass';
        padFilter.frequency.value = 1500;
        const padGain = ambientContext.createGain();
        padGain.gain.value = 0.075;
        padFilter.connect(padGain);
        padGain.connect(ambientMaster);
        ambientVoices = [0,1,2].map((index) => {
          const oscillator = ambientContext.createOscillator();
          oscillator.type = index === 1 ? 'triangle' : 'sine';
          oscillator.connect(padFilter);
          oscillator.start();
          return oscillator;
        });

        const beatSeconds = 60 / 92;
        let beat = 0;
        const chords = [
          [110.00, 164.81, 220.00],
          [98.00, 146.83, 196.00],
          [130.81, 164.81, 196.00],
          [87.31, 130.81, 174.61]
        ];
        const playKick = (time) => {
          const osc = ambientContext.createOscillator();
          const gain = ambientContext.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(115, time);
          osc.frequency.exponentialRampToValueAtTime(43, time + 0.14);
          gain.gain.setValueAtTime(0.0001, time);
          gain.gain.exponentialRampToValueAtTime(0.22, time + 0.012);
          gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.20);
          osc.connect(gain); gain.connect(ambientMaster);
          osc.start(time); osc.stop(time + 0.23);
        };
        const playNoise = (time, duration, level, highpass) => {
          const length = Math.floor(ambientContext.sampleRate * duration);
          const buffer = ambientContext.createBuffer(1, length, ambientContext.sampleRate);
          const data = buffer.getChannelData(0);
          for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
          const source = ambientContext.createBufferSource();
          const filter = ambientContext.createBiquadFilter();
          const gain = ambientContext.createGain();
          source.buffer = buffer;
          filter.type = 'highpass';
          filter.frequency.value = highpass;
          gain.gain.setValueAtTime(level, time);
          gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
          source.connect(filter); filter.connect(gain); gain.connect(ambientMaster);
          source.start(time); source.stop(time + duration);
        };
        const playBass = (time, frequency) => {
          const osc = ambientContext.createOscillator();
          const gain = ambientContext.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(frequency / 2, time);
          gain.gain.setValueAtTime(0.0001, time);
          gain.gain.exponentialRampToValueAtTime(0.085, time + 0.025);
          gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.38);
          osc.connect(gain); gain.connect(ambientMaster);
          osc.start(time); osc.stop(time + 0.32);
        };
        const tick = () => {
          if (!ambientContext || ambientMuted || ambientMode !== 'instrumental') return;
          const now = ambientContext.currentTime + 0.015;
          const chord = chords[Math.floor(beat / 4) % chords.length];
          if (beat % 4 === 0) {
            ambientVoices.forEach((voice, index) => voice.frequency.setTargetAtTime(chord[index], now, 0.35));
          }
          if (beat % 2 === 0) playKick(now);
          // Soft, syncopated lounge percussion: warm backbeat, brushed shaker and gentle rim accents.
          if (beat % 4 === 2) playNoise(now, 0.13, 0.042, 1800);
          if (beat % 4 === 1 || beat % 4 === 3) playNoise(now, 0.045, 0.012, 7200);
          if (beat % 4 === 0 || beat % 4 === 3) playBass(now, chord[0]);
          if (beat % 4 === 2) playNoise(now, 0.055, 0.018, 4200);
          beat++;
        };
        tick();
        ambientTimer = window.setInterval(tick, beatSeconds * 1000);
      }
      if (ambientContext.state === 'suspended') ambientContext.resume();
      const now = ambientContext.currentTime;
      ambientMaster.gain.cancelScheduledValues(now);
      ambientMaster.gain.setTargetAtTime(0.34, now, 1.1);
      updateAmbientButton();
    } catch (error) {
      console.warn('Ambient music could not start:', error);
    }
  }
  function stopAmbientMusic() {
    if (!ambientContext || !ambientMaster) return;
    const now = ambientContext.currentTime;
    ambientMaster.gain.cancelScheduledValues(now);
    ambientMaster.gain.setTargetAtTime(0.0001, now, 0.12);
  }
  function toggleAmbientMusic() {
    // The first tap on the visible "sound on" control must start playback,
    // not accidentally mute a soundtrack that has not started yet.
    if (!ambientMuted && !ambientContext) {
      if (ambientMode === 'instrumental') startAmbientMusic();
      updateAmbientButton();
      return;
    }
    ambientMuted = !ambientMuted;
    localStorage.setItem('q_ambient_muted', String(ambientMuted));
    if (ambientMuted) stopAmbientMusic();
    else if (ambientMode === 'instrumental') startAmbientMusic();
    updateAmbientButton();
  }
  $('#ambientModeInstrumental')?.addEventListener('click', () => selectAmbientMode('instrumental'));
  $('#ambientModeVocal')?.addEventListener('click', () => selectAmbientMode('vocal'));
  window.addEventListener('pointerdown', (event) => {
    if (!event.target.closest('.ambient-music-controls')) startAmbientMusic();
  }, { once: true });
  window.addEventListener('keydown', (event) => {
    if (!event.target?.closest?.('.ambient-music-controls')) startAmbientMusic();
  }, { once: true });
  updateAmbientButton();

  function normalizeProfileBackground(value) {
    return PROFILE_BACKGROUNDS.includes(value) ? value : 'aurora';
  }
  function applyProfileBackground(element, value) {
    if (!element) return;
    PROFILE_BACKGROUNDS.forEach(name => element.classList.remove('bg-' + name));
    element.classList.add('bg-' + normalizeProfileBackground(value));
  }

  function updateAccountUI() {
    const loggedIn = Boolean(currentUser);
    $('#publicHomeContent').classList.toggle('hidden', loggedIn);
    $('#memberHomeContent').classList.toggle('hidden', !loggedIn);
    $('#authForms').classList.toggle('hidden', loggedIn || sessionRestorePending);
    $('#logoutButton').classList.toggle('hidden', !loggedIn);
    $('#verifyButton').classList.toggle('hidden', !loggedIn || Boolean(currentUser.emailVerification));
    const profileDashboard = document.querySelector('#profileView .profile-dashboard');
    if (profileDashboard) profileDashboard.classList.toggle('hidden', !loggedIn || !currentProfile);
    $('#profileGuestPanel').classList.toggle('hidden', loggedIn && Boolean(currentProfile));
    if (loggedIn && currentProfile) {
      const avatarImage = $('#profileAvatarImage');
      const avatarFallback = $('#profileAvatarFallback');
      const fallbackGlyphs = { 'avatar:starter': '✺', 'avatar:meadow': '❀' };
      avatarFallback.textContent = fallbackGlyphs[currentPrefs.profileAvatarStyle] || '✳';
      const summaryAvatar = document.querySelector('.profile-summary-avatar');
      if (summaryAvatar) summaryAvatar.classList.toggle('frame-dawn', currentPrefs.profileFrame === 'frame:dawn');
      if (currentPrefs.avatarFileId) {
        avatarImage.src = storage.getFileView({ bucketId: MEDIA_BUCKET_ID, fileId: currentPrefs.avatarFileId }).toString();
        avatarImage.classList.remove('hidden');
        avatarFallback.classList.add('hidden');
      } else {
        avatarImage.removeAttribute('src');
        avatarImage.classList.add('hidden');
        avatarFallback.classList.remove('hidden');
      }
      $('#profileHubName').textContent = currentProfile.displayName || currentUser.name || (language === 'fa' ? 'کاربر قاصدک' : 'Qasedak member');
      $('#profileHubUsername').textContent = '@' + (currentProfile.username || '');
      $('#profileHubBio').textContent = currentProfile.biography?.trim() || (language === 'fa' ? 'هنوز بیوگرافی‌ای ننوشته‌ای.' : "You haven't written a biography yet.");
      applyProfileBackground(document.querySelector('.profile-summary-card'), currentPrefs.profileBackground);
      document.querySelectorAll('[data-profile-bg]').forEach(choice => {
        choice.classList.toggle('selected', choice.dataset.profileBg === normalizeProfileBackground(currentPrefs.profileBackground));
      });
      $('#profileHubBalance').textContent = $('#seedCount').textContent || '—';
      $('#profileHubBadges').textContent = String($('#badgeList').children.length);
      $('#accountStatus').textContent = !currentUser.emailVerification
        ? (language === 'fa' ? 'حساب ساخته شده؛ برای فعال شدن، ایمیل خود را تأیید کن. پیام‌رسان تا آن زمان غیرفعال است.' : 'Account created. Verify your email to activate it. Messaging is disabled until then.')
        : (language === 'fa' ? 'وارد شدی: ' + currentProfile.displayName + '  ·  نام کاربری: @' + currentProfile.username : 'Signed in: ' + currentProfile.displayName + ' · Username: @' + currentProfile.username);
      $('#accountButton').textContent = '@' + currentProfile.username;
      $('#bioInput').value = currentProfile.biography || '';
      $('#profileDisplayName').value = currentProfile.displayName || currentUser.name || '';
      $('#profileUsername').value = currentProfile.username || '';
      $('#profileBirthDate').value = currentPrefs.birthDate || '';
      $('#profileBirthDate').readOnly = Boolean(currentPrefs.birthDate);
      $('#profileBirthDate').disabled = Boolean(currentPrefs.birthDate);
      $('#profileAge').value = currentPrefs.age || '';
      $('#profileGender').value = currentPrefs.gender || 'woman';
      $('#profileInterest').value = currentPrefs.interestedGender || 'both';
      $('#privacyShowBiography').checked = currentPrefs.showBiography !== false;
      updateBioCount();
    } else {
      $('#accountStatus').textContent = language === 'fa' ? 'برای ارسال و دریافت پیام وارد شو یا حساب بساز.' : 'Sign in or create an account to send and receive messages.';
      $('#accountButton').textContent = language === 'fa' ? 'حساب کاربری' : 'Account';
    }
  }


  function countWords(value) {
    return value.trim() ? value.trim().split(/\s+/u).length : 0;
  }

  function updateBioCount() {
    const count = countWords($('#bioInput').value);
    $('#bioWordCount').textContent = String(count);
    $('#bioWordCount').classList.toggle('error', count > 200);
  }

  function ageFromBirthDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return null;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
    const today = new Date();
    let age = today.getFullYear() - date.getFullYear();
    if (today.getMonth() < date.getMonth() || (today.getMonth() === date.getMonth() && today.getDate() < date.getDate())) age--;
    return age;
  }

  async function saveProfile() {
    if (!currentUser || !currentProfile) return;
    const displayName = $('#profileDisplayName').value.trim();
    const username = $('#profileUsername').value.trim().toLowerCase();
    const birthDate = currentPrefs.birthDate || $('#profileBirthDate').value;
    const age = ageFromBirthDate(birthDate);
    const gender = $('#profileGender').value;
    const interestedGender = $('#profileInterest').value;
    const biography = $('#bioInput').value.trim();
    const biographyWords = countWords(biography);
    if (biographyWords > 200) {
      setNotice('#bioNotice', language === 'fa' ? 'بیوگرافی نباید بیشتر از ۲۰۰ کلمه باشد.' : 'Your biography must be 200 words or fewer.', true);
      return;
    }
    if (!displayName || !/^[a-z0-9_]{3,30}$/.test(username) || !birthDate || !Number.isInteger(age) || age < 18 || age > 120 || !gender || !interestedGender) {
      setNotice('#profileNotice', language === 'fa' ? 'نام، نام کاربری، تاریخ تولد معتبر (۱۸ سال به بالا) و ترجیحات را درست وارد کن.' : 'Check your name, username, a valid date of birth (18+) and preferences.', true);
      return;
    }
    const button = $('#saveProfileButton');
    button.disabled = true;
    try {
      await account.updateName({ name: displayName });
      await account.updatePrefs({ ...currentPrefs, birthDate, age, gender, interestedGender, showBiography: currentPrefs.showBiography !== false });
      await tables.updateRow({ databaseId: DATABASE_ID, tableId: USERS_TABLE, rowId: currentProfile.$id, data: { displayName, username, biography } });
      currentUser = await account.get();
      currentPrefs = { ...currentPrefs, birthDate, age, gender, interestedGender, showBiography: currentPrefs.showBiography !== false };
      currentProfile = { ...currentProfile, displayName, username, biography };
      updateAccountUI();
      $('#profileEditPanel').classList.add('hidden');
      setNotice('#profileNotice', language === 'fa' ? 'اطلاعات پروفایل و بیوگرافی ذخیره شد.' : 'Profile and biography saved.');
    } catch (error) {
      setNotice('#profileNotice', explainError(error), true);
    } finally { button.disabled = false; }
  }

  async function refreshSession() {
    // Keep the sign-in form hidden until Appwrite has checked the persisted session.
    let restoredUser;
    try {
      restoredUser = await account.get();
    } catch {
      currentUser = null;
      currentProfile = null;
      currentPrefs = {};
      sessionRestorePending = false;
      updateAccountUI();
      return;
    }
    currentUser = restoredUser;
    try {
      currentPrefs = await account.getPrefs();
    } catch {
      // A preferences read failure must not discard a valid authenticated session.
      currentPrefs = restoredUser.prefs || {};
    }
    try {
      currentProfile = await ensureProfile(restoredUser);
    } catch (error) {
      currentProfile = null;
      sessionRestorePending = false;
      updateAccountUI();
      setNotice('#authNotice', explainError(error), true);
      return;
    }
    sessionRestorePending = false;
    updateAccountUI();
    setupRealtime();
    if (currentUser.emailVerification) { await loadMessages(); await loadCoreState(); }
  }

  async function signup() {
    const displayName = $('#displayName').value.trim();
    const username = $('#username').value.trim().toLowerCase();
    const email = $('#emailInput').value.trim().toLowerCase();
    const password = $('#passwordInput').value;
    const birthDate = $('#birthDateInput').value;
    const age = ageFromBirthDate(birthDate);
    const gender = $('#genderInput').value;
    const interestedGender = $('#interestInput').value;
    const adultDeclaration = $('#adultDeclaration').checked;
    if (!displayName || !/^[a-z0-9_]{3,30}$/.test(username) || !email || password.length < 12 || !birthDate || !Number.isInteger(age) || age < 18 || age > 120 || !gender || !interestedGender || !adultDeclaration || $("#signupWebsite").value.trim()) {
      setNotice('#authNotice', language === 'fa' ? 'همهٔ فیلدها را کامل کن و تأیید کن که ۱۸ سال یا بیشتر داری.' : 'Complete all fields and confirm that you are at least 18 years old.', true);
      return;
    }
    if (!turnstileToken) {
      setNotice('#authNotice', language === 'fa' ? 'لطفاً ابتدا تأیید کن که ربات نیستی.' : 'Please complete the bot verification first.', true);
      return;
    }
    const signupButton = $('#signupButton');
    const verifiedTurnstileToken = turnstileToken;
    signupButton.disabled = true;
    try {
      setNotice('#authNotice', language === 'fa' ? 'در حال ساخت حساب...' : 'Creating account...');
      const registration = await functions.createExecution({
        functionId: 'qasedak-core',
        body: JSON.stringify({ action: 'register', displayName, username, email, password, birthDate, gender, interestedGender, adultDeclaration, website: $('#signupWebsite').value, turnstileToken: verifiedTurnstileToken }),
        async: false,
        headers: { 'content-type': 'application/json' }
      });
      let registrationResult = {};
      try { registrationResult = JSON.parse(registration.responseBody || '{}'); } catch {}
      if (registration.statusCode < 200 || registration.statusCode >= 300 || !registrationResult.ok) {
        throw new Error(registrationResult.error || 'ثبت‌نام انجام نشد. اطلاعات را بررسی کن.');
      }
      await account.createEmailPasswordSession({ email, password });
      currentPrefs = { birthDate, age, gender, interestedGender };
      currentUser = await account.get();
      currentProfile = await ensureProfile(currentUser, displayName, username);
      await account.createVerification({ url: location.origin + location.pathname });
      updateAccountUI();
      setupRealtime();
      setNotice('#authNotice', language === 'fa' ? 'حساب ساخته شد. لینک تأیید به ایمیلت فرستاده شد؛ صندوق ورودی و هرزنامه را بررسی کن.' : 'Account created. A verification link was sent to your email; check your inbox and spam folder.');
    } catch (error) {
      setNotice('#authNotice', explainError(error), true);
    } finally {
      signupButton.disabled = false;
      turnstileToken = '';
      if (window.turnstile && turnstileWidgetId !== null) {
        try { window.turnstile.reset(turnstileWidgetId); } catch (_) {}
      }
    }
  }

  async function login() {
    const username = $('#loginUsernameInput').value.trim().toLowerCase();
    const password = $('#loginPasswordInput').value;
    if (!username || !password) {
      setNotice('#loginNotice', language === 'fa' ? 'نام کاربری و گذرواژه را وارد کن.' : 'Enter your username and password.', true);
      return;
    }
    const button = $('#loginButton'); button.disabled = true;
    try {
      setNotice('#loginNotice', language === 'fa' ? 'در حال ورود...' : 'Signing in...');
      const execution = await functions.createExecution({
        functionId: 'qasedak-core',
        body: JSON.stringify({ action: 'usernameLogin', username, password }),
        async: false,
        headers: { 'content-type': 'application/json' }
      });
      let result = {};
      try { result = JSON.parse(execution.responseBody || '{}'); } catch {}
      if (execution.statusCode < 200 || execution.statusCode >= 300 || !result.email) {
        throw new Error(result.error || (language === 'fa' ? 'نام کاربری یا گذرواژه درست نیست.' : 'Username or password is incorrect.'));
      }
      // Reuse an existing session for the same account; Appwrite rejects
      // creating another browser session while one is already active.
      let activeUser = null;
      try { activeUser = await account.get(); } catch {}
      if (activeUser && activeUser.email.toLowerCase() === result.email.toLowerCase()) {
        await finishLogin();
        return;
      }
      if (activeUser) await account.deleteSession({ sessionId: 'current' });
      await account.createEmailPasswordSession({ email: result.email, password });
      await finishLogin();
    } catch (error) {
      setNotice('#loginNotice', explainError(error), true);
    } finally { button.disabled = false; }
  }

  async function loginWithEmail() {
    const email = $('#emailLoginInput').value.trim().toLowerCase();
    const password = $('#emailLoginPasswordInput').value;
    if (!email || !password) {
      setNotice('#loginNotice', language === 'fa' ? 'ایمیل و گذرواژه را وارد کن.' : 'Enter your email and password.', true);
      return;
    }
    const button = $('#emailLoginButton'); button.disabled = true;
    try {
      setNotice('#loginNotice', language === 'fa' ? 'در حال ورود...' : 'Signing in...');
      let activeUser = null;
      try { activeUser = await account.get(); } catch {}
      if (activeUser) {
        setNotice('#loginNotice', language === 'fa'
          ? 'از قبل وارد حساب هستی. برای تغییر حساب، ابتدا از حساب فعلی خارج شو.'
          : 'You are already signed in. Sign out before switching accounts.', true);
        await finishLogin();
        return;
      }
      await account.createEmailPasswordSession({ email, password });
      await finishLogin();
    } catch (error) {
      setNotice('#loginNotice', explainError(error), true);
    } finally { button.disabled = false; }
  }

  async function finishLogin() {
    currentUser = await account.get();
    currentPrefs = await account.getPrefs();
    currentProfile = await ensureProfile(currentUser);
    updateAccountUI();
    if (currentUser.emailVerification) {
      setupRealtime();
      await loadMessages();
      await loadCoreState();
      setNotice('#authNotice', language === 'fa' ? 'خوش برگشتی!' : 'Welcome back!');
    } else {
      setNotice('#authNotice', language === 'fa' ? 'ایمیلت هنوز تأیید نشده؛ از دکمهٔ ارسال دوبارهٔ ایمیل تأیید استفاده کن.' : 'Your email is not verified yet. Use Resend verification email.', true);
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
    $('#encounterList').replaceChildren(); $('#badgeList').replaceChildren(); $('#connectionSelect').replaceChildren(); $('#seedCount').textContent = '0';
    setNotice('#authNotice', language === 'fa' ? 'از حساب خارج شدی.' : 'You have signed out.');
  }

  async function callCore(action, values = {}) {
    if (!currentUser || !currentUser.emailVerification) throw new Error(language === 'fa' ? 'ابتدا وارد حساب تأییدشده شو.' : 'Sign in with a verified account first.');
    const execution = await functions.createExecution({ functionId: 'qasedak-core',
      body: JSON.stringify({ action, ...values }), async: false,
      headers: { 'content-type': 'application/json' } });
    let payload = {};
    try { payload = JSON.parse(execution.responseBody || '{}'); } catch {}
    if (execution.statusCode < 200 || execution.statusCode >= 300 || payload.error) throw new Error(payload.error || ('Core service returned HTTP ' + execution.statusCode));
    return payload;
  }

  async function releaseDandelion() {
    if (!currentUser || !currentUser.emailVerification) {
      show('account');
      setNotice('#authNotice', language === 'fa' ? 'برای رها کردن قاصدک ابتدا ایمیلت را تأیید کن.' : 'Verify your email before releasing a dandelion.', true);
      return;
    }
    const button = $('#releaseButton'); button.disabled = true;
    setNotice('#sendNotice', language === 'fa' ? 'قاصدکت را به باد می‌سپاریم...' : 'Setting your dandelion free...');
    try {
      const result = await callCore('release');
      setNotice('#sendNotice', result.matched
        ? (language === 'fa' ? 'دو مسیر به هم رسیدند؛ یک برخورد تازه در انتظار توست.' : 'Two paths have met. A new encounter is waiting.')
        : (language === 'fa' ? 'قاصدکت به مسیرش رفت؛ شاید برخوردی در راه باشد.' : 'Your dandelion is on its way. An encounter may be ahead.'));
      await loadCoreState();
    } catch (e) { setNotice('#sendNotice', explainError(e), true); }
    finally { button.disabled = false; }
  }

  async function loadWheelStatus() {
    const dailyButton = $('#dailyWheelSpinButton');
    const birthdayButton = $('#birthdayWheelSpinButton');
    if (!currentUser || !currentUser.emailVerification) {
      $('#dailyWheelStatus').textContent = language === 'fa' ? 'برای چرخاندن، وارد حساب تأییدشده شو.' : 'Sign in with a verified account to spin.';
      $('#birthdayWheelStatus').textContent = language === 'fa' ? 'هدیهٔ تولد به حساب تأییدشده نیاز دارد.' : 'Birthday gift requires a verified account.';
      dailyButton.disabled = true; birthdayButton.disabled = true; return;
    }
    dailyButton.disabled = true; birthdayButton.disabled = true;
    try {
      const status = await callCore('wheelStatus');
      $('#dailyWheelStatus').textContent = status.dailyAvailable
        ? (language === 'fa' ? 'امروز آمادهٔ چرخش است.' : 'Ready for today.')
        : (language === 'fa' ? 'سهمیهٔ امروز استفاده شده؛ بازنشانی بر اساس UTC.' : 'Today’s spin has been used; resets on UTC.');
      $('#birthdayWheelStatus').textContent = !status.birthdayConfigured
        ? (language === 'fa' ? 'تاریخ تولد در پروفایل ثبت نشده است.' : 'No birthday is saved on your profile.')
        : !status.isBirthday
          ? (language === 'fa' ? 'هدیه در روز تولدت فعال می‌شود.' : 'Available on your birthday.')
          : status.birthdayAvailable
            ? (language === 'fa' ? 'هدیهٔ تولدت آماده است!' : 'Your birthday gift is ready!')
            : (language === 'fa' ? 'هدیهٔ امسال استفاده شده است.' : 'This year’s gift has been used.');
      dailyButton.disabled = !status.dailyAvailable;
      birthdayButton.disabled = !status.birthdayAvailable;
    } catch (error) {
      $('#dailyWheelStatus').textContent = explainError(error);
      $('#birthdayWheelStatus').textContent = explainError(error);
    }
  }

  function animatePrizeWheel(selector, prize, prizes) {
    const wheel = $(selector);
    const index = prizes.indexOf(prize);
    if (!wheel || index < 0) return;
    const centerAngles = prizes.length === 9 ? Array.from({length:9}, (_, i) => 20 + i * 40) : prizes.length === 8 ? [22.5, 67.5, 112.5, 157.5, 202.5, 247.5, 292.5, 337.5] : [60, 180, 300];
    const target = 360 * 6 + (360 - centerAngles[index]);
    wheel.style.transition = 'none';
    wheel.style.transform = 'rotate(0deg)';
    void wheel.offsetWidth;
    wheel.style.transition = 'transform 4.8s cubic-bezier(.12,.72,.08,1)';
    wheel.style.transform = 'rotate(' + target + 'deg)';
  }

  async function spinQasedakWheel(action, buttonSelector) {
    const button = $(buttonSelector);
    button.disabled = true;
    setNotice('#wheelNotice', language === 'fa' ? 'در حال ثبت چرخش...' : 'Recording your spin...');
    try {
      const result = await callCore(action);
      const prize = String(result.prize || '');
      const amount = Number(result.prizeAmount || prize.split(':')[1]) || 0;
      if (action === 'spinDailyWheel') animatePrizeWheel('#dailyPrizeWheel', prize, ['dandelions:1','dandelions:2','dandelions:3','avatar:meadow','background:petals','media_bonus:audio','media_bonus:photo','media_bonus:voice','nothing']);
      if (action === 'spinBirthdayLegendaryWheel') animatePrizeWheel('#birthdayPrizeWheel', prize, ['dandelions:5','dandelions:10','dandelions:20','avatar:celestial','background:nebula','media_credit:audio:10','media_credit:photo:10','media_credit:voice:10','media_credit:video:5']);
      const faRewards = { 'avatar:meadow':'آواتار معمولی «شکوفه» به کلکسیونت اضافه شد.', 'background:petals':'پس‌زمینهٔ معمولی «شکوفه‌ها» به کلکسیونت اضافه شد.', 'media_bonus:audio':'یک سهمیهٔ اضافهٔ ارسال موسیقی برای امروز گرفتی.', 'media_bonus:photo':'یک سهمیهٔ اضافهٔ ارسال عکس برای امروز گرفتی.', 'media_bonus:voice':'یک سهمیهٔ اضافهٔ ارسال وویس برای امروز گرفتی.', 'nothing':'وای! این بار چیزی برنده نشدی. فردا دوباره امتحان کن!', 'avatar:celestial':'آواتار افسانه‌ای «تاج آسمانی» به کلکسیونت اضافه شد.', 'background:nebula':'پس‌زمینهٔ افسانه‌ای «سحابی سلطنتی» به کلکسیونت اضافه شد.', 'media_credit:audio:10':'۱۰ اعتبار ارسال موسیقی به کلکسیونت اضافه شد.', 'media_credit:photo:10':'۱۰ اعتبار ارسال عکس به کلکسیونت اضافه شد.', 'media_credit:voice:10':'۱۰ اعتبار ارسال وویس به کلکسیونت اضافه شد.', 'media_credit:video:5':'۵ اعتبار ارسال فیلم به کلکسیونت اضافه شد.' };
      const enRewards = { 'avatar:meadow':'Standard Meadow avatar added to your collection.', 'background:petals':'Standard Petals background added to your collection.', 'media_bonus:audio':'You got one extra music upload for today.', 'media_bonus:photo':'You got one extra photo upload for today.', 'media_bonus:voice':'You got one extra voice message for today.', 'nothing':'Oops! No prize this time. Try again tomorrow!', 'avatar:celestial':'Legendary Celestial Crown avatar added to your collection.', 'background:nebula':'Legendary Royal Nebula background added to your collection.', 'media_credit:audio:10':'10 music upload credits added to your collection.', 'media_credit:photo:10':'10 photo upload credits added to your collection.', 'media_credit:voice:10':'10 voice message credits added to your collection.', 'media_credit:video:5':'5 video upload credits added to your collection.' };
      const rewardText = prize.startsWith('dandelions:') ? (language === 'fa' ? amount + ' قاصدک' : amount + ' dandelions') : (language === 'fa' ? faRewards[prize] : enRewards[prize]);
      if (!result.alreadyUsed && prize !== 'nothing') window.setTimeout(playPrizeCelebration, 4900);
      const message = language === 'fa'
        ? (result.alreadyUsed ? 'این فرصت قبلاً استفاده شده است. جایزهٔ ثبت‌شده: ' : prize === 'nothing' ? '' : 'تبریک! ') + (rewardText || prize) + (prize.startsWith('dandelions:') && !result.alreadyUsed ? ' به موجودی‌ات اضافه شد.' : '')
        : (result.alreadyUsed ? 'This opportunity was already used. Recorded prize: ' : prize === 'nothing' ? '' : 'Congratulations! ') + (rewardText || prize) + (prize.startsWith('dandelions:') && !result.alreadyUsed ? ' added to your balance.' : '');
      setNotice('#wheelNotice', message);
      await loadCoreState();
    } catch (error) {
      setNotice('#wheelNotice', explainError(error), true);
    } finally { await loadWheelStatus(); }
  }

  async function loadCoreState() {
    if (!currentUser) { $('#releaseBalance').textContent = language === 'fa' ? 'برای دیدن موجودی وارد حساب شو.' : 'Sign in to see your balance.'; return; }
    if (!currentUser.emailVerification) { $('#releaseBalance').textContent = language === 'fa' ? 'برای دیدن موجودی، ایمیلت را تأیید کن.' : 'Verify your email to see your balance.'; return; }
    try {
      if (!profileAccessMigrationAttempted) {
        profileAccessMigrationAttempted = true;
        try { await callCore('secureProfileRows'); } catch (migrationError) { console.warn('Profile access migration pending:', migrationError); }
      }
      const state = await callCore('state');
      $('#seedCount').textContent = String(state.seedBalance);
      if ($('#profileHubBalance')) $('#profileHubBalance').textContent = String(state.seedBalance);
      if ($('#walletAvailableBalance')) $('#walletAvailableBalance').textContent = String(state.seedBalance);
      if ($('#walletTravelingBalance')) $('#walletTravelingBalance').textContent = String(state.travelingCount || 0);
      $('#releaseBalance').textContent = language === 'fa'
        ? 'موجودی قاصدک: ' + state.seedBalance + ' · در مسیر: ' + state.travelingCount
        : 'Dandelions: ' + state.seedBalance + ' · In flight: ' + state.travelingCount;
      renderEncounters(state.encounters || [], state.seedBalance);
      renderBadges(state.badges || []);
      renderConnections(state.connections || []);
    } catch (e) { const message = explainError(e); $('#releaseBalance').textContent = language === 'fa' ? 'خطا در دریافت موجودی: ' + message : 'Could not load balance: ' + message; setNotice('#sendNotice', message, true); }
  }

  function renderEncounters(encounters, balance) {
    const list = $('#encounterList'); list.replaceChildren();
    if (!encounters.length) {
      const p = document.createElement('p'); p.className = 'empty';
      p.textContent = language === 'fa' ? 'هنوز برخوردی نداری. قاصدکت را رها کن و بگذار مسیرها به هم برسند.' : 'No encounters yet. Release a dandelion and let paths meet.';
      list.append(p); return;
    }
    encounters.forEach(e => {
      const card = document.createElement('article'); card.className = 'encounter-card';
      const title = document.createElement('h3'); title.textContent = (e.displayName || e.username) + ' · @' + e.username;
      const bio = document.createElement('p'); bio.className = 'encounter-bio';
      bio.textContent = e.biography || (language === 'fa' ? 'هنوز چیزی درباره خودش ننوشته است.' : 'No biography yet.');
      const status = document.createElement('p'); status.className = 'encounter-status';
      const hours = Math.max(0, Math.ceil((new Date(e.expiresAt).getTime() - Date.now()) / 3600000));
      status.textContent = e.likedByMe
        ? (language === 'fa' ? (e.likedByThem ? 'هر دو یکدیگر را پسندیده‌اید.' : 'تو پسندیده‌ای؛ منتظر تصمیم طرف مقابل هستی.') : (e.likedByThem ? 'You both like each other.' : 'You liked them; waiting for their decision.'))
        : (language === 'fa' ? 'برای تصمیم‌گیری ' + hours + ' ساعت فرصت داری.' : hours + ' hours left to decide.');
      card.append(title, bio, status);
      const actions = document.createElement('div'); actions.className = 'encounter-actions';
      const addButton = (label, cls, fn, disabled = false) => {
        const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label; b.disabled = disabled;
        b.addEventListener('click', async () => { b.disabled = true; try { await fn(); await loadCoreState(); } catch (err) { setNotice('#encounterNotice', explainError(err), true); } finally { b.disabled = false; } });
        actions.append(b);
      };
      if (!e.likedByMe) addButton(language === 'fa' ? 'می‌پسندم' : 'I like this person', 'primary compact', () => callCore('like', { encounterId: e.encounterId }));
      addButton(language === 'fa' ? 'فوت کردن قاصدک' : 'Blow the dandelion', 'secondary compact', () => callCore('decline', { encounterId: e.encounterId }));
      addButton(language === 'fa' ? 'مسدود کردن و خروج امن' : 'Block and leave safely', 'secondary compact', () => callCore('block', { encounterId: e.encounterId }));
      if (e.likedByMe && e.likedByThem && balance < 1 && !e.sacrificeRequestedBy) {
        addButton(language === 'fa' ? 'درخواست فداکاری' : 'Ask for a sacrifice', 'secondary compact', () => callCore('requestSacrifice', { encounterId: e.encounterId }));
      }
      if (e.sacrificeRequestedBy === currentUser.$id && e.sacrificeStatus === 'pending') {
        const wait = document.createElement('span'); wait.className = 'muted small';
        wait.textContent = language === 'fa' ? 'درخواست فداکاری فرستاده شد؛ ۲۴ ساعت منتظر پاسخ می‌مانی.' : 'Sacrifice request sent; waiting up to 24 hours.';
        actions.append(wait);
      } else if (e.sacrificeRequestedBy && e.sacrificeRequestedBy !== currentUser.$id && e.sacrificeStatus === 'pending') {
        addButton(language === 'fa' ? 'می‌پذیرم و قاصدک می‌بخشم' : 'Accept and gift a dandelion', 'primary compact', () => callCore('respondSacrifice', { encounterId: e.encounterId, accept: true }), balance < 2);
        addButton(language === 'fa' ? 'رد درخواست فداکاری' : 'Decline gift request', 'secondary compact', () => callCore('respondSacrifice', { encounterId: e.encounterId, accept: false }));
      }
      card.append(actions); list.append(card);
    });
  }

  function renderBadges(badges) {
    const count = badges.length;
    if ($('#profileHubBadges')) $('#profileHubBadges').textContent = String(count);
    const definitions = {
      selfless: {
        title: language === 'fa' ? 'فداکار' : 'Selfless',
        description: language === 'fa' ? 'برای پذیرفتن درخواست فداکاری و بخشیدن یک قاصدک به دیگری.' : 'For accepting a sacrifice request and gifting a dandelion to someone.'
      }
    };
    const renderList = list => {
      if (!list) return;
      list.replaceChildren();
      if (!badges.length) {
        const empty = document.createElement('p'); empty.className = 'empty';
        empty.textContent = language === 'fa' ? 'هنوز نشانی نگرفته‌ای. تجربه‌هایت در قاصدک می‌توانند آغازگر افتخارهای بعدی باشند.' : 'No badges yet. Your experiences in Qasedak may lead to future achievements.';
        list.append(empty); return;
      }
      badges.forEach(b => {
        const definition = definitions[b.key] || {
          title: language === 'fa' ? 'نشان ثبت‌شده' : 'Earned badge',
          description: language === 'fa' ? 'این نشان در حساب تو ثبت شده است.' : 'This badge is recorded on your account.'
        };
        const card = document.createElement('article'); card.className = 'profile-badge-card';
        const emblem = document.createElement('span'); emblem.className = 'profile-badge-emblem'; emblem.textContent = b.key === 'selfless' ? '✧' : '◇';
        const copy = document.createElement('div'); copy.className = 'profile-badge-copy';
        const title = document.createElement('strong'); title.textContent = definition.title;
        const description = document.createElement('p'); description.textContent = definition.description;
        const date = document.createElement('small');
        const earned = b.earnedAt ? new Date(b.earnedAt) : null;
        date.textContent = earned && !Number.isNaN(earned.getTime())
          ? (language === 'fa' ? 'دریافت: ' : 'Earned: ') + earned.toLocaleDateString(language === 'fa' ? 'fa-IR' : 'en')
          : (language === 'fa' ? 'تاریخ دریافت ثبت نشده' : 'Earned date unavailable');
        copy.append(title, description, date); card.append(emblem, copy); list.append(card);
      });
    };
    renderList($('#badgeList'));
    renderList($('#profileBadgeList'));
  }

  function renderConnections(connections) {
    knownConnections = connections || [];
    const select = $('#connectionSelect'); const previous = activeConnectionId || select.value; select.replaceChildren();
    const first = document.createElement('option'); first.value = ''; first.textContent = language === 'fa' ? 'یک ارتباط را انتخاب کن' : 'Choose a connection'; select.append(first);
    knownConnections.forEach(c => { const o = document.createElement('option'); o.value = c.connectionId; o.textContent = (c.displayName || c.username) + ' · @' + c.username; select.append(o); });
    if (knownConnections.some(c => c.connectionId === previous)) {
      activeConnectionId = previous; select.value = previous;
    } else {
      activeConnectionId = ''; select.value = '';
      $('#chatRoomView').classList.add('hidden'); $('#chatInboxView').classList.remove('hidden');
    }
    renderConversationList();
    if (activeConnectionId) openConversation(activeConnectionId, false);
  }

  function renderConversationList() {
    const list = $('#conversationList'); list.replaceChildren();
    if (!knownConnections.length) {
      const p = document.createElement('p'); p.className = 'empty';
      p.textContent = language === 'fa' ? 'هنوز ارتباطی نداری. وقتی برخوردی را دوطرفه تأیید کنید، گفت‌وگویتان اینجا ظاهر می‌شود.' : 'No connections yet. Mutually confirmed encounters will appear here.';
      list.append(p); return;
    }
    knownConnections.forEach(c => {
      const button = document.createElement('button'); button.type = 'button'; button.className = 'conversation-item';
      button.addEventListener('click', () => openConversation(c.connectionId));
      const avatar = document.createElement('span'); avatar.className = 'chat-avatar';
      avatar.textContent = (c.displayName || c.username || '✳').trim().slice(0,1).toUpperCase();
      const details = document.createElement('span'); details.className = 'conversation-details';
      const name = document.createElement('strong'); name.textContent = c.displayName || c.username;
      const username = document.createElement('small'); username.textContent = '@' + c.username;
      const preview = document.createElement('small'); preview.className = 'conversation-preview';
      const related = cachedMessages.filter(m => m.senderId === c.userId || m.receiverId === c.userId);
      const last = related[related.length - 1];
      preview.textContent = last ? (last.messageName || last.body || (language === 'fa' ? 'رسانه' : 'Media')) : (language === 'fa' ? 'شروع یک گفت‌وگوی تازه' : 'Start a new conversation');
      details.append(name, username, preview);
      const unreadCount = related.filter(m => m.receiverId === currentUser?.$id && m.senderId === c.userId && m.status !== 'read').length;
      if (unreadCount) {
        const unread = document.createElement('span'); unread.className = 'conversation-unread';
        unread.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
        unread.setAttribute('aria-label', language === 'fa' ? unreadCount + ' پیام خوانده‌نشده' : unreadCount + ' unread messages');
        button.append(avatar, details, unread);
      } else button.append(avatar, details);
      const arrow = document.createElement('span'); arrow.className = 'conversation-arrow'; arrow.textContent = '‹';
      button.append(arrow); list.append(button);
    });
  }

  function openConversation(connectionId, refresh = true) {
    const person = knownConnections.find(c => c.connectionId === connectionId);
    if (!person) return;
    activeConnectionId = connectionId; $('#connectionSelect').value = connectionId;
    $('#chatInboxView').classList.add('hidden'); $('#chatRoomView').classList.remove('hidden');
    $('#chatPersonName').textContent = person.displayName || person.username;
    $('#chatPersonUsername').textContent = '@' + person.username;
    $('#chatAvatar').textContent = (person.displayName || person.username || '✳').trim().slice(0,1).toUpperCase();
    renderMessages(cachedMessages);
    callCore('markRead', { connectionId }).then(() => loadMessages()).catch(error => console.warn('Could not mark messages read:', error));
    if (refresh) loadMessages();
  }

  function openChatProfile() {
    const person = knownConnections.find(c => c.connectionId === activeConnectionId);
    if (!person) return;
    applyProfileBackground($('#profileModalCover'), person.profileBackground);
    $('#profileModalName').textContent = person.displayName || person.username;
    $('#profileModalUsername').textContent = '@' + person.username;
    $('#profileModalAccount').textContent = '@' + person.username;
    $('#profileModalBio').textContent = person.biography || (language === 'fa' ? 'هنوز بیوگرافی‌ای ننوشته است.' : 'No biography yet.');
    $('#profileModalAgeSection').classList.toggle('hidden', person.age === null || person.age === undefined);
    $('#profileModalAge').textContent = language === 'fa' ? String(person.age) + ' سال' : String(person.age) + ' years old';
    $('#profileModalAgeLabel').textContent = language === 'fa' ? 'سن' : 'Age';
    $('#profileModalAvatar').textContent = (person.displayName || person.username || '✳').trim().slice(0,1).toUpperCase();
    $('#profileModalConnection').textContent = language === 'fa' ? 'ارتباط تأییدشده · امکان گفت‌وگو فعال است' : 'Confirmed connection · messaging is active';
    $('#profileModalAccountLabel').textContent = language === 'fa' ? 'شناسهٔ عمومی' : 'Public username';
    $('#profileModalBioLabel').textContent = language === 'fa' ? 'دربارهٔ من' : 'About me';
    $('#chatProfileModal').classList.remove('hidden');
  }

  async function sendConnectedMessage() {
    const connectionId = activeConnectionId || $('#connectionSelect').value;
    const body = $('#chatInput').value.trim();
    if (!connectionId) { setNotice('#chatNotice', language === 'fa' ? 'ابتدا یک گفت‌وگوی تأییدشده را باز کن.' : 'Open a confirmed conversation first.', true); return; }
    if (!body || body.length > 500) { setNotice('#chatNotice', language === 'fa' ? 'پیام باید بین ۱ تا ۵۰۰ نویسه باشد.' : 'Message must be 1–500 characters.', true); return; }
    const button = $('#chatSendButton'); button.disabled = true;
    setNotice('#chatNotice', language === 'fa' ? 'در حال ذخیرهٔ پیام...' : 'Saving message...');
    try {
      const result = await callCore('sendMessage', { connectionId, body });
      if (!result.messageId) throw new Error(language === 'fa' ? 'سرور ذخیرهٔ پیام را تأیید نکرد.' : 'The server did not confirm message storage.');
      $('#chatInput').value = ''; $('#chatCharCount').textContent = '0';
      setNotice('#chatNotice', language === 'fa' ? 'پیام در سرور ذخیره شد.' : 'Message stored on the server.');
      await loadMessages();
    } catch (e) { setNotice('#chatNotice', explainError(e), true); }
    finally { button.disabled = false; }
  }

  function getMediaDuration(file) {
    return new Promise((resolve, reject) => {
      const media = document.createElement(file.type.startsWith('video/') ? 'video' : 'audio');
      const url = URL.createObjectURL(file);
      media.preload = 'metadata';
      media.onloadedmetadata = () => { const duration = Number.isFinite(media.duration) ? Math.ceil(media.duration) : 0; URL.revokeObjectURL(url); resolve(duration); };
      media.onerror = () => { URL.revokeObjectURL(url); reject(new Error(language === 'fa' ? 'خواندن مدت فایل ممکن نشد.' : 'Could not read media duration.')); };
      media.src = url;
    });
  }

  async function uploadChatMedia(file, mediaType, durationSeconds = 0) {
    if (!activeConnectionId || !currentUser) throw new Error(language === 'fa' ? 'ابتدا یک گفت‌وگوی فعال را باز کن.' : 'Open an active conversation first.');
    if (!file || file.size > 50000000) throw new Error(language === 'fa' ? 'حجم هر فایل باید حداکثر ۵۰ مگابایت باشد.' : 'Each file must be 50 MB or smaller.');
    if (mediaType === 'video' && (!durationSeconds || durationSeconds > 60)) throw new Error(language === 'fa' ? 'مدت ویدئو باید حداکثر ۶۰ ثانیه باشد.' : 'Videos must be 60 seconds or shorter.');
    const normalizedMime = String(file.type || '').split(';')[0].trim().toLowerCase();
    const allowed = mediaType === 'photo' ? /^image\/(jpeg|png|webp)$/ :
      mediaType === 'video' ? /^video\/(mp4|webm|quicktime)$/ : /^audio\/(mpeg|mp4|ogg|wav|webm|x-wav|aac|x-m4a)$/;
    if (!allowed.test(normalizedMime)) throw new Error(language === 'fa' ? 'قالب این فایل پشتیبانی نمی‌شود.' : 'This file format is not supported.');
    const reservation = await callCore('reserveMediaUpload', { connectionId: activeConnectionId, mediaType, fileName: file.name, mimeType: file.type, fileSize: file.size, durationSeconds });
    if (!reservation.reservationId || !reservation.recipientId) throw new Error(reservation.error || 'Could not reserve media quota.');
    let uploaded = false;
    try {
      // Browser sessions can grant permissions only to the current user.
      // The trusted Core Function grants the recipient access after upload.
      const permissions = [
        Permission.read(Role.user(currentUser.$id)),
        Permission.delete(Role.user(currentUser.$id))
      ];
      const progress = $('#mediaUploadProgress');
      progress.classList.remove('hidden'); progress.value = 0;
      await storage.createFile({ bucketId: MEDIA_BUCKET_ID, fileId: reservation.reservationId, file, permissions }, (event) => {
        progress.value = event.progress || 0;
      });
      uploaded = true;
      const result = await callCore('sendMediaMessage', { connectionId: activeConnectionId, reservationId: reservation.reservationId, durationSeconds });
      if (!result.messageId) throw new Error(result.error || 'The server did not confirm the media message.');
      setNotice('#chatNotice', language === 'fa' ? 'رسانه با موفقیت ارسال شد.' : 'Media sent successfully.');
      await loadMessages();
    } catch (error) {
      try { await callCore('cancelMediaUpload', { reservationId: reservation.reservationId }); } catch {}
      if (uploaded) { try { await storage.deleteFile({ bucketId: MEDIA_BUCKET_ID, fileId: reservation.reservationId }); } catch {} }
      throw error;
    } finally {
      $('#mediaUploadProgress').classList.add('hidden'); $('#mediaUploadProgress').value = 0;
    }
  }

  function clearPendingMedia() {
    pendingMedia.forEach(item => URL.revokeObjectURL(item.previewUrl));
    pendingMedia = [];
    $('#mediaPreview').replaceChildren();
    $('#mediaPreview').classList.add('hidden');
  }

  function renderPendingMedia() {
    const panel = $('#mediaPreview');
    panel.replaceChildren();
    if (!pendingMedia.length) { panel.classList.add('hidden'); return; }
    panel.classList.remove('hidden');
    const title = document.createElement('p');
    title.className = 'media-preview-title';
    title.textContent = language === 'fa' ? 'پیش‌نمایش؛ هنوز ارسال نشده' : 'Preview — not sent yet';
    panel.append(title);
    pendingMedia.forEach((item, index) => {
      const row = document.createElement('div'); row.className = 'media-preview-item';
      if (item.type === 'photo') {
        const image = document.createElement('img'); image.src = item.previewUrl; image.alt = item.file.name; row.append(image);
      } else if (item.type === 'video') {
        const video = document.createElement('video'); video.src = item.previewUrl; video.controls = true; video.playsInline = true; row.append(video);
      } else {
        const audio = document.createElement('audio'); audio.src = item.previewUrl; audio.controls = true; row.append(audio);
      }
      const name = document.createElement('span'); name.textContent = item.file.name; row.append(name);
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'chat-tool media-remove';
      remove.textContent = language === 'fa' ? 'حذف' : 'Remove';
      remove.addEventListener('click', () => {
        URL.revokeObjectURL(item.previewUrl);
        pendingMedia.splice(index, 1);
        renderPendingMedia();
      });
      row.append(remove); panel.append(row);
    });
    const actions = document.createElement('div'); actions.className = 'media-preview-actions';
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.className = 'secondary compact';
    cancel.textContent = language === 'fa' ? 'لغو و حذف همه' : 'Cancel all';
    cancel.addEventListener('click', clearPendingMedia);
    const confirm = document.createElement('button'); confirm.type = 'button'; confirm.className = 'primary compact';
    confirm.textContent = language === 'fa' ? 'تأیید و ارسال' : 'Confirm & send';
    confirm.addEventListener('click', sendPendingMedia);
    actions.append(cancel, confirm); panel.append(actions);
  }

  async function chooseChatFiles(event) {
    const files = [...(event.target.files || [])]; event.target.value = '';
    clearPendingMedia();
    try {
      for (const file of files) {
        const type = file.type.startsWith('image/') ? 'photo' : file.type.startsWith('video/') ? 'video' : 'audio';
        const duration = type === 'video' || type === 'audio' ? await getMediaDuration(file) : 0;
        if (file.size > 50000000) throw new Error(language === 'fa' ? 'حجم هر فایل باید حداکثر ۵۰ مگابایت باشد.' : 'Each file must be 50 MB or smaller.');
        if (type === 'video' && (!duration || duration > 60)) throw new Error(language === 'fa' ? 'مدت ویدئو باید حداکثر ۶۰ ثانیه باشد.' : 'Videos must be 60 seconds or shorter.');
        pendingMedia.push({ file, type, duration, previewUrl: URL.createObjectURL(file) });
      }
      renderPendingMedia();
    } catch (error) { clearPendingMedia(); setNotice('#chatNotice', explainError(error), true); }
  }

  async function sendPendingMedia() {
    if (!pendingMedia.length) return;
    const confirm = $('#mediaPreview .primary');
    confirm.disabled = true;
    try {
      while (pendingMedia.length) {
        const item = pendingMedia[0];
        await uploadChatMedia(item.file, item.type, item.duration);
        URL.revokeObjectURL(item.previewUrl);
        pendingMedia.shift();
      }
      setNotice('#chatNotice', language === 'fa' ? 'همهٔ رسانه‌ها ارسال شدند.' : 'All media sent.');
    } catch (error) { setNotice('#chatNotice', explainError(error), true); }
    finally { renderPendingMedia(); }
  }

  async function toggleVoiceRecording() {
    const button = $('#voiceRecordButton');
    if (mediaRecorder && mediaRecorder.state === 'recording') {
      mediaRecorder.stop(); button.textContent = language === 'fa' ? 'در حال آماده‌سازی...' : 'Preparing...'; button.disabled = true; return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      setNotice('#chatNotice', language === 'fa' ? 'ضبط صدا در این مرورگر پشتیبانی نمی‌شود.' : 'Voice recording is not supported in this browser.', true); return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceChunks = [];
      mediaRecorder = new MediaRecorder(stream);
      mediaRecorder.ondataavailable = (event) => { if (event.data.size) voiceChunks.push(event.data); };
      mediaRecorder.onerror = () => { stream.getTracks().forEach(track => track.stop()); button.disabled = false; };
      mediaRecorder.onstop = async () => {
        stream.getTracks().forEach(track => track.stop());
        try {
          const blob = new Blob(voiceChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
          const extension = blob.type.includes('ogg') ? 'ogg' : blob.type.includes('mp4') ? 'm4a' : 'webm';
          const file = new File([blob], 'voice-' + Date.now() + '.' + extension, { type: blob.type });
          clearPendingMedia(); pendingMedia.push({ file, type: 'voice', duration: 0, previewUrl: URL.createObjectURL(file) }); renderPendingMedia();
        } catch (error) { setNotice('#chatNotice', explainError(error), true); }
        finally { button.disabled = false; button.textContent = language === 'fa' ? '🎙 ضبط صدا' : '🎙 Record voice'; }
      };
      mediaRecorder.start();
      button.textContent = language === 'fa' ? '■ توقف ضبط' : '■ Stop recording';
    } catch (error) { setNotice('#chatNotice', language === 'fa' ? 'اجازهٔ دسترسی به میکروفون داده نشد.' : 'Microphone permission was not granted.', true); }
  }

  function renderMessages(rows) {
    cachedMessages = Array.isArray(rows) ? rows : [];
    const unreadDot = $('#messagesUnreadDot');
    if (unreadDot) {
      const hasUnread = cachedMessages.some(message =>
        message.receiverId === currentUser?.$id && message.status !== 'read'
      );
      unreadDot.classList.toggle('has-unread', hasUnread);
      unreadDot.setAttribute('aria-label', hasUnread
        ? (language === 'fa' ? 'پیام خوانده‌نشده وجود دارد' : 'Unread messages')
        : (language === 'fa' ? 'پیام خوانده‌نشده‌ای نیست' : 'No unread messages'));
    }
    renderConversationList();
    const list = $('#chatThread');
    if (!list) return;
    list.replaceChildren();
    if (!currentUser) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = language === 'fa' ? 'برای دیدن پیام‌ها وارد حساب شو.' : 'Sign in to see your messages.';
      list.append(p);
      return;
    }
    const person = knownConnections.find(c => c.connectionId === activeConnectionId);
    const hiddenKey = 'q_hidden_messages_' + currentUser.$id;
    let hiddenIds = [];
    try { hiddenIds = JSON.parse(localStorage.getItem(hiddenKey) || '[]'); } catch {}
    const visibleRows = person ? rows.filter(m => (m.senderId === person.userId || m.receiverId === person.userId) && !hiddenIds.includes(m.$id)) : [];
    if (!activeConnectionId) {
      list.replaceChildren();
      const p = document.createElement('p'); p.className = 'empty';
      p.textContent = language === 'fa' ? 'برای شروع، یکی از گفت‌وگوها را انتخاب کن.' : 'Choose a conversation to begin.';
      list.append(p); return;
    }
    if (!visibleRows.length) {
      const p = document.createElement('p');
      p.className = 'empty';
      p.textContent = language === 'fa' ? 'هنوز پیامی نداری؛ پس از یک ارتباط تأییدشده می‌توانی گفت‌وگو را شروع کنی.' : 'No messages yet. Start a conversation after a confirmed connection.';
      list.append(p);
      return;
    }
    visibleRows.forEach((message) => {
      const card = document.createElement('article');
      card.className = 'message-card ' + (message.senderId === currentUser.$id ? 'message-outgoing' : 'message-incoming');
      if (message.mediaFileId && message.mediaType) {
        const fileView = storage.getFileView({ bucketId: MEDIA_BUCKET_ID, fileId: message.mediaFileId });
        const url = fileView instanceof URL ? fileView.href : String(fileView);
        const caption = document.createElement('p');
        caption.textContent = message.mediaName || (language === 'fa' ? 'رسانهٔ پیوست‌شده' : 'Attached media');
        if (message.mediaType === 'photo') {
          const media = document.createElement('img'); media.src = url; media.alt = caption.textContent; media.loading = 'lazy'; media.className = 'chat-media-image'; card.append(media);
        } else if (message.mediaType === 'video') {
          const media = document.createElement('video'); media.src = url; media.controls = true; media.playsInline = true; media.preload = 'metadata'; media.className = 'chat-media-player'; card.append(media);
        } else {
          const media = document.createElement('audio'); media.src = url; media.controls = true; media.preload = 'metadata'; media.className = 'chat-media-audio'; card.append(media);
        }
        card.append(caption);
      } else {
        const body = document.createElement('p'); body.textContent = message.body || '';
        card.append(body);
      }
      const small = document.createElement('small');
      small.textContent = new Date(message.$createdAt).toLocaleString(language === 'fa' ? 'fa-IR' : 'en');
      card.append(small);
      const actions = document.createElement('div'); actions.className = 'message-actions hidden';
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'message-delete';
      remove.textContent = language === 'fa' ? 'حذف' : 'Delete';
      const bothLabel = document.createElement('label'); bothLabel.className = 'delete-both-option';
      const both = document.createElement('input'); both.type = 'checkbox'; both.checked = false;
      const bothText = document.createElement('span'); bothText.textContent = language === 'fa' ? 'حذف برای هر دو' : 'Delete for both';
      bothLabel.append(both, bothText);
      remove.addEventListener('click', async () => {
        if (both.checked) {
          const prompt = language === 'fa' ? 'این پیام و رسانهٔ آن برای هر دو نفر حذف شود؟' : 'Delete this message and its media for both people?';
          if (!window.confirm(prompt)) return;
          remove.disabled = true;
          try { await callCore('deleteMessage', { messageId: message.$id }); await loadMessages(); }
          catch (error) { remove.disabled = false; setNotice('#chatNotice', explainError(error), true); }
        } else {
          const prompt = language === 'fa' ? 'این پیام فقط از گفت‌وگوی خودت پنهان شود؟ طرف مقابل همچنان آن را می‌بیند.' : 'Hide this message only from your chat? The other person will still see it.';
          if (!window.confirm(prompt)) return;
          const key = 'q_hidden_messages_' + currentUser.$id;
          let hidden = [];
          try { hidden = JSON.parse(localStorage.getItem(key) || '[]'); } catch {}
          if (!hidden.includes(message.$id)) hidden.push(message.$id);
          localStorage.setItem(key, JSON.stringify(hidden));
          card.remove();
        }
      });
      actions.append(remove, bothLabel); card.append(actions);
      let pressTimer = null;
      const revealActions = () => { actions.classList.remove('hidden'); card.classList.add('message-actions-open'); };
      card.addEventListener('contextmenu', event => { event.preventDefault(); revealActions(); });
      card.addEventListener('pointerdown', event => {
        if (event.target.closest('button,input,audio,video')) return;
        pressTimer = window.setTimeout(revealActions, 500);
      });
      ['pointerup','pointerleave','pointercancel'].forEach(name => card.addEventListener(name, () => { if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; } }));

      list.append(card);
    });
  }

  async function loadMessages() {
    if (!currentUser) return renderMessages([]);
    try {
      // Read through the authenticated core function so inbox requests use
      // the same verified identity and server-side database access as sends.
      const payload = await callCore('inbox');
      if (!Array.isArray(payload.rows)) throw new Error(payload.error || 'Invalid inbox response.');
      renderMessages(payload.rows);
      return true;
    } catch (error) {
      setNotice('#chatNotice', explainError(error), true);
      return false;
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

  // Keep the bottom-nav unread indicator current even when the Messages view
  // is not open or realtime delivery is unavailable on the current connection.
  window.setInterval(() => {
    if (currentUser?.emailVerification && document.visibilityState === 'visible') {
      loadMessages();
    }
  }, 12000);
  window.addEventListener('focus', () => {
    if (currentUser?.emailVerification) loadMessages();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && currentUser?.emailVerification) loadMessages();
  });

  document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => {
    const view = button.dataset.view;
    if ((view === 'send' || view === 'encounters' || view === 'messages') && (!currentUser || !currentUser.emailVerification)) {
      show('account');
      setNotice('#authNotice', !currentUser ? (language === 'fa' ? 'برای رها کردن قاصدک یا استفاده از پیام‌رسان وارد حساب شو.' : 'Sign in to release a dandelion or use messaging.') : (language === 'fa' ? 'ابتدا ایمیلت را تأیید کن.' : 'Verify your email first.'), true);
      return;
    }
    show(view);
  }));
  document.querySelectorAll('[data-go]').forEach((button) => button.addEventListener('click', () => show(button.dataset.go)));
  $('#accountButton').addEventListener('click', () => show('account'));
  // Bind login immediately after the account navigation so unrelated UI setup cannot disable sign-in.
  // Sign-in is triggered only by an explicit click on the sign-in button.
  const avatarLightbox = $('#avatarLightbox');
  const avatarLightboxImage = $('#avatarLightboxImage');
  const avatarZoomIn = $('#avatarZoomIn');
  const avatarZoomOut = $('#avatarZoomOut');
  const avatarZoomReset = $('#avatarZoomReset');
  let avatarZoom = 1, avatarPanX = 0, avatarPanY = 0;
  const avatarPointers = new Map();
  let avatarPinchStart = 0, avatarPinchZoom = 1, avatarPanStart = null;

  const setAvatarZoom = (value) => {
    avatarZoom = Math.min(4, Math.max(1, Number(value) || 1));
    if (avatarZoom === 1) avatarPanX = avatarPanY = 0;
    avatarLightboxImage.style.transform = 'translate3d(' + avatarPanX + 'px,' + avatarPanY + 'px,0) scale(' + avatarZoom + ')';
    avatarLightboxImage.classList.toggle('is-zoomed', avatarZoom > 1);
    avatarZoomReset.textContent = avatarZoom.toFixed(1).replace(/\\.0$/, '') + '×';
    avatarZoomOut.disabled = avatarZoom <= 1;
    avatarZoomIn.disabled = avatarZoom >= 4;
  };
  const resetAvatarPointers = () => { avatarPointers.clear(); avatarPinchStart = 0; avatarPanStart = null; };
  const closeAvatarLightbox = () => {
    avatarLightbox.classList.add('hidden');
    resetAvatarPointers();
    setAvatarZoom(1);
    avatarLightboxImage.removeAttribute('src');
  };
  const openAvatarLightbox = (event) => {
    event.preventDefault();
    event.stopPropagation();
    const image = $('#profileAvatarImage');
    if (image.classList.contains('hidden') || !image.getAttribute('src')) return;
    avatarLightboxImage.src = image.currentSrc || image.src;
    resetAvatarPointers();
    setAvatarZoom(1);
    avatarLightbox.classList.remove('hidden');
    avatarZoomReset.focus?.();
  };
  $('#profileAvatarImage').addEventListener('click', openAvatarLightbox);
  $('.profile-summary-avatar').addEventListener('click', openAvatarLightbox);
  $('#avatarLightboxClose').addEventListener('click', closeAvatarLightbox);
  avatarZoomIn.addEventListener('click', () => setAvatarZoom(avatarZoom + 0.5));
  avatarZoomOut.addEventListener('click', () => setAvatarZoom(avatarZoom - 0.5));
  avatarZoomReset.addEventListener('click', () => setAvatarZoom(1));
  avatarLightbox.addEventListener('click', (event) => { if (event.target === avatarLightbox) closeAvatarLightbox(); });
  avatarLightbox.addEventListener('wheel', (event) => {
    if (avatarLightbox.classList.contains('hidden')) return;
    event.preventDefault();
    setAvatarZoom(avatarZoom + (event.deltaY < 0 ? 0.2 : -0.2));
  }, { passive: false });
  // A single tap/click on the enlarged photo toggles a useful 2x zoom on touch devices too.
  avatarLightboxImage.addEventListener('click', (event) => { event.preventDefault(); setAvatarZoom(avatarZoom > 1 ? 1 : 2); });
  avatarLightbox.addEventListener('pointerdown', (event) => {
    if (event.target.closest('button') || (event.pointerType === 'mouse' && event.button !== 0)) return;
    event.target.setPointerCapture?.(event.pointerId);
    avatarPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (avatarPointers.size === 2) {
      const p = [...avatarPointers.values()];
      avatarPinchStart = Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y);
      avatarPinchZoom = avatarZoom;
      avatarPanStart = null;
    } else if (avatarPointers.size === 1 && avatarZoom > 1) {
      avatarPanStart = { x:event.clientX,y:event.clientY,px:avatarPanX,py:avatarPanY };
    }
  });
  avatarLightbox.addEventListener('pointermove', (event) => {
    if (!avatarPointers.has(event.pointerId)) return;
    avatarPointers.set(event.pointerId, { x:event.clientX,y:event.clientY });
    if (avatarPointers.size >= 2 && avatarPinchStart) {
      const p=[...avatarPointers.values()];
      const distance=Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y);
      setAvatarZoom(avatarPinchZoom*distance/avatarPinchStart);
    } else if (avatarPointers.size === 1 && avatarPanStart && avatarZoom > 1) {
      avatarPanX=avatarPanStart.px+event.clientX-avatarPanStart.x;
      avatarPanY=avatarPanStart.py+event.clientY-avatarPanStart.y;
      setAvatarZoom(avatarZoom);
    }
  });
  const finishAvatarPointer = (event) => {
    avatarPointers.delete(event.pointerId);
    if (avatarPointers.size < 2) avatarPinchStart=0;
    if (avatarPointers.size === 1 && avatarZoom > 1) {
      const p=[...avatarPointers.values()][0];
      avatarPanStart={x:p.x,y:p.y,px:avatarPanX,py:avatarPanY};
    } else avatarPanStart=null;
  };
  avatarLightbox.addEventListener('pointerup',finishAvatarPointer);
  avatarLightbox.addEventListener('pointercancel',finishAvatarPointer);
  document.addEventListener('keydown',(event)=>{if(event.key==='Escape'&&!avatarLightbox.classList.contains('hidden'))closeAvatarLightbox();});
  $('#profileAvatarButton').addEventListener('click', () => {
    if (!currentUser || !currentUser.emailVerification) {
      setNotice('#profileNotice', language === 'fa' ? 'برای تغییر عکس، ابتدا ایمیل حسابت را تأیید کن.' : 'Verify your email before changing your photo.', true);
      return;
    }
    $('#profileAvatarInput').click();
  });
  $('#profileAvatarInput').addEventListener('change', async () => {
    const file = $('#profileAvatarInput').files?.[0];
    if (!file) return;
    if (!/^image\/(jpeg|png|webp)$/i.test(file.type) || file.size > 5 * 1024 * 1024) {
      setNotice('#profileNotice', language === 'fa' ? 'فقط عکس JPG، PNG یا WebP تا حجم ۵ مگابایت مجاز است.' : 'Choose a JPG, PNG or WebP image up to 5 MB.', true);
      $('#profileAvatarInput').value = '';
      return;
    }
    const button = $('#profileAvatarButton');
    button.disabled = true;
    const previousId = currentPrefs.avatarFileId || '';
    let uploadedId = '';
    try {
      uploadedId = ID.unique();
      await storage.createFile({
        bucketId: MEDIA_BUCKET_ID,
        fileId: uploadedId,
        file,
        permissions: [Permission.read(Role.users()), Permission.delete(Role.user(currentUser.$id))]
      });
      const nextPrefs = { ...currentPrefs, avatarFileId: uploadedId };
      await account.updatePrefs(nextPrefs);
      currentPrefs = nextPrefs;
      updateAccountUI();
      if (previousId && previousId !== uploadedId) {
        try { await storage.deleteFile({ bucketId: MEDIA_BUCKET_ID, fileId: previousId }); } catch {}
      }
      setNotice('#profileNotice', language === 'fa' ? 'عکس پروفایل با موفقیت ذخیره شد.' : 'Profile photo saved successfully.');
    } catch (error) {
      if (uploadedId) { try { await storage.deleteFile({ bucketId: MEDIA_BUCKET_ID, fileId: uploadedId }); } catch {} }
      setNotice('#profileNotice', explainError(error), true);
    } finally {
      button.disabled = false;
      $('#profileAvatarInput').value = '';
    }
  });
  $('#profileEditShortcut').addEventListener('click', () => {
    show('account');
    const panel = $('#profileEditPanel');
    panel.classList.remove('hidden');
    $('#profileBirthDate').value = currentPrefs.birthDate || '';
    $('#profileBirthDate').readOnly = Boolean(currentPrefs.birthDate);
    $('#profileBirthDate').disabled = Boolean(currentPrefs.birthDate);
    $('#profileAge').value = currentPrefs.age || '';
    $('#profileGender').value = currentPrefs.gender || 'woman';
    $('#profileInterest').value = currentPrefs.interestedGender || 'both';
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#profileBadgesShortcut').addEventListener('click', () => {
    const panel = $('#profileBadgesPanel');
    panel.classList.remove('hidden');
    if (currentUser && currentUser.emailVerification) loadCoreState();
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('#profileBadgesClose').addEventListener('click', () => $('#profileBadgesPanel').classList.add('hidden'));
  $('#profilePrivacyShortcut').addEventListener('click', () => {
    if (!currentUser || !currentProfile) return;
    $('#privacyShowBiography').checked = currentPrefs.showBiography !== false;
    $('#privacyShowInDiscovery').checked = currentPrefs.showInDiscovery !== false;
    $('#privacyShowAge').checked = currentPrefs.showAge !== false;
    $('#privacyNotice').textContent = '';
    $('#profilePrivacyPanel').classList.remove('hidden');
    $('#profilePrivacyPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('#profilePrivacyClose').addEventListener('click', () => $('#profilePrivacyPanel').classList.add('hidden'));
  $('#savePrivacyButton').addEventListener('click', async () => {
    const button = $('#savePrivacyButton'); button.disabled = true;
    try {
      const updatedPrefs = { ...currentPrefs, showBiography: $('#privacyShowBiography').checked,
        showInDiscovery: $('#privacyShowInDiscovery').checked,
        showAge: $('#privacyShowAge').checked };
      await account.updatePrefs(updatedPrefs); currentPrefs = updatedPrefs;
      setNotice('#privacyNotice', language === 'fa' ? 'تنظیم حریم خصوصی ذخیره شد.' : 'Privacy settings saved.');
    } catch (error) { setNotice('#privacyNotice', explainError(error), true); }
    finally { button.disabled = false; }
  });
  async function refreshCollectionInventory() {
    const note = $('#collectionInventoryNotice');
    note.textContent = language === 'fa' ? 'در حال همگام‌سازی موجودی...' : 'Syncing your inventory...';
    const result = await callCore('inventory');
    const owned = new Set((result.items || []).filter(item => item.status === 'owned').map(item => item.itemId));
    document.querySelectorAll('[data-inventory-item]').forEach(card => {
      const isOwned = owned.has(card.dataset.inventoryItem);
      const state = card.querySelector('.collection-item-state');
      if (state) {
        state.textContent = isOwned
          ? (language === 'fa' ? 'در کلکسیون تو' : 'Owned')
          : (language === 'fa' ? 'قفل‌شده' : 'Locked');
        state.classList.toggle('locked', !isOwned);
      }
      const equip = card.querySelector('[data-collection-equip]');
      if (equip) equip.hidden = !isOwned;
    });
    note.textContent = language === 'fa'
      ? 'شش پس‌زمینه، آواتار پایه و قاب سپیده‌دم در موجودی امن تو ثبت شده‌اند؛ طرح‌های ویژهٔ دیگر فعلاً پیش‌نمایش‌اند.'
      : 'Six backgrounds, the starter avatar and Dawn frame are recorded in secure inventory; other premium designs remain previews.';
    return result;
  }

  $('#profileCollectionShortcut').addEventListener('click', async () => {
    if (!currentUser || !currentProfile) return;
    $('#profileCollectionPanel').classList.remove('hidden');
    $('#profileCollectionPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    try { await refreshCollectionInventory(); }
    catch (error) {
      $('#collectionInventoryNotice').textContent = explainError(error);
    }
  });
  document.querySelectorAll('[data-collection-equip]').forEach(button => {
    button.addEventListener('click', async () => {
      if (!currentUser || button.disabled) return;
      const itemId = button.dataset.inventoryItem || '';
      button.disabled = true;
      try {
        if (itemId.startsWith('background:')) {
          const result = await callCore('equipBackground', { itemId });
          currentPrefs = { ...currentPrefs, profileBackground: result.profileBackground };
          applyProfileBackground(document.querySelector('.profile-summary-card'), result.profileBackground);
          document.querySelectorAll('[data-profile-bg]').forEach(item =>
            item.classList.toggle('selected', item.dataset.profileBg === result.profileBackground));
          $('#collectionInventoryNotice').textContent = language === 'fa' ? 'پس‌زمینه از کلکسیون تجهیز شد.' : 'Background equipped from your collection.';
        } else {
          const result = await callCore('equipCosmetic', { itemId });
          if (result.itemType === 'avatar') currentPrefs = { ...currentPrefs, profileAvatarStyle: itemId };
          if (result.itemType === 'frame') currentPrefs = { ...currentPrefs, profileFrame: itemId };
          updateAccountUI();
          $('#collectionInventoryNotice').textContent = language === 'fa' ? 'آیتم از کلکسیون تجهیز شد.' : 'Collection item equipped.';
        }
      } catch (error) {
        $('#collectionInventoryNotice').textContent = explainError(error);
      } finally { button.disabled = false; }
    });
  });
  $('#profileCollectionClose').addEventListener('click', () => $('#profileCollectionPanel').classList.add('hidden'));
  document.querySelectorAll('[data-collection-filter]').forEach(tab => {
    tab.addEventListener('click', () => {
      const filter = tab.dataset.collectionFilter;
      document.querySelectorAll('[data-collection-filter]').forEach(item => item.classList.toggle('selected', item === tab));
      document.querySelectorAll('#collectionCatalog [data-collection-type]').forEach(item => {
        item.classList.toggle('hidden', filter !== 'all' && item.dataset.collectionType !== filter);
      });
    });
  });
  $('#profileBackgroundShortcut').addEventListener('click', async () => {
    if (!currentUser || !currentProfile) return;
    $('#profileBackgroundNotice').textContent = language === 'fa' ? 'در حال بررسی مالکیت...' : 'Checking ownership...';
    $('#profileBackgroundPanel').classList.remove('hidden');
    $('#profileBackgroundPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    try {
      const inventory = await callCore('inventory');
      const owned = new Set((inventory.items || []).filter(item => item.status === 'owned').map(item => item.itemId));
      document.querySelectorAll('[data-profile-bg]').forEach(choice => {
        const isOwned = owned.has('background:' + choice.dataset.profileBg);
        choice.disabled = !isOwned;
        choice.classList.toggle('selected', choice.dataset.profileBg === inventory.equippedBackground);
      });
      $('#profileBackgroundNotice').textContent = language === 'fa'
        ? 'فقط پس‌زمینه‌های موجود در کلکسیون قابل انتخاب‌اند.'
        : 'Only backgrounds in your collection can be selected.';
    } catch (error) {
      $('#profileBackgroundNotice').textContent = explainError(error);
    }
  });
  $('#profileBackgroundClose').addEventListener('click', () => $('#profileBackgroundPanel').classList.add('hidden'));
  document.querySelectorAll('[data-profile-bg]').forEach(choice => {
    choice.addEventListener('click', async () => {
      const button = choice;
      const nextBackground = normalizeProfileBackground(button.dataset.profileBg);
      if (!currentUser || !currentProfile || button.disabled) return;
      button.disabled = true;
      try {
        const result = await callCore('equipBackground', { itemId: 'background:' + nextBackground });
        currentPrefs = { ...currentPrefs, profileBackground: result.profileBackground };
        applyProfileBackground(document.querySelector('.profile-summary-card'), nextBackground);
        document.querySelectorAll('[data-profile-bg]').forEach(item => item.classList.toggle('selected', item.dataset.profileBg === nextBackground));
        setNotice('#profileBackgroundNotice', language === 'fa' ? 'پس‌زمینه پروفایل ذخیره شد.' : 'Profile background saved.');
      } catch (error) {
        setNotice('#profileBackgroundNotice', explainError(error), true);
      } finally { button.disabled = false; }
    });
  });
  $('#profileWalletShortcut').addEventListener('click', () => {
    const panel = $('#walletPanel');
    panel.classList.remove('hidden');
    if (currentUser && currentUser.emailVerification) loadCoreState();
    panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('#walletCloseButton').addEventListener('click', () => $('#walletPanel').classList.add('hidden'));
    $('#profileGuestLogin').addEventListener('click', () => show('account'));
  $('#profileSettingsShortcut').addEventListener('click', () => {
    if (!currentUser) return;
    $('#profileSettingsPanel').classList.remove('hidden');
    $('#profileSettingsPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('#profileSettingsClose').addEventListener('click', () => $('#profileSettingsPanel').classList.add('hidden'));
  $('#profilePasswordShortcut').addEventListener('click', () => {
    if (!currentUser) return;
    $('#currentPasswordInput').value = '';
    $('#newPasswordInput').value = '';
    $('#confirmPasswordInput').value = '';
    setNotice('#passwordNotice', '');
    $('#profileSecurityPanel').classList.remove('hidden');
    $('#profileSecurityPanel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  $('#profileSecurityClose').addEventListener('click', () => $('#profileSecurityPanel').classList.add('hidden'));
  $('#savePasswordButton').addEventListener('click', async () => {
    const button = $('#savePasswordButton');
    const currentPassword = $('#currentPasswordInput').value;
    const newPassword = $('#newPasswordInput').value;
    const confirmPassword = $('#confirmPasswordInput').value;
    if (!currentPassword || newPassword.length < 8 || newPassword !== confirmPassword) {
      setNotice('#passwordNotice', language === 'fa' ? 'رمز فعلی را وارد کن؛ رمز جدید باید حداقل ۸ نویسه باشد و دو بار یکسان وارد شود.' : 'Enter your current password; the new password must be at least 8 characters and both entries must match.', true);
      return;
    }
    button.disabled = true;
    try {
      await account.updatePassword(newPassword, currentPassword);
      $('#currentPasswordInput').value = '';
      $('#newPasswordInput').value = '';
      $('#confirmPasswordInput').value = '';
      setNotice('#passwordNotice', language === 'fa' ? 'رمز عبور با موفقیت تغییر کرد.' : 'Your password was changed successfully.');
    } catch (error) {
      setNotice('#passwordNotice', explainError(error), true);
    } finally { button.disabled = false; }
  });
  $('#profileLanguageShortcut').addEventListener('click', () => $('#languageButton').click());
  $('#profileLogoutShortcut').addEventListener('click', logout);
  $('#languageButton').addEventListener('click', () => {
    language = language === 'fa' ? 'en' : 'fa';
    localStorage.setItem('q_lang', language);
    applyLanguage();
    updateAccountUI();
  });
  $('#signupButton').addEventListener('click', signup);
  $('#loginButton').addEventListener('click', login);
  $('#emailLoginButton').addEventListener('click', loginWithEmail);
  $('#showEmailLoginButton').addEventListener('click', () => $('#emailLoginPanel').classList.toggle('hidden'));
  $('#showSignupButton').addEventListener('click', () => { $('#loginPanel').classList.add('hidden'); $('#signupPanel').classList.remove('hidden'); renderSignupTurnstile(true); });
  $('#showLoginButton').addEventListener('click', () => { $('#signupPanel').classList.add('hidden'); $('#loginPanel').classList.remove('hidden'); });
  $('#logoutButton').addEventListener('click', logout);
  $('#verifyButton').addEventListener('click', resendVerification);
  $('#bioInput').addEventListener('input', updateBioCount);
  $('#saveProfileButton').addEventListener('click', saveProfile);
  $('#releaseButton').addEventListener('click', releaseDandelion);
  $('#wheelSoundToggle').addEventListener('click', () => { wheelSoundEnabled=!wheelSoundEnabled; localStorage.setItem('q_wheel_sound',wheelSoundEnabled?'on':'off'); updateWheelSoundToggle(); });
  $('#ambientMusicToggle').addEventListener('click', toggleAmbientMusic);
  updateAmbientButton();
  updateWheelSoundToggle();
  $('#dailyWheelSpinButton').addEventListener('click', () => spinQasedakWheel('spinDailyWheel', '#dailyWheelSpinButton'));
  $('#birthdayWheelSpinButton').addEventListener('click', () => spinQasedakWheel('spinBirthdayLegendaryWheel', '#birthdayWheelSpinButton'));
  $('#chatSendButton').addEventListener('click', sendConnectedMessage);
  $('#chatMediaButton').addEventListener('click', () => $('#chatMediaInput').click());
  $('#chatVideoButton').addEventListener('click', () => $('#chatVideoInput').click());
  $('#chatVideoInput').addEventListener('change', chooseChatFiles);
  $('#chatMediaInput').addEventListener('change', chooseChatFiles);
  $('#chatMusicButton').addEventListener('click', () => $('#chatMusicInput').click());
  $('#chatMusicInput').addEventListener('change', chooseChatFiles);
  $('#voiceRecordButton').addEventListener('click', toggleVoiceRecording);
  $('#chatProfileButton').addEventListener('click', openChatProfile);
  $('#closeChatProfileButton').addEventListener('click', () => $('#chatProfileModal').classList.add('hidden'));
  $('#chatProfileModal').addEventListener('click', (event) => { if (event.target === $('#chatProfileModal')) $('#chatProfileModal').classList.add('hidden'); });
  $('#backToInboxButton').addEventListener('click', () => {
    $('#chatProfileModal').classList.add('hidden');
    $('#chatRoomView').classList.add('hidden');
    $('#chatInboxView').classList.remove('hidden');
    activeConnectionId = '';
    $('#connectionSelect').value = '';
  });
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') $('#chatProfileModal').classList.add('hidden'); });
  $('#chatInput').addEventListener('input', (event) => { $('#chatCharCount').textContent = event.target.value.length; });


  applyLanguage();
  renderSignupTurnstile();
  updateAccountUI();
  processVerificationLink();
  refreshSession();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
  }
})();
