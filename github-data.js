(() => {
  'use strict';
  const TOKEN_KEY = 'rivoli:github-data-token:v1';
  const API = 'https://api.github.com/repos/nicolasxtbbm-sketch/rivoli-data/contents/data.json';
  const $ = selector => document.querySelector(selector);
  const dialog = $('#github-dialog');
  const status = $('#github-status');
  const main = $('main');
  let sha = null;
  let loaded = false;
  let saving = false;
  let pending = false;
  let timer = null;
  let baseline = null;

  const setStatus = message => {
    status.textContent = message;
    const badge = $('#github-save-status');
    if (badge) badge.textContent = message;
  };
  const showSettings = () => { if (!dialog.open) dialog.showModal(); };
  const authHeaders = () => ({
    Authorization: `Bearer ${localStorage.getItem(TOKEN_KEY) || ''}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  });
  const decode = base64 => {
    const binary = atob(base64.replace(/\s/g, ''));
    return new TextDecoder().decode(Uint8Array.from(binary, c => c.charCodeAt(0)));
  };
  const encode = text => {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  };
  async function fetchData() {
    const response = await fetch(API, { headers: authHeaders(), cache: 'no-store' });
    if (response.status === 401 || response.status === 403) throw new Error('Jeton invalide, expiré ou sans accès au dépôt privé.');
    if (response.status === 404) throw new Error('data.json est introuvable dans le dépôt privé. Aucune copie vide ne sera créée.');
    if (!response.ok) throw new Error(`Lecture GitHub impossible (${response.status}).`);
    const file = await response.json();
    if (!file.sha || typeof file.content !== 'string') throw new Error('Réponse GitHub incomplète.');
    const raw = decode(file.content);
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.tasks) || !Array.isArray(parsed.routines)) throw new Error('Le JSON GitHub ne ressemble pas aux données Rivoli.');
    return { sha: file.sha, raw, parsed };
  }
  async function load() {
    if (!localStorage.getItem(TOKEN_KEY)) { showSettings(); setStatus('Connexion GitHub requise.'); return; }
    setStatus('Chargement depuis GitHub…');
    try {
      const file = await fetchData();
      window.EnAvantApp.replaceData(file.parsed, { sync: false });
      sha = file.sha;
      baseline = JSON.stringify(window.EnAvantApp.getData());
      loaded = true;
      main.inert = false;
      setStatus('Données chargées · GitHub');
      dialog.close();
    } catch (error) {
      setStatus(navigator.onLine ? error.message : 'Hors ligne : données GitHub indisponibles.');
      showSettings();
    }
  }
  async function save() {
    if (!loaded || !sha || saving) { pending = pending || saving; return; }
    const snapshot = window.EnAvantApp.getData();
    const serial = JSON.stringify(snapshot);
    if (serial === baseline) return;
    saving = true;
    setStatus('Enregistrement…');
    try {
      const response = await fetch(API, {
        method: 'PUT',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'Update Rivoli data', content: encode(JSON.stringify(snapshot, null, 2) + '\n'), sha })
      });
      if (response.status === 409 || response.status === 422) {
        loaded = false;
        setStatus('Conflit : un autre appareil a enregistré entre-temps. Tes changements restent affichés ici. Copie-les avant de recharger GitHub.');
        return;
      }
      if (response.status === 401 || response.status === 403) throw new Error('Jeton expiré ou accès refusé. Ouvre les réglages GitHub.');
      if (!response.ok) throw new Error(`Enregistrement impossible (${response.status}).`);
      const result = await response.json();
      if (!result.content?.sha) throw new Error('GitHub n’a pas confirmé le nouveau commit.');
      sha = result.content.sha;
      baseline = serial;
      setStatus('Enregistré · GitHub');
    } catch (error) {
      setStatus(navigator.onLine ? error.message : 'Hors ligne : modification conservée sur cet appareil.');
    } finally {
      saving = false;
      if (pending && loaded) { pending = false; queueSave(); }
    }
  }
  function queueSave() { clearTimeout(timer); timer = setTimeout(save, 1200); }
  function connect() {
    const token = $('#github-token').value.trim();
    if (token) localStorage.setItem(TOKEN_KEY, token);
    $('#github-token').value = '';
    load();
  }
  $('#github-connect').addEventListener('click', connect);
  $('#github-token').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); connect(); } });
  $('#github-forget').addEventListener('click', () => {
    localStorage.removeItem(TOKEN_KEY);
    $('#github-token').value = '';
    loaded = false;
    sha = null;
    main.inert = true;
    setStatus('Jeton oublié sur cet appareil.');
  });
  $('#drive-import-button').textContent = 'Données GitHub';
  $('#drive-import-button').addEventListener('click', () => { showSettings(); });
  $('#drive-export-button').textContent = '↻';
  $('#drive-export-button').title = 'Recharger depuis GitHub';
  $('#drive-export-button').addEventListener('click', () => {
    if (loaded && JSON.stringify(window.EnAvantApp.getData()) !== baseline && !confirm('Des changements locaux ne sont pas encore enregistrés. Les abandonner et recharger GitHub ?')) return;
    load();
  });
  window.addEventListener('enavant:local-save', () => { if (loaded) queueSave(); });
  main.inert = true;
  load();
})();
