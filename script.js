// Mini Tradutor usando LibreTranslate (API pública)
// Somente HTML, CSS e JS puro

(function () {
  // Lista de instâncias públicas (failover automático)
  const API_HOSTS = [
    'https://translate.astian.org',
    'https://libretranslate.com',
    'https://libretranslate.de',
  ];
  let lastWorkingHost = API_HOSTS[0];
  // Opcional: chave de API para instâncias que exigem autenticação (ex.: portal.libretranslate.com)
  const API_KEY = '';

  async function apiFetch(path, options) {
    let lastErr = null;
    for (let i = 0; i < API_HOSTS.length; i++) {
      const base = API_HOSTS[i];
      try {
        const res = await fetch(`${base}${path}`, options);
        // Em caso de 429/5xx você pode optar por seguir tentando outro host, aqui mantemos o retorno
        lastWorkingHost = base;
        return { res, base };
      } catch (err) {
        // Erros de rede/DNS/CORS caem aqui; tenta próximo host
        lastErr = err;
        continue;
      }
    }
    throw lastErr || new Error('Falha ao conectar a API');
  }

  const els = {
    source: document.getElementById('sourceLang'),
    target: document.getElementById('targetLang'),
    input: document.getElementById('inputText'),
    output: document.getElementById('outputText'),
    status: document.getElementById('status'),
    translate: document.getElementById('translateBtn'),
    swap: document.getElementById('swapBtn'),
  };

  let abortController = null;

  const fallbackLanguages = [
    { code: 'en', name: 'English' },
    { code: 'pt', name: 'Português' },
    { code: 'es', name: 'Español' },
    { code: 'fr', name: 'Français' },
    { code: 'de', name: 'Deutsch' },
    { code: 'it', name: 'Italiano' },
    { code: 'ru', name: 'Русский' },
    { code: 'ja', name: '日本語' },
    { code: 'zh', name: '中文' },
  ];

  function setStatus(msg, isError = false) {
    els.status.textContent = msg || '';
    els.status.classList.toggle('error', Boolean(isError));
  }

  function clearStatus() { setStatus(''); }

  async function loadLanguages() {
    try {
      setStatus('Carregando idiomas…');
      const { res } = await apiFetch('/languages');
      if (!res.ok) throw new Error('Falha ao obter idiomas');
      const langs = await res.json();
      populateSelects(langs);
      setStatus('');
    } catch (err) {
      console.warn('Erro ao carregar idiomas, usando fallback', err);
      populateSelects(fallbackLanguages);
      setStatus('Alguns idiomas podem estar indisponíveis.');
    }
  }

  function populateSelects(langs) {
    // Adiciona opção de auto-detecção ao select de origem
    els.source.innerHTML = '';
    const autoOpt = new Option('Detectar automaticamente', 'auto');
    els.source.add(autoOpt);

    for (const l of langs) {
      els.source.add(new Option(l.name, l.code));
      els.target.add(new Option(l.name, l.code));
    }

    // Seleções padrão
    els.source.value = 'auto';
    els.target.value = 'en';
  }

  function debounce(fn, delay = 600) {
    let t;
    return function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), delay);
    };
  }

  async function translateNow() {
    const q = els.input.value.trim();
    const source = els.source.value || 'auto';
    const target = els.target.value;

    if (!q) {
      els.output.value = '';
      clearStatus();
      return;
    }
    // Detecta idioma quando origem for "auto" para evitar 400 em algumas instâncias
    let effectiveSource = source;
    if (source === 'auto') {
      try {
        const detected = await detectLanguage(q);
        if (detected) effectiveSource = detected;
      } catch (e) {
        console.warn('Falha na detecção automática', e);
      }
    }
    if (effectiveSource === target) {
      setStatus('Origem e destino iguais; exibindo texto original.');
      els.output.value = q;
      return;
    }

    // Cancela requisição anterior se houver
    if (abortController) abortController.abort();
    abortController = new AbortController();

    els.translate.disabled = true;
    setStatus('Traduzindo…');

    try {
      const payload = {
        q,
        source: effectiveSource,
        target,
        format: 'text',
      };
      if (API_KEY) payload.api_key = API_KEY;
      const { res } = await apiFetch('/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: abortController.signal,
      });

      if (!res.ok) {
        let apiMsg = '';
        try {
          const errJson = await res.json();
          apiMsg = errJson && errJson.error ? ` - ${errJson.error}` : '';
        } catch (_) {}
        throw new Error(`Erro na tradução: ${res.status}${apiMsg}`);
      }
      const data = await res.json();
      els.output.value = data.translatedText || '';
      setStatus('');
    } catch (err) {
      if (err.name === 'AbortError') return; // ignorar cancelamentos
      console.error(err);
      setStatus('Falha na tradução. Tentando instância alternativa ou verifique a conexão.', true);
    } finally {
      els.translate.disabled = false;
    }
  }

  const debouncedTranslate = debounce(translateNow, 700);

  function swapLanguages() {
    const s = els.source.value;
    const t = els.target.value;
    if (s === 'auto') {
      // Se origem é auto, apenas troca destino para o detectado depois
      els.source.value = t;
      els.target.value = s;
    } else {
      els.source.value = t;
      els.target.value = s;
    }
    // Move texto traduzido para a origem para re-traduzir ao contrário
    if (els.output.value.trim()) {
      els.input.value = els.output.value;
      els.output.value = '';
    }
    debouncedTranslate();
  }

  function wireEvents() {
    els.translate.addEventListener('click', translateNow);
    els.swap.addEventListener('click', swapLanguages);
    els.input.addEventListener('input', debouncedTranslate);
    els.source.addEventListener('change', debouncedTranslate);
    els.target.addEventListener('change', debouncedTranslate);
  }

  // Detecta idioma de forma simples usando o endpoint /detect
  async function detectLanguage(q) {
    const body = API_KEY ? { q, api_key: API_KEY } : { q };
    const { res } = await apiFetch('/detect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    const arr = await res.json();
    if (Array.isArray(arr) && arr.length > 0) {
      return arr[0].language;
    }
    return null;
  }

  // Inicialização
  loadLanguages();
  wireEvents();
})();