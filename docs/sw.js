  cursor: pointer;
    }
    .btn:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
    .box {
      margin-top: 16px;
      padding: 14px;
      border-radius: 10px;
      border: 1px solid var(--border);
      font-size: 0.9rem;
      line-height: 1.5;
      text-align: left;
      color: var(--muted);
    }
    .box strong { color: var(--text); }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <main class="card">
    <img id="appLogo" class="logo" src="./icon-192.png?v=1.1.0-beta" alt="LocalWatch" onerror="this.style.display='none'" />
    <div class="title-row">
      <h1 data-app="name">LocalWatch</h1>
      <span class="beta-pill" data-app="stage">BETA</span>
    </div>
    <p class="lead">
      Lokalne alerty, aktualności z gmin, kalendarz i kontakty ratunkowe dla Ziemi Kłodzkiej — zawsze pod ręką na ekranie głównym.
    </p>

    <button id="installBtn" class="btn" type="button">
      Zainstaluj aplikację
    </button>

    <div id="iosBox" class="box hidden">
      <strong>Instalacja na iPhone / iPad (Safari):</strong><br />
      1. Kliknij ikonę <strong>Udostępnij</strong> (kwadrat ze strzałką w górę) na dolnym pasku.<br />
      2. Wybierz <strong>Do ekranu początkowego</strong>.<br />
      3. Zatwierdź przyciskiem <strong>Dodaj</strong>.
    </div>

    <div id="fallbackBox" class="box hidden">
      <strong>Jak zainstalować lub otworzyć:</strong><br />
      Jeśli aplikacja nie jest jeszcze zainstalowana, użyj ikony instalacji w pasku adresu albo otwórz menu przeglądarki (⋮ / ⋯) i wybierz <strong>Zainstaluj aplikację</strong> lub <strong>Dodaj do ekranu głównego</strong>.<br />
      Jeśli jest już zainstalowana, uruchom ją z ikony na pulpicie lub kliknij <strong>Otwórz w aplikacji</strong> w pasku adresu.
    </div>

    <div id="doneBox" class="box hidden">
      <strong>Gotowe!</strong> Aplikacja <span data-app="name">LocalWatch</span> została dodana do ekranu głównego. Możesz zamknąć tę kartę i uruchomić ją z ikony.
    </div>
  </main>

  <script>
    if (window.APP_META) {
      const meta = window.APP_META;
      document.title = `Zainstaluj ${meta.name}`;
      const logo = document.getElementById('appLogo');
      if (logo) logo.alt = meta.name;
      document.querySelectorAll('[data-app="name"]').forEach((el) => {
        el.textContent = meta.name;
      });
      document.querySelectorAll('[data-app="stage"]').forEach((el) => {
        el.textContent = (meta.stage || '').toUpperCase();
        el.classList.toggle('hidden', !meta.stage);
      });
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
    }

    const installBtn = document.getElementById('installBtn');
    const iosBox = document.getElementById('iosBox');
    const fallbackBox = document.getElementById('fallbackBox');
    const doneBox = document.getElementById('doneBox');

    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    let deferredPrompt = null;

    if (isIos) {
      installBtn.classList.add('hidden');
      iosBox.classList.remove('hidden');
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      fallbackBox.classList.add('hidden');
      installBtn.classList.remove('hidden');
    });

    installBtn.addEventListener('click', async () => {
      if (!deferredPrompt) {
        fallbackBox.classList.remove('hidden');
        return;
      }
      installBtn.disabled = true;
      deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      deferredPrompt = null;

      if (outcome === 'accepted') {
        installBtn.classList.add('hidden');
        doneBox.classList.remove('hidden');
      } else {
        installBtn.disabled = false;
      }
    });

    window.addEventListener('appinstalled', () => {
      installBtn.classList.add('hidden');
      fallbackBox.classList.add('hidden');
      doneBox.classList.remove('hidden');
    });
  </script>
</body>
</html>
